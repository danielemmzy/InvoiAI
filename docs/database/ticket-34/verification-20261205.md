# Ticket 34 — matching schema and allocation runtime state (verified)

**Status: locally verified on disposable PostgreSQL 17.** No hosted verification.

## What was verified

`backend/tests/test_ticket34_allocation_runtime_postgres.py` applies the verified
Ticket 21/22 migration package
(`20261110_purchase_order_00_org_number.sql`,
`20261110_purchase_order_lines_and_atomic_receipts.sql`,
`20261111_document_match_allocations.sql`) to a private cluster and proves:

| Guarantee | Test |
|---|---|
| The allocation table carries every runtime column the matching engine needs (org, document, line, PO, PO line, receipt, receipt line, quantity, amount, currency, status) | `test_package_creates_the_allocation_runtime` |
| One **active** allocation per (org, invoice line, PO line, receipt line); a duplicate raises `uq_document_match_allocations_active_key` | `test_one_active_allocation_per_line_combination` |
| Voiding keeps the audit row and frees the key for a new allocation | `test_voiding_an_allocation_frees_the_key` |
| A negative allocation is refused by the guard trigger (`ALLOCATION_QUANTITY_INVALID`) before the check constraint | `test_negative_allocation_is_rejected` |
| Currency is inherited from the purchase order by the guard trigger | `test_allocation_currency_is_inherited_from_the_purchase_order` |
| RLS is enabled and a non-member sees zero rows while a member of the owning organization sees the row | `test_allocation_rls_denies_cross_tenant_rows` |

## Interpretation

The schema and runtime state the matching engine relies on match the engine's
assumptions; no schema change was required. This closes Ticket 34's verification
scope for the allocation and receipt structures.

## Not covered

- The hosted project was not touched; the package still has to be applied there in
  the documented order (`docs/database/ticket-21-22-migration-package/README.md`)
  followed by its `verify.sql`.
- Ticket 35 (tenant-scoped tolerance storage and API) stays blocked on D1/D2.
