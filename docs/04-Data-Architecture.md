# LetsSplyt — Data Architecture
**Version:** 1.0 | **Date:** June 2026
**Authority:** This document is the single source of truth for the database schema. Any conflict between this document and another document, this document wins.

---

## Table of Contents
1. Design Principles
2. PII Architecture
3. Complete Schema
4. All Triggers
5. All Indexes
6. Row Level Security Policies
7. Payment State Machine
8. Analytics Partitioning
9. Migration Strategy
10. Environment Considerations
11. Development Seed Data
12. Realtime Subscriptions

---

## 1. Design Principles

- **UUID primary keys everywhere.** Never use sequential integers — they are enumerable (an attacker can walk `GET /events/1`, `/events/2`) and phone numbers change. UUID is the stable identity.
- **E.164 normalisation at API gateway.** Run `libphonenumber` validation before any DB write. Store `+15550001234`, never `555-000-1234`. The same person must never appear as two different records due to phone formatting variance.
- **PII separation: identity in pii_vault, business logic in users/participants.** Phone numbers, full names, and guest identity data are isolated in encrypted columns and the `guest_pii` table. Business logic tables reference only UUIDs and hashes.
- **Encrypted payment handles (AES-256-GCM).** Payment identifiers (Venmo usernames, PayPal handles) are PII. They are encrypted at the Node.js application layer before any INSERT and decrypted only at A3 message composition time. Never stored in plaintext, never logged.
- **Immutable audit trail (`settlement_log`, `ai_audit_log`).** Every state transition and every AI call is logged with actor, timestamp, before/after state. These rows are never updated or deleted.
- **Row Level Security on every table.** The database itself enforces data isolation. API-layer WHERE clauses are not a substitute for RLS — both are required.
- **Soft deletes where user data is referenced by other entities.** `users` and `events` have `deleted_at TIMESTAMPTZ NULL`. Never hard-delete these rows in normal operation — it breaks audit trails and foreign keys in `settlement_log`. **Exception:** payer may hard-delete an event via `DELETE /events/:id` only when `messages_sent_at IS NULL` (draft / pre-send). Service layer deletes `guest_pii`, notification/settlement logs for the event, Storage objects under `receipts/{eventId}/`, then `DELETE FROM events` (cascade removes participants, tokens, receipt items, assignments, audit log). After messages are sent, use soft archive (`deleted_at`) — no hard delete.

---

## 2. PII Architecture

### The PII Vault Pattern

LetsSplyt never stores a raw, plaintext phone number in a column that is accessible through the mobile client or in any table that participates in business logic queries. All phone data flows through a two-form storage model:

| Form | Column Name | Purpose | Who Can Read |
|------|-------------|---------|--------------|
| Hash | `phone_hash` | Lookup and deduplication (is this number already registered?) | Backend service role only |
| Encrypted | `phone_encrypted` | Retrieving the number for SMS delivery | Backend service role only, decrypted in-memory |

The hash is a **SHA-256 HMAC** of the E.164 phone string, keyed with `PII_HMAC_SALT`. This means the hash is not reversible without the salt, and two systems with different salts cannot cross-reference hashes — preventing data correlation if either system is breached.

```
phone_hash = HMAC-SHA256(phone_e164, PII_HMAC_SALT)
```

### What Gets Stored Where

| Data Type | Location | Column | Protection |
|-----------|----------|--------|------------|
| App user phone (for lookup) | `users` | `phone_hash` | HMAC — not reversible |
| App user phone (for SMS delivery) | `users` | `phone_encrypted` | AES-256-GCM |
| App user full name | `users` | `name_encrypted` | AES-256-GCM |
| App user display name | `users` | `display_name` | Plaintext (non-sensitive, shown to other event members) |
| Guest phone (for lookup) | `guest_pii` | `phone_hash` | HMAC — not reversible |
| Guest phone (for SMS delivery) | `guest_pii` | `phone_encrypted` | AES-256-GCM |
| Guest full name | `guest_pii` | `name_encrypted` | AES-256-GCM |
| Payment handles | `user_payment_handles` | `handle_encrypted` | AES-256-GCM |
| SMS opt-out record | `sms_opt_outs` | `phone_hash` | HMAC — plaintext phone is never stored here |

### Why Phone and Name Are Separated from Business Logic Tables

The `participants` table drives all split calculations, settlement state, and message delivery tracking. It must be queryable by the payer and by analytics queries. Placing a raw phone number in `participants` would mean that column appears in every RLS policy, every query plan, and every analytics export.

Instead, `participants` holds only a `guest_pii_token UUID` — a foreign key reference to the `guest_pii` table. The `guest_pii` table has a `CREATE POLICY "no_direct_access" ON guest_pii FOR ALL USING (false)` policy: no mobile client or anon-key request can ever read from it. Only the Node.js backend using the Supabase service role key accesses `guest_pii`, and only when composing an outbound message.

### The guest_pii Lifecycle

1. **Creation:** `guest_pii` is used only for **pure guests** — payer manual add when `phone_e164` does not match any `users.phone_hash` (`join_method='manual_phone'`, no OTP). OTP-verified paths (web join, app registration) create `users` rows and set `participants.user_id` directly. Legacy guest rows are upgraded to `user_id` when the same phone later completes OTP registration/login.
2. **Purge date set:** A database trigger fires when `events.status` transitions to `'settled'`. The trigger sets `purge_after = NOW() + INTERVAL '30 days'` on all `guest_pii` rows linked to participants of that event. See Section 4 for the trigger definition.
3. **Use:** When the A3 message composer needs to send an SMS to this guest, it fetches the `guest_pii` row using the service role, decrypts `phone_encrypted` in-memory, sends via Twilio, and discards the plaintext.
4. **Purge:** A nightly background job (QStash cron at 02:00 UTC) deletes all `guest_pii` rows where `purge_after IS NOT NULL AND purge_after < NOW()`. This satisfies GDPR data minimisation and CCPA deletion rights automatically.

### Authoritative Data Retention Policy

| Data | Retention | Trigger |
|------|-----------|---------|
| Guest PII (`phone_encrypted`, `phone_hash`) | **30 days** after event settles | `trg_set_guest_pii_purge_date` sets `purge_after`; nightly job deletes |
| Receipt images (Supabase Storage `receipts` bucket) | **30 days** after event settles | Nightly cleanup job keyed off `events.fully_settled_at` |
| `ai_audit_log` rows | **90 days** (support/debugging; not user PII) | Nightly QStash job deletes rows older than 90 days |

### Environment Variables for Encryption

| Variable | Purpose | Hex length in Doppler | Generate with | Never Store In |
|----------|---------|----------------------|---------------|----------------|
| `PHONE_ENCRYPTION_KEY` | AES-256-GCM for `phone_encrypted` / `name_encrypted` | **64** | `openssl rand -hex 32` | Code, git, logs |
| `PII_HMAC_SALT` | HMAC-SHA256 salt for `phone_hash` | **64** (recommended) | `openssl rand -hex 32` | Code, git, logs |
| `HANDLE_ENCRYPTION_KEY` | AES-256-GCM for payment handles | **64** | `openssl rand -hex 32` | Code, git, logs |

Full table (including `JWT_SECRET`, `ANALYTICS_SALT`): `docs/09-Security-And-Privacy.md` §3 **Secret generation quick reference**.

`PII_HMAC_SALT` is used consistently everywhere a phone hash is computed — in the `users` table, in `guest_pii`, and in `sms_opt_outs`. Using the same salt ensures that an opt-out hash computed at message time matches the stored hash in `sms_opt_outs`.

### The Hashing Function (Node.js)

```typescript
import { createHmac } from 'crypto';

export function hashPhone(phoneE164: string): string {
  return createHmac('sha256', process.env.PII_HMAC_SALT!)
    .update(phoneE164)
    .digest('hex');
}
```

This function is called at the API gateway before any DB operation involving a phone number. The result is what gets stored and what gets compared.

---

## 3. Complete Schema

Tables are written in dependency order — tables that are referenced by foreign keys appear before the tables that reference them.

---

### 3.1 `guest_pii`

Identity vault for non-app guests. This table is never accessible to the mobile client or to the anon Supabase key.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- guest_pii
-- Isolated PII store for non-app guests.
-- Only the backend service role can read or write this table.
-- purge_after is NULL at creation; set by trigger when event reaches 'settled'.
-- Auto-purged 30 days after event settlement via nightly background job.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE guest_pii (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- phone_hash: HMAC-SHA256(phone_e164, PII_HMAC_SALT) — used for dedup and opt-out lookup
  phone_hash      TEXT        NOT NULL,
  -- phone_encrypted: AES-256-GCM encrypted E.164 phone — decrypted only at SMS send time
  phone_encrypted TEXT        NOT NULL,
  -- name_encrypted: AES-256-GCM encrypted full name — decrypted only at message composition time
  name_encrypted  TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- purge_after: NULL at creation; set by trg_set_guest_pii_purge_date trigger when
  -- the linked event transitions to 'settled'. Set to NOW() + INTERVAL '30 days'.
  -- The nightly purge job deletes rows where purge_after IS NOT NULL AND purge_after < NOW()
  purge_after     TIMESTAMPTZ
);

ALTER TABLE guest_pii ENABLE ROW LEVEL SECURITY;

-- No direct access for any authenticated or anonymous client.
-- All reads/writes go through the Node.js backend using the service role key.
CREATE POLICY "guest_pii_no_direct_access" ON guest_pii
  FOR ALL USING (false);
```

---

### 3.2 `users`

Registered app users. Phones are stored only as hash (for lookup) and encrypted (for retrieval). Never stored in plaintext.

**Note on `acquisition_event_id`:** This column references `events`, which is defined after `users`. To avoid a circular FK dependency at table-creation time, the column and its FK constraint are added via `ALTER TABLE` after all tables are created. See the "Post-Creation ALTER TABLE Statements" subsection at the end of Section 3.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- users
-- Registered LetsSplyt users. Identified by UUID, looked up by phone_hash.
-- phone_e164 is never stored in plaintext in this table.
-- Soft deletes only — deleted_at is set, row is never removed.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE users (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Phone stored in two forms: hash for lookup, encrypted for retrieval.
  -- Neither is a raw E.164 string.
  phone_hash            TEXT        UNIQUE NOT NULL,
  phone_encrypted       TEXT        NOT NULL,

  -- name_encrypted: AES-256-GCM encrypted full name (used in message composition)
  name_encrypted        TEXT,

  -- display_name is non-sensitive — shown to other event members (e.g. "Alex R.")
  display_name          TEXT        NOT NULL,

  avatar_colour         TEXT        NOT NULL DEFAULT '#6366F1', -- hex colour for generated avatar
  avatar_url            TEXT,                                   -- optional uploaded image

  -- Acquisition tracking — set at registration, never updated
  acquisition_source    TEXT        CHECK (acquisition_source IN (
                          'organic', 'qr_scan', 'sms_invite', 'referral'
                        )),
  -- acquisition_event_id: FK to events(id) added via ALTER TABLE after all tables created.
  -- See "Post-Creation ALTER TABLE Statements" at end of Section 3.

  -- Activation milestone timestamps
  first_event_at        TIMESTAMPTZ,   -- when they created their first event
  last_active_at        TIMESTAMPTZ,   -- updated on every app open

  -- Denormalised counters — updated via DB triggers (see Section 4)
  total_events_created  INT         NOT NULL DEFAULT 0,
  total_events_joined   INT         NOT NULL DEFAULT 0,

  -- Global SMS opt-out flag — set when Twilio STOP webhook fires
  is_opted_out          BOOLEAN     NOT NULL DEFAULT FALSE,

  -- Notification preferences (E11-S02; migration 20260621000000)
  push_notifications_enabled              BOOLEAN NOT NULL DEFAULT TRUE,
  payment_alert_notifications_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  share_alert_notifications_enabled       BOOLEAN NOT NULL DEFAULT TRUE,

  -- Soft delete — set by DELETE/POST /users/me; row is never hard-deleted
  deleted_at            TIMESTAMPTZ,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- phone_encrypted: NOT NULL at creation; migration 20260622000000 allows NULL for GDPR tombstone on delete.
```

