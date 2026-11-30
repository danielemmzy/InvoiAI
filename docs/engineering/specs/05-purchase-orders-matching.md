# 05 — Purchase orders, receipts, matching and tolerances

## Problem

Matching must support two-way/three-way checks, partial invoices/deliveries and line allocations. Tolerance behavior currently has both runtime code and unresolved persistence/API gaps.

## Current state — verified

PO routes provide `GET|POST /purchase-orders` and `PATCH /purchase-orders/{id}`. Goods receipts provide list by PO and `POST /goods-receipts`; migration `20261110_purchase_order_lines_and_atomic_receipts.sql` supports line/atomic receipt behavior. `MatchingService` implements deterministic header and line checks and receipt comparisons. It reads `matching_tolerances` scoped by org and selects vendor > document type > org, defaulting to quantity 5%, price 2%, amount absolute 50; match mode also influences two-/three-way behavior. Matching itself is not an API CRUD surface. `20261111_document_match_allocations.sql` defines tenant-safe allocation storage/triggers, but checked-in service use must be verified before claiming runtime allocations are integrated. No checked-in creation migration for `matching_tolerances` was found; RLS migration references it conditionally. Live schema is unverified. No tolerance CRUD or rule evaluation endpoint exists.

## Schema/runtime reconciliation

The service query consumes `scope`, `vendor_id`, `document_type`, `quantity_percent`, `price_percent`, `amount_absolute` and `match_mode`. The defaults above are applied when no matching scope row is found. A repository search found no checked-in migration or `backend/schema.sql` definition that creates `matching_tolerances`; the tenant-isolation migration includes the name in a conditional RLS/index target list. This proves only that the service expects the table and a later migration conditionally accounts for it, not that a deployed database has it. The allocation migration creates `document_match_allocations`, but no application repository/service reference to that table was found in the checked-in backend search. Do not claim line allocation persistence is active based on the migration alone.

**Runtime risk:** a match against a PO reaches the tolerance query; if the table is absent or its columns differ, matching may fail before completing. The observed service path contains no explicit fallback around that query. Treat tolerance availability and allocation integration as launch gates until migration-history/catalog checks and a migration-backed integration test prove them. Do not run that check against production or create a migration as part of this specification task.

**Evidence required to close:** (1) migration creating the tolerance table and its exact deployed version/checksum; (2) target database catalog evidence for columns, constraints, indexes and RLS; (3) representative org/vendor/document-type rows or documented empty-table behavior; (4) runtime service test for exact scope precedence/defaults; (5) application use of allocation records plus transaction/RLS tests, or a decision to revise the allocation design. Never infer deployed existence from service references or conditional RLS code.

The current goods-receipt POST handler accepts an untyped object, removes optional `lines`, inserts the receipt header, then inserts lines separately. The router does not call the atomic receipt operation described by the migration name. A line insert failure can therefore leave a header without lines unless an unseen database trigger/RPC makes those writes atomic; verify this in migrations and integration tests. A typed request and one transaction/RPC are required before relying on atomic partial receipt behavior.

## Desired behavior and rules

Matching is deterministic and never approves. Support one/many POs and receipts, partial allocations with quantity and amount conservation, stable source references, and explicit unmatched remainder. Preserve invoice original currency; do not convert silently. Effective tolerance precedence must be approved before implementation; current code's vendor/document type/org priority is evidence, not an approved override policy. No tolerance change may retroactively alter a completed decision without rerun and audit trail. A waiver remains a human exception decision under spec 02.

## Workflow

PO imported from selected accounting provider or entered/imported manually → receipt recorded (partial allowed) → invoice links PO/receipt line(s) → matching resolves effective rule → deterministic results/exceptions saved → reviewer resolves or authorized approver waives → any changed evidence triggers re-match.

## API contract

**Verified:** PO and receipt endpoints above; `/ap/matching/purchase-orders` and `/ap/matching/receipts/{po_id}` are lookup surfaces; processing `/ap/documents/{id}/run` invokes AP checks.

**Proposed:** `GET /ap/matching/tolerances` effective and configured rules; `POST /ap/matching/tolerances` and `PATCH|DELETE /ap/matching/tolerances/{id}` under tenant admin authorization; `POST /ap/documents/{id}/match` for explicit rerun if current run endpoint is unsuitable; `GET /ap/documents/{id}/match` for persisted results; `POST /purchase-orders/import` only if provider/CSV import is not already covered. Tolerance response includes raw scope, effective rule, source and version. Validate bounded percentages, nonnegative absolute amount, currency/unit semantics, unique scope keys, and allowed match modes. Draft proposal only pending decisions; do not implement APIs before the missing table schema is resolved.

## Data, permissions and tenancy

Reuse PO, PO line, goods receipt, receipt line and `document_match_allocations` migration where service integration is confirmed. Define tolerance table from verified deployed schema and checked-in migration history before adding/change. Finance admin configures policy; reviewers link evidence; receiver role records receipt; approver waives. All parent-child relationships must share org ID; DB constraints/triggers validate allocated PO/receipt lines and available quantities.

## Failure, audit and tests

Reject over-allocation, negative quantities/amounts, cross-org references, duplicate receipts and stale PO versions. Use Decimal and currency precision, transactional allocation/receipt writes, idempotency keys. Audit tolerance versions/effective rule, match inputs/results, receipt corrections and waiver. Tests: zero/default/missing rule, scope precedence, boundaries/rounding, partial/multiple allocation conservation, concurrent receipt/allocation, vendor/currency mismatch, absent receipt, tenant isolation/RLS, rule update rerun semantics and migration-to-runtime compatibility.

## Dependencies and out of scope

Depends on specs 02, 06, 07 and 10. Cross-reference Tickets 21–22. No procurement requests, sourcing, inventory, auto-approval, automatic FX conversion or tolerance UI. Product decision required for transaction-specific overrides and tax tolerance.
