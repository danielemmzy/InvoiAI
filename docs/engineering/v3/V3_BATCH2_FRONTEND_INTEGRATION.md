# Batch V3-2 frontend access confirmation and integration notes

Audience: FreePi 1, FreePi 2 and FreePi 3. This document confirms what is
published for frontend consumption, the exact server contract and limitations,
and the contained verification evidence. It does not modify frontend files or
claim independent acceptance, deployment or production readiness.

## Published artifacts and versions

- Canonical read-only backend contract (source checkpoint
  `e94c8022254a964d2445acdb458ce550d00ca288` plus Batch V3-2 additive-read
  polish; publication SHA recorded in `V3_OWNERSHIP.md` and the shared evidence
  file):
  `/home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-read-v1/`
  - `README.md`, `source-validation.request.schema.json`,
    `case-review.request.schema.json`
  - 13 fixtures generated from the mounted app over synthetic rows:
    `source-read`, `source-validation`, `overview`, `cases-page`, `case-detail`,
    `case-evidence`, `case-history`, `case-review-validation`,
    `supplier-summary`, `statements`, `close-checklist`, `close-export.json`,
    `close-export.csv`.
- Preview contract unchanged: `backend-reconciliation-preview-v1/` remains
  explicitly `source_authority=client_submitted_unverified` and must not be
  used as current-source authority.
- OpenAPI/inventory: `docs/engineering/contracts/openapi.json` and
  `contract-manifest.json` (regenerated, no route/schema change in Batch V3-2).
- Frontend proposal `reconciliation-cases-v3.0/` is not adopted as backend
  authority where it conflicts with read-only flags/money semantics.

All routes below are mounted under `/api/v2/ap/reconciliation`; every response
is `Cache-Control: no-store`, requires the existing verified-user guard plus
membership-derived `finance:view`, and returns `read_only=true`,
`can_apply=false`, `can_close=false` (and `accounting_period_lock=false` where
relevant). Missing auth `401`; missing permission or unverified account `403`;
foreign/unrelated org/supplier/PO/source/case `404`; malformed input `422`;
missing/stale version `400`/`409`.

## Endpoint contract by reconciliation family

### 1. Supplier advances and pro forma

- Endpoints:
  - `GET /sources/advance/{payment_id}?supplier_id=...` — read one existing
    `payments` source with deterministic evidence version.
  - `POST /sources/validate` — exact IDs + required `expected_version`.
  - `GET /cases?workflow=supplier_advances&currency=...` / `GET /overview` —
    `unapplied_advances` and `requested_not_paid_advances` buckets and cases.
- Response shapes: `recorded_advance`, `pro_forma_request`,
  `advance_link_unverified`, `payment_link_allocation_conflict` cases; bucket
  `state` is `known_zero`, `unavailable`, `partial`, `unknown` or domain review
  state with reason. Exact Decimal strings per currency, never converted.
- Batch V3-2 additive behavior: existing tenant-scoped `payment_allocations`
  rows are read as evidence only. A partially allocated recorded payment shows
  only its unapplied remainder (`amount_state=partially_allocated_recorded_payment`);
  fully allocated shows known zero; target/supplier/currency mismatch, missing
  amount, pro forma target, over-allocation or link+allocation conflict withholds
  the remainder and becomes `awaiting_evidence`. `details` may include
  `recorded_amount`, `recorded_allocations_total`, `unapplied_remainder`,
  `payment_allocations`, `candidate_invoice_ids`, `candidate_invoices`
  (invoice candidates for unallocated recorded advances) and
  `candidate_recorded_advance_ids`/`candidate_advances` (pro forma review).
  `proposed_allocation` is always `null`; `allocations_are_not_settlement_proof=true`.
- Version semantics: source read returns `evidence_version`; validation with a
  null/omitted version is `400 RECONCILIATION_VERSION_REQUIRED`, stale `409
  RECONCILIATION_VERSION_CONFLICT`. `POST /cases/{id}/validate` requires
  `expected_version` and returns `persisted=false`, `is_lock=false`.
- Unavailable/limitations: no write/allocation/apply endpoint; recorded payment
  status is not bank clearance (`bank_clearance_proven=false`); multiple
  candidates are never auto-selected; no FX/USD fallback.
- Integration example:
  1. `GET /api/v2/ap/reconciliation/cases?workflow=supplier_advances&currency=GBP`
     and render each case's `amount`/`amount_state` verbatim; display
     `null` as unavailable, not 0.
  2. Before any future review action, call `POST
     /api/v2/ap/reconciliation/sources/validate` with the exact IDs and the
     `evidence_version` previously read; on 409 re-read, never send a mutation.

