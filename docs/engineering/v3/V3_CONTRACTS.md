# V3 frontend contract register

Versions: `backend-reconciliation-preview-v1` (unchanged, unverified caller evidence) and
`backend-reconciliation-read-v1` (canonical read-only APIs, implemented locally, NOT deployed).
Consumers: FreePi 1/2/3. Backend owns contracts, not frontend files.

Canonical reconciliation cases are evidence/decision overlays computed deterministically at read
time from existing organization-scoped tables; they are not another ledger and not durable case
rows. Workflow kinds: `supplier_advances`, `credits_and_refunds`, `delivery_vs_invoice`,
`statements_close`. Values are exact Decimal strings at currency minor-unit precision in rendered
cases/buckets; missing remains null; original currency is retained and never converted. Do not
assume expected credits, credit notes, pro forma requests, payment statuses or labels prove cash
settlement. No mutation endpoint exists: `read_only=true`, `can_apply=false`, `can_close=false` on
every reconciliation response.

All routes below require the existing verified-user guard plus membership-derived `finance:view`,
return `Cache-Control: no-store`, and scope to the authenticated organization. Foreign/unrelated
org/supplier/PO/source/case scope returns 404; malformed IDs/filters 422; missing auth 401; missing
permission/unverified account 403. Successful reads never mutate rows and never call providers.
No source read uses `VendorCreditService.list_for_vendor` (it can expire credits).

## Published read contract: /home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-read-v1/

- `GET /api/v2/ap/reconciliation/sources/{source_kind}/{source_id}` — ID-only read of existing
  current sources: `invoice`->`documents`, `purchase_order`->`purchase_orders`,
  `goods_receipt`->`goods_receipts`, `advance`->`payments`, `credit_note`->`vendor_credits`.
  Query `supplier_id` required; optional `purchase_order_id` must match. Returns deterministic
  `evidence_version` binding normalized row content and related PO lines/receipt lines/credit
  applications. Decimal-equivalent forms bind one digest. Malformed source money/currency/
  precision/timestamp returns 422 `RECONCILIATION_SOURCE_INVALID`; tracked/unavailable kinds
  (`expected_credit`, `refund_requested`, `refund_confirmed`, `advance_application`,
  `supplier_statement`, `accrual_evidence`) return 422 `RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY`.
- `POST /api/v2/ap/reconciliation/sources/validate` — re-reads exact IDs from the caller-bound DB.
  Requires non-null `expected_version`: absent/null -> 400 `RECONCILIATION_VERSION_REQUIRED`; stale
  -> 409 `RECONCILIATION_VERSION_CONFLICT`. Success is `authoritative_current_source`, not a lock,
  not persisted and not financial authority (`validation_is_not_lock=true`).
- `GET /overview` — separate, non-additive buckets: `unapplied_advances`,
  `requested_not_paid_advances`, `expected_credits_refunds` (unavailable; includes unavailable
  `refund_evidence`), `received_not_invoiced`, `invoiced_not_received`, `open_commitments`,
  `statement_discrepancies` (unavailable). Optional filters `currency`, `period_start`,
  `period_end`, `as_of`, `supplier_id`, `purchase_order_id`. State vocabulary distinguishes
  `known_zero`, `unavailable`, `partial`, `unknown` and domain-specific review states with a reason.
  Amounts are grouped per currency; no currency conversion or single summed total.
- `GET /cases` — computed read-only cases with deterministic order and stable UUID5 IDs, evidence
  digests, findings, unresolved items and details. Optional filters `workflow`, `status`,
  `currency`, `supplier_id`, `purchase_order_id`, `search`, `period_start`, `period_end`, `as_of`,
  `limit` 1-200, `offset`. Returns `total`, `next_offset`, `page_complete`, family states and
  warnings. `delivery_vs_invoice` also emits `invoice_evidence_incomplete`,
  `linked_invoice_evidence_unavailable`, multi-PO allocation unavailable and currency/amount
  unavailable cases instead of guessing or zeroing. Batch V3-2 additive read-only fields:
  advances read existing tenant-scoped `payment_allocations` as evidence only (partial
  remainder vs fully allocated known zero, over-allocation/target/currency conflicts withheld,
  candidate invoices/advances listed without allocation); credits expose recorded
  `vendor_credit_events` summaries and verify application target invoices without creating
  refund cases or cash proof; delivery counts voided receipts, emits duplicate-invoice and
  cancelled/closed-PO-activity review cases, and caveats multiple linked invoices at PO
  level. These are additive details/findings; existing base fixture cases and amounts are
  preserved.
