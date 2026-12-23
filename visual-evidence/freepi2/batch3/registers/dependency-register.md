# Batch 3 — external dependency register (FreePi 2 scope)

Dependencies are unchanged in substance from Batch 2 pass 7 unless stated. A frontend
correction never closes a backend dependency.

| ID | Dependency | Blocks | Smallest unblocking action | Status after this batch |
| --- | --- | --- | --- | --- |
| **D1** | `backend/app/routers/goods_receipts.py` writes the receipt header and lines outside `record_goods_receipt`, so a header can exist without its lines | Mounted financial acceptance of goods receipts | Route `POST /goods-receipts` through the atomic, idempotent function | **HOLD preserved.** Not touched by this batch. Frontend fail-closed behaviour unchanged |
| **D2** | Owner-approved native PNG set (1440×900 @2×, 390×844 @2×) | Exact native pixel acceptance | Export the approved frames | **OPEN.** Blocks exact-pixel PASS for every title in `screen-matrix.md`; the Batch 3 successor frames are functional/state evidence bound to the build, never pixel comparisons |
| **D3** | Approved Batch 2/3 structural reference set with versions (beyond 036/038/039/042) | Structural conformance verdict | Publish the approved reference set | **OPEN.** Pending independent verification; the successor adds no structural restyle |
| **D4** | MD-07 narrow credit-creation composition | One mobile composition | Approve a narrow composition or rule it desktop-only | **OPEN.** Mobile credits now exist for list/apply/cancel/record-entry; the create form itself is still the desktop dialog (see `registers/design-gaps.md` G5) |
| **D5** | Authenticated non-production staging (MV-01) | Authenticated integration | Provide a workspace | **OPEN.** Every Batch 3 assertion is fixture-backed |
| **D6** | Combined approval fixture identity (FreePi 1 harness) | A trustworthy combined approval capture | Contract published in `BATCH2_PASS6_HANDOFF.md` §7; fixture must align to one invoice identity | **OPEN, contract published.** FreePi 1's approval binding and decision flow untouched |
| **D7** | No per-attempt receipt status read (DEP-09) | Closing an unresolved receipt attempt when the receipt is genuinely absent | A `GET` receipt-attempt status contract | **OPEN.** Fail-closed behaviour preserved and strengthened: elapsed time is no longer evidence anywhere in the hand-off path either |
| **D8** | No server-side document raster endpoint | Pixel proof of PDF rendering in a headless environment | A preview/thumbnail endpoint | **OPEN.** Byte-level preview verification stands |
| **D9** | Vendor statement service | Real supplier statement reads | Mounted verification of `GET /vendors/{id}/statement` against frozen preview backend `be57016` (which carries the rewritten `VendorStatementService` with `vendor_id` support) | **OPEN — mounted verification requested.** This branch contains no backend change and does not duplicate the rewrite |

## Regression requirements for integration (unchanged)

Receipt replay protection, immutable persisted receipt requests, receipt quantity
validation, tenant isolation, financial MFA, approval version binding, supplier credit
safeguards, AP hand-off uncertainty, duplicate mutation prevention, currency-separated
totals, backend permission authority and authoritative financial readback must survive
integration. The Batch 3 changes add two guards and remove none:

- a reconciliation read is fenced before it starts and after its answer arrives;
- a malformed pending-marker payload is refused rather than shortened.
