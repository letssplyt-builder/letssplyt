# LetsSplyt — Groups (Trips)

**Status:** Accepted — E14-S01–S04 landed (schema, APIs, join, Groups tab); E14-S05 in-group events in progress  
**Date:** 2026-12-21  
**Decided by:** Pawan  
**Authoritative for:** Groups product rules, lifecycle, freeze/send, settlement grain, edge cases.  
**Schema landing:** E14-S01 copies the schema in §8 into `docs/04-Data-Architecture.md` (04 remains authoritative for SQL after that story).  
**Build:** Epic 14 in `docs/12-Build-Sequence.md`. Do not start until Pawan says to; do not skip remaining E12/E13 stories.

If anything in a build story conflicts with this document, **stop and ask Pawan**. Do not invent financial, PII, or settlement behaviour.

---

## 1. Problem

Standalone **Events** match one bill at one table: join → lock → split → SMS immediately → settle that event.

A **trip** is many bills (food, stay, car) with the same organiser and mostly the same people. Sending a payment SMS after every meal is noisy, hard to pay, and easy to lose track of. Organisers want to **record expenses quietly**, then **ask once** when the trip is done.

## 2. What we are building

**Groups** is an **independent entity** next to Events — not a mode of Events, not a Splitwise ledger, not a running tab.

| Surface | Role |
|---|---|
| **Events tab** | Unchanged. One-off dinners. Immediate SMS after split. |
| **Groups tab** | New. Trips. Many in-group expenses. **One** payment request when the organiser sends. |

The organiser (always the payer in v1) creates a group, adds people (QR + manual), then creates **in-group events**. Each in-group event uses **today’s split tools** (scan or manual, even / items / custom). **No message** is sent at the end of an in-group event.

When the trip is done they **Send**. Each person who owes gets **one SMS or in-app notification** and **one hosted link** showing every event they were on, itemized shares, and a **group total**. They pay **once** for the group.

App members who joined the group can **watch the detailed trip unfold in the app with no notifications** until Send. Guests with no app hear nothing until the SMS (same as today).

## 3. What we are not building (v1)

These were discussed and **explicitly deferred**. Do not implement them in Epic 14.

| Deferred | Why wait |
|---|---|
| **Multiple people adding expenses** to the same group | v1 is single organiser / single payer. Multi-contributor is a future plan. |
| **Different payers per expense** (Jordan paid hotel, Alex paid dinner) | Same. Who to pay and how to net is a later design. |
| **Moving a standalone event into a group** or a group event onto Events | Create in the right place from the start. |
| **Guest live web dashboard before Send** | Guests only get the SMS + hosted page after Send, same as today. |
| **Per-event dispute inside a group** | v1 dispute is **group-level** with free-text reason. |
| **Multi-currency groups** | App is USD-only today. Revisit when the app supports multiple currencies. |
| **Event-type-specific UX** (hotel vs food flows) | Category is an **optional label** only. Future: richer UX per type. |
| **24-hour join TTL on groups** | Group join stays open until Send (unlike events). |
| **Event-level lock inside a group** | Membership and expenses stay editable until group Send / freeze. |
| **Running ledger / Splitwise-style balances across groups** | Still **not a ledger**. Each group is a closed trip, like each event is a closed bill. Dashboard only **lists** unpaid events **and** groups per counterparty. |

## 4. Decision log (what we chose and why)

### D1 — Groups are independent; Events tab does not change

**Decision:** New **Groups** bottom tab. Events stay as they are.  
**Rationale:** One-off dinners must not get trip machinery. A trip must not look like N unrelated events on Events. Mixing them would break spatial memory (“I want Tahoe,” not “I want Thursday’s pizza buried in Events”).  
**Rejected:** Making every split a group (even one dinner). Too much ceremony for the core flow.

### D2 — One organiser, always the payer

**Decision:** Only the organiser adds members, locks/sends, and creates in-group events.  
**Rationale:** Matches today’s event model and keeps payment direction obvious (everyone pays the organiser).  
**Future:** Members adding expenses; possibly different payers. Not v1.

### D3 — Event roster is a subset of the group

