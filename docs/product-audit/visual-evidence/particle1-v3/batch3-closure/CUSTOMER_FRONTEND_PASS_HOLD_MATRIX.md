# InvoiAI V3 — customer frontend PASS / HOLD matrix

Scope: the **89 customer boards** only. The nine admin boards (`ADM-01`…`ADM-09`) are a
separate scope and are listed at the end; they are never counted inside the 89.

Basis: the frozen closure build `WIfsoOCn1rx8YFfLf6Hx0` (source `c8a858f`) plus the
minimal hydration correction successor (source `79c58c5`) that only the two creation
boards and the board action bar touch.

---

## Verdict

| | |
| --- | --- |
| **Customer frontend** | **PASS** for the 77 boards that read a mounted contract |
| **Customer frontend, contract-gated** | **HOLD — 12 boards**, blocked on the backend owner, not on frontend work |
| **Admin boards** | Out of scope, 9 boards, not started, separately owned |

A HOLD here is a contract decision, never a frontend defect: every one of the 12
renders its approved composition and states the gap instead of inventing a value.

---

## Evidence behind the verdict

| Check | Result |
| --- | --- |
| Unit | **652 / 652** |
| Playwright cohort, 40 spec files | **362 / 362**, 0 failed, 0 skipped |
| Mounted authenticated journeys through the protected BFF → `127.0.0.1:8897` | 42 journeys, **40 / 40** routes painted their approved heading and the canonical shell, **0 page errors** |
| `tsc --noEmit` | clean |
| `eslint` | 0 errors, 58 pre-existing warnings |
| Finance safety | no cross-currency sum, unknown currency never USD, missing amount never zero, valid zero stays zero |
| Tenant isolation | workspace-isolation lane 362-cohort green; no cross-workspace read observed |
| Idempotency / replay | receipt replay and attempt-store lanes green; the retained cancelled receipt was never voided again |
| Authoritative readback | every mutation lane asserts the readback, not the request |

---

## PASS — 77 customer boards, implemented and evidenced on a mounted contract

Batch 1 (26): AUTH-01…AUTH-10, HOME-01, AP-01…AP-03, SET-04, SET-05, PR-01…PR-04,
PR-06…PR-10.
FreePi 1 Batch 2 (24): WS-01…WS-03, AP-16…AP-18, REP-01, REP-02, SET-01, SET-02,
SET-03, SET-05A, SET-05B, SET-06, SET-07, SET-07A, SET-07B, SET-08, SET-09, SET-10,
AN-01, PER-01…PER-03.
FreePi 2 (19 of 31 mounted): AP-04…AP-15 (minus the two gated below), SRI-01, SRI-01Q,
SRI-02, SRI-06.
FreePi 3 (8): ONB-01…ONB-07, ONB-JOIN.

Two of the PASS boards still carry a named staging read fault that the UI states
honestly and the backend owner owns: PER-03 (`/finance/goals` 500) and PR-08 (two of six
receipt ids 500). PER-01/02/03 additionally answer 403 on the personal-finance reads
for this tenant. None of that is a frontend failure — see
`UNMOUNTED_CONTRACTS_AND_HTTP_FAULTS.md`.

---

## HOLD — 12 customer boards, contract not mounted

| Board | Route | Blocked on |
| --- | --- | --- |
| AP-08C | `/dashboard/document/[id]/classify` | classification confirmation bound to a document version |
| AP-15 | `/dashboard/document/[id]/approval-history` | approval-history array read, partly mounted |
| SRI-02R | `/dashboard/ap/reconciliation/advances/request/[id]` | frozen advance tracking |
| SRI-03 | `/dashboard/ap/reconciliation/advances/[id]` | frozen advance allocation |
| SRI-04 | `/dashboard/ap/reconciliation/credits` | credit/refund lifecycle (read is mounted) |
| SRI-05 | `/dashboard/ap/reconciliation/credits/[id]` | claims lifecycle |
| SRI-05A | `/dashboard/ap/reconciliation/credits/new` | claims create |
| SRI-07 | `/dashboard/ap/reconciliation/delivery/[id]` | delivery-variance detail |
| SRI-08 | `/dashboard/ap/reconciliation/statements` | statement read |
| SRI-09 | `/dashboard/ap/reconciliation/statements/[id]` | statement line ledger |
| SRI-10 | `/dashboard/ap/reconciliation/close` | close checklist read only |
| SRI-11 | — (no frozen route) | no frozen route exists |

Owner for all twelve: backend (Hermes) with a scope decision from Kevin. Eight of the
twelve are the same frozen supplier-reconciliation family and are unlocked by one
decision.

---

## Out of scope — 9 admin boards

`ADM-01` … `ADM-09`. Separately owned, not started, not counted in the customer 89,
not part of this build.

---

## One open frontend observation

The React #418 hydration mismatch on PR-02 and PR-07 is **closed** in the correction
successor: a board primary action submitted its own form by nesting a `<button>`
inside the board's `<button>`. The board action bar now carries the `form` passthrough
`BoardSecondaryAction` already had. Verified at 0 page errors across all 40 mounted
routes, and the full combined gate was re-run rather than assumed.