---

### 3.3 `user_payment_handles`

Encrypted payment handles (Venmo, PayPal, etc.) stored per user. Decrypted only at A3 message composition time.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- user_payment_handles
-- AES-256-GCM encrypted payment identifiers.
-- The Node.js service encrypts before INSERT and decrypts only in A3 composer.
-- The decrypted value is never logged or stored anywhere other than in-memory
-- during the message composition step.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE user_payment_handles (
  id               UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID      NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  provider         TEXT      NOT NULL CHECK (provider IN (
                     'venmo', 'paypal', 'cashapp', 'zelle', 'wise',
                     'upi', 'bank_transfer', 'other'
                   )),

  -- handle_encrypted: the encrypted payment handle string (e.g. "@username", "$cashtag")
  -- Format: iv_hex:auth_tag_hex:ciphertext_hex (see infrastructure/encryption.ts)
  handle_encrypted TEXT      NOT NULL,

  -- display_order: lower number shown first in the message payment links
  display_order    SMALLINT  NOT NULL DEFAULT 0,
  is_active        BOOLEAN   NOT NULL DEFAULT TRUE,

  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.4 `events`

The core domain entity. One row per bill-splitting session created by a payer.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- events
-- Core bill-splitting session. Created by a payer, progresses through a
-- lifecycle from 'open' (join window) through to 'settled'.
-- Soft deletes only — payer "archiving" sets deleted_at, row is never removed.
-- Hard DELETE is allowed only pre-send (messages_sent_at IS NULL) via DELETE /events/:id.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE events (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- payer_id: the user who created the event and paid the bill
  -- All RLS policies use payer_id — NOT creator_id (that field does not exist)
  --
  -- DESIGN DECISION (updated 2026-06-07): The event creator (payer) IS automatically inserted
  -- as a participant row when POST /events creates the event (join_method='qr_app', user_id=payer_id).
  -- payer_id on events remains the authoritative ownership reference; is_organiser on API responses
  -- is derived from participants.user_id === events.payer_id.
  -- Lock requires >= 2 participant rows (organiser + at least one other member).
  -- The organiser cannot be removed (DELETE returns CANNOT_REMOVE_ORGANISER).
  -- Backfill: migration 20260610000000_backfill_creator_participants.sql for pre-change events.
  payer_id        UUID        NOT NULL REFERENCES users(id),

  title           TEXT        NOT NULL,
  event_date      DATE,

  -- total_amount is NULL until the payer enters it manually or receipt is scanned
  total_amount    NUMERIC(10,2),
  currency        TEXT        NOT NULL DEFAULT 'USD',

  status          TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                    'open',        -- join window open; no split yet
                    'locked',      -- group locked; receipt not yet processed
                    'calculating', -- A1/A2 running
                    'sent',        -- messages sent to all participants
                    'settled',     -- all participants confirmed paid
                    'archived'     -- payer archived / soft-deleted
                  )),

  -- 'equal' = everyone pays the same; 'portion' = custom amounts per person;
  -- 'itemised' = items assigned to individuals.
  -- 'amount' and 'percent' are client-side input modes that both map to 'portion' on save.
  split_mode      VARCHAR(10)  CHECK (split_mode IN (
                    'equal', 'portion', 'itemised'
                  )),

  -- snapshot of participant count when group was locked, for analytics
  participant_count_at_lock  SMALLINT,

  receipt_scan_attempted  BOOLEAN     NOT NULL DEFAULT FALSE,
  ai_parse_success        BOOLEAN,                -- NULL = not attempted; TRUE/FALSE = result
  ai_parse_confidence     NUMERIC(3,2),           -- 0.00–1.00, from A1 response

  -- Correction 7: ai_stage column with full enum and NOT NULL constraint
  -- Used by the AI idempotency guard to prevent duplicate AI runs on retried requests
  -- State machine: none → parsing → parsed → parsed_confirmed → calculating → calculated → messaging → complete → failed
  -- CHECK (ai_stage IN ('none','parsing','parsed','parsed_confirmed','calculating','calculated','messaging','complete','failed'))
  -- The failed → none reset is performed by POST /events/:id/expenses/reset (payer, pre-send)
  -- via reset_event_expenses_data() or the dev script supabase/scripts/reset-receipt-scans.sql.
  -- Do not reset ai_stage elsewhere in application code.
  ai_stage        TEXT        NOT NULL DEFAULT 'none' CHECK (ai_stage IN (
                    'none',        -- no AI processing started
                    'parsing',     -- A1 receipt parsing in progress
                    'parsed',      -- A1 complete; items in DB; payer may edit on Item Review
                    'parsed_confirmed', -- payer confirmed Item Review (POST /receipts/confirm); safe to run A2
                    'calculating', -- A2 split calculation in progress
                    'calculated',  -- A2 complete
                    'messaging',   -- A3 message composition in progress
                    'complete',    -- all AI agents finished successfully
                    'failed'       -- one or more agents failed; check ai_audit_log
                  )),

  -- Performance metrics (populated on transition; used for analytics)
  time_to_lock_seconds  INT,   -- seconds from event created_at to locked_at
  time_to_send_seconds  INT,   -- seconds from locked_at to messages_sent_at

  tax_amount              NUMERIC(10,2),                       -- extracted by A1; NULL until parsed (government sales tax / VAT only)
  tip_amount              NUMERIC(10,2),                       -- extracted by A1; NULL until parsed (voluntary gratuity only)
  fees_amount             NUMERIC(10,2),                       -- sum of additional_charges from A1; NULL until parsed
  discount_amount         NUMERIC(10,2),                       -- sum of resolved receipt discounts; NULL until confirm
  locale                  VARCHAR(10)  NOT NULL DEFAULT 'en-US', -- detected from receipt by A1 (e.g. 'en-US', 'ja-JP')
  last_parse_attempt_id   UUID,                                 -- set by A1 on scan; confirmed by POST /receipt/confirm; prevents stale confirmations

  -- Correction 11: locked_at timestamp — populated when payer taps "Lock & Split"
  locked_at           TIMESTAMPTZ,
  messages_sent_at    TIMESTAMPTZ,
  fully_settled_at    TIMESTAMPTZ,

  -- Soft delete — set by payer archiving the event
  deleted_at          TIMESTAMPTZ,

  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

**Groups (E14-S01):** standalone events keep `group_id IS NULL`. In-group expenses set `group_id` and optional `category` (migration `20261221150000_groups.sql`). They never appear on the Events tab. See §3.5b.

```sql
ALTER TABLE events ADD COLUMN group_id UUID REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE events ADD COLUMN category TEXT; -- NULL or slug from docs/14-Groups.md §9
```

---

### 3.5 `event_join_tokens`

Short-lived cryptographically random tokens that power the QR code and shareable URL join flow.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- event_join_tokens
-- Each active token corresponds to one scannable QR code / shareable URL.
-- Tokens are revoked immediately on group lock or payer manual revocation.
-- A new token is created on regeneration (old one stays revoked for audit).
-- Token must be generated with: crypto.randomBytes(18).toString('base64url')
-- That gives 144 bits of entropy — unguessable by brute force.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE event_join_tokens (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    UUID        NOT NULL REFERENCES events(id) ON DELETE CASCADE,

  -- token: URL-safe base64 string; at least 18 bytes (144 bits) of randomness
  token       TEXT        NOT NULL UNIQUE,

  -- expires_at: set to NOW() + INTERVAL '24 hours' at creation
  expires_at  TIMESTAMPTZ NOT NULL,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,

  -- revoked_at: set when group is locked, payer manually revokes, or TTL expires and regenerated
  revoked_at  TIMESTAMPTZ,

  -- scan_count: incremented on each QR scan; useful for detecting abuse (rate limit at 10/hr)
  scan_count  INT         NOT NULL DEFAULT 0,

  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.5b Groups / trips (E14-S01)

Authoritative product rules: `docs/14-Groups.md`. Independent of the Events tab. Settlement grain is `group_members`, not in-group `participants.payment_status`.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- groups
-- Closed trip container. Organiser (payer_id) is the only v1 writer.
-- status: open (join + edit) → sent (messages out) → settled.
-- Unlock after send (if not frozen) returns status to open.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE groups (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_id            UUID        NOT NULL REFERENCES users(id),
  title               TEXT        NOT NULL,
  currency            TEXT        NOT NULL DEFAULT 'USD',
  status              TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                    'open', 'sent', 'settled', 'archived'
                  )),
  messages_sent_at    TIMESTAMPTZ,
  fully_settled_at    TIMESTAMPTZ,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- No 24h TTL: expires_at is NULL. is_active=false on Send; new token on Unlock.