**Decision:** An in-group event does **not** automatically include everyone. Organiser picks who is on that expense. New group members start on **no events**.  
**Rationale:** Someone who skipped a meal must not owe a share of it.  
**Remove:** Cannot remove a person from the group until they are off **every** in-group event. UI must list those events and require per-event removal so each split recalculates.  
**Add later / remove:** Organiser can add or remove existing group members on an in-group expense after create (`POST /groups/:id/events/:eventId/members` with the **desired** `member_ids` roster). Organiser cannot be removed. New participant `amount_owed` is null until the organiser re-runs the split. Removing someone from an expense that already has a total/shares nulls remaining `amount_owed` on that expense so the split is incomplete. Do not auto-call `splitCalculator`. Per-event remove does **not** delete `guest_pii`.

### D4 — No event-level lock; Send is the membership + expense freeze gate (until money moves)

**Decision:** Until **Send**, anything in the group is editable (people, events, splits). In-group events **skip** standalone lock-before-scan.  
**Rationale:** A trip lasts days. Forcing lock-before-receipt on each meal fights how people actually record expenses.  
**Send** means: trip is done, messages go out, join QR closes.  
**Unlock after Send** (if not frozen): edit again, **QR reopens**, hosted links already issued **update live**. Resend SMS is optional except for **new members** (required).

### D5 — Same per-event split, deferred message

**Decision:** Reuse A1/A2/`splitCalculator.ts` per in-group event. Do not invent a “split the whole trip” math pass.  
**Rationale:** Arithmetic stays in one place (`splitCalculator.ts`). Group total is the **sum of already-rounded per-event shares** in minor units — **no second rounding pass**.  
**Invariant:** For member M, `group_amount_owed(M) = sum(amount_owed(M) on each in-group event M is on)`. Sum of all members’ group amounts (including organiser) = sum of in-group event totals (± existing per-event ±1 minor unit, not a new group-level fudge).

### D6 — One payment, one settlement grain: the group

**Decision:** One amount, one I’ve-paid, one confirm, one nudge, one dispute for the **group**. In-group `participants.payment_status` is **not** used for collecting money.  
**Rationale:** “Pay me for the trip” is the job. Per-event Venmo would undo the point of deferring SMS.  
**Dashboard:** Member/Guest detail lists **standalone events and groups as separate rows**. Header total = events + groups. **Pay all / I’ve paid all** includes both.

### D7 — Notifications only at Send; app members see detail before that

**Decision:** App members see the **full detailed view** (events, items, everyone’s shares, running totals) as expenses are recorded. **No push/SMS** until Send. Guests: silence until SMS.  
**Rationale:** Trip-mates with the app should not be blind; guests without the app cannot be notified without the very SMS we are deferring.

### D8 — Join: one group QR, open until Send, no 24h TTL

**Decision:** `/join/g/{token}` (web) + Universal Link. Manual add too. Same guest OTP as today. Token stays valid until Send; **Unlock reopens QR**.  
**Rationale:** People trickle into a trip. Event-style 24h expiry would strand late joiners. Security: token is still unguessable; Send (or freeze) ends join.

### D9 — Optional event category

**Decision:** Optional field, not required. v1 list in §9. Future: type-specific UX.  
**Rationale:** Useful later (icons, filters, hotel-specific fields) without blocking v1.

### D10 — Hosted link is live; SMS text may go stale

**Decision:** After first Send, `GET /split/g/{token}` always renders **current** shares and pay amount. Amount-only edits do **not** require resend. **New members after Send must be sent** (they have no token/link yet).  
**Rationale:** Recipients already have the URL. Forcing a blast on every typo is spam. A new person has no URL until we send.

### D11 — Freeze when money moved; dispute like today

**Decision:** Freeze (no edit) when **any** group member is `self_reported`, `payer_marked`, `confirmed`, or `settled`. **Dispute does not freeze.** If the organiser disputes a paid person back to `pending` and **no other** member is still in a paid state, the group is **editable again**.  
**Rationale:** Same as standalone post-send edit. Don’t change numbers after someone has paid; allow fix-up if the only “paid” was disputed away.

### D12 — Combined pay includes other unpaid events **and** groups

