# ADR PA-19: Groups as an independent entity (not a ledger, not an Events mode)

**Status:** Accepted  
**Date:** 2026-12-21  
**Spec:** `docs/14-Groups.md`

## Context

LetsSplyt’s core model is **event-based**: one bill, lock membership, split, message immediately, settle that event. It is **not Splitwise** and **not a running ledger** (`CLAUDE.md`, `docs/01-PRD.md` §4).

Organisers also run **trips**: many bills, mostly the same people, one payer. Sending a payment SMS after every meal is the wrong cadence. Options:

**(a)** Put trip expenses on the Events tab (status flags / folders).  
**(b)** Turn LetsSplyt into a running balance / tab (Splitwise).  
**(c)** Add **Groups** as a **separate object and tab**, reuse `events` rows only as **in-group expenses**, settle and message at **group** grain.

## Decision

**Adopt (c).**

1. **Events tab does not change.** Standalone events keep lock-before-scan and immediate send.
2. **Groups tab** owns trips. One QR, join until Send (no 24h TTL), organiser-only mutations in v1.
3. **In-group expenses are `events.group_id`**, so A1/A2/`splitCalculator.ts`/receipts stay one stack. They **never** appear in `GET /events`. They **must not** use `POST /messages/send` or event-level settlement.
4. **`group_members` is the settlement machine** (one payment, I’ve-paid, confirm, dispute+reason, nudge). Group total = **sum of per-event `amount_owed`** in minor units — no second rounding pass.
5. **Hosted `/split/g/:token` is live** after first send. Resend is required **only** for members who do not yet have a token.
6. **Freeze** when any group member is in a paid state; **dispute does not freeze** (same as events). Unlock after send reopens QR if not frozen.
7. Dashboard counterparties list **events and groups**; combined pay links include **other unpaid events and groups** (same organiser, USD). Still not netted ledger.

## Consequences

- Four tabs: Dashboard, Events, Groups, Settings.
- `requireGroupAccess` alongside `requireEventAccess` (PA-11).
- Prior-outstanding loader must include unpaid `group_members`.
- Multi-payer / members-adding-expenses / convert event↔group / guest live pre-send web / multi-currency groups are **out of scope** (see `docs/14-Groups.md` §3 and §14).

## Alternatives considered

**(a) Fold trips into Events** — Pollutes the one-bill mental model; lock/send semantics cannot mean two things on one list.  
**(b) Running ledger** — Contradicts the product’s founding constraint. Groups remain **closed trips**, like events remain **closed bills**.