CREATE TABLE group_join_tokens (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    UUID        NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  token       TEXT        NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  revoked_at  TIMESTAMPTZ,
  scan_count  INT         NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Roster + group-level payment_status (one pay / dispute / nudge per trip).
CREATE TABLE group_members (
  id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id                UUID        NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id                 UUID        REFERENCES users(id),
  guest_pii_token         UUID        REFERENCES guest_pii(id) ON DELETE SET NULL,
  display_name            TEXT        NOT NULL,
  join_method             TEXT        NOT NULL CHECK (join_method IN (
                    'qr_app', 'qr_web', 'manual_phone', 'manual_name_only'
                  )),
  country_code            TEXT,
  amount_owed             NUMERIC(12,3),  -- sum of in-group event shares; no second rounding
  payment_status          TEXT        NOT NULL DEFAULT 'pending' CHECK (payment_status IN (
                    'pending', 'self_reported', 'payer_marked', 'confirmed',
                    'disputed', 'opted_out', 'settled'
                  )),
  breakdown_token         TEXT,
  dispute_reason          TEXT,
  disputed_at             TIMESTAMPTZ,
  disputed_by_user_id     UUID        REFERENCES users(id),
  message_sent_at         TIMESTAMPTZ,
  message_delivered_at    TIMESTAMPTZ,
  message_failed          BOOLEAN     NOT NULL DEFAULT FALSE,
  message_channel         TEXT        CHECK (message_channel IN ('sms', 'whatsapp')),
  payment_link_tapped_at  TIMESTAMPTZ,
  self_reported_at        TIMESTAMPTZ,
  self_reported_method    TEXT,
  confirmed_at            TIMESTAMPTZ,
  payer_marked_at         TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_group_members_user_unique
  ON group_members (group_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_group_members_guest_unique
  ON group_members (group_id, guest_pii_token) WHERE guest_pii_token IS NOT NULL;
CREATE UNIQUE INDEX idx_group_members_breakdown_token
  ON group_members (breakdown_token) WHERE breakdown_token IS NOT NULL;
```

Triggers (see `20261221150000_groups.sql`): `enforce_in_group_event_matches_group` (payer_id + currency), `enforce_in_group_participant_is_member` (user_id / guest_pii_token must be on the roster), `reject_client_row_mutation` on all three tables. Realtime: `groups`, `group_members`.

---

### 3.6 `participants`

Every person in an event — both registered app users and manual/guest additions.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- participants
-- One row per person per event. The central junction between events and users.
-- user_id is NULL for guests: QR browser join (OTP-verified, no app account), or payer
-- manual add when phone is not registered. user_id is SET for registered app users:
-- joined via app QR/deep link, or payer manual add when phone matches users.phone_hash.
-- guest_pii_token is NULL for registered app users (phone resolved via users / auth).
-- A participant can be EITHER a registered user (user_id set) OR a guest
-- (guest_pii_token set) — never both, never neither for someone who can receive SMS.
-- Exception: name-only (cash) participants have both NULL — no SMS is ever sent.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE participants (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        UUID        NOT NULL REFERENCES events(id) ON DELETE CASCADE,

  -- user_id: populated for registered app users; NULL for guests
  user_id         UUID        REFERENCES users(id),

  -- Correction 4: FK constraint linking guest_pii_token to the guest_pii table
  -- ON DELETE CASCADE: if a guest_pii row is purged, the token reference is cleared
  -- Unique per event enforced via partial index idx_participants_guest_unique
  -- (NULL != NULL so a standard UNIQUE constraint does not prevent duplicate guests)
  guest_pii_token UUID        REFERENCES guest_pii(id) ON DELETE SET NULL
                  CONSTRAINT fk_guest_pii,

  -- display_name: non-sensitive name shown in the event member list, split table, and SMS
  -- For registered members (user_id set): snapshot at join/manual-add time; kept in sync when
  -- the user updates users.display_name via PATCH /users/me. API reads also resolve live
  -- users.display_name for linked rows (see "Display name resolution" below).
  -- For pure guests (user_id NULL): payer- or browser-supplied name; not tied to users table.
  display_name    TEXT        NOT NULL,

  -- Correction 10: join_method column
  join_method     TEXT        NOT NULL DEFAULT 'manual' CHECK (join_method IN (
                    'qr_app',        -- had app installed; deep-linked in
                    'qr_web',        -- scanned QR, registered in browser (no app)
                    'manual_phone',  -- added by payer with a phone number
                    'manual_name_only' -- cash-only; no phone; no SMS ever sent
                  )),

  -- country_code: ISO 3166-1 alpha-2 (e.g. 'US', 'DE') — used by A3 to filter payment links
  country_code    TEXT,

  -- amount_owed: NULL until A2 split calculation is complete
  amount_owed     NUMERIC(10,2),

  -- payment_status: the current state in the settlement state machine
  -- pending       → participant has joined, no payment action taken
  -- self_reported → participant tapped "I've paid" in the app or web
  -- payer_marked  → creator marked this participant as paid
  -- confirmed     → both sides agree (auto-set when payer_marked after self_reported, or vice versa)
  -- disputed      → creator rejected participant's self-report
  -- opted_out     → STOP SMS received; participant will not receive further messages
  -- settled       → final state; funds fully reconciled
  payment_status  TEXT        NOT NULL DEFAULT 'pending' CHECK (payment_status IN (
                    'pending',
                    'self_reported',
                    'payer_marked',
                    'confirmed',
                    'disputed',
                    'opted_out',
                    'settled'
                  )),

  -- Message delivery tracking (populated from Twilio status callbacks)
  message_sent_at       TIMESTAMPTZ,
  message_delivered_at  TIMESTAMPTZ,
  message_failed        BOOLEAN     NOT NULL DEFAULT FALSE,

  -- Correction 10: message_channel column
  -- The channel on which the split message was (or will be) delivered
  message_channel TEXT        CHECK (message_channel IN ('sms', 'whatsapp')),

  -- Payment tracking
  payment_link_tapped_at  TIMESTAMPTZ, -- set via analytics event, not Twilio
  self_reported_at        TIMESTAMPTZ,
  self_reported_method    TEXT,         -- e.g. 'venmo', 'cashapp', 'cash', 'other'
  confirmed_at            TIMESTAMPTZ,
  disputed_count          SMALLINT    NOT NULL DEFAULT 0,
  nudge_count             SMALLINT    NOT NULL DEFAULT 0,
  last_nudged_at          TIMESTAMPTZ,

  -- Revision tracking (post-send Edit share → split/confirm; splits/resend uses revision_count > 0)
  original_amount_owed    NUMERIC(10,2), -- first amount before post-send correction
  revision_count          SMALLINT    NOT NULL DEFAULT 0, -- incremented when amount changes after messages_sent_at

  -- Correction 10: opted_out column
  -- Set TRUE when Twilio STOP webhook fires for this participant's phone
  opted_out       BOOLEAN     NOT NULL DEFAULT FALSE,
  opted_out_at    TIMESTAMPTZ,

  -- breakdown_token: per-participant secret for GET /split/:token (SMS breakdown link)
  -- Generated before preview/send; cleared on expenses reset. Unique partial index when non-null.
  breakdown_token TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- One app user can only appear once per event
  UNIQUE (event_id, user_id)
);
```

#### Display name resolution (registered members vs guests)

LetsSplyt stores names in two places: `users.display_name` (profile, source of truth for registered members) and `participants.display_name` (per-event row used in member lists, hosted breakdown pages, and outbound SMS).

| Participant type | `user_id` | Name source at join | What others see after profile edit |
|------------------|-----------|---------------------|-------------------------------------|
| App member / OTP-verified web join | set | Copied from `users.display_name` at join (or join-form name on first registration) | **Live profile name** — `GET /events/:id` resolves `users.display_name` for linked rows; `PATCH /users/me` also updates all `participants` rows for that `user_id` |
| Payer manual add (phone matches registered user) | set | Payer-supplied `display_name` at add time | Same as above — profile update wins |
| Pure guest (`manual_phone`, no OTP) | NULL | Payer-supplied or decrypted guest name | **Stored participant name only** — no `users` row to sync |
| Name-only (cash) | NULL | Payer-supplied name | **Stored participant name only** |

**Write path:** `PATCH /api/v1/users/me` with `display_name` updates `users.display_name` then `UPDATE participants SET display_name = $1 WHERE user_id = $userId` (service role). Participant `UPDATE` triggers Supabase Realtime on open events so creators see the new name without manual refresh.

**Read path:** Event detail (`getEventById`) batch-loads `users.display_name` for all participant `user_id` values and returns that value in API responses when present; falls back to `participants.display_name` if the user row is missing.

**Guests:** Pure guests never call `PATCH /users/me` for name — their label is whatever the payer or browser form supplied until manually edited (no client path today).

---

### 3.7 `receipt_items`

Line items extracted from a scanned receipt by A1, or entered manually by the payer.

**Receipt financial model (A1 output):**

| Receipt component | Stored where | Notes |
|---|---|---|
| Food / drink lines | `receipt_items` (`is_fee = false`) | Assigned per person in itemised splits |
| Named surcharges (service charge, city fee, large party fee, …) | `events.fees_amount` **and** `receipt_items` (`is_fee = true`, one row per charge) | `fees_amount` is the sum for math; fee rows keep receipt labels for Item Review |
| Sales tax / VAT | `events.tax_amount` | Prorated across participants — never a `receipt_items` row |
| Voluntary gratuity | `events.tip_amount` | Prorated across participants — never a `receipt_items` row |
| Manual discounts (happy hour, comp, coupon, …) | `events.discount_amount` **and** `receipt_discounts` (one row per discount) | Payer-added on Item Review only (not A1); `%` or fixed amount; stacked **sequentially** on items subtotal; prorated in split math like tax/fees/tip |
| Total | `events.total_amount` | `subtotal − discount_amount + fees + tax + tip` (floored at 0) |

A1 may briefly duplicate a fee in both `items` and `additional_charges`; `dedupeFeeLineItems()` removes the food-line duplicate before persist.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- receipt_discounts
-- Manual discounts added on Item Review (POST /receipts/confirm). Not extracted
-- by A1. Each row stores the payer label, type (% or amount), raw value, and
-- resolved_amount at confirm time (for % rows, computed from items subtotal).
-- events.discount_amount = sum(resolved_amount).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE receipt_discounts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name             VARCHAR(60) NOT NULL,
  discount_type    VARCHAR(10) NOT NULL CHECK (discount_type IN ('percent', 'amount')),
  value            NUMERIC(10,4) NOT NULL CHECK (value > 0),
  resolved_amount  NUMERIC(10,2) NOT NULL CHECK (resolved_amount >= 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

**Dev reset:** To wipe receipt scan data while keeping events and participants, run `supabase/scripts/reset-receipt-scans.sql` in the Supabase SQL Editor (MODE A).

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- receipt_items
-- One row per line item on the bill. Created by A1 (receipt parsing) or
-- manually by the payer when they skip the scan or correct AI output.
-- line_total is a generated column — never set directly.
-- Rows with is_fee = true are named surcharges (not food); they are prorated
-- via events.fees_amount in split math, not assigned to one person.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE receipt_items (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        UUID        NOT NULL REFERENCES events(id) ON DELETE CASCADE,

  name            TEXT        NOT NULL,
  unit_price      NUMERIC(10,2) NOT NULL,
  quantity        NUMERIC(6,2) NOT NULL DEFAULT 1,

  -- line_total is always unit_price * quantity — computed by the DB
  line_total      NUMERIC(10,2) GENERATED ALWAYS AS (unit_price * quantity) STORED,

  -- AI parse confidence columns — set by A1 (receipt parser).
  -- The frontend highlights low-confidence items for creator review.
  confidence_score  NUMERIC(3,2)  NOT NULL DEFAULT 1.00,   -- AI parse confidence 0.00–1.00
  is_low_confidence BOOLEAN       NOT NULL DEFAULT false,  -- true when confidence_score < 0.80

  -- Flags that classify the item type for A2 tax/tip/fee proration logic
  is_tax          BOOLEAN     NOT NULL DEFAULT FALSE,
  is_tip          BOOLEAN     NOT NULL DEFAULT FALSE,
  is_fee          BOOLEAN     NOT NULL DEFAULT FALSE, -- TRUE = named surcharge row (SVC Fee, City Fee, …)
  is_shared       BOOLEAN     NOT NULL DEFAULT FALSE, -- TRUE = split equally among assigned participants

  -- FALSE if the payer manually added or corrected this item
  ai_extracted    BOOLEAN     NOT NULL DEFAULT TRUE,

  -- S3 key of the original receipt image uploaded before A1 processing
  receipt_s3_key  TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.8 `item_assignments`

Which items belong to which participant — the output of drag-and-drop or NLP assignment in A2.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- item_assignments
-- Maps receipt items to participants. One row per (item, participant) pair.
-- share_amount is the portion of line_total assigned to this participant.
-- CRITICAL INVARIANT: SUM(share_amount) across all participants for a given item
-- must equal that item's line_total ± $0.01. Enforced in application code.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE item_assignments (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         UUID        NOT NULL REFERENCES receipt_items(id) ON DELETE CASCADE,
  participant_id  UUID        NOT NULL REFERENCES participants(id) ON DELETE CASCADE,

  -- The dollar amount of this item attributed to this participant
  share_amount    NUMERIC(10,2) NOT NULL,

  -- How this assignment was made (for analytics and audit)
  assignment_method TEXT       CHECK (assignment_method IN (
                      'drag',    -- payer dragged item onto participant avatar
                      'nlp',     -- A2 parsed a natural-language instruction
                      'manual',  -- payer typed directly
                      'even'     -- automatically split evenly among group
                    )),

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- A participant can only be assigned a given item once
  UNIQUE (item_id, participant_id)
);
```

**Re-confirm preservation:** `POST /receipts/confirm` upserts food `receipt_items` by stable client `id` instead of deleting all rows. Because `item_id` references `receipt_items(id) ON DELETE CASCADE`, a bulk delete on confirm used to wipe assignments. Fee lines (`is_fee = true`) are still replaced on each confirm. Removed food lines cascade-delete their assignments.

---

### 3.9 `settlement_log`

Immutable audit trail of every state transition in the payment lifecycle. Rows are never updated or deleted.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- settlement_log
-- Append-only audit trail. Every payment status change generates one row.
-- This is the trust layer: if a payer and participant dispute a payment,
-- both can view the full history of who did what and when.
-- NEVER update or delete rows from this table.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE settlement_log (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id  UUID        NOT NULL REFERENCES participants(id) ON DELETE CASCADE,

  -- event_id is denormalised here for query convenience
  -- (avoids a join when fetching the full history for an event)
  event_id        UUID        NOT NULL REFERENCES events(id),

  -- Correction 5: 'settled' is included in the action enum
  action          TEXT        NOT NULL CHECK (action IN (
                    'self_reported',      -- participant tapped "I paid"
                    'confirmed',          -- payer confirmed the payment
                    'disputed',           -- payer rejected the self-report
                    'settled',            -- all confirmed → event status became 'settled'
                    'cancelled',          -- event was cancelled; all pending participants notified
                    'nudged',             -- payer sent a nudge reminder
                    'opted_out'           -- STOP reply received; participant marked opted out
                  )),

  -- actor_id: the user who performed the action; NULL means a system/automated action
  actor_id        UUID        REFERENCES users(id),

  -- State snapshot at the time of this log entry (canonical names: from_status / to_status)
  from_status     TEXT        CHECK (from_status IN (
                    'pending','self_reported','payer_marked','confirmed',
                    'disputed','opted_out','settled'
                  )),
  to_status       TEXT        CHECK (to_status IN (
                    'pending','self_reported','payer_marked','confirmed',
                    'disputed','opted_out','settled'
                  )),

  -- amount at the time of logging (may differ from current amount_owed if split was revised)
  amount          NUMERIC(10,2),

  note            TEXT,       -- optional free-text note from payer (e.g. dispute reason)
  metadata        JSONB,      -- flexible payload for future use (e.g. Twilio SID for nudges)

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.10 `notification_log`

Delivery tracking for every push notification and SMS sent by the system.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- notification_log
-- One row per outbound notification (push, SMS, WhatsApp).
-- Twilio delivery callbacks update delivered_at and failed_reason.
-- Push open events update opened_at.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE notification_log (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- All three FKs are nullable — a push to a guest has no user_id, etc.
  user_id         UUID        REFERENCES users(id),
  event_id        UUID        REFERENCES events(id),
  participant_id  UUID        REFERENCES participants(id),

  type            TEXT        NOT NULL CHECK (type IN (
                    'welcome_push',
                    'split_received_push',
                    'split_received_sms',
                    'payment_self_report_push',
                    'payment_confirmed_push',
                    'payment_disputed_push',
                    'nudge_push',
                    'nudge_sms',
                    'revision_push',
                    'revision_sms',
                    'all_settled_push'
                  )),

  channel         TEXT        CHECK (channel IN ('push', 'sms', 'whatsapp')),
  status          TEXT        CHECK (status IN ('sent', 'delivered', 'failed', 'bounced')),

  -- twilio_sid: Twilio message SID, used to correlate with delivery status webhooks
  twilio_sid      TEXT,

  sent_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at    TIMESTAMPTZ,
  opened_at       TIMESTAMPTZ,  -- set when push notification is tapped
  failed_reason   TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 3.10b `user_notifications`

In-app notification center (distinct from `notification_log` SMS/push delivery tracking). One row per inbox item shown in the mobile bell + `NotificationsScreen`.

```sql
CREATE TABLE user_notifications (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id   UUID        REFERENCES events(id) ON DELETE SET NULL,
  type       TEXT        NOT NULL CHECK (type IN (
    'member_paid',
    'event_fully_settled',
    'member_paid_all',
    'added_to_event',
    'nudge',
    'share_ready',
    'share_edited'
  )),
  title      TEXT        NOT NULL,
  body       TEXT        NOT NULL,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_notifications_user_created
  ON user_notifications(user_id, created_at DESC);

CREATE INDEX idx_user_notifications_user_unread
  ON user_notifications(user_id, created_at DESC)
  WHERE read_at IS NULL;
```

**Visibility (enforced in `inbox-notification.service.ts`):**
- **Badge / unread count:** `read_at IS NULL` AND `created_at` within last 30 days
- **List:** `created_at` within last 30 days AND (`read_at IS NULL` OR `read_at` within last 24 hours)

**RLS:** `SELECT` where `user_id = auth.uid()`. Inserts and mark-read updates are service-role only (`inbox-notification.service.ts`).

---

### 3.11 `funnel_checkpoints`

Tracks anonymous and authenticated user progress through the join funnel. Written by service role only; no client access.

```sql
CREATE TABLE funnel_checkpoints (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    TEXT        NOT NULL,                    -- anonymous session before user is created
  user_id       UUID        REFERENCES users(id) ON DELETE SET NULL,
  event_id      UUID        REFERENCES events(id) ON DELETE SET NULL,
  checkpoint    TEXT        NOT NULL CHECK (checkpoint IN (
                              'join_page_loaded',
                              'phone_entered',
                              'otp_sent',
                              'otp_verified',
                              'name_entered',
                              'join_confirmed',
                              'payment_link_tapped',
                              'self_report_submitted',
                              'app_download_prompted',
                              'app_download_tapped'
                            )),
  metadata      JSONB       NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_funnel_session    ON funnel_checkpoints(session_id);
CREATE INDEX idx_funnel_event      ON funnel_checkpoints(event_id);
CREATE INDEX idx_funnel_checkpoint ON funnel_checkpoints(checkpoint, created_at DESC);
-- RLS
ALTER TABLE funnel_checkpoints ENABLE ROW LEVEL SECURITY;
-- Funnel data is written by service role only; no client access
CREATE POLICY "funnel_service_only" ON funnel_checkpoints
  USING (FALSE);  -- clients cannot read; service role bypasses RLS
```

---

### 3.12 `device_sessions`

Tracks per-device state for push notification delivery and multi-device support.

```sql
CREATE TABLE device_sessions (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id       TEXT        NOT NULL,                  -- from expo-device or UUID generated on first launch
  platform        TEXT        NOT NULL CHECK (platform IN ('ios','android')),
  expo_push_token TEXT,                                  -- nullable until push permission granted
  app_version     TEXT,
  last_active_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, device_id)
);
CREATE INDEX idx_device_sessions_user     ON device_sessions(user_id);
CREATE INDEX idx_device_sessions_token    ON device_sessions(expo_push_token) 
  WHERE expo_push_token IS NOT NULL;
-- RLS
ALTER TABLE device_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "device_sessions_own" ON device_sessions
  FOR ALL USING (user_id = auth.uid());
```

---

### 3.13 `sms_opt_outs`

TCPA compliance table. Must be checked before every outbound SMS. Stores phone hash — never plaintext.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- sms_opt_outs
-- TCPA compliance. Records every phone number that has opted out via STOP reply.
-- LEGAL: This table MUST be checked before every outbound Twilio call.
-- Failure to honour STOP replies is a TCPA violation ($500–$1,500 per message).
--
-- Correction 3: phone_hash is stored — NOT plaintext phone_e164.
-- phone_hash = HMAC-SHA256(phone_e164, PII_HMAC_SALT)
-- This means a breach of this table does not expose phone numbers.
-- Opt-out lookup: hash the candidate phone with PII_HMAC_SALT, then query this table.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE sms_opt_outs (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- HMAC-SHA256 hash of the E.164 phone number — not the phone number itself
  phone_hash      TEXT        NOT NULL UNIQUE,

  opted_out_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opt_out_method  TEXT        NOT NULL CHECK (opt_out_method IN (
                    'stop_reply', -- Twilio webhook received STOP
                    'in_app',     -- user opted out via app settings
                    'admin'       -- manual admin action
                  )),

  -- event_id: context in which the opt-out occurred, if known
  event_id        UUID        REFERENCES events(id),

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

The lookup function used before every Twilio call:

```typescript
// backend/src/modules/notifications/notifications.service.ts

import { hashPhone } from '../../../infrastructure/pii';
import { supabaseAdmin } from '../../../infrastructure/supabase';
import { OptOutError } from '../../../infrastructure/errors';

export async function checkOptOut(phoneE164: string): Promise<void> {
  const hash = hashPhone(phoneE164);  // uses PII_HMAC_SALT
  const { data } = await supabaseAdmin
    .from('sms_opt_outs')
    .select('id')
    .eq('phone_hash', hash)
    .maybeSingle();
  if (data) {
    throw new OptOutError(`Phone is opted out: [REDACTED]`);
  }
}

// Every Twilio call in the codebase must call checkOptOut() first.
// TypeScript: sendSms() and sendWhatsApp() are internal helpers that call
// checkOptOut() as their first step. No external code calls Twilio directly.
```

---

### 3.14 `ai_audit_log`

Immutable record of every AI API call — provider, model, prompt, response, latency, and cost estimate.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- ai_audit_log
-- Append-only record of every AI API call made by A1, A2, or A3.
-- Used for: cost monitoring, hallucination investigation, prompt iteration,
-- and idempotency verification (prevent duplicate AI runs on retries).
-- NEVER update or delete rows from this table.
-- RLS: only service-role key can INSERT. No RLS SELECT policy — this table is
-- internal only. No user-facing API exposes it.
-- Retention: rows kept for 90 days (for support/debugging; not user PII).
-- A nightly QStash job deletes rows older than 90 days.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE ai_audit_log (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    UUID         REFERENCES events(id) ON DELETE CASCADE,
  agent       VARCHAR(2)   NOT NULL CHECK (agent IN ('A1','A2','A3')),
  provider    TEXT         NOT NULL,  -- e.g. 'google', 'anthropic'
  model_used  TEXT         NOT NULL,  -- e.g. 'gemini-2.5-flash', 'claude-haiku-4-5-20251001'
  input_hash  TEXT,                   -- SHA-256 of the prompt (for dedup/audit, not reversible)
  output_hash TEXT,                   -- SHA-256 of the response
  input_tokens  INT,
  output_tokens INT,
  latency_ms    INT,
  attempts      SMALLINT    NOT NULL DEFAULT 1,
  success       BOOLEAN     NOT NULL,
  error_code    TEXT,                  -- e.g. 'TIMEOUT', 'RATE_LIMITED', 'PARSE_FAILED'
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

### 3.15 `analytics_events`

Partitioned raw event stream — the foundation of all product metrics and DAARM framework KPIs.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- analytics_events
-- Single source of truth for all product analytics.
-- Partitioned by month for query performance at scale.
-- Every significant user action fires one row here.
-- Never aggregate directly — build SQL views on top.
-- ip_address stores a SHA-256 hash of the raw IP (GDPR: never store raw IP).
--
-- PRIMARY KEY is (id, created_at) — PostgreSQL requires the partition key
-- to be part of any unique constraint on a partitioned table.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE analytics_events (
  id              UUID        NOT NULL DEFAULT gen_random_uuid(),
  user_id         UUID        REFERENCES users(id),    -- NULL for pre-auth events
  session_id      TEXT,                                 -- client-generated UUID per app session
  anonymous_id    TEXT,                                 -- device-level ID before auth
  event_name      TEXT        NOT NULL,                 -- see analytics event catalogue in 10-Engineering-Operations.md Section 5
  properties      JSONB       NOT NULL DEFAULT '{}',    -- event-specific payload
  platform        TEXT        CHECK (platform IN ('ios', 'android', 'web')),
  app_version     TEXT,
  ip_address      TEXT,                                 -- SHA-256 hash of raw IP; never store raw IP
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Composite PK: PostgreSQL requires partition key in any unique constraint
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
```

---

### Post-Creation ALTER TABLE Statements

These statements must run **after all tables above have been created**, in a separate migration step or at the end of the initial migration file. They resolve the circular FK between `users` and `events`.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Fix circular FK: users.acquisition_event_id → events(id)
-- Cannot be defined inline in CREATE TABLE users because events is created after.
-- Run after all tables created.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE users 
  ADD COLUMN IF NOT EXISTS acquisition_event_id UUID REFERENCES events(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_acquisition_event ON users(acquisition_event_id) WHERE acquisition_event_id IS NOT NULL;
```

---

## 4. All Triggers

Every trigger function is written here in full. No references to "existing" trigger functions — all are defined from scratch.

### 4.1 `updated_at` Trigger Function (shared)

One function, reused by all three `updated_at` triggers.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Shared trigger function: set updated_at to NOW() on every row update.
-- Used by users, events, participants, groups, and group_members.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
```

### 4.2 `trg_users_updated_at`

```sql
-- Updates updated_at on users whenever any column is changed.
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
```

### 4.3 `trg_events_updated_at`

```sql
-- Updates updated_at on events whenever any column is changed.
CREATE TRIGGER trg_events_updated_at
  BEFORE UPDATE ON events
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
```

### 4.4 `trg_participants_updated_at`

```sql
-- Updates updated_at on participants whenever any column is changed.
CREATE TRIGGER trg_participants_updated_at
  BEFORE UPDATE ON participants
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
```

### 4.4a Client write guards (service-role only)

Added in `20260925120000_lock_client_writes_to_service_role.sql`.

- `enforce_users_protected_columns` — `BEFORE UPDATE ON users`. Client JWTs (`authenticated` / `anon`) cannot change phone/PII, counters, opt-out, or `deleted_at`. Profile fields (`display_name`, avatar, notification prefs) remain writable via `users_update_own` + `getSupabaseForUser`.
- `reject_client_row_mutation` — `BEFORE INSERT OR UPDATE OR DELETE` on financial and vault tables (`participants`, `events`, receipt items/assignments/discounts, handles, settlement/notification logs, `guest_pii`, `user_notifications`, analytics, OTP, nudge links, opt-outs, AI audit, funnel). Service-role and SECURITY DEFINER RPCs pass because `auth.role()` is not `authenticated`/`anon`.

`device_sessions` is intentionally excluded so `PATCH /users/me` can upsert push tokens with the user JWT.

### 4.5 `trg_events_created_count`

Increments `users.total_events_created` whenever a new event is inserted. References `payer_id` (the correct column name on `events`).

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Trigger function: increment total_events_created on the payer when a new
-- event row is inserted. Uses payer_id — not creator_id (that field does not exist).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION increment_events_created()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE users
  SET total_events_created = total_events_created + 1
  WHERE id = NEW.payer_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_events_created_count
  AFTER INSERT ON events
  FOR EACH ROW
  EXECUTE FUNCTION increment_events_created();
```

### 4.6 `trg_events_joined_count`

Increments `users.total_events_joined` when a participant row is inserted with a non-null `user_id`. Does not count the payer themselves.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Trigger function: increment total_events_joined on a registered user when
-- they are added as a participant. Only fires for app users (user_id NOT NULL).
-- Does not fire for the payer (they created the event, they did not join it).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION increment_events_joined()
RETURNS TRIGGER AS $$
BEGIN
  -- Only count registered app users (not name-only or guest participants)
  IF NEW.user_id IS NOT NULL AND NEW.user_id != (
    SELECT payer_id FROM events WHERE id = NEW.event_id
  ) THEN
    UPDATE users
    SET total_events_joined = total_events_joined + 1
    WHERE id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_events_joined_count
  AFTER INSERT ON participants
  FOR EACH ROW
  EXECUTE FUNCTION increment_events_joined();
```

### 4.7 `trg_set_guest_pii_purge_date`

Sets `guest_pii.purge_after` when an event transitions to `'settled'`. The purge date cannot be known at join time (settlement date is unknown), so it is set reactively by this trigger.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Trigger function: set purge_after on guest_pii rows when the linked event
-- transitions to 'settled'. purge_after = NOW() + 30 days.
-- This satisfies GDPR data minimisation: PII is retained only as long as needed.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_guest_pii_purge_date()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'settled' AND OLD.status != 'settled' THEN
    UPDATE guest_pii
    SET purge_after = NOW() + INTERVAL '30 days'
    WHERE id IN (
      SELECT guest_pii_token FROM participants 
      WHERE event_id = NEW.id AND guest_pii_token IS NOT NULL
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_set_guest_pii_purge_date
  AFTER UPDATE ON events
  FOR EACH ROW
  WHEN (NEW.status = 'settled' AND OLD.status IS DISTINCT FROM 'settled')
  EXECUTE FUNCTION set_guest_pii_purge_date();
```

---

## 5. All Indexes

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- users
-- ─────────────────────────────────────────────────────────────────────────────
-- Primary lookup path: find a user by their phone hash (login, dedup check)
CREATE INDEX idx_users_phone_hash       ON users(phone_hash);
-- Support analytics queries on acquisition source
CREATE INDEX idx_users_acquisition      ON users(acquisition_source);
-- Support retention queries and last-active dashboards
CREATE INDEX idx_users_last_active      ON users(last_active_at);
-- acquisition_event_id index (sparse — most users have no acquisition event)
CREATE INDEX IF NOT EXISTS idx_users_acquisition_event ON users(acquisition_event_id) WHERE acquisition_event_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- user_payment_handles
-- ─────────────────────────────────────────────────────────────────────────────
-- A3 fetches active handles for a user at message composition time
CREATE INDEX idx_payment_handles_user   ON user_payment_handles(user_id)
  WHERE is_active = TRUE;

-- ─────────────────────────────────────────────────────────────────────────────
-- events
-- ─────────────────────────────────────────────────────────────────────────────
-- "My events" — list all events created by this payer (most common query)
CREATE INDEX idx_events_payer           ON events(payer_id);
-- Filter events by lifecycle status (e.g. show only 'open' or 'sent' events)
CREATE INDEX idx_events_status          ON events(status);
-- Time-series queries for analytics and retention metrics
CREATE INDEX idx_events_created_at      ON events(created_at);
-- In-group expenses (E14) — Events tab queries MUST add AND group_id IS NULL
CREATE INDEX idx_events_group_id ON events(group_id) WHERE group_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- groups / group_members / group_join_tokens (E14-S01)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE INDEX idx_groups_payer_id ON groups(payer_id);
CREATE INDEX idx_groups_status ON groups(status);
CREATE INDEX idx_group_join_tokens_group ON group_join_tokens(group_id);
CREATE INDEX idx_group_join_tokens_token ON group_join_tokens(token) WHERE is_active = TRUE;
CREATE INDEX idx_group_members_group ON group_members(group_id);
CREATE INDEX idx_group_members_status ON group_members(payment_status);

-- ─────────────────────────────────────────────────────────────────────────────
-- event_join_tokens
-- ─────────────────────────────────────────────────────────────────────────────
-- QR scan lookup path: resolve an incoming token to an event instantly
CREATE INDEX idx_join_tokens_token      ON event_join_tokens(token)
  WHERE is_active = TRUE;
-- Look up all tokens for an event (payer revokes on lock; regenerate flow)
CREATE INDEX idx_join_tokens_event      ON event_join_tokens(event_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- participants
-- ─────────────────────────────────────────────────────────────────────────────
-- Load member list for an event (most frequent participant query)
CREATE INDEX idx_participants_event     ON participants(event_id);
-- "Events I'm in" — a registered user's participation history for "I owe" dashboard
CREATE INDEX idx_participants_user      ON participants(user_id);
-- Filter participants by payment status (e.g. show all pending for nudge flow)
CREATE INDEX idx_participants_status    ON participants(payment_status);
-- Look up guest_pii by token (A3 message composition; purge job)
CREATE INDEX idx_participants_guest_pii ON participants(guest_pii_token);
-- Prevent duplicate guest entries: UNIQUE on guest_pii_token per event (NULL != NULL in SQL,
-- so the standard UNIQUE (event_id, user_id) does not protect against duplicate guest rows)
CREATE UNIQUE INDEX idx_participants_guest_unique
  ON participants (event_id, guest_pii_token)
  WHERE guest_pii_token IS NOT NULL;
-- Lookup participant by SMS breakdown link token (GET /split/:token)
CREATE UNIQUE INDEX idx_participants_breakdown_token
  ON participants (breakdown_token)
  WHERE breakdown_token IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- receipt_items
-- ─────────────────────────────────────────────────────────────────────────────
-- Load all line items for an event (A2 input; payer review screen)
CREATE INDEX idx_receipt_items_event    ON receipt_items(event_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- item_assignments
-- ─────────────────────────────────────────────────────────────────────────────
-- Which participants are assigned to an item (A2 share calculation)
CREATE INDEX idx_item_assignments_item  ON item_assignments(item_id);
-- Which items are assigned to a participant (per-person breakdown display)
CREATE INDEX idx_item_assignments_part  ON item_assignments(participant_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- settlement_log
-- ─────────────────────────────────────────────────────────────────────────────
-- Full history for a participant (dispute resolution; participant view)
CREATE INDEX idx_settlement_log_part    ON settlement_log(participant_id);
-- Full history for an event (payer audit view; "all settled" check)
CREATE INDEX idx_settlement_log_event   ON settlement_log(event_id);
-- Time-series queries for settlement speed analytics
CREATE INDEX idx_settlement_log_created ON settlement_log(created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- notification_log
-- ─────────────────────────────────────────────────────────────────────────────
CREATE INDEX idx_notif_log_user         ON notification_log(user_id);
CREATE INDEX idx_notif_log_event        ON notification_log(event_id);
CREATE INDEX idx_notif_log_sent         ON notification_log(sent_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- funnel_checkpoints
-- ─────────────────────────────────────────────────────────────────────────────
-- Indexes are defined inline in the table creation block above (Section 3.11)

-- ─────────────────────────────────────────────────────────────────────────────
-- device_sessions
-- ─────────────────────────────────────────────────────────────────────────────
-- Indexes are defined inline in the table creation block above (Section 3.12)

-- ─────────────────────────────────────────────────────────────────────────────
-- sms_opt_outs
-- ─────────────────────────────────────────────────────────────────────────────
-- Pre-send opt-out check: hash the phone, look up here — must be instant
CREATE INDEX idx_opt_outs_phone_hash    ON sms_opt_outs(phone_hash);

-- ─────────────────────────────────────────────────────────────────────────────
-- ai_audit_log
-- ─────────────────────────────────────────────────────────────────────────────
-- Look up all AI calls for an event (idempotency check; cost audit)
CREATE INDEX idx_ai_audit_event         ON ai_audit_log(event_id);
-- Filter by agent + event for idempotency guard (did A1 already run for this event?)
CREATE INDEX idx_ai_audit_agent_event   ON ai_audit_log(agent, event_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- analytics_events
-- ─────────────────────────────────────────────────────────────────────────────
-- These indexes are created on the parent table; Postgres replicates them to partitions.
-- created_at is the partition key — all range scans use it.
CREATE INDEX idx_ae_user_time           ON analytics_events(user_id, created_at);
CREATE INDEX idx_ae_event_name_time     ON analytics_events(event_name, created_at);
CREATE INDEX idx_ae_session             ON analytics_events(session_id);
-- GIN index on properties JSONB for ad-hoc property filtering
CREATE INDEX idx_ae_properties          ON analytics_events USING GIN(properties);
```

---

## 6. Row Level Security Policies

Every table has RLS enabled. The mobile client uses the Supabase anon key — it can only see what these policies permit. The Node.js backend uses the service role key — it bypasses RLS for writes that span multiple users (e.g. inserting a guest participant on behalf of a payer).

### 6.1 Enable RLS Statements

```sql
ALTER TABLE users                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_payment_handles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE events                ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_join_tokens     ENABLE ROW LEVEL SECURITY;
ALTER TABLE participants          ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipt_items         ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_assignments      ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlement_log        ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_log      ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_opt_outs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_audit_log          ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_events      ENABLE ROW LEVEL SECURITY;
-- guest_pii RLS is defined in Section 3.1 above
-- funnel_checkpoints RLS is defined in Section 3.11 above
-- device_sessions RLS is defined in Section 3.12 above
```

### 6.2 `users` Policies

```sql
-- Correction 1 (applied): users use auth.uid() = id, not creator_id

-- A user can read their own profile row
CREATE POLICY "users_select_own" ON users
  FOR SELECT
  USING (auth.uid() = id);

-- Correction 2: INSERT policy — required so that Supabase Auth can create
-- the users row after OTP verification. Without this, the INSERT from
-- the auth callback fails with an RLS violation.
CREATE POLICY "users_insert_own" ON users
  FOR INSERT
  WITH CHECK (auth.uid() = id);

-- A user can update their own profile (display_name, avatar, notification prefs).
-- Identity / PII columns are blocked by trg_users_protect_sensitive_columns
-- even though this policy is row-scoped only.
CREATE POLICY "users_update_own" ON users
  FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- Soft deletes are performed by the backend service role — no client DELETE policy

-- Backend registration (E03-S02b): service role must write public.users before the user has a JWT.
-- users_insert_own requires auth.uid() = id — NULL for server-side registration writes.
CREATE POLICY "users_service_role_all" ON users
  AS PERMISSIVE
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
```

**Registration RPC (E03-S02b):** `upsert_user_profile_on_auth` — SECURITY DEFINER function called by the backend during OTP verify for new users. Defined in `supabase/migrations/20260608000000_users_auth_registration.sql`. Grants `service_role` EXECUTE only; revokes PUBLIC.

### 6.3 `user_payment_handles` Policies

```sql
-- Clients may read their own ciphertext rows (never plaintext).
-- INSERT/UPDATE/DELETE go through the backend service role only
-- (encryptHandle / decryptHandle in profile.service.ts).
CREATE POLICY "handles_select_own" ON user_payment_handles
  FOR SELECT
  USING (user_id = auth.uid());
```

### 6.4 `events` Policies

```sql
-- Correction 1 (applied): events use payer_id — not creator_id

-- Payer can see their own events
CREATE POLICY "events_select_payer" ON events
  FOR SELECT
  USING (payer_id = auth.uid());

-- Participants can see events they belong to ("I owe" dashboard)
CREATE POLICY "events_select_participant" ON events
  FOR SELECT
  USING (
    id IN (
      SELECT event_id FROM participants WHERE user_id = auth.uid()
    )
  );

-- INSERT/UPDATE/DELETE: no client policies. Event lifecycle writes
-- (create, lock, totals, ai_stage, soft delete) use the backend service role.
-- trg_events_service_role_writes rejects authenticated/anon mutations if a
-- write policy is ever re-added.
```

### 6.5 `event_join_tokens` Policies

```sql
-- Correction 1 (applied): use payer_id on events join

-- Payer can read tokens for their own events (to display QR code, check active status)
CREATE POLICY "tokens_select_payer" ON event_join_tokens
  FOR SELECT
  USING (
    event_id IN (SELECT id FROM events WHERE payer_id = auth.uid())
  );

-- Token creation and revocation are done by the backend service role only
-- (they happen during event creation and group lock, both server-side operations)
```

### 6.6 `participants` Policies

```sql
-- Correction 1 (applied): use payer_id — NOT creator_id — for all participant policies

-- Payer can see all participants in their events
CREATE POLICY "participants_select_payer" ON participants
  FOR SELECT
  USING (
    event_id IN (SELECT id FROM events WHERE payer_id = auth.uid())
  );

-- A registered participant can see their own row ("I owe" detail view)
CREATE POLICY "participants_select_self" ON participants
  FOR SELECT
  USING (user_id = auth.uid());

-- INSERT/UPDATE/DELETE: no client policies. Settlement, amounts, SMS state,
-- and display_name sync use the backend service role (ADR PA-11).
-- Previous policies participants_update_self_safe / participants_update_payer
-- allowed any column change (including amount_owed and payment_status) via
-- PostgREST — removed in 20260925120000_lock_client_writes_to_service_role.sql.
-- trg_participants_service_role_writes rejects authenticated/anon mutations.
```

### 6.7 `receipt_items` Policies

```sql
-- Payer and participants can read receipt items. Writes are service role only
-- (A1 confirm, item review, expenses reset).
CREATE POLICY "receipt_items_select_payer" ON receipt_items
  FOR SELECT
  USING (
    event_id IN (SELECT id FROM events WHERE payer_id = auth.uid())
  );

CREATE POLICY "receipt_items_select_participant" ON receipt_items
  FOR SELECT
  USING (
    event_id IN (
      SELECT event_id FROM participants WHERE user_id = auth.uid()
    )
  );
```

### 6.8 `item_assignments` Policies

```sql
-- Payer can read all assignments for their events
CREATE POLICY "item_assignments_select_payer" ON item_assignments
  FOR SELECT
  USING (
    item_id IN (
      SELECT ri.id FROM receipt_items ri
      JOIN events e ON e.id = ri.event_id
      WHERE e.payer_id = auth.uid()
    )
  );

-- Assignment writes (drag-and-drop, NLP, even split) use the backend service role.

-- Participants can read their own assignments
CREATE POLICY "item_assignments_select_self" ON item_assignments
  FOR SELECT
  USING (
    participant_id IN (
      SELECT id FROM participants WHERE user_id = auth.uid()
    )
  );
```

### 6.9 `settlement_log` Policies

```sql
-- Payer can read full settlement history for their events
CREATE POLICY "settlement_log_select_payer" ON settlement_log
  FOR SELECT
  USING (
    event_id IN (SELECT id FROM events WHERE payer_id = auth.uid())
  );

-- A participant can read the settlement log for their own participant row
CREATE POLICY "settlement_log_select_self" ON settlement_log
  FOR SELECT
  USING (
    participant_id IN (
      SELECT id FROM participants WHERE user_id = auth.uid()
    )
  );

-- All inserts to settlement_log go through the backend service role
-- (ensures actor_id is validated server-side before logging)
```

### 6.10 `notification_log` Policies

```sql
-- Users can read their own notification history
CREATE POLICY "notif_log_select_own" ON notification_log
  FOR SELECT
  USING (user_id = auth.uid());

-- All inserts are performed by the backend service role (Twilio callbacks, push sends)
```

### 6.11 `sms_opt_outs` Policies

```sql
-- sms_opt_outs contains phone hashes — no client needs to read this.
-- All reads and writes go through the backend service role.
-- No client-facing RLS policies are defined (table is effectively sealed to clients).
```

### 6.12 `ai_audit_log` Policies

```sql
-- ai_audit_log is write-only for the backend service role.
-- No client-facing read policies — this data is for internal auditing only.
```

### 6.13 `analytics_events` Policies

```sql
-- Analytics writes go through the backend service role only.
-- No client INSERT/SELECT policies (removed analytics_insert_authenticated).
```

---

## 7. Payment State Machine

### States

| State | Meaning |
|-------|---------|
| `pending` | Message sent; participant has not acted |
| `self_reported` | Participant tapped "I paid" (legacy — app self-report now sets `confirmed` directly while still recording `self_reported_at` / `self_reported_method`) |
| `payer_marked` | Payer marked this participant paid (cash or in-person confirmation) |
| `confirmed` | Payment accepted — via app self-report, payer mark-paid, payer confirm (legacy `self_reported`), or net offset |
| `disputed` | Payer disputed a confirmed/self-reported payment; participant may self-report again |
| `opted_out` | Participant replied STOP; no further messages will be sent |
| `settled` | All confirmed; event fully settled |

### Valid Transitions

| From | To | Trigger Event | Actor |
|------|-----|---------------|-------|
| `pending` | `confirmed` | App participant self-reports **or** payer directly marks paid | Participant / Payer |
| `pending` | `self_reported` | Legacy self-report path (retained in state machine) | Participant |
| `pending` | `payer_marked` | Payer taps "Mark as paid" (cash) | Payer |
| `pending` | `opted_out` | Twilio STOP webhook fires | System |
| `disputed` | `confirmed` | Participant self-reports again after dispute | Participant |
| `self_reported` | `confirmed` | Payer taps "Confirm payment" (legacy) | Payer |
| `self_reported` | `disputed` | Payer taps "Dispute" | Payer |
| `confirmed` | `disputed` | Payer disputes a confirmed payment | Payer |
| `payer_marked` | `confirmed` | Automatic — system confirms immediately on payer_marked | System |
| `confirmed` (all) | `settled` | System checks: when ALL participants reach `confirmed`, each transitions to `settled` and event.status → `'settled'` | System |

**Outstanding balances** (Home hero, counterparties, member detail `outstanding[]`) count only `pending` and `disputed` — not `self_reported` or `confirmed`.

App self-report (`POST .../self-report`) transitions `pending` or `disputed` → `confirmed` in one step. Payer dispute transitions `confirmed` or `self_reported` → `disputed` (does **not** reset to `pending`).

The `opted_out` state is terminal. A participant in `opted_out` cannot be nudged, cannot self-report, and the payer must manually mark them as settled or write off their share.

### SQL Implementation via CHECK Constraints

The valid `action` values in `settlement_log` mirror the valid transitions:

```sql
-- Already defined in Section 3.9 above.
-- The CHECK constraint is:
CHECK (action IN (
  'self_reported',
  'confirmed',
  'disputed',
  'settled',
  'cancelled',
  'nudged',
  'opted_out'
))
```

State transition enforcement in the application layer:

```typescript
// backend/src/modules/settlement/settlement.state-machine.ts

type PaymentStatus =
  | 'pending'
  | 'self_reported'
  | 'payer_marked'
  | 'confirmed'
  | 'disputed'
  | 'opted_out'
  | 'settled';

const VALID_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  pending:        ['self_reported', 'confirmed', 'payer_marked', 'opted_out'],
  self_reported:  ['confirmed', 'disputed'],
  payer_marked:   ['confirmed'],
  confirmed:      ['settled'],
  disputed:       ['pending'],   // PRD §10: DISPUTED resets to PENDING — participant must re-pay from scratch
  opted_out:      [],   // terminal
  settled:        [],   // terminal
};

export function assertTransitionAllowed(
  from: PaymentStatus,
  to: PaymentStatus
): void {
  if (!VALID_TRANSITIONS[from].includes(to)) {
    throw new Error(
      `Invalid settlement transition: ${from} → ${to}`
    );
  }
}
```

The Settlement Service calls `assertTransitionAllowed()` before every DB update to `participants.payment_status`, then writes a corresponding `settlement_log` row in the same transaction.

---

## 8. Analytics Partitioning

### Base Table and Initial Partitions

```sql
-- The base table is defined in Section 3.15 above (PARTITION BY RANGE (created_at)).
-- The following partitions must be created as part of the initial migration.
-- This migration runs in June 2026, so we create: June, July, August, September.
-- Correction 6: current month + next 3 months created at migration time.

CREATE TABLE analytics_events_2026_06 PARTITION OF analytics_events
  FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');

CREATE TABLE analytics_events_2026_07 PARTITION OF analytics_events
  FOR VALUES FROM ('2026-07-01') TO ('2026-08-01');

CREATE TABLE analytics_events_2026_08 PARTITION OF analytics_events
  FOR VALUES FROM ('2026-08-01') TO ('2026-09-01');

CREATE TABLE analytics_events_2026_09 PARTITION OF analytics_events
  FOR VALUES FROM ('2026-09-01') TO ('2026-10-01');
```

### pg_cron Automation (Supabase Pro)

On Supabase Pro, pg_cron is available. This job runs on the 25th of each month at midnight UTC and creates the partition for the following month, ensuring the partition always exists before data arrives.

```sql
-- Step 1: Enable the pg_cron extension (run once in Supabase SQL editor)
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Step 2: Schedule the monthly partition creation job
-- Runs on the 25th of every month at 00:00 UTC
-- Creates the partition for the month AFTER next (so on June 25, it creates August)
-- NOTE: We create the month after next (not just next month) to provide a
-- safety buffer — the 25th leaves only ~6 days before month end.
SELECT cron.schedule(
  'create-analytics-partition',   -- job name (unique identifier)
  '0 0 25 * *',                   -- cron expression: midnight UTC on the 25th
  $$
    DO $$
    DECLARE
      next_month      DATE := date_trunc('month', NOW() + INTERVAL '1 month');
      partition_name  TEXT := 'analytics_events_' || to_char(next_month, 'YYYY_MM');
      start_date      TEXT := to_char(next_month, 'YYYY-MM-DD');
      end_date        TEXT := to_char(next_month + INTERVAL '1 month', 'YYYY-MM-DD');
    BEGIN
      EXECUTE format(
        'CREATE TABLE IF NOT EXISTS %I PARTITION OF analytics_events
         FOR VALUES FROM (%L) TO (%L)',
        partition_name,
        start_date,
        end_date
      );
      RAISE NOTICE 'Partition created: %', partition_name;
    END;
    $$
  $$
);
```

### Workaround for Supabase Free Tier (Staging)

`pg_cron` requires Supabase Pro. On the free-tier staging project, use a QStash cron job instead:

```
URL:  https://[staging-railway-url]/api/v1/jobs/create-analytics-partition
Cron: 0 0 25 * *   (set in Upstash QStash dashboard)
```

Before using QStash-triggered partition creation, define the `create_analytics_partition` function in your initial migration:

```sql
-- Create this function in your initial migration
CREATE OR REPLACE FUNCTION create_analytics_partition(
  partition_name TEXT,
  start_date DATE,
  end_date DATE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF analytics_events FOR VALUES FROM (%L) TO (%L)',
    partition_name, start_date, end_date
  );
END;
$$;
-- Grant execute to service role only
REVOKE ALL ON FUNCTION create_analytics_partition FROM PUBLIC;
```

The backend endpoint that handles QStash-triggered partition creation:

```typescript
// backend/src/modules/jobs/partition.controller.ts
export async function handlePartitionCreation(
  req: Request,
  res: Response
): Promise<void> {
  // Verify QStash signature first (see qstash.receiver.ts)
  const nextMonth = new Date();
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  const year = nextMonth.getFullYear();
  const month = String(nextMonth.getMonth() + 1).padStart(2, '0');
  const startDate = new Date(year, nextMonth.getMonth(), 1);
  const endDate = new Date(year, nextMonth.getMonth() + 1, 1);

  await supabaseAdmin.rpc('create_analytics_partition', {
    partition_name: `analytics_events_${year}_${month}`,
    start_date: startDate.toISOString().split('T')[0],
    end_date: endDate.toISOString().split('T')[0],
  });

  res.json({ created: `analytics_events_${year}_${month}` });
}
```

---

## 9. Migration Strategy

All schema changes are versioned migration files under `supabase/migrations/` at the repo root. Migrations are tracked by the Supabase CLI using timestamp-prefixed filenames. Never modify the production schema by hand.

**Note:** `supabase/migrations/` lives at repo root, not inside `backend/`. Supabase CLI expects it at root. All migration commands run from the repo root.

### Migration registry

**Authoritative inventory:** `supabase/MIGRATIONS.md` — all 17 migrations with story refs, feature dependencies, staging/production checklist, and rollback notes.

**CI enforcement:** `backend/src/__tests__/unit/migrations/migration-manifest.test.ts` — fails if a new `.sql` file is added without updating the manifest.

**Post-push verification:** run `supabase/scripts/verify-deployment-schema.sql` in the Supabase SQL Editor after every `supabase db push` on staging or production.

### Migration File Structure

```
supabase/
  MIGRATIONS.md                              ← registry (update when adding migrations)
  migrations/
    20260601000000_initial_schema.sql
    20260608000000_users_auth_registration.sql
    … (15 more — see MIGRATIONS.md for full ordered list)
    20260615000000_reset_event_expenses_function.sql
  scripts/
    verify-deployment-schema.sql             ← post-push schema audit
  config.toml
```

Each migration file must begin with:

```sql
-- DESCRIPTION: [what this migration does]
-- ROLLBACK:    [the SQL to undo it]
-- TESTED IN STAGING: [date before running in production]
```

### Development Environment

```bash
# Install Supabase CLI (one-time)
npm install -g supabase

# Link to your dev project (one-time per environment)
supabase link --project-ref [dev-project-ref]

# Apply all pending migrations to the local/dev Supabase project
supabase db push

# Create a new migration file with auto-generated timestamp
supabase migration new [description]
```

The dev project (`letssplyt-dev`) uses the Supabase free tier. Migrations are applied and tested here first before being promoted.

### Staging Environment

Staging migrations run automatically on merge to the `develop` branch via GitHub Actions (`.github/workflows/staging.yml`):

```bash
# In the staging CI/CD step:
supabase db push --db-url "$STAGING_DATABASE_URL"
```

The `STAGING_DATABASE_URL` secret is set in the GitHub `staging` environment and points to the `letssplyt-staging` Supabase project. Staging uses either free or Pro tier — pg_cron workaround applies if free.

### Production Environment

Production deploys are manually triggered and require reviewer approval (GitHub `production` environment protection rule). The deployment checklist:

```bash
# Step 1: Take a Supabase backup before any migration
# In Supabase Dashboard → Database → Backups → Create backup now
# OR via API:
curl -X POST "https://api.supabase.com/v1/projects/[prod-ref]/database/backups" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"

# Step 2: Apply the migration to production
supabase db push --db-url "$PRODUCTION_DATABASE_URL"

# Step 3: Verify by running the test suite against production (read-only assertions)
npm run test:smoke --env=production

# Step 4: Deploy the backend (Railway)
npx @railway/cli@latest up --service letssplyt-production
```

The `PRODUCTION_DATABASE_URL` is a Railway environment secret — never in code or git.

---

## 10. Environment Considerations

| Factor | Development | Staging | Production |
|--------|-------------|---------|------------|
| Supabase project | `letssplyt-dev` | `letssplyt-staging` | `letssplyt-production` |
| Supabase tier | Free | Free (or Pro for pg_cron) | **Pro** (required) |
| Supabase URL | `https://[dev-ref].supabase.co` | `https://[stg-ref].supabase.co` | `https://[prd-ref].supabase.co` |
| DB connection limit | 60 (free tier) | 60–200 | **200** (Pro) |
| Realtime connections | 200 (free tier) | 200–500 | **500** (Pro) |
| pg_cron availability | No | No (free) / Yes (Pro) | **Yes** (Pro required) |
| pg_cron workaround | QStash cron job | QStash cron job | Not needed — use pg_cron |
| AI provider | Google Gemini 2.5 Flash | Google Gemini 2.5 Flash | Anthropic Claude Haiku 4.5 |
| SMS (Telnyx) | Dev on-net / OTP bypass | Live Telnyx — real SMS to US test numbers (confirmed 2026-09-26) | Same Telnyx sender as staging. 10DLC only if the number is a local long-code |
| Encryption keys | `.env.development` (local only) | Railway staging environment secrets | Railway production environment secrets |
| Seed data strategy | `seed.sql` with 3 test users, 2 events, all payment states represented | Seeded from `seed.sql` on first deploy; subsequent deploys use real test data | No seed data — production starts empty |
| Backup frequency | Manual (developer responsibility) | Manual before each migration | Daily automated (Supabase Pro, included) |
| RLS enforcement | Enabled (same as production) | Enabled | Enabled |
| Daily PII purge job | Manual / skipped in dev | QStash cron at 02:00 UTC | QStash cron at 02:00 UTC |

### Connection Pool Note

The Supabase free tier enforces a hard limit of 60 concurrent DB connections. On the Pro tier this increases to 200. The Node.js backend must use Supabase's connection pooler (PgBouncer, included) rather than direct connections. Set the connection string to the pooler URL (port 6543), not the direct DB URL (port 5432), in production to avoid exhausting the connection pool under load.

```
# Use pooler URL in backend production config:
DATABASE_URL=postgres://[user]:[password]@[prd-ref].pooler.supabase.com:6543/postgres
```

### Realtime Note

Supabase Realtime is enabled on `participants` (event join + settlement), `groups` (group status), and `group_members` (group roster + settlement). It is explicitly NOT enabled on `analytics_events`, `settlement_log`, or `notification_log` — these are write-heavy tables and streaming their changes would waste Realtime quota and bandwidth.

```sql
ALTER PUBLICATION supabase_realtime ADD TABLE participants;
ALTER PUBLICATION supabase_realtime ADD TABLE groups;
ALTER PUBLICATION supabase_realtime ADD TABLE group_members;
```

---

## 11. Development Seed Data

**File location:** `supabase/seed.sql` (repo root — same directory as `supabase/migrations/`)

**Run command:** `supabase db reset --db-url $SUPABASE_URL` (resets local DB and applies all migrations + seed)

The seed file creates a deterministic, repeatable development dataset with all payment states represented. It uses Twilio magic numbers for test SMS delivery without sending real messages.

```sql
-- ─────────────────────────────────────────────────────────────────────────────
-- seed.sql
-- Development and staging seed data for LetsSplyt.
-- DO NOT run in production.
-- Uses Twilio magic test numbers: +15005550001, +15005550002, +15005550003
-- Phone hashes are HMAC-SHA256(phone_e164, 'dev-test-salt') — dev salt only.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Test Users ────────────────────────────────────────────────────────────────
-- User 1: Alex (payer in completed event; payer in active event)
INSERT INTO users (
  id, phone_hash, phone_encrypted, name_encrypted, display_name,
  acquisition_source, total_events_created, total_events_joined,
  created_at, updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000001',
  'dev_hash_15005550001',                    -- HMAC-SHA256('+15005550001', 'dev-test-salt')
  'dev_encrypted_phone_1',                   -- AES-256-GCM('+15005550001', DEV_PHONE_KEY)
  'dev_encrypted_name_alex',                 -- AES-256-GCM('Alex Rivera', DEV_PHONE_KEY)
  'Alex R.',
  'organic',
  2, 0,
  NOW() - INTERVAL '30 days', NOW() - INTERVAL '1 day'
);

-- User 2: Jordan (participant in completed event; participant in active event)
INSERT INTO users (
  id, phone_hash, phone_encrypted, name_encrypted, display_name,
  acquisition_source, total_events_created, total_events_joined,
  created_at, updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000002',
  'dev_hash_15005550002',
  'dev_encrypted_phone_2',
  'dev_encrypted_name_jordan',
  'Jordan K.',
  'qr_scan',
  0, 2,
  NOW() - INTERVAL '28 days', NOW() - INTERVAL '2 days'
);

-- User 3: Sam (participant in completed event; not in active event)
INSERT INTO users (
  id, phone_hash, phone_encrypted, name_encrypted, display_name,
  acquisition_source, total_events_created, total_events_joined,
  created_at, updated_at
) VALUES (
  '00000000-0000-0000-0000-000000000003',
  'dev_hash_15005550003',
  'dev_encrypted_phone_3',
  'dev_encrypted_name_sam',
  'Sam T.',
  'sms_invite',
  0, 1,
  NOW() - INTERVAL '25 days', NOW() - INTERVAL '3 days'
);

-- ── Payment Handles ────────────────────────────────────────────────────────────
INSERT INTO user_payment_handles (id, user_id, provider, handle_encrypted, display_order, is_active)
VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'venmo',   'dev_encrypted_handle_venmo_alex',   0, TRUE),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'cashapp', 'dev_encrypted_handle_cashapp_alex', 1, TRUE),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', 'venmo',   'dev_encrypted_handle_venmo_jordan', 0, TRUE);

-- ── Event 1: Completed Event (all payment states represented) ─────────────────
INSERT INTO events (
  id, payer_id, title, event_date, total_amount, currency, status,
  split_mode, participant_count_at_lock, ai_stage,
  locked_at, messages_sent_at, fully_settled_at,
  created_at, updated_at
) VALUES (
  '20000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000001',
  'Team Dinner — Osteria Morini',
  CURRENT_DATE - INTERVAL '14 days',
  120.00, 'USD', 'settled',
  'even', 4, 'complete',
  NOW() - INTERVAL '14 days' + INTERVAL '2 hours',
  NOW() - INTERVAL '14 days' + INTERVAL '3 hours',
  NOW() - INTERVAL '7 days',
  NOW() - INTERVAL '14 days', NOW() - INTERVAL '7 days'
);

-- Participants for Event 1 — all four payment states
INSERT INTO participants (
  id, event_id, user_id, display_name, join_method, amount_owed,
  payment_status, confirmed_at, self_reported_at, opted_out,
  created_at, updated_at
) VALUES
  -- Alex (payer — self, confirmed)
  ('30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000001',
   'Alex R.', 'qr_app', 30.00, 'confirmed',
   NOW() - INTERVAL '10 days', NULL, FALSE,
   NOW() - INTERVAL '14 days', NOW() - INTERVAL '10 days'),
  -- Jordan (confirmed — paid via Venmo, self-reported then confirmed)
  ('30000000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000002',
   'Jordan K.', 'qr_app', 30.00, 'confirmed',
   NOW() - INTERVAL '12 days', NOW() - INTERVAL '13 days', FALSE,
   NOW() - INTERVAL '14 days', NOW() - INTERVAL '12 days'),
  -- Sam (self_reported — payer has not confirmed yet)
  ('30000000-0000-0000-0000-000000000003',
   '20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000003',
   'Sam T.', 'manual_phone', 30.00, 'self_reported',
   NULL, NOW() - INTERVAL '11 days', FALSE,
   NOW() - INTERVAL '14 days', NOW() - INTERVAL '11 days'),
  -- Casey (guest — opted out via STOP reply)
  ('30000000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000001',
   NULL,
   'Casey M.', 'manual_name_only', 30.00, 'opted_out',
   NULL, NULL, TRUE,
   NOW() - INTERVAL '14 days', NOW() - INTERVAL '13 days');

-- ── Event 2: Active Event (joining phase, 2 participants so far) ──────────────
INSERT INTO events (
  id, payer_id, title, event_date, total_amount, currency, status,
  split_mode, ai_stage,
  created_at, updated_at
) VALUES (
  '20000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000001',
  'Birthday Brunch',
  CURRENT_DATE + INTERVAL '3 days',
  NULL, 'USD', 'open',
  NULL, 'none',
  NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour'
);

INSERT INTO participants (
  id, event_id, user_id, display_name, join_method, amount_owed,
  payment_status, created_at, updated_at
) VALUES
  ('30000000-0000-0000-0000-000000000005',
   '20000000-0000-0000-0000-000000000002',
   '00000000-0000-0000-0000-000000000001',
   'Alex R.', 'qr_app', NULL, 'pending',
   NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour'),
  ('30000000-0000-0000-0000-000000000006',
   '20000000-0000-0000-0000-000000000002',
   '00000000-0000-0000-0000-000000000002',
   'Jordan K.', 'qr_app', NULL, 'pending',
   NOW() - INTERVAL '45 minutes', NOW() - INTERVAL '45 minutes');

-- ── Event join token for Event 2 ──────────────────────────────────────────────
INSERT INTO event_join_tokens (id, event_id, token, expires_at, is_active, scan_count, created_at)
VALUES (
  '40000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002',
  'dev-seed-token-birthday-brunch-2026',
  NOW() + INTERVAL '23 hours',
  TRUE, 2,
  NOW() - INTERVAL '1 hour'
);
```

---

## 12. Realtime Subscriptions

### Channel Naming Convention

```
event-members:{eventId}      — participant join/update during joining phase
                               (participants table, filter event_id=eq.{eventId})
event-settlement:{eventId}   — payment status updates during settlement phase
                               (participants table, filter event_id=eq.{eventId}, payload includes payment_status changes)
group-members:{groupId}      — group roster (group_members, filter group_id=eq.{groupId})
group-status:{groupId}       — group row (groups table, filter id=eq.{groupId})
```

**Note:** Two separate channel subscriptions are used by the mobile app: one during the joining phase (Creator watching participants join) and one during settlement (Creator watching payment statuses). Both subscribe to the same `participants` table but the client can differentiate by the channel name. The colon (`:`) is used as the separator between the channel type prefix and the eventId.

### Mobile Client Subscriptions

```typescript
// ── Joining phase subscription ─────────────────────────────────────────────
// Subscribe while event.status === 'open' | 'locked'
const joinChannel = supabase
  .channel(`event-members:${eventId}`)
  .on('postgres_changes', {
    event: '*',
    schema: 'public',
    table: 'participants',
    filter: `event_id=eq.${eventId}`,
  }, (payload) => {
    // IMPORTANT: Re-fetch full participant list — do NOT use payload.new directly.
    // Realtime payloads bypass RLS and may expose data the client should not see.
    refetchParticipants();
  })
  .subscribe();

// ── Settlement phase subscription ──────────────────────────────────────────
// Subscribe while event.status === 'sent' | 'settling'
const settlementChannel = supabase
  .channel(`event-settlement:${eventId}`)
  .on('postgres_changes', {
    event: 'UPDATE',
    schema: 'public',
    table: 'participants',
    filter: `event_id=eq.${eventId}`,
  }, (payload) => {
    // Re-fetch via API on change — never trust Realtime payload directly.
    refetchSettlement();
  })
  .subscribe();

// ── Cleanup ────────────────────────────────────────────────────────────────
// Always unsubscribe when the component unmounts or the event phase changes.
supabase.removeChannel(joinChannel);
supabase.removeChannel(settlementChannel);
```

### Security Note

**Always re-fetch via API on Realtime change — never use `payload.new` directly.** Supabase Realtime payloads are delivered before RLS filtering. Using the payload directly could expose data the authenticated user is not supposed to see. Re-fetching via the Supabase client (which applies RLS) is the safe pattern.

### Scaling Constraint

**Supabase free tier: 200 concurrent Realtime connections.**

At 10 active events × 10 participants each = 100 joining-phase connections + 100 settlement-phase connections = **200 connections** — the exact free-tier limit. This is a hard ceiling at the free tier.

| Tier | Realtime connections | Events supportable (10 participants each) |
|------|---------------------|------------------------------------------|
| Free | 200 | ~10 simultaneous active events |
| Pro | 500 | ~25 simultaneous active events |

**Action required before launch:** Upgrade to Supabase Pro before reaching 10 simultaneous active events in production. Monitor concurrent Realtime connections in the Supabase dashboard.

---

*End of Data Architecture.*

**Version:** 1.2 | **Updated:** September 2026 | **Changes:** Client write RLS on events/participants/receipts/handles/notifications removed — service role + `reject_client_row_mutation` / `enforce_users_protected_columns` (migration `20260925120000`). Prior 1.1 notes: Fixed circular FK (users.acquisition_event_id moved to ALTER TABLE post-creation), added funnel_checkpoints (Section 3.11), added device_sessions (Section 3.12), corrected DISPUTED transition to PENDING (PRD §10), added pending→confirmed direct cash path, replaced exec_sql RPC with defined create_analytics_partition PostgreSQL function, fixed guest_pii purge_after to NULL at creation with trigger-based settlement date, corrected analytics_events PRIMARY KEY to composite (id, created_at) for partitioned table, added Section 11 seed data spec, added Section 12 Realtime channel spec.
*This document supersedes the schema sketches in 01-PRD.md. When this document and any other conflict, this document wins.*