**Decision:** Pay links on the group page (and on later standalone event pages) use `pay_amount` = **this object’s outstanding** (if pending/disputed) **+** other unpaid events/groups with the **same organiser**, same currency (USD), not netted. SMS body stays **this group’s** amount + Pay link (same pattern as prior-outstanding for events).  
**Rationale:** One Venmo tap should cover everything they still owe this organiser. Settlement remains **per event and per group**, not a merged ledger.

### D13 — No convert

**Decision:** Cannot attach an existing standalone event to a group or detach an in-group event.  
**Rationale:** Different lock/send/settlement machines. Conversion is a foot-gun.

### D14 — Delete

**Decision:** Organiser may **delete the group** only **before first Send** (cascade in-group events, participants, receipt images, guest PII that exists only for this group). After Send: no delete (409), same idea as `EVENT_MESSAGES_ALREADY_SENT`.

---

## 5. Lifecycle

```
create group (status=open)
  → QR + manual add (join open, no TTL)
  → members watch app (no push)
  → create in-group events (subset, optional category, split, no SMS)
  → add/remove/edit until Send
        remove-from-group blocked if still on any in-group event
  → Send (all in-group events must have a finished split)
        $0 / no-phone skipped (same as today)
        status=sent, join token deactivated
        SMS / in-app to those who owe
        breakdown_token per group member who is sent (and organiser page row)
  → if not frozen: Unlock
        status=open again for edits, QR reactivated
        existing /split/g/{token} pages update live
        Send again required only for members who never received a link
  → freeze when any member is paid (see D11)
  → dispute (group-level, free text) may re-open edit if no remaining paid members
  → all confirmed → group status=settled
```

**Standalone events never enter this machine.**

---

## 6. Users and visibility

| Who | Before Send | At Send | After Send |
|---|---|---|---|
| Organiser | Full edit on Groups tab | Preview + Send to all | Unlock/edit if not frozen; settlement |
| App member (in group) | **Detailed read-only** live view, no notification | In-app notification + same hosted link | Page updates live; optional new SMS only if they never got one / organiser resends |
| Guest (OTP, no app) | Nothing after join confirm | SMS + hosted link | Page updates live |
| Name-only (no phone) | On roster | No SMS | Organiser marks cash as today |
| $0 across all events | On roster | No SMS / no push | — |
| Not in the group | — | — | — |

Organiser does **not** receive a payment SMS (they are the payer), but they appear on the hosted table.

---

## 7. UX surfaces

### 7.1 Tabs

`Dashboard | Events | Groups | Settings`

Events tab: **no in-group events**.  
Groups tab: groups the user **created or joined**.

### 7.2 Groups tab

- List: open / sent / settled (mirror Events Active | Settled if it fits; do not invent extra IA).
- Create group: title (required). Currency USD implied.
- Group detail (organiser): **Members | Expenses** tabs (no counts on the tabs). Members: QR + copy link while join open; **People · N**; **+ Add manually** (Contacts | By name, same sheet as events); live roster. Expenses: **Expenses · N**; category dropdown of types used on this trip; list of in-group events with **incomplete** badge; **Add expense**. **Send** (disabled + explanation listing incomplete events); overflow Delete (pre-send only); Unlock after send if not frozen.
- Group detail (member): same **Members | Expenses** tabs and data, **read-only**, no QR/send/delete. Detailed items and shares.

### 7.3 In-group expense

From group: pick optional category from a **dropdown** (`GROUP_EVENT_CATEGORY_CHOICES`), title, **who from the group** (multi-select, organiser always included, cannot remove organiser). Then today’s scan / manual / split / review. **No Message Preview. No Send.** CTA is **Save to group** (or equivalent). Footer must not offer standalone send. Organiser may **delete an in-group expense** while the group is `open` (`DELETE /events/:id`); do not delete shared `guest_pii`; recompute `group_members.amount_owed`.

### 7.4 Remove member from group

If they appear on any in-group event: **block** with the list of event titles. Organiser removes them from each event (recalc that event) then removes from group.

### 7.5 Dashboard member/guest detail

Rows: unpaid **standalone events** and unpaid **groups** (one row per group, not each hotel night). Header sum = both. Pay all / I’ve paid all includes group outstanding.

