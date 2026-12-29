# Unmounted contracts, HTTP 500s and permission refusals

Measured on the frozen closure build (`WIfsoOCn1rx8YFfLf6Hx0`) and re-measured on
the correction successor, through this worktree's protected BFF against the isolated
staging backend on `127.0.0.1:8897` (cleared successor `77565150f0…`, synthetic
tenant A). Every figure below is an observed response, not an inference.

Nothing here is worked around: no API was invented, no permission was widened, no
board claims a value it cannot read.

---

## 1. The twelve unmounted contracts

A board is *implemented and evidenced* when it renders its approved composition and
states honestly what the service did not return. These twelve render an explicit
dependency state instead of a value.

| Board | Route | Contract that is not mounted | Owner of the missing contract | Decision required |
| --- | --- | --- | --- | --- |
| AP-08C | `/dashboard/document/[id]/classify` | version-bound document classification confirmation | Backend (Hermes) → Kevin | Freeze a classification-confirmation contract that binds the decision to a document version, or drop the board from the register |
| AP-15 | `/dashboard/document/[id]/approval-history` | approval-history array read (partly mounted) | Backend (Hermes) | Complete the array contract; the board already names every recorded decision it could not read |
| SRI-02R | `/dashboard/ap/reconciliation/advances/request/[id]` | frozen advance-request tracking contract | Backend (Hermes) → Kevin | Confirm whether the frozen tracking read is in scope for this release |
| SRI-03 | `/dashboard/ap/reconciliation/advances/[id]` | frozen advance allocation read | Backend (Hermes) | The exact-decimal allocation arithmetic is proven in unit tests; the read that would feed it is not exposed |
| SRI-05 | `/dashboard/ap/reconciliation/credits/[id]` | claims lifecycle contract | Backend (Hermes) → Kevin | Same decision as SRI-02R — the claims family ships as one contract or none |
| SRI-05A | `/dashboard/ap/reconciliation/credits/new` | claims create contract | Backend (Hermes) → Kevin | The form creates nothing while the contract is absent; the refusal is stated, not simulated |
| SRI-07 | `/dashboard/ap/reconciliation/delivery/[id]` | delivery-variance detail read | Backend (Hermes) | Freeze the variance detail contract |
| SRI-09 | `/dashboard/ap/reconciliation/statements/[id]` | statement line ledger read | Backend (Hermes) | The comparison is exact when fed; the ledger row read is not exposed |
| SRI-04 | `/dashboard/ap/reconciliation/credits` | expected credit/refund read is mounted; lifecycle is not | Backend (Hermes) → Kevin | Scope call on the lifecycle portion only |
| SRI-08 | `/dashboard/ap/reconciliation/statements` | statement read unavailable | Backend (Hermes) | The statement read is the entry point of the whole SRI family; this is the highest-value unblock |
| SRI-10 | `/dashboard/ap/reconciliation/close` | close checklist read only | Backend (Hermes) | Confirm the checklist is the intended contract surface or expose the close actions |
| SRI-11 | `—` (no frozen route exists) | no frozen route exists | Backend (Hermes) → Kevin | Either freeze the import route or retire SRI-11 from the register |

**One decision unlocks eight of the twelve.** SRI-02R, SRI-03, SRI-05, SRI-05A, SRI-07,
SRI-09, SRI-04 and SRI-10 are all the frozen supplier-reconciliation family; the backend
owner needs to confirm whether that family ships in this release at all. Until then the
boards stay implemented, evidenced and honestly gated.

---

## 2. The HTTP 500 responses — backend defects

Observed on the mounted run, both before and after the correction successor, so
they are not a frontend fault.

| Path | Route that read it | Board | Owner | Required decision |
| --- | --- | --- | --- | --- |
| `GET /api/bff/finance/goals` | `/dashboard/personal/budget` | PER-03 | Backend (Hermes) | Route exists and 500s. Needs a backend fix or a documented retirement of the goals read |
| `GET /api/bff/ap/matching/receipts/7b689ce0-9592-46b9-82bc-c4449f5974cf` | `/dashboard/purchase-orders?view=receipts` | PR-08 | Backend (Hermes) | One of six receipt ids 500s while the other four answer 200 — an id-specific backend fault, not a route fault |
| `GET /api/bff/ap/matching/receipts/517e1369-c224-4958-bb44-ae3eacf54ec2` | `/dashboard/purchase-orders?view=receipts` | PR-08 | Backend (Hermes) | Same fault, second id |

The UI already treats a 500 as an unreadable read, never as an empty list and never
as a zero: the receipt evidence surface shows the failure state and offers a retry.

---

## 3. The five permission refusals — tenant privileges, not a UI fault

All five are 403 for synthetic tenant A on the retained staging. The gate is correct;
the tenant simply has no read privilege. No gate was weakened and no fixture was created.

| Path | Route that read it | Board | Owner | Required decision |
| --- | --- | --- | --- | --- |
| `GET /api/bff/billing/subscription` | `/dashboard/billing` | SET-10 | Backend (Hermes) → Kevin | Grant the tenant read on the subscription contract, or document that billing reads are owner-scoped |
| `GET /api/bff/finance/summary` | `/dashboard/personal` | PER-01 | Backend (Hermes) | Personal-finance reads are outside the AP tenant's privilege set |
| `GET /api/bff/finance/budget` | `/dashboard/personal/budget` | PER-03 | Backend (Hermes) | Same family |
| `GET /api/bff/finance/recurring-items` | `/dashboard/personal/expenses` | PER-02 | Backend (Hermes) | Same family |
| `GET /api/bff/finance/transactions` | `/dashboard/personal/expenses` | PER-02 | Backend (Hermes) | Same family |

**One decision unlocks four of the five.** PER-01, PER-02 and PER-03 read the
personal-finance family; the staging tenant needs that privilege granted (or the
decision that personal finance is out of scope for this tenant).

---

## 4. What changed on the cleared successor

For the record, the three reconciliation reads Kevin reported as 403 on the
predecessor now answer **200** on the cleared successor through this same BFF:
`/api/bff/ap/reconciliation/overview`, `/api/bff/ap/reconciliation/cases`,
`/api/bff/ap/rules`. That is the successor's own correction; this pass verified it
and did not change anything to achieve it.

## 5. Handover

- **Backend defects and unblock decisions:** Hermes / Kevin. Items 1–3 above are the
  complete list as observed; nothing was fabricated to hide a gap.
- **Frontend:** none of the above is a frontend defect. The frontend renders the
  refusal or the failure as a named state and offers no invented value.
