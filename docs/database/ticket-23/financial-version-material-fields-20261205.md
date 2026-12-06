# INV-F36 — approval version did not bind coding, tax, quantity, unit price or allocations

Date: 2026-12-05 (audit session 3)
Status: **CONFIRMED and CORRECTED**, locally verified by tests; hosted verification
outstanding.

## The defect

`app/services/ap/financial_record.py::financial_version` digested:

- header identity (`vendor_id`, `currency`, `document_number`, `document_date`, `due_date`)
- header money (`subtotal`, `tax_amount`, `discount_amount`, `total_amount`)
- the **amounts** of the line items (as a multiset)

It did not digest:

- GL account coding (`document_line_items.gl_*`, `invoice_codings.*`)
- tax treatment (line `tax_rate`, `tax_amount`, `tax_code_id`; header `tax_rate`)
- quantity and unit price (only their product, the amount)
- matching allocations (`document_match_allocations` / the deployed allocation
  relations)

`documents.approved_financial_version` is the approval evidence the bill-sync
worker compares against the re-derived record. Two invoices that differed only in
coding/tax/quantity/unit price/allocation therefore shared one approved version.

State guards in `ticket4_update_document_capture` and `ticket4_save_ap_line_coding`
block most post-approval edits, so this was defence-in-depth rather than an open
exploit. Two paths still mattered:

1. **TOCTOU in the worker.** The worker checked the version, then built the
   provider payload from `invoice_codings` and submitted. A coding/allocation
   change committed between the check and the build would be posted under the
   unchanged approved digest.
2. **Approval identity.** Approval is supposed to authorize *what is posted*.
   The digest could not detect a coding or allocation difference in any future
   mutation path.

## Reproduction

`tests/test_ticket23_financial_version_material.py` — seven tests failed against
the old digest (the eighth, legacy amount-order independence, passed). In
particular, two records with identical amounts but different `gl_account_id`,
`tax_code_id`, quantity or allocation produced the same SHA-256.

## Correction

- `financial_version` now digests the full line identity (`quantity`, `unit_price`,
  `amount`, `tax_rate`, `tax_amount`, `discount`, GL account id/code/name,
  `tax_code_id`, department/cost-centre/project), the authoritative
  `invoice_codings` rows, the allocation rows and the header `tax_rate`.
  Bare numeric line amounts remain supported for existing callers.
- `assert_document_is_approvable` loads `invoice_codings` and every optional
  allocation relation (`document_match_allocations`,
  `document_po_line_allocations`, `document_receipt_line_allocations`,
  `document_purchase_order_allocations`), tolerating only a *missing relation*
  (SQLSTATE 42P01 / PGRST205) exactly like the capture RPC. Any other read failure
  propagates.
- `BillSyncWorker.run` re-derives the version **after** the payload build and
  refuses to enqueue when it changed (`payload_reconciliation_failed`).

## Deployment caveat (important)

Every version stored under the old digest is different under the new one. The
migration `20261207_ticket23_approval_financial_version.sql` is unapplied in this
repository, so today no stored values exist. If an environment has already applied
it and populated `approved_financial_version`, those values **must be recomputed**
(re-run `backend/scripts/backfill_approved_financial_version.py` against the new
digest) or the worker will refuse every invoice as a mismatch. Do not deploy the
code and migration in an order that leaves stale digests.

## Verification

- 9 tests in `tests/test_ticket23_financial_version_material.py` (digest fields,
  row-order independence, database-fed version, mid-build change refusal).
- Mutation probes M17–M22 each kill at least one test; see
  `../engineering/audit/TEST_QUALITY_REPORT.md` §"Session 3".
- Adjacent suites: Ticket 17 financial gate, Ticket 23 bridge/repair, Ticket 30
  cross-provider matrix, provider contract — all pass.

## Residual risk

- A change committed between the second version read and the enqueue write is not
  eliminated (no database row lock spans both). The window is one write and the
  intent enqueue is bound to the approved version, not to the mutated record.
- A deployment using an allocation relation name outside the four known names
  would not have its allocations digested.
- The capture/line-coding RPCs remain the enforcement point; this digest change is
  evidence binding, not a substitute for the state guards.