### 7.6 Hosted page `GET /split/g/:token`

Server-rendered HTML (same security headers as event breakdown). Sections per in-group event the viewer is on (hide events they are not on). Itemized share per event. Organiser row. **Group total**. Optional “Also unpaid” block for other events/groups (existing prior-outstanding pattern). Pay links use **combined** `pay_amount`. Viewer row highlighted.

---

## 8. Schema (landed in E14-S01; authoritative SQL is `docs/04-Data-Architecture.md` §3.5b)

Reuse `events` for in-group expenses (`events.group_id`). Do **not** duplicate the receipt/split stack.

### `groups`

| Column | Notes |
|---|---|
| `id` UUID PK | |
| `payer_id` UUID NOT NULL → users | Organiser / payer |
| `title` TEXT NOT NULL | |
| `currency` TEXT NOT NULL DEFAULT `'USD'` | v1 always USD |
| `status` TEXT | `open` \| `sent` \| `settled` \| `archived` |
| `messages_sent_at` TIMESTAMPTZ | First successful group send |
| `fully_settled_at` TIMESTAMPTZ | |
| `deleted_at` TIMESTAMPTZ | Soft-delete if needed; prefer hard delete pre-send |
| `created_at` / `updated_at` | |

### `group_join_tokens`

Same idea as `event_join_tokens`: `token` (crypto random 18 bytes base64url), `group_id`, `expires_at` **NULL** (no TTL) or far future; `is_active`. Deactivate on Send; new active token on Unlock.

### `group_members`

Roster + **group-level settlement** (not `participants.payment_status`).

| Column | Notes |
|---|---|
| `id` UUID PK | |
| `group_id` | ON DELETE CASCADE |
| `user_id` | Registered member; NULL for guests |
| `guest_pii_token` | Same guest_pii rules as participants |
| `display_name` | Same resolution as event participants |
| `join_method` | `qr_app` \| `qr_web` \| `manual_phone` \| `manual_name_only` |
| `country_code` | For payment links |
| `amount_owed` | Sum of in-group event shares; NULL until at least one event is calculated; maintain in the same transaction as event split confirm |
| `payment_status` | Same enum as participants |
| `breakdown_token` | Set at first send to this member; unique; used by `/split/g/:token` |
| `dispute_reason` TEXT | Free text; nullable |
| `disputed_at` / `disputed_by_user_id` | Who filed |
| message_sent_at / delivered_at / failed | Group SMS, not per event |
| self_report / confirm / payer_marked timestamps | Same as participants |
| Unique: one row per (group, user_id) and per (group, guest) | Partial unique indexes |

Organiser is auto-inserted on group create (`join_method='qr_app'`, `user_id=payer_id`). Cannot be removed (`CANNOT_REMOVE_ORGANISER`).

### `events` additions

| Column | Notes |
|---|---|
| `group_id` UUID NULL → groups | NULL = standalone (Events tab). Non-NULL = in-group only. |
| `category` TEXT NULL | Optional; CHECK against §9 list or NULL |

Constraints:

- If `group_id` IS NOT NULL: `payer_id` must equal `groups.payer_id`; `currency` must equal `groups.currency`.
- In-group events are **excluded** from `GET /events` (Events tab). Exposed via `GET /groups/:id`.
- In-group event **participants** must be group members (same `user_id` or `guest_pii_token`).
- Standalone event routes that **send messages** or **require lock before scan** must **no-op / 400** for `group_id IS NOT NULL` (`EVENT_BELONGS_TO_GROUP`). Split/receipt routes **allow** in-group events **without** event lock.
- In-group `participants.payment_status` stays `pending` for collection; do not run event settlement/send against them.

### RLS / authz

- RLS on `groups`, `group_members`, `group_join_tokens` (Realtime for roster + member live view).
- Express: `requireGroupAccess('owner' | 'member')` (PA-11). Owner = payer. Member = group_members.user_id = req.user.id.
- Client JWT must **not** write financial group columns (same lock-down as events/participants).

---

## 9. Optional event categories (v1)

Store the slug. Organiser may leave **unset**.

**Picker (UI)** — major types only (`GROUP_EVENT_CATEGORY_CHOICES`):