### 2. Credits and refunds

- Endpoints: `GET /sources/credit_note/{vendor_credit_id}?supplier_id=...`,
  `POST /sources/validate`, `GET /overview` (`expected_credits_refunds` is
  explicitly unavailable with unavailable `refund_evidence`), `GET /cases?workflow=credits_and_refunds`.
- Response shapes: `booked_credit` cases from `vendor_credits` + applications;
  `details` includes `recorded_credit_amount`, `recorded_remaining_amount`,
  `recorded_applications_total`, `credit_lifecycle_state` (`booked`, `applied`,
  `cancelled`, `expired`, `unknown`), `application_target_invoice_ids`,
  `application_targets_verified`, `recorded_credit_events` summaries with
  `details_sha256`, `recorded_credit_events_are_not_refund_authority=true`,
  `refund_lifecycle_state=unavailable_no_authoritative_refund_source`,
  `refund_requested=null`, `refund_confirmed=null`, `cash_received_proven=false`.
- Evidence limitation: existing `vendor_credit_events` are displayed as recorded
  lifecycle evidence only. Unknown/synthetic event types (e.g.
  `refund_requested` in the synthetic fixture) are flagged and never create a
  refund case or cash proof. Missing/archived/foreign/non-invoice application
  targets mark the case `awaiting_evidence`.
- Permissions/version/unavailable: same guards and version semantics as above;
  reading never calls `VendorCreditService.list_for_vendor` (which can expire
  credits). No refund claim/confirmation/application/netting endpoint exists.
- Integration example: render booked credit note amount/remaining and event
  timestamps as evidence; render expected credits/refunds as an unavailable
  panel explaining no authoritative source exists, never as £0.00 or as a
  reduction of AP.

### 3. Delivery versus invoice

- Endpoints: `GET /sources/purchase_order/{id}`, `GET /sources/goods_receipt/{id}`,
  `GET /sources/invoice/{id}` (each with `supplier_id` required), `POST
  /sources/validate`, `GET /overview`, `GET /cases?workflow=delivery_vs_invoice`.
- Response shapes/buckets: separate non-additive `received_not_invoiced` (GRNI,
  estimated accepted quantity × receipt-line else PO-line price), `invoiced_not_received`
  (INR), `open_commitments`; `existing_accrual={"status":"unknown","amount":null}`
  always. Case types include `received_not_invoiced`, `invoiced_not_received`,
  `delivery_invoice_currency_or_amount_unavailable`, `invoice_evidence_incomplete`,
  `linked_invoice_evidence_unavailable`, and (Batch V3-2 additive)
  `duplicate_invoice_relationship_review`, `cancelled_or_closed_po_activity`.
  Voided receipts are counted (`voided_receipt_count`) and excluded from value;
  duplicate invoice relationships are withheld from totals; multiple distinct
  same-currency linked invoices are compared at PO level with caveat; mixed
  currencies never convert.
- Evidence limitations: accepted receipt valuation is an estimate, never an
  accrual; missing receipts are review signals, not proof goods did not arrive;
  no period lock.
- Integration example: show `amount_state=estimated_from_accepted_qty_times_po_price`
  with an "estimate" label, show accrual status as unknown, and render GRNI, INR
  and open commitments in separate sections without summing them.

### 4. Statements and close review

- Endpoints: `GET /statements` (explicitly unavailable statement report),
  `GET /close-checklist`, `GET /close-export?format=json|csv`, `GET
  /suppliers/{supplier_id}/summary`.
- Reponse shapes: `GET /statements` returns an unavailable state, not an empty
  supplier statement or zero balance; `close-checklist` carries per-currency
  unresolved counts and independent bucket concepts; `close-export` supports
  JSON/CSV with formula neutralization and includes
  `accounting_period_lock=false`. `GET /cases/{id}/history` is assembled from
  `audit_logs` and current source observations (`persisted_case_history=false`).
- Evidence limitations: no authoritative supplier statement import/line/match
  table exists; `VendorStatementService`/internal aggregate is not statement
  evidence. Close checklist/export are evidence aids only, never an accounting
  period close.
- Integration example: display `/statements` as "supplier statements
  unavailable — no statement source connected" and link close export as a
  downloadable evidence pack, not a lock/close action.

## FreePi 2 purchase-order creation and readback confirmation

Backend contract already present:

