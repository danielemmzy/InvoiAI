# V3 ownership — FreePi 2

| Area | Owner | Files |
| --- | --- | --- |
| Reconciliation read client | FreePi 2 | `frontend/src/api/reconciliationRead.ts` |
| Reconciliation guards | FreePi 2 | `frontend/src/lib/reconciliationRead.ts` + tests |
| Reconciliation screens | FreePi 2 | `frontend/src/components/reconciliation/Reconciliation{Read,Close}Views.tsx`, `ReconciliationRead.module.css`, routes under `app/dashboard/ap/reconciliation/**` |
| Purchase-order creation safety | FreePi 2 | `lib/purchaseOrderCreateFlow.ts`, `lib/purchaseOrderAttemptStore.ts`, `components/supplier-procurement/CreatePurchaseOrderModal.tsx` |
| AP admission gate | FreePi 2 | `lib/apSelection.ts`, `components/documents/APMatchingPanel.tsx` |
| Store workspace epoch | FreePi 2 | `store/useAppStore.ts` (`workspaceEpoch`) |
| Shared shell, nav, canonical tokens | FreePi 1 | not modified here |
| Authentication | FreePi 3 | not modified here |
| Backend reconciliation contract | backend custodian | not modified here |

Reconciliation is not duplicated in the shared shell: the workflow tabs live in
the FreePi 2 register component.