`food`, `drinks`, `accommodation`, `transport`, `activities`, `shopping`, `other`

Adding a slug later is allowed; removing one is not (keep CHECK updated additively). Granular slugs already in CHECK stay valid on stored rows and fold into a picker type in the UI (`hotel`/`airbnb` → `accommodation`, `coffee` → `drinks`, `taxi`/`flight`/… → `transport`, and so on). `transport` was added for the picker.

---

## 10. API (shape for E14 stories)

All under `/api/v1`, `authenticate` + group access middleware.

| Method | Path | Notes |
|---|---|---|
| POST | `/groups` | `{ title }` → group + organiser member + join_url `/join/g/{token}` |
| GET | `/groups` | Created + joined; not standalone events |
| GET | `/groups/:id` | Roster, events with `split_complete`, `incomplete_events[]`, join_url if owner and join active |
| DELETE | `/groups/:id` | Owner, only if `messages_sent_at` IS NULL |
| POST | `/groups/:id/join-token/regenerate` | Owner, group open |
| POST | `/groups/:id/members/manual` | Same body as event manual add |
| DELETE | `/groups/:id/members/:memberId` | 409 `MEMBER_ON_EVENTS` + `{ events: [{ id, title }] }` if still on events |
| POST | `/groups/:id/events` | `{ title, category?, member_ids[] }` organiser always in; create event with `group_id` |
| POST | `/groups/:id/events/:eventId/members` | `{ member_ids[] }` desired roster on that expense; add/remove; `amount_owed` null for adds; split nulled if anyone is removed after a split |
| GET | `/groups/:id/members/:memberId` | Owner or member; that person’s expenses + organiser/self `breakdown_url` |
| GET | `/groups/:id/messages/preview` | Owner; same completeness as Send; recipients + assembled SMS; skipped $0 / no-phone / opt-out; does not send |
| POST | `/groups/:id/send` | Completeness check; 400 `INCOMPLETE_GROUP_EVENTS` with titles; skip $0 and no-phone |
| POST | `/groups/:id/unlock` | Owner; 409 if frozen (any paid state) |
| POST | `/groups/:id/members/:memberId/send` | Required path for members with no `breakdown_token` after first send |
| POST | `/groups/:id/settlement/...` | Mirror event settlement at **group_member** grain: self-report, cash/mark-paid, confirm, dispute `{ reason }`, nudge |
| GET | `/join/g/:token` | HTML join (clone event join; group copy) |
| POST | join OTP | Same OTP stack; creates group_member not event participant |
| GET | `/split/g/:token` | HTML breakdown |

App join: `GET /groups/join/:token/preview`, `POST /groups/join/:token` analogous to event app-join.

Extend **counterparties / member detail / balance / Pay all** to include group outstanding. Extend **prior-outstanding** loader to sum unpaid **group_members** for the same payer (pending/disputed), excluding the current group or event id.

---

## 11. Messaging

- Reuse SMS assembler compactness (≤160 where possible), Telnyx SMS, no MMS.
- Body: **this group’s** amount + `Pay: https://{APP_DOMAIN}/s/g/{token}` or `/split/g/{token}` (match existing short-link pattern; do not invent a third scheme without asking).
- WhatsApp composer (unused on Telnyx US) may include earlier-unpaid block like events.
- Push: **only** on Send (and nudge, paid, settled — same policy as events, keyed by `group_id`). **No** “added to group” / “expense added” pushes in v1.

---

## 12. Edge cases (must be tested)

### Membership
1. Organiser cannot be removed.
2. Duplicate join (same user / same phone) → 409, not a second row.
3. New member after expenses exist → on **zero** events; group amount 0 until added to an event.
4. Remove from group while on events → 409 with event list; after per-event remove, amount recalc, then group delete member succeeds.
5. Name-only member: no SMS ever.
6. Guest OTP join then later installs app / logs in: same upgrade path as events (`user_id` linked).

