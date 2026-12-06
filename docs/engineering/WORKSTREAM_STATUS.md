# Workstream status — reconciled, per criterion (session 22, final gate)

Every workstream from the session-19 brief, broken into individual acceptance criteria, each with a
status and the evidence that decides it. This replaces the grouped "unchecked" items that kept
reappearing in the checkpoint.

Status values: **verified** (implemented and proved by a named test), **insufficiently verified**
(implemented, evidence weaker than the claim), **partial**, **not implemented**, **hosted acceptance**
(only provable against a hosted service), **blocked** (external dependency). The four owner decisions
are all implemented; nothing in this document is waiting on a product decision any more.

Run of record: **`3415 passed, 10 skipped, 0 failed`** (session 22 final, on the upgraded dependency
set). The earlier sessions' runs are recorded in
`docs/engineering/audit/TEST_QUALITY_REPORT.md`.

---

## A. Document lifecycle (intake → OCR → review → routing → retention → export)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| A1 | Upload accepts every supported file type and records one document per accepted file | verified | `test_authoritative_upload_contract.py` (21) |
| A2 | OCR runs as a background task and a lost task is recovered | verified | `test_authoritative_worker_recovery.py::test_a_document_whose_extraction_never_started_is_redispatched` + 6 negative cases (sweep bounded, oldest-first, quarantined/outbox/terminal excluded, scheduled) |
| A3 | Classification routes each document type to a workflow | verified | `test_extraction_quality.py::test_document_type_accuracy` (28-case corpus, 6 document types) |
| A4 | Capture is persisted atomically and a stale extraction cannot overwrite a newer one | verified | `test_authoritative_ap_journeys.py` (19) — two competing extractions, stale extraction, human correction kept |
| A5 | Human review can accept or decline intake, with audit | verified | `test_ticket4_document_actions.py` (accept/decline/archive matrix) |
| A6 | Quarantined documents are stored, never queued for OCR | verified | `test_authoritative_email_webhook_recovery.py::test_an_unauthenticated_sender_quarantines`; `test_authoritative_worker_recovery.py::test_a_quarantined_document_is_never_redispatched` |
| A7 | Retention boundaries and legal holds are enforced in the database | verified | `test_ticket5_retention_postgres.py`; retention triggers in the chain (`ticket5_deny_document_delete`, `ticket5_guard_retained_object_change`) asserted by the postflight §7.4 |
| A8 | Export produces a file for a completed document | verified | `test_document_export_timestamp.py`, `test_csv_exporter_enum_serialization.py`, `test_export_service_optional_google.py` |
| A9 | A failed document can be retried from the UI, a run that died mid-flight is recovered, and the obsolete run cannot overwrite the replacement | **verified** (session 22) | #35: dispatch into the workers' queue states, `ticket54_requeue_stalled_processing` requeues **and bumps `capture_version`** so the dead run is refused; `test_authoritative_document_dispatch.py` (18) + release-gate fences (8). Contract: `ap-financial-contract.md` §7 |

## B. Extraction and classification quality

| # | Criterion | Status | Evidence |
|---|---|---|---|
| B1 | Field extraction measured on a corpus with metrics, not assertions | verified | `test_extraction_quality.py` (58) — 28 cases / 106 fields, accuracy 1.0, incorrect 0.0 |
| B2 | Missing-field detection separately measured (absent ≠ zero) | verified | same harness, `missing_field_detection` metric |
| B3 | False acceptance and false review measured separately | verified | same harness (`false_acceptance` 0, `false_review` 0) |
| B4 | Multi-page, decimal-comma, two tax rates, negative credit note, purchase order, part-paid, unreadable total, empty extraction, high-confidence-without-total, contradictory totals | verified | `tests/fixtures/extraction_cases.json` (28 cases) |
| B5 | Ambiguous separator resolved **and reported** | verified | `parse_amount_detailed`; corpus case `ambiguous-grouping` |
| B6 | Conflicting currency indicators require review | verified | `currencies_in_text`; corpus case `conflicting-currency-indicators` |
| B7 | High confidence never overrides missing or contradictory evidence | verified | `test_extraction_quality.py::test_high_confidence_never_overrides_missing_or_contradictory_evidence` |
| B8 | Real OCR-engine accuracy | **hosted acceptance** | no OCR provider is called in this environment; the harness doubles the provider and measures the reconciliation downstream of it |