- `GET /cases/{case_id}`, `GET /cases/{case_id}/evidence`, `GET /cases/{case_id}/history` —
  scoped case detail, evidence snapshots, and history assembled from existing `audit_logs` plus
  current source observations (`persisted_case_history=false`).
- `POST /cases/{case_id}/validate` — review validation requires `expected_version` (400 absent,
  409 stale) and returns `persisted=false`, `is_lock=false`, no financial action.
- `GET /suppliers/{supplier_id}/summary`, `GET /statements`,
  `GET /close-checklist`, `GET /close-export?format=json|csv` — scoped supplier projection,
  explicitly unavailable statement report, read-only close checklist with truthful unresolved
  counts over all scoped cases, and an as-of evidence pack (not a period lock; CSV formula
  neutralization applied).

Fixtures/schemas and exact field shapes are in `backend-reconciliation-read-v1/fixtures/`; they
are synthetic actual-app responses, not hosted acceptance. `as_of` filters available rows by
recorded timestamps and is not historical reconstruction. Delivery estimates are not accruals;
existing accrual status is unknown. Expected credits/refunds/statement discrepancies are never
fabricated as zero or reduced from AP, and already-recorded invoice payments/credits are not
netted twice. Close checklist/export and review validation never authorize accounting effects.

## Preview contract remains: /home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-preview-v1/

`POST /api/v2/ap/reconciliation/preview` remains the unverified caller-evidence preview; initial
preview may omit `expected_version` to obtain its digest, supplied mismatch -> 409
`RECONCILIATION_VERSION_CONFLICT`, `source_authority=client_submitted_unverified`. It is not
current-source authority and must not be substituted for canonical reads.

Internal QuickBooksEvidenceReader (bounded GET /query only, synthetic transport) and internal AI
citation gate remain non-mounted, unverified-candidate components. No live provider call, model
quality, durable case/review persistence, allocation/refund/statement/accrual/close mutation,
deployment or production acceptance is claimed.

## Batch V3-2 closure — scoped totals, invitation response, onboarding recovery

### Scoped totals (correction, Priority 1)

`GET /overview`, `/suppliers/{id}/summary`, `/close-checklist` and `/close-export` now derive
scoped money and scoped cases from the same cohort. Case generation skips a row outside the
requested `supplier_id` / `purchase_order_id` before it can create a case **or** a bucket
entry. Advance, pro forma and credit cases carry no PO identity, so a PO scope excludes them
instead of attributing them to the PO; a multi-PO invoice is excluded from a PO scope. A row
without a supplier identity never enters a supplier scope and is reported as a warning.

Organization reads are unchanged. Unknown amount or currency is still `null`, never `0.00`.
An empty scoped read is `known_zero` / `complete_read_no_matching_records` with
`by_currency: []` (or a `0.00` row when `currency` is supplied). Contract:
`/home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-read-v1/SCOPED_TOTALS.md`
plus `fixtures/scoped-totals.response.json`.

### Invitation acceptance response (additive)

`POST /api/v2/members/accept-invite` now returns `membership_id`, `org_id`, `user_id`,
`role` and `status`. The database boundary already required a verified invited email
(`INVITATION_EMAIL_MISMATCH` → 403); that is unchanged and re-proven. Contract:
`/home/developer/invoiai-v3-handoff/contracts/invitation-onboarding-authority-v1.md`.

### Onboarding recovery

`GET /onboarding/draft` returns `completed` and `workspace_id` verbatim. An absent or
incomplete draft is **unresolved**, not proof of non-creation. `POST /onboarding/complete`
is replay-safe because the RPC locks the draft row and returns the reserved workspace when
`completed = true`. No API idempotency key was added.