- `POST /api/v2/purchase-orders` requires `MANAGE_VENDORS`; returns the created
  PO (`id`, `po_number`, `vendor_id`, `amount`, `currency`, dates, etc.).
- `GET /api/v2/purchase-orders/{id}` requires `VIEW_VENDORS`; returns the
  org-scoped record or 404 for missing/foreign org. `GET /api/v2/purchase-orders`
  lists/search with `vendor_id`, `is_open`, `search`, dates, `limit`/`offset`.
- Request fields accepted: `po_number`, `vendor_id?`, `amount`, `currency`
  (default `USD`), `description?`, `issued_date?`, `expiry_date?`. Org and
  creator come from the verified session/context, never the request body;
  same-org vendor is enforced by the transactional RPC.
- **No server idempotency key exists.** Batch V3-2 closure test proves two
  rapid identical POSTs create two distinct rows. Therefore:
  - FreePi 2's synchronous in-flight fence, persisted attempt payload/identity
    before dispatch, fail-closed storage rule, exact readback (`GET
    /purchase-orders/{id}` checking `po_number` AND identity fields: org,
    vendor_id, amount, currency) and no-blind-retry unresolved state are all
    required and correct.
  - A lost response is NOT proof of failure. Do not retry POST; read back the
    exact ID if available, otherwise stop in unresolved/recovery state. A
    readback mismatch (wrong po_number/vendor/amount) is an unresolved conflict,
    never an automatic second create or overwrite.
  - The gated server-side idempotency/request-ledger proposal is in
    `V3_BATCH2_PROPOSALS.md §4`; absent authorization, the frontend fence is
    the only duplicate prevention.
- Verified locally: disposable PostgreSQL tests prove audited create/update,
  same-org vendor enforcement, tenant isolation, immutable tenancy/number/
  matched-amount fields and audit rollback; synthetic router tests prove
  org/creator binding, permission denial, foreign readback 404, and duplicate
  POST creation.

## FreePi 3 onboarding/auth confirmation

Contract-ready now (verified by synthetic tests and, where applicable,
disposable PostgreSQL):

- `GET /api/v2/onboarding/draft` and `PUT /api/v2/onboarding/draft` bind
  strictly to the authenticated user (`onboarding_drafts.user_id` RLS);
  concurrent first-save race recovers by updating the winner's row.
- `POST /api/v2/onboarding/complete` validates the ten fields in
  `OnboardingComplete`, creates the workspace/membership/settings/usage and
  marks the draft in one atomic transaction; retries return the same workspace
  and cannot duplicate owner/audit records or regrant a revoked membership.
- `POST /api/v2/members/invite`, `POST /api/v2/members/accept-invite` (body
  `{ "token": "..." }`, authenticated user) and `GET /api/v2/workspaces`
  implement invitation acceptance and workspace listing/switching (`X-Org-Id`
  must match an active membership; foreign/malformed/revoked denied).
- MFA routes (`/auth/mfa/factors`, `/enroll`, `/challenge`, `/verify`,
  `/recovery`, `/recovery-codes/regenerate`) enforce recent step-up/freshness;
  `/verify` returns generated recovery codes once on enrollment. Recovery code
  verification does **not** prove codes were saved.
- Role preferences: no onboarding role field exists today; an answer can never
  grant permissions beyond membership-derived roles.
- Limits/gaps (proposals in `V3_BATCH2_PROPOSALS.md §5`):
  - no Terms consent field/table; `OnboardingComplete.model_fields` is exactly
    the ten fields (no terms checkbox yet);
  - no onboarding-scoped invitation preview/accept route; use existing
    authenticated `/members/accept-invite`, or wait for gated preview route;
  - no durable recovery-code acknowledgement; do not display "recovery codes
    saved" as server-confirmed, and no acknowledgement endpoint exists.

## Contained integration verification (Batch V3-2)

Disposable private PostgreSQL (`/usr/lib/postgresql/16/bin` via the repo's
Unix-socket temporary fixture) was available and used; no protected local
instance, hosted DB, source `.env` or provider was touched. See
`docs/database/ticket-v3-batch2/verification-20261224.md` for exact commands,
counts and hashes.

## What remains unavailable / gated

Durable case/review persistence, expected-credit/refund lifecycle, supplier
statement import/matching, allocation/refund/statement/accrual/close mutations,
PO create idempotency, terms consent, onboarding invitation preview, recovery
acknowledgement, provider writeback, deployment and production acceptance are
not implemented. Independent acceptance is retained by Kevin. Existing
D1/D5/D7/D9 holds remain open.
