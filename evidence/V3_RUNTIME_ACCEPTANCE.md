# V3 runtime acceptance — FreePi 2 (25 Dec 2026)

Runtime: frontend `next start` on **3142** (http://localhost:3142),
backend **127.0.0.1:8897**, shared synthetic auth
(`/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs`), tenant A.

Authenticated membership: workspace **Cedarline Consulting (Synthetic)**
`573cd97b-fa9a-4de4-bca4-48a74830820b`, role **owner**,
AP permissions `approvals:approve`, `finance:manage`. Verified on the live
session (GET `/api/bff/workspaces`, `/api/bff/members`, `/api/bff/ap/action-access`).

Note: a persisted session drifts and starts returning 403 on vendor writes; a
fresh TOTP login restores the full permission set. Every probe in this pass
used a fresh login after a 403 was observed.

## Reconciliation blocker — dependency map (verified)

Kevin traced the reconciliation 403 to missing privileges on
`payment_allocations` and `goods_receipt_lines`. The live surface is:

**403 FORBIDDEN**
- `GET /goods-receipts/po/{id}` (reads `*, goods_receipt_lines(*)`)
- `GET /ap/matching/receipts/{po}`
- `GET /ap/reconciliation/overview`
- `GET /ap/reconciliation/cases`
- `GET /ap/rules`

**503 DATABASE_UNAVAILABLE (supabase)** — `goods_receipt_lines` write
- `POST /goods-receipts`

**500 INTERNAL_SERVER_ERROR**
- `POST /purchase-orders` when `issued_date` / `expiry_date` are supplied
- `GET /integrations` (known backend defect)

**404**
- `GET /purchase-orders/{id}` ("Purchase order not found") while the list returns
  the same ids — backend detail lookup defect
- `GET /work-queue/items` (route not present)

**200 (working)**
vendors (list/create), purchase-orders (list + create without dates),
ap/matching/purchase-orders, ap/exceptions(+queue), ap/action-access,
ap/chart-of-accounts, approvals, documents, documents/summary,
ap/dashboard/{summary,invoices,aging,top-vendors}, ap/groups.

Workflows that therefore depend on the blocked tables:
**goods-receipt register and receipt creation**, **AP matching receipts**,
**all reconciliation screens (overview, cases, suppliers, statements, close)**,
**AP rules**. Every other mounted surface above is unaffected.

## Five matching scenarios — mounted attempts

`tests/fixtures/threeWayMatchingPack.ts` (GBP, tax 0.2) was exercised through
the live API. Supplier and PO steps are real; the receipt step is the blocked
write. No fixture arithmetic is presented as mounted acceptance.

| Pack | Supplier | PO (exact amount/currency) | Receipt write | Matching receipts read |
| --- | --- | --- | --- | --- |
| A TD-PO-1001 exact match | 409 reuse `58f1275e…` | 503 (PO existed from first pass: `ad0f64dd…`) | 422 (no po id) | 422 |
| B TD-PO-1002 shortfall | 201 `638198c3…` | 200 `7c6b77a0…` 11520 GBP | **503 DATABASE_UNAVAILABLE** | 403 |
| C TD-PO-1003 unit price | 201 `c1a8e0b2…` | 200 `db1004e8…` 1260 GBP | **503 DATABASE_UNAVAILABLE** | 403 |
| D TD-PO-1004 quantity | 201 `6ce53912…` | 200 `3e97173b…` 912 GBP | **503 DATABASE_UNAVAILABLE** | 403 |
| E TD-PO-1005 conflicting evidence | 201 `7f8a0e1a…` | 200 `933a466c…` 2304 GBP | **503 DATABASE_UNAVAILABLE** | 403 |

Exact quantities, currency (GBP) and PO totals are verified on B–E. A's PO was
created before the pack total was applied (1250) — corrected in the pack run
only as a follow-up when the PO create path is repaired.

**Outcome: all five scenarios are blocked at the receipt step by the
`goods_receipt_lines` database privilege.** Three-way matching cannot be
observed until the receipt write succeeds. The exception and approval steps
downstream of matching are reachable in the app but have no new pack document
to act on.

## Supplier → approval journey

Executed and verified end to end up to the blocked step:

1. Supplier create — **201** (`TEST DATA — TD-SUP-* (synthetic)`), real vendor ids.
2. Purchase order create — **200** with exact amount and currency (see table).
3. Goods receipt — **blocked** (503 DATABASE_UNAVAILABLE).
4. Document intake → AP admission → coding → matching — not re-driven: the
   existing seeded documents (`9e8e7314…` ocr_complete, `95d55456…` needs_review,
   `c3eefd7d…` in_approval) are read back at 200 with `ap/documents/{id}/status`,
   `ap/codings/{id}`, `ap/exceptions/{id}`. No new admission test was repeated;
   the existing AP attempt protections are preserved.
5. Exception / approval surfaces — **200** (`ap/exceptions`, `approvals`).

Returning from exceptions does not restart document processing: no admission
dispatch is issued while the document already has an AP status or an attempt on
record (unchanged gate from `8523889`, 399 passing tests).

## Reconciliation after the backend repair

Not executed — the backend owner's staging correction is not applied in this
runtime (`GET /ap/reconciliation/overview` still 403). Advances, pro forma,
expected credits, refunds, delivery-vs-invoice, statements and close evidence
remain **unavailable**. No missing contracts are represented as implemented.

## Preserved holds

No permission weakened, no RLS bypassed, no production deployment, no migration,
no paid OCR, no live financial effect. All created records are synthetic `TEST
DATA` rows in the synthetic workspace; no `TEST DATA` supplier was deleted.
Private evidence stays outside Git (`.scratch/` gitignored, session state files
gitignored, the 3 tracked scratch files untracked and removed from the index).
