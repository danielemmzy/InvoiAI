# FreePi 2 → FreePi 1 integration handoff

**Author:** FreePi 2 (`/tmp/freepi2`, branch `feat/stitch-supplier-procurement-freepi2`)
**Subject:** shared-component surface touched by the supplier/procurement + Hermes work, and the merge-conflict map.

This is a coordination note, not an instruction to merge. FreePi 1 owns the shared shell,
`DashboardLayout` and the design foundation; FreePi 2 owns supplier directory/profile,
purchase orders, goods receipts, matching/variance and the inherited Hermes document families.

## 1. Shared files FreePi 2 added or changed

| File | Owner | Change | Conflict risk |
| --- | --- | --- | --- |
| `frontend/src/hooks/useFocusTrap.ts` | FreePi 2 (new) | Modal focus contract: initial focus, Tab wrap, Escape, body scroll lock, restore-to-opener. | None (new file). FreePi 1 dialogs may adopt it; do not fork a second copy. |
| `frontend/src/hooks/useApprovalsInsightsPO.ts` | FreePi 2 | Added `useWorkspacePurchaseOrders()` (bounded all-pages load). `usePurchaseOrders` unchanged. | Low. Additions only. |
| `frontend/src/lib/purchaseOrderTotals.ts` (+ test) | FreePi 2 (new) | Per-currency PO aggregation and honest scope labels. | None (new file). |
| `frontend/src/components/supplier-procurement/{VendorDrawers,SupplierModals,SupplierDirectoryModals}.tsx` | FreePi 2 | Wired `useFocusTrap` into the existing dialog/drawer primitives. No visual change. | None if FreePi 1 does not edit these files. |
| `frontend/package.json` (`test` script) | Shared | Registered `src/lib/purchaseOrderTotals.test.ts` in the explicit `node --test` list. | **Medium** — FreePi 1's package.json edits in the same script line will conflict; keep both test paths. |

## 2. Explicit non-ownership

- FreePi 2 does **not** restyle `DashboardLayout`, the sidebar/topbar, or shared tokens. Every
  supplier/PO measured frame records the shared-shell delta instead (240px vs 256px sidebar;
  mobile topbar offset).
- FreePi 2 does **not** add page-level overrides for the shared shell.
- The blocked-vendor dossier is an in-flow right column (as the approved `fbfbc843` reference
  shows), not an overlay; do not convert it into a modal in a shared-modal refactor.

## 3. Integration order that avoids conflicts

1. Land FreePi 1's shell/foundation changes first.
2. Rebase `feat/stitch-supplier-procurement-freepi2` onto them, resolving only `package.json`
   (keep the union of test paths) and any shared hook index.
3. Re-run FreePi 2 evidence only for frames whose shared shell actually moved; the owned
   page-content metrics are shell-excluded and remain valid.

## 4. Reusable primitives (prefer adopting over duplicating)

- `useFocusTrap(ref, active, onEscape)` — any dialog/drawer that renders `role="dialog"`.
- `summarizePurchaseOrderTotals(orders)` — currency-safe PO aggregates.
- `aggregateScopeLabel(loaded, total, complete)` / `currencyScopeLabel(otherCurrencies)` —
  honest "partial load" and "other currency excluded" wording.

## 5. Open items that need a joint decision

- `250d52fd` vs alternate `94ceef3a` PO-hub structure (3-card KPI strip vs 4 cards + tab bar):
  route implements canonical `250d52fd`; the alternate needs a product decision, not a rebuild.
- Organization-wide goods-receipt listing endpoint (register currently scopes to the 10 most
  recent POs and states so).
