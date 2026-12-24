# V3 contracts register — FreePi 1

## Consumed contracts (read-only, unchanged in this batch)

| Contract | Route prefix | Used by | Notes |
| --- | --- | --- | --- |
| AP summary / exceptions / approvals / document summary | `/ap/*`, `/approvals`, `/documents/summary` | Overview HOME-01 | `date_from`/`date_to`/`currency` now actually sent |
| AP payments queue + instructions | `/ap/payments/*` | Payments | authorization status ≠ settlement |
| Schedule payment instruction | `POST /ap/documents/{id}/payment-instruction` | Payments | **`idempotency_key` is real**: `payment_instruction_service.py` dedupes on (org, key) and returns the existing instruction; a key reused for another bill is refused. No other payment endpoint is keyed — the cancel path relies on the in-flight gate, not on a key. |
| Organization settings | `/organization-settings` | Settings | PATCH confirmed by readback |
| Members + organization access | `/members`, `/organization-access/*` | Team | invitation status vocabulary |
| Billing | `/billing/*` | Billing | plan, subscription, usage |
| Integrations | `/integrations` | Integrations | provider + is_active only |
| Reports | `/ap/reports/*`, `/insights` | Reports | no invented series |
| Reconciliation read v1 | `/ap/reconciliation/overview` | Overview summary card | published backend `e94c802` |

## Published backend reconciliation read contract v1

Source: `backend-reconciliation-read-v1`, backend checkpoint
`e94c8022254a964d2445acdb458ce550d00ca288`.

Typed client: `frontend/src/api/reconciliationRead.ts` (overview only).
Projection: `frontend/src/lib/reconciliationOverview.ts`.

Verified against `fixtures/overview.response.json`: all seven buckets parse; the
two unavailable buckets render `Unavailable`; amounts stay exact decimal strings
(`GBP 6750.00`, `GBP 17000.00`); no USD fallback and no combined total.

Not consumed here, by ownership: case, evidence, history, review validation,
supplier summary, statements, close checklist and close export screens belong to
FreePi 2.

## Truthful-unavailable set preserved

- expected-credit and refund evidence — no source table
- supplier statement sources — no source table
- durable review persistence — review validation is not a decision and not a lock
- receipts-required count on the Overview — no contract field
- integration expiry / pending / failed states — no contract field
- invitation email delivery — not reported by the service
- payment settlement — no provider rail enabled

## Browser-local payment attempt ledger (not a backend contract)

`frontend/src/lib/paymentAttemptStore.ts` stores unresolved manual payment
attempts under `invoiai.payment-attempts.v1` in browser storage, scoped by
principal. It is browser state only: no backend contract was added, changed or
assumed. The schedule route's existing `idempotency_key` semantics are preserved
unchanged, and no cancellation idempotency is claimed.