## C. Financial precision at the real boundary

| # | Criterion | Status | Evidence |
|---|---|---|---|
| C1 | Wire floats are converted exactly (`Decimal(repr(v))`) everywhere money is read from a provider payload | verified | `money.py` `parse_money`; `test_money_parsing.py` (13) |
| C2 | Money **read back** from the database is guarded, not trusted | verified | `wire_decimal`; `test_money_boundary.py` (11) — measured that `numeric(15,2)` fits the double's 15-digit budget exactly |
| C3 | A value the decoder could not carry is refused, not rounded | verified | `test_money_boundary.py::test_a_value_beyond_the_decoder_is_refused_rather_than_rounded` |
| C4 | One amount parser for localised text | verified | `number_parsing.parse_amount`; `test_number_parsing.py` (36) |
| C5 | Provider payloads carry decimal-exact strings | verified | `test_provider_import_mapping.py`; `test_ticket26_provider_payload_exactness.py` |
| C6 | Per-currency minor units (e.g. JPY 0 places, KWD 3) | **not implemented** | the schema is `numeric(15,2)`; every currency is stored with two places. Not a defect for the current scope (no 0/3-place currency in the supported set), but it is a real limitation and is recorded rather than claimed |

## D. Email and batch ingestion

| # | Criterion | Status | Evidence |
|---|---|---|---|
| D1 | Signed inbound webhook: one delivery = one document = one charge | verified | `test_authoritative_email_webhook_recovery.py` (11) |
| D2 | Replay adopts the existing document instead of charging twice | verified | same file + `test_authoritative_upload_contract.py` |
| D3 | Two concurrent deliveries create one document | verified | same file (`test_two_concurrent_deliveries_...)` |
| D4 | Duplicate attachment is reported, not raised at the provider | verified | `rejected:` list (INV-F92) |
| D5 | Batch identity derives from the file's own hash + occurrence, not the index | verified | `test_authoritative_ingestion_recovery.py` (14): reorder, subset, two identical files, changed payload |
| D6 | Allowance reservation is refunded on failure and on abandoned leases | verified | `test_authoritative_worker_recovery.py` (refund / grace period) |
| D7 | Crash after the object is stored but before the row is committed is resumable | verified | `test_authoritative_ingestion_recovery.py::test_a_crash_after_the_object_is_stored_is_resumable` |

## E. Supplier credit lifecycle

| # | Criterion | Status | Evidence |
|---|---|---|---|
| E1 | Create, apply (full and partial), cancel, audit | verified | `test_authoritative_vendor_credits.py` (13) |
| E2 | Over-credit, over-bill, cross-vendor, cross-currency, non-payable bill refused | verified | same file |
| E3 | Two credits cannot overpay one bill; one credit cannot be spent twice (concurrency) | verified | same file |
| E4 | A credit cannot be applied after the bill is fully credited | verified | `test_authoritative_credit_payment_interaction.py` |
| E5 | A fully credited bill cannot **start** payment, and a partly credited bill is prepared at the payable | **verified** (session 21) | #31 + #34; `test_authoritative_credit_payment_interaction.py` (12) |
| E6 | A stale instruction can never be released; it must be cancelled and replaced | **verified** (session 21) | `ticket31_guard_payment_instruction` + `ticket50_guard_payment_balance` (#34); `test_authoritative_credit_payment_interaction.py` (12) — credit after preparation, credit before release, release after credit, cancellation + replacement |
| E7 | Credits are represented in the ERP payload | **not implemented** | no provider payload carries a credit; needs provider work and acceptance |
| E8 | Credit settlement is not represented as cash payment | verified | a credit writes `vendor_credit_applications` and `amount_due`, never `payment_instructions` (interaction suite) |

## F. Purchase order and goods receipt

| # | Criterion | Status | Evidence |
|---|---|---|---|
| F1 | PO and receipt link to the bill; three-way match decides approval | verified | `test_authoritative_ap_journeys.py` (matching journeys), `test_ap_journey_postgres.py` |
| F2 | Receipt quantities are recorded as received | verified | `goods_receipt_lines` write path |
| F3 | Over-receipt is recorded, flagged and blocks payment readiness until an authorized resolution **that covers the excess being paid** | **verified** (session 22) | #32: generated `over_receipt_quantity`, scoped `over_receipt_scope` stamped by trigger, `ticket51_over_receipt_open`, refusal in `ticket25_grant_payment_ready`; `test_authoritative_over_receipt.py` (17) + `test_authoritative_release_gate_fences.py` (8) |
| F4 | PO quantity column shape is correct (the earlier `quantity_ordered` defect) | verified | `test_authoritative_schema_compatibility.py` |

## G. Exception and waiver integrity

| # | Criterion | Status | Evidence |
|---|---|---|---|
| G1 | Exceptions are raised with variance text and an amount | verified | `test_exception_variance_contract.py`; `20261218_ticket42_exception_variance_text.sql` |
| G2 | Waiver is recorded with an actor, a reason and an audit event | verified | `test_authoritative_ap_journeys.py` (waiver journey) |
| G3 | A waiver binds to the reviewed financial evidence (bill **and** receipt/order evidence) and processing generation; a stale waiver cannot satisfy a review | **verified** (session 22) | #33: evidence digest over header, lines, PO lines and confirmed receipts; stamping trigger, `ticket52_stale_waivers`, refusal in the grant, `checks.waivers_current` in authorization; `test_authoritative_waiver_evidence.py` (11) + release-gate fences (8) |
| G4 | A material change forces re-approval | verified | digest + `ticket23_guard_financial_child`; `test_authoritative_billing_fence.py`, journeys |

## H. Approval and payment preparation (no money movement)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| H1 | Approval writes a financial digest and binds the version | verified | `test_ticket31_payment_version_binding_postgres.py`; journeys |
| H2 | A payment instruction is bound to the approved version and cannot drift | verified | same + `test_ticket31_*` |
| H3 | One live instruction per bill | verified | partial unique index; interaction suite (second instruction refused) |
| H4 | Payment authorisation prerequisites are enforced at release | verified | `ticket31_guard_payment_instruction` release branch; whole-system journey |
| H5 | Payment execution / money movement | **out of scope by design** | no provider adapter is configured; the webhook route is fail-closed `503` |

## I. ERP integration

| # | Criterion | Status | Evidence |
|---|---|---|---|
| I1 | Sync attempt history with latest-attempt ordering and retry codes | verified | `test_authoritative_erp_history_api.py` (24) |
| I2 | Machine-readable refusals (not approved, already synchronised, reconciliation, in progress, backoff, retry not allowed) | verified | same |
| I3 | Retry bounded; slow provider answers "still running" | verified | same |
| I4 | Claim/lease prevents two workers syncing one bill | verified | `test_erp_claim_concurrency_postgres.py`, `test_authoritative_worker_recovery.py` (expired lease reclaimed) |
| I5 | Provider mappers produce valid domain models | verified | `test_provider_import_mapping.py` (16) — INV-F108 |
| I6 | Live QuickBooks/Xero sandbox round trip | **hosted acceptance** | no hosted provider credentials in this environment |

## J. Auth and credential lifecycle

| # | Criterion | Status | Evidence |
|---|---|---|---|
| J1 | Password reset requires a fresh session (credential change) | verified | `test_auth_password_recovery_contract.py` (17); `is_fresh_session`; 15-minute window |
| J2 | MFA: single-use recovery codes, regeneration, step-up | verified | `test_authoritative_mfa.py` (13) — two concurrent redemptions, exactly one wins |
| J3 | Session revocation and rate limiting | verified | `test_ticket4_ac2_session_revocation.py` |
| J4 | Provider-side recovery-link expiry and MFA enrolment | **hosted acceptance** | Supabase auth facts this environment cannot observe |

## K. Storage, previews, retention

| # | Criterion | Status | Evidence |
|---|---|---|---|
| K1 | Signed URLs are short-lived (300 s) and scoped | verified | `docs/engineering/contracts/frontend-handoff.md`; upload contract |
| K2 | A document may exist without a preview URL (`string \| null`) | verified | nullable column + response schema; `test_authoritative_schema_compatibility.py` |
| K3 | Preview renewal endpoint with a fresh bounded-lifetime URL and explicit unavailable states | **verified** (session 21) | `POST /api/v2/documents/{id}/preview`; `test_authoritative_preview_renewal.py` (12) — success, 404 other tenant, quarantined, archived, no path, foreign path, object missing, storage outage, permission |
| K4 | Retention and legal holds | verified | `test_ticket5_retention_postgres.py`; postflight §7.4 |

## L. Billing and entitlement

| # | Criterion | Status | Evidence |
|---|---|---|---|
| L1 | Webhook is recorded, retried and fenced against out-of-order delivery | verified | `test_authoritative_billing_fence.py` (6), `test_authoritative_billing_lifecycle.py` (9) |
| L2 | Upgrade/downgrade move the plan **and** the enforced allowance | verified | same (INV-F96) |
| L3 | Cancellation moves the org to free and free's allowance | verified | same |
| L4 | Usage above a downgraded limit reads over-limit without invalidating documents | verified | same |
| L5 | Duplicate event changes nothing; equal timestamps keep plan and row agreeing | verified | same |
| L6 | Live Stripe sandbox event delivery | **hosted acceptance** | no Stripe test key in this environment's authorised scope |

## M. Worker and scheduler topology

| # | Criterion | Status | Evidence |
|---|---|---|---|
| M1 | Every pipeline stage has a bounded, scheduled sweep | verified | `test_authoritative_worker_recovery.py::test_the_recovery_sweep_is_scheduled`; schedule table in `periodic_jobs.py` |
| M2 | Sweeps are narrow (lease, age, quarantine, outbox ownership) | verified | same file, 6 negative cases |
| M3 | Duplicate delivery does not double-apply | verified | ingestion recovery + email webhook suites |
| M4 | Lease takeover for a dead worker | verified | ERP lease + email claim takeover |
| M5 | Scheduler runs under a real Redis/worker deployment | **hosted acceptance** | no hosted worker runtime |

## N. Observability

| # | Criterion | Status | Evidence |
|---|---|---|---|
| N1 | Structured error contract with `error_id`/`request_id` | verified | `error_handler.py`; every error test asserts the shape |
| N2 | Ticket 6 observability coordination with ChatGPT | **blocked** | owned by another agent; this session added no metrics and touched no Ticket 6 file |

## O/P/Q. Frontend contract reconciliation and delivery

| # | Criterion | Status | Evidence |
|---|---|---|---|
| O1 | Machine-readable contract package generated from the served app | verified | `scripts/generate_contract_package.py`; `test_contract_documentation.py` (13) |
| O2 | Human contracts for upload, ERP, errors, amounts, handoff | verified | `docs/engineering/contracts/*.md` |
| O3 | Contract comparison against the frontend branch | **blocked** | `feat/stitch-frontend-integration` is not in this clone |
| O4 | Sanitised handoff bundle | verified | session 20 bundle, `docs/engineering/contracts/HANDOFF.md` |

## R. Authoritative journeys

| # | Criterion | Status | Evidence |
|---|---|---|---|
| R1 | End-to-end AP journeys on the authentic schema | verified | `test_authoritative_ap_journeys.py` (19) |
| R2 | Whole-system journey with real routes | verified | `test_whole_system_journey.py` (7) |
| R3 | Credit × payment interaction matrix | verified | `test_authoritative_credit_payment_interaction.py` (9, new) |

## S. Performance

| # | Criterion | Status | Evidence |
|---|---|---|---|
| S1 | Query budgets measured on the authentic schema | verified | `test_authoritative_performance.py` — supplier statement 43.6 ms, invoice history 13.7 ms, exception queue 15.8 ms, AP status 14.1 ms (opt-in `INVOIA_REHEARSAL_PERF=1`) |
| S2 | Performance on hosted hardware | **hosted acceptance** | not measurable here |

## T. Security and dependency closure

| # | Criterion | Status | Evidence |
|---|---|---|---|
| T1 | Lint clean | verified | `ruff check app tests` — zero findings (the ten inherited `F401`s removed this session) |
| T2 | Privilege boundaries on money-moving functions | verified | postflight §8.6; `test_authoritative_*` privilege cases (superuser bypass handled with `set role`) |
| T3 | Dependency vulnerability scan | **blocked** | no approved scanner installed; see `docs/engineering/DEPENDENCY_SCAN_STATUS.md` |
| T4 | Secrets never in the repository or the contract package | verified | contract package generator strips servers; handoff bundle contains no env/credential file |

## U. Ticket 1–39 backlog

| # | Criterion | Status | Evidence |
|---|---|---|---|
| U1 | Tickets 1–39 have their acceptance criteria covered by a named test | verified | tracker in `docs/AP_MVP_TICKET_PROPOSAL.md`; evidence files under `docs/database/ticket-*` |
| U2 | Ticket 4 targeted regression only | verified | `test_ticket4_*` suites |
| U3 | AP-first scope preserved (no unapproved expansion) | verified | this session added no product surface; the only new script is the migration packager |

## V. Final migration engineering

| # | Criterion | Status | Evidence |
|---|---|---|---|
| V1 | Inventory and every file hash verified | verified | `migration_package.py verify`; `test_staging_migration_procedure.py` |
| V2 | Chain rehearsed against the authentic baseline | verified | template rebuild 97/1717/292; payload rehearsal identical |
| V3 | Replay behaviour of every file known | verified | `test_authoritative_migration_idempotency.py` (7); runbook §13 |
| V4 | Ledger atomicity demonstrated | verified | `test_staging_migration_procedure.py` (17, new) |
| V5 | The operator procedure itself rehearsed end to end | verified | same file: preflight on the predecessor schema, ordered payload application, per-file ledger check, postflight, duplicate refusal, failing statement, failed ledger insert, interrupted connection, resume |
| V6 | Every file's transaction control known | verified | `migration_package.py` transformation record; exactly 5 files transformed, none with `VACUUM`/`CONCURRENTLY`/`CREATE DATABASE`, #28/#30 add enum values without using them |

## W. Release source integration

| # | Criterion | Status | Evidence |
|---|---|---|---|
| W1 | Exact source a deployment needs is identified | verified | `release-candidate-source-inventory.md` |
| W2 | Fresh-install compatibility (INV-F39) | **implemented, publication blocked** | `backend/tests/support/fresh_install_check.sh` restores the baseline artefact, applies the 31 payloads and asserts `97/1717/292` with 31 ledger rows — verified locally. Publishing the baseline artefact and the CI job is owner-gated (`RELEASE_SOURCE_PLAN.md` §2–§3) |
| W3 | CI covers the published source | **blocked** | the VPS working tree is not published; no CI run can cover it (see `docs/engineering/RELEASE_SOURCE_PLAN.md`) |

## X. Regression and mutation

| # | Criterion | Status | Evidence |
|---|---|---|---|
| X1 | Full suite green at the release checkpoint | verified | session-20 run recorded in `TEST_QUALITY_REPORT.md` |
| X2 | Mutations that change behaviour are caught | verified | `TEST_QUALITY_REPORT.md` mutation table (F88/F89/F93/F96/F101/F104/F105/F106/F107) |
| X3 | The ten skips are individually accounted for | verified | `TEST_QUALITY_REPORT.md` §session 20 |

## Y. Staging reconciliation (read-only)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| Y1 | Ledger boundary confirmed read-only | verified | `20261204102949`, `ticket4_embedding_caller_read` (read this session) |
| Y2 | Ledger schema recorded for the execution procedure | verified | `version` PK, `idempotency_key` UNIQUE, plus `statements`/`name`/`created_by`/`rollback` |
| Y3 | Production never touched | verified | no call to `lyjvctomtlqqqivjjrzc` in any session |

## Z. Final approval package

| # | Criterion | Status | Evidence |
|---|---|---|---|
| Z1 | Corrected, executable runbook | verified | `staging-readiness-package-20261206.md` (rewritten §4–§13) |
| Z2 | Atomic ledger procedure demonstrated | verified | §9.3 of the runbook; rehearsal suite |
| Z3 | Owner approval naming the digest | **owner authorisation** | pending; the verdict stays NO-GO until then |

---

## Session 22 — final numbers (release gate)

* Pending chain **35 files**, digest `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`.
* Dependency scan: **0 Python advisories, 0 Node vulnerabilities** after 17 pins were raised
  (`DEPENDENCY_SCAN_STATUS.md`), kept by `test_dependency_floor.py` (19).
* Release-gate verification: `test_authoritative_release_gate_fences.py` (8) — three defects found and
  corrected, one lock boundary confirmed already correct.
* Post-chain shape `97` / `1722` / `299`; fresh install from the baseline artefact verified with the
  35 payloads.
* Frontend bundle 10 files / 57,108 bytes / `700f00ca…`.
* Regression: see the checkpoint (session 22).

## Session 21 — final numbers

* Pending chain **35 files**, digest `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`.
* Regression **3388 passed, 10 skipped, 0 failed** (1075.87 s); `ruff check app tests scripts` clean.
* Fresh install from the sanitised baseline artefact + 35 payloads → `97/1722/299`, 35 ledger rows
  (`tests/support/fresh_install_check.sh`, verified after the last change).
* Frontend bundle 10 files / 57,108 bytes / `13b2eb7e…`; surface 174 paths / 206 operations /
  123 schemas.
* Remaining release blockers are the ones that need a hosted service or an owner signature; see the
  table at the end of this file.

## Session 21 — the four owner decisions, implemented

| Decision | What was built | Evidence |
|---|---|---|
| 1. Over-receipt | derived excess column, per-order-line aggregation across receipts, refusal in the payment-readiness grant, `over_receipt` exception raised by matching, authorized resolution unblocks | `test_authoritative_over_receipt.py` (17) |
| 2. Waiver evidence | evidence + generation stamped by a trigger (insert **and** update), stale-waiver function, refusal in the grant and `checks.waivers_current` in authorization, history preserved | `test_authoritative_waiver_evidence.py` (11) |
| 3. Preview | `POST /documents/{id}/preview`, six distinguishable refusals, no pipeline side effects | `test_authoritative_preview_renewal.py` (12) |
| 4. Net payable | instruction records the payable, release refuses a stale amount, cancellation + replacement path, immutable financial identity, no cash-payment representation | `test_authoritative_credit_payment_interaction.py` (12) |

**Workstream A9 (durable dispatch)** was closed the same way: rather than inventing a queue, the
workers' existing poll (`status='pending'` for extraction, `status='ocr_complete'` for analysis) was
declared the contract, so a dispatch is a committed state transition. A stalled run is recovered by
`sweep` on a five-minute cron.

Additional criteria closed by the same work: **C?** none; **H6** (a payment instruction may not be
released for an amount that is no longer owed) — verified above; **V7** (the package manifest must
include every pending file regardless of its date prefix) — verified by
`test_staging_migration_procedure.py` against a 34-file manifest.

## Deliberately closed items (not defects)

* **`analyze`/`retry` document actions stay refused (`55000`).** Eight other pipeline stages have a
  recovery sweep; extraction and analysis are dispatched as tasks with no durable queue. Wiring the
  button without that queue would create exactly the dead end `DocumentService.retry_processing`
  already demonstrates (`pipeline_stage='intake'` with `status='failed'` has no consumer). The
  correct next step is a durable dispatch contract, not an unlock.
* **No payment execution.** The platform prepares payments; it does not move money. The webhook route
  is fail-closed until a signature-verifying provider exists.
* **No credit representation in ERP payloads.** Adding it is provider work with its own acceptance,
  not a configuration change.

## The finite list of what is left

1. **Owner decision 4** (credited-bill amount) — the only open item with a live money risk.
2. **Owner decisions 1, 2, 3** — behaviour is documented and pinned; approving them creates work, not
   safety.
3. **Hosted acceptance** — provider sandbox (QuickBooks/Xero), hosted Auth/SMTP/Stripe/object store,
   OCR engine accuracy, hosted performance, hosted worker runtime.
4. **INV-F39 / CI** — owner-gated publication of the release source.
5. **Dependency vulnerability scan** — needs an approved scanner (see
   `DEPENDENCY_SCAN_STATUS.md`).
6. **Frontend comparison** — needs `feat/stitch-frontend-integration` in the clone.