### Split / send
7. Send with zero in-group events → 400.
8. Send with an event whose shares are missing / don’t satisfy calculator invariant → 400 `INCOMPLETE_GROUP_EVENTS` listing titles.
9. Event with people picked but total still NULL → incomplete.
10. Member on some events only: page **omits** events they are not on; total is subset sum.
11. All members $0 (organiser-only trip) → Send completes with no SMS (`skipped_zero_share`).
12. Mixed split modes across events (even + itemised) → allowed; group total is still the sum of shares.
13. Do not call event `POST /messages/send` for `group_id` events → 400 `EVENT_BELONGS_TO_GROUP`.
14. Standalone lock/scan rules still apply to `group_id IS NULL` events.

### After send
15. Unlock while any member paid → 409 `GROUP_FROZEN`.
16. Unlock when only disputed (no paid) → allowed.
17. Organiser disputes the only paid member → unfrozen; others still pending.
18. Two members paid, organiser disputes one → still frozen.
19. Amount edit after send → `/split/g/:token` shows new numbers **without** resend; SMS body may still show old amount.
20. Add member after send → no `breakdown_token`; `POST .../members/:id/send` required; blasting all is wrong.
21. Unlock reactivates join token; QR works; new QR joiners still on no events.
22. Delete after send → 409.
23. Delete before send → group + in-group events + receipts gone; Events tab unaffected.

### Settlement / dashboard
24. Group I’ve-paid does **not** mark each in-group event participant paid.
25. Standalone event settlement unchanged if the same people also share a group.
26. Member detail header includes group outstanding.
27. Pay all includes unpaid groups + events.
28. Combined `pay_amount` on group page includes other unpaid events **and** other unpaid groups (same organiser, USD, pending/disputed).
29. Combined `pay_amount` on a later standalone SMS includes unpaid groups.
30. Opt-out (STOP) applies to group SMS the same as event SMS.

### Authz / PII
31. Non-member cannot GET group 403/404.
32. Non-owner cannot Send/Unlock/Delete.
33. Member can GET detailed group (pre-send) but cannot mutate.
34. No raw phones in group API responses.
35. `breakdown_token` unguessable; page does not leak other members’ phones.

### Navigation
36. `GET /events` never returns `group_id` rows.
37. Opening an in-group event from Groups does not create an Events-tab card.

---

## 13. Financial rules (non-negotiable)

1. All per-event math stays in `shared/utils/splitCalculator.ts` + `getCurrencyMinorUnits`. **Never** multiply by 100 universally (JPY/BHD later). v1 is USD (2 decimals).
2. Group totals are **sums of stored `participants.amount_owed`** converted via `toMinorUnits` / `fromMinorUnits`. No AI. No extra remainder distribution at group level.
3. Persist `group_members.amount_owed` in the **same transaction** as the in-group event split confirm/revision.
4. Sum check in tests: for every group, `sum(group_members.amount_owed) === sum(in-group events.total_amount)` in minor units (organiser included).

If a story needs a new rounding rule, **stop and ask Pawan**.

---

## 14. Future plans (discussed, not scheduled)

1. **Multi-contributor groups** — members add their own expenses; possibly multiple payers; netting. Requires a new settlement design.
2. **Category-specific UX** — e.g. accommodation nights, mileage, ticket fees.
3. **Multi-currency groups** — when the app leaves USD-only; likely one currency **per group**, set at create.
4. **Per-event dispute inside a group** — after we see whether group-level dispute is enough.
5. **Guest pre-send web view** — only if we want guests to watch the trip without SMS.
6. **Convert event ↔ group** — still rejected until there is a real migration need.

---

## 15. Document map

| Doc | Groups relationship |
|---|---|
| This file | Product + proposed schema + edge cases |
| `docs/adr/PA-19-groups-as-independent-entity.md` | Why not a ledger / why not mutate Events tab |
| `docs/12-Build-Sequence.md` Epic 14 | Build stories |
| `docs/04-Data-Architecture.md` | Authoritative SQL **after** E14-S01 |
| `docs/05-API-Specification.md` | Authoritative HTTP **after** API stories land |
| `docs/08-Mobile-App-Specification.md` | Screens **after** mobile stories land |
| `docs/02-User-Flows.md` | Flow IDs **after** E14 UX stories (until then, this file §6–7) |

---

*Recorded from product discussion 2026-12-21. Implementation starts only when Pawan opens Epic 14.*
