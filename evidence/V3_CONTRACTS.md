# V3 contracts — FreePi 2 scope

## Canonical reconciliation read v1
Source: `/home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-read-v1/`
(backend `origin/feat/v3-supplier-reconciliation`, `e94c802`).
Client: `frontend/src/api/reconciliationRead.ts`.

Routes used: overview, cases, case detail, case evidence, case history, case
review validation (`POST`), source read, source validation (`POST`), supplier
summary, statements, close-checklist, close-export (json + csv).

Enforced semantics (guards in `frontend/src/lib/reconciliationRead.ts`):
- `unavailable` is never rendered as zero; only `known_zero` is a real zero.
- `unavailable` statements are not empty statements.
- GRNI, INR and open commitments are three non-additive categories, never summed.
- `expected_version` is mandatory for source and review validation.
- HTTP 409 is classified as stale evidence.
- Review validation is not a persisted decision and not a lock.
- Close checklist is not an accounting-period lock.
- A booked credit is not cash received.

## Purchase order create (non-idempotent)
`POST /purchase-orders` has no idempotency key. Confirmation requires an exact
match between the immutable submitted payload and both the create response and
its readback. Register recovery requires a single exact match; multiple
candidates stay ambiguous.

## AP admission
`POST /ap/documents/{id}/select` is dispatched only after a successful, exact,
workspace-bound status read reports no AP status, and only when no attempt is on
record. The attempt is persisted before dispatch.

## Scoped financial totals — backend defect recorded
Monetary reconciliation totals are computed at organization scope for supplier
and purchase-order filters. Affected frontend display is withheld (see
`SCOPED_AMOUNTS_WITHHELD`) pending the corrected backend contract.
