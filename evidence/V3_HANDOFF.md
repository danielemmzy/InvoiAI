# V3 handoff — FreePi 2 to FreePi 1 (sole final frontend integrator)

Final implementation SHA `fc8f97a3a4b374deb2e88daf2d799aee4c2a41a4`; Batch V3-3
support successor `34bf98a`, published on `origin/feat/v3-frontend-workflows`.

Removed in `34bf98a`: the orphaned preview `ReconciliationCasesView` component,
its CSS module and `useReconciliationCases` hook. The canonical screens are the
only reconciliation UI now; nothing in the app imports the preview view. Do not merge into FreePi 1's worktree or main.

## Route inventory owned by FreePi 2

Reconciliation (new in this campaign):
- `/dashboard/ap/reconciliation/cases` — canonical case register
- `/dashboard/ap/reconciliation/cases/[caseId]` — case detail, evidence, history
- `/dashboard/ap/reconciliation/statements`
- `/dashboard/ap/reconciliation/close`
- `/dashboard/ap/reconciliation/suppliers/[supplierId]`

Preserved surfaces (FreePi 2 ownership unchanged): `/dashboard/vendors`,
`/dashboard/vendors/[vendorId]`, `/dashboard/purchase-orders`,
`/dashboard/purchase-orders/[id]`, `/dashboard/document/[id]`,
`/dashboard/document/[id]/ap-processing`, `/dashboard/document/[id]/manual`,
`/dashboard/upload/**`, `/dashboard/ap/**` (existing Finance/AP pages).

## Canonical reconciliation destinations

All screens read the canonical contract at `/ap/reconciliation` (v1):
overview, cases, case detail, evidence, history, review validation, source read,
source validation, supplier summary, statements, close-checklist, close-export
(JSON + CSV). Nothing here writes; `read_only`, `can_apply` and `can_close` are
rendered from the response.

## Contract compatibility

- `api/reconciliationRead.ts` — typed client for the 13 canonical routes.
- The preview-only `api/reconciliationCases.ts` is retained for its existing test
  coverage but is no longer used by any screen.
- AP: `POST /ap/documents/{id}/select` is now gated (lib/apSelection.ts) and the
  attempt is persisted before dispatch.
- PO: `POST /purchase-orders` remains non-idempotent; confirmation is now against
  the immutable submitted payload.

## Remaining backend dependencies

- Durable reconciliation case/review persistence (review validation is not stored).
- Authoritative supplier statement line source (statements are `unavailable`).
- Expected-credit and refund-cash evidence sources.
- **Organization-scope totals in scoped summaries**: the published backend
  computes some monetary totals at organization scope even with supplier/PO
  filters. The frontend withholds those amounts for scoped requests until the
  backend correction is published and independently verified. Coordinate the
  corrected successor with the backend owner; the integration is a one-line
  change in `scopeAmountsAuthoritative` once fixtures prove exact scope with two
  suppliers and two POs.

## Preserved holds

D1, D5, D7, D9 unchanged. No production deployment, migration, live financial
effect or external provider operation.
