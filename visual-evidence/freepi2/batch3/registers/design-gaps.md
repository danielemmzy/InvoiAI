# Batch 3 — design-gap register (customer application, FreePi 2 scope)

Separate registers for Admin Console, Customer PostHog and Admin PostHog are **not
maintained here**: those surfaces are outside FreePi 2's ownership and no work was done
on them in this batch.

Every entry names the screen, the intended workflow, the desktop and mobile requirement,
the states that would be needed, the contract that would back it, the shared components
that exist, and why the design is missing.

## 1. Missing approved designs (do not implement until the Product Owner publishes one)

| # | Screen | Route | Intended workflow | Desktop | Mobile | States needed | Contract | Shared components available | Why it is missing |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| G1 | Supplier purchase-order history | `/dashboard/vendors/[vendorId]` (new section or tab) | Review the supplier's purchase orders from its profile | section/table per approved family 05 | list | loading, empty, unreadable, partial (bounded pages), populated | `GET /purchase-orders?vendor_id=` exists; no statement-side equivalent | `PoActivityCard`, tables, `SupplierProfileSections` | The recovered manifest's `05_Supplier_Profile` family has Overview, Populated, Related Invoice History, No Invoice History, Incomplete, Optional Unavailable, Loading, Not Found, Permission Denied, Load Failure — **no purchase-order or goods-receipt history composition** |
| G2 | Supplier goods-receipt history | `/dashboard/vendors/[vendorId]` | Review receipts recorded against the supplier | section/table | list | loading, empty, unreadable, partial, populated | per-PO receipts read only (`/ap/matching/receipts/{po}`); no vendor-scoped receipts contract | `receiptStatusMeta`, `receiptUnits` | Same: no approved composition, and no vendor-scoped contract |
| G3 | Supplier activity/history timeline | `/dashboard/vendors/[vendorId]` | Audit supplier changes and document requests | timeline | list | loading, empty, unreadable, populated | no supplier activity endpoint exists | none specific | No approved reference **and** no contract |
| G4 | Supplier directory column sorting | `/dashboard/vendors` | Sort by name / risk / spend | header controls | sort sheet | default, ascending, descending | list is returned unpaginated and unsorted by the contract | table header primitives | The `Suppliers Directory` reference shows filters and search; a sort control is not drawn |
| G5 | Record supplier credit — narrow (MD-07 / D4) | `/dashboard/vendors/[vendorId]` | Create a credit memo on a phone | n/a (desktop approved as `CreditCreateModal`) | narrow composition | form, validation, pending, error, success | `POST /vendors/{id}/credits` exists | `CreditCreateModal` (desktop dialog, usable at 390 px today) | D4: no approved narrow composition. The existing dialog is the only entry point and is **not claimed** as an approved mobile layout |

## 2. Approved reference with no owner-approved native export (D2)

Every title in `screen-matrix.md` has a recovered Stitch HTML + PNG in the recovery
package, but **no owner-approved native export** exists for this release (1440×900 @2×
desktop, 390×844 @2× mobile). Exact native pixel comparison is therefore BLOCKED for all
of them; structural comparisons remain possible and are recorded in the Batch 2 handoffs
(`BATCH2_PASS5_HANDOFF.md` §4, `BATCH2_PASS6_HANDOFF.md` §5).

## 3. Approved design and evidence coverage in the Batch 3 successor

The successor evidence set (`visual-evidence/freepi2/batch3/evidence/`) photographs the whole
owned gallery again — 16 routes at desktop and mobile, the 21 decided states, the 10
interaction surfaces at both compositions (including the Package C mobile credit surface,
which is now captured rather than recorded as `not_in_composition`), the 8 PO-detail
interaction states, and the 5 Batch 2 pass 7 frames re-bound to this build — every frame
bound to the implementation SHA, the served `BUILD_ID`, the fixture SHA-256 and the PNG
SHA-256. `screen-matrix.md` names the frame for each reference row.

Still not capturable here (environment, not design): an inline PDF rasterisation because
headless Chromium has no PDF viewer (D8) — the app's authorised-file fallback is what the
preview frames show.
