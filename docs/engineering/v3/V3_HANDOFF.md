# V3 rotation handoff

## Current milestone — read-only canonical APIs

Read all seven files before resuming. Current writer Freebuff has implemented and locally verified the read-only canonical reconciliation MVP described at the top of V3_PROGRESS.md. Actual worktree is `/home/developer/invoiai-v3-backend` on `feat/v3-supplier-reconciliation` (baseline `be57016018faab8b47f8b088525e8de148a4311e` plus publication commit `35acda5a2c946e6874fd00a6d4518375654180ba` and this docs release checkpoint; branch is pushed to `origin/feat/v3-supplier-reconciliation`).

Run focused verification from `backend/` with the synthetic CI environment (no source `.env`, no staging DB):

    pytest tests/test_v3_reconciliation_contract.py tests/test_v3_reconciliation_api.py tests/test_v3_reconciliation_suggestions.py tests/test_v3_quickbooks_evidence.py tests/test_v3_reconciliation_read_api.py tests/test_contract_documentation.py tests/test_money_parsing.py tests/test_vendor_statement_service.py tests/test_provider_contract.py tests/test_provider_import_mapping.py tests/test_ticket34_docs_exposure.py tests/test_ticket4_error_contract.py tests/test_ticket4_request_database_middleware.py tests/test_migration_parity.py -q --tb=short

Verified result at this milestone: 221 passed, 0 failed, 0 skipped, one inherited deprecation warning. The new read API suite is 21 tests. Whole-backend Ruff and 113-migration manifest parity passed; staging comparison explicitly skipped. Shared contract/fixtures: `/home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-read-v1/`; preview contract remains `/home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-preview-v1/`. Regenerated candidate OpenAPI inventory is in `docs/engineering/contracts/` (187 paths / 219 operations / 131 schemas, fingerprint `620c274c04a67427277a411b173a984275844a25dadd9c9c49b2a2065bd521f1`; pending migration digest unchanged `35:c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`).

Do not reimplement: immutable typed case/evidence schemas, preview route, QuickBooks GET evidence adapter, AI citation gate, or the new read-only source/store/canonical/workflows/route layer (`backend/app/services/reconciliation/`, additions to `backend/app/routers/reconciliation.py`, `tests/test_v3_reconciliation_read_api.py`). Do not invoke `VendorCreditService.list_for_vendor` for reconciliation reads. No migration was added and none is authorized without disposable PostgreSQL execution evidence. No durable case/review persistence, allocation/refund/statement/accrual/close mutation, provider writeback, deployment or live provider call exists. Existing AP/credit/matching financial engines are unchanged; D1/D5/D7/D9 holds remain open. The shared lock is RELEASED after publication; see `/home/developer/invoiai-v3-handoff/evidence/v3-read-api-publication-20261224.md`. Independent acceptance (Kevin retains it) and production readiness are not claimed.

Read all seven files in this directory before resuming. Scope authority is V3_MASTER_PLAN.md plus the original Product Owner instruction and verified PDF authorities when restored. Start with V3_PROGRESS.md and V3_TEST_REGISTER.md, then inspect actual branch/diff; never restart completed work merely because the writer changes.

Worktree: /home/developer/invoiai-v3-backend
Branch: feat/v3-supplier-reconciliation
Baseline: be57016018faab8b47f8b088525e8de148a4311e (published release/rc-20261206).
Current writer at this milestone: Freebuff; ownership status and release checkpoint are in V3_OWNERSHIP.md and the shared lock.

Do not reimplement: immutable typed case/evidence contracts, read-only mounted preview, bounded QuickBooks GET evidence adapter and AI citation linkage gate are present and tested. See V3_PROGRESS.md and V3_CONTRACTS.md for exact limitations. Only backend/app/main.py's router registration changes inherited application code; financial engines and migrations remain unchanged.

Next dependency: restore the two original PDFs and full detailed backend campaign/protocol text, verify the supplied hashes, and map authoritative supplier/PO/advance/credit/refund/statement sources and lifecycle rules before designing durable financial mutations. Do not implement from FreePi 2's frontend proposal alone. It is not approval for booked-is-cash semantics or a new ledger. Existing cases GET remains unavailable.

Focused repeat command (with synthetic CI environment, not source .env): from backend/, pytest tests/test_v3_reconciliation_contract.py tests/test_v3_reconciliation_api.py tests/test_v3_reconciliation_suggestions.py tests/test_v3_quickbooks_evidence.py tests/test_contract_documentation.py -q --tb=short. This session used /home/developer/InvoiAI/.venv/bin/python with the synthetic environment shape in .github/workflows/backend-ci.yml via /home/developer/.hermes/cache/scratch/v3_test_runner.py. Scratch helpers can expire; use the documented CI test environment if absent. No source env or hosted DB variables.

Blockers: unseen full protocol/PDF specification; provider runtime access and paid AI calls unauthorized; hosted migrations/deployment unauthorized. Missing PDFs do not block independently specified typed validation.

Shared frontend contract: /home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-preview-v1/. Generated full candidate OpenAPI/inventory in docs/engineering/contracts. Final source/test hashes and execution receipt will be under shared handoff evidence. No commit/push made; HEAD alone is not the V3 candidate identity.

No release claim, commit, push or live provider action authorized. On rotation, prior writer must stop/release the new worktree before another writer claims it. Record focused command, source identity, actual result and next step at every meaningful milestone.

## Batch V3-2 closure — 2026-12-25

Current writer: Freebuff (successor to the interrupted OpenCode session). Source identity:
`e94c802` plus the Batch V3-2 working tree described in V3_PROGRESS.md. Read
`V3_BATCH2_FRONTEND_INTEGRATION.md` for what FreePi 1–3 can consume and
`V3_BATCH2_PROPOSALS.md` for the gated schema work that must not be started without approval.

New in this session: scoped reconciliation totals are corrected (see V3_CONTRACTS.md and the
shared `SCOPED_TOTALS.md`), the invitation acceptance response carries `org_id`/`user_id`/`role`,
and onboarding completion recovery is documented and proved. New tests:
`tests/test_v3_scoped_financial_totals.py`, `tests/test_v3_onboarding_recovery.py`, two tests in
`tests/test_ticket4_invitation_plumbing.py`, one concurrent-acceptance test in
`tests/test_ticket4_invitation_postgres.py`, one in-flight completion test in
`tests/test_ticket10_onboarding_completion_postgres.py`.

Isolated runtime for the frontend acceptance lane: `http://127.0.0.1:8897` (current source,
existing staging environment, started from `/tmp/v3-run-backend.sh`). The shared preview API on
`:8812` still serves the obsolete 22 December build and must not be used as current-source
evidence.

Next dependency: the authenticated acceptance window (needs an authorized synthetic staging
credential), then Kevin's independent review.
