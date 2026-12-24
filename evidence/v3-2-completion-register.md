# Batch V3-2 — FreePi 2 completion register

Worktree `/home/developer/invoiai-v3-freepi2`, branch `feat/v3-frontend-workflows`.

Published checkpoints in this campaign:

| SHA | Content |
| --- | --- |
| `6a86114` | Kevin's three bounded PO safety findings closed |
| `95cfb18` | Canonical reconciliation read contract: client, guards, screens |
| `6a83225` | AP document selection fence (no restart on navigation) |
| `bbd3e1b` | Supplier profile → canonical supplier reconciliation entry point |

Baseline at campaign start: `dbcf037` (315 tests).

## Test inventory

| Stage | Tests | State |
| --- | --- | --- |
| Campaign start (`dbcf037`) | 315 | pass |
| After PO safety (`6a86114`) | 325 | pass |
| After canonical reconciliation (`95cfb18`) | 338 | pass |
| After AP selection fence (`6a83225`) | 345 | pass |

Gates run for every published checkpoint: `tsc --noEmit` clean, `npm run lint`
0 errors (46 pre-existing warnings), `npm test` all pass, `npm run build`
compiles.

## Family matrix

Legend: **complete** = implemented and verified in this campaign;
**existing** = implemented in an earlier checkpoint and preserved (not re-audited
this campaign); **partial** = named gap remains.

| Family | Status | Evidence |
| --- | --- | --- |
| PO safety — corrupted attempt storage | complete | `lib/purchaseOrderAttemptStore.ts` tri-state read; `purchaseOrderCreateFlow.test.ts` (3 tests) |
| PO safety — financial confirmation | complete | `decimalKey` + `sameAmount` + `sameCurrency` in `lib/purchaseOrderCreateFlow.ts`; 3 tests |
| PO safety — workspace switching | complete | pre-dispatch, post-create and post-readback fences with `workspaceEpoch`; `useAppStore.workspaceEpoch`; 3 tests |
| Reconciliation register + detail | complete | `api/reconciliationRead.ts`, `lib/reconciliationRead.ts`, `components/reconciliation/ReconciliationReadViews.tsx`; 13 guard tests |
| Reconciliation A — advances / pro forma | complete | canonical `/cases?workflow=supplier_advances` + case detail; buckets `requested_not_paid_advances`, `unapplied_advances` |
| Reconciliation B — expected credits / refunds | complete | canonical case detail; explicit `unavailable` refund states rendered, no fabrication |
| Reconciliation C — delivery vs invoice | complete | `exposureCategories()` — GRNI / INR / open commitments as three non-additive rows, never summed |
| Reconciliation D — statements and close | complete | statements view (unavailable ≠ empty), close checklist, JSON + CSV evidence export |
| Document intake — no duplicate processing on navigation | complete | `lib/apSelection.ts` + 7 tests; `APMatchingPanel` selection fence |
| Supplier profile → reconciliation entry point | complete | `SupplierProfileSections.tsx` |
| Supplier directory, profile, credits, documents | existing | preserved; not re-audited this campaign |
| Purchase-order hub, detail, creation, receipts | existing | creation flow reused by the corrected submitter |
| Goods-receipt workflows | existing | `lib/goodsReceipts.ts`, `lib/receiptAttemptStore.ts` preserved |
| Invoice review, 2-way/3-way matching | existing | preserved |
| GL coding, exception resolution, approvals | existing | preserved |

## Verified in this campaign

- PO attempt store: malformed JSON, a truncated record, and a throwing store all
  block submission with `attempt_store_unreadable` and dispatch **zero** POSTs.
- Money comparison: missing / null / empty / boolean / NaN / Infinity amounts are
  rejected; `1250.501` does not match `1250.5`; a missing currency on either side
  is not a match.
- Workspace: switch before dispatch, during readback, and an A→B→A round trip all
  block without reporting success.
- Reconciliation: an unavailable bucket exposes no amounts; the three exposure
  categories have no combined total; an unavailable statement is not an empty
  statement; source validation refuses a null `expected_version`; HTTP 409 is
  classified as stale evidence.
- AP selection: a document already in the AP workflow is never re-selected; a
  document is selected at most once per (workspace, document) per session.

## Not verified in this campaign (honest gaps)

- No browser journeys were executed in this session; the checks above are unit,
  type-check, lint and production-build level.
- No desktop/mobile visual captures were produced this session.
- The remaining families marked **existing** were not re-audited against the
  approved boards in this campaign.
- Backend dependencies unchanged: durable reconciliation case/review persistence,
  authoritative supplier statement line source, expected-credit/refund evidence
  sources remain unimplemented by the backend contract.
- Holds D1, D5, D7, D9 remain in force.
