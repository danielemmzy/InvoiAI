# V3 test register

Initialization: Git fsck --connectivity-only --no-dangling exit 0; new worktree git status --short empty; branch feat/v3-supplier-reconciliation. These are repository checks, not product tests.

V3-01 milestone A: 31 passed in combined contract/money parser cohort; see V3_PROGRESS.md for exact command and RED/GREEN sequence. Changed-file Ruff passed. Product tests do not establish hosted acceptance. Historical release evidence (3415 passed, 10 skipped in its published record) is inherited, not fresh V3 acceptance.

Required V3 matrices: missing/zero/invalid Decimal and currency, immutable evidence, supplier/PO/tenant identity, exact version, duplicate request replay and conflicting key, allocation races, already-netted double deduction, expected versus issued credit, confirmed versus unconfirmed refund, partial/rejected/uncertain delivery, statement coverage/mixed currencies, authorization and RLS, audit failure rollback, bounded performance, read-only provider adapter, evidence-linked AI recommendations.

Each entry must record command, intended RED, actual GREEN, scope, source/test hashes or Git identity, environment and limitations. Missing binaries/setup errors are not behavioral RED. Hosted tests are not authorized. Never reuse source/default env secrets.

## Final candidate verification — 2026-12-24

Command (backend/ working directory; existing Python 3.13.9 interpreter, fresh synthetic CI-shaped environment, INVOIA_ENV_FILE=/dev/null, loopback-only fake provider settings):

    pytest tests/test_v3_reconciliation_contract.py tests/test_v3_reconciliation_api.py tests/test_v3_reconciliation_suggestions.py tests/test_v3_quickbooks_evidence.py tests/test_contract_documentation.py tests/test_money_parsing.py tests/test_vendor_statement_service.py tests/test_provider_contract.py tests/test_provider_import_mapping.py tests/test_ticket34_docs_exposure.py tests/test_ticket4_error_contract.py tests/test_ticket4_request_database_middleware.py -q --tb=short --junitxml=/home/developer/.hermes/cache/scratch/v3-integrated.xml

Actual: 196 passed, 0 failed, 0 errors, 0 skipped, 11.12 seconds, one pre-existing FastAPI/Starlette deprecation warning. The synthetic runner used is /home/developer/.hermes/cache/scratch/v3_test_runner.py. No hosted DB, production service, real invoice, payment or paid/model provider invoked. Final JUnit counts and source/test hashes are recorded in the shared evidence candidate manifest/receipt, not inferred from historical totals.

Static: ruff check app tests scripts — all checks passed. Local manifest parity — 113 migrations in lexical order; staging comparison explicitly skipped (not authorized/configured). git diff --check and git fsck --connectivity-only --no-dangling passed. Exact protected baseline diff for migrations/schema, payment services, vendor-credit service, money parser and matching service was empty against be57016018faab8b47f8b088525e8de148a4311e.

Performance: 500 synthetic snapshots, 20 sequential pure preview runs, median 8.448 ms/max 36.016 ms; 16 concurrent thread calls produced identical outputs. Not hosted/HTTP performance, durable database concurrency or idempotency acceptance.

Review: author self-review using Ponytail Review and scoped verification; no independent reviewer/subagent (prohibited). Confirmed and fixed malformed metadata/falsey refs/wrong-resource empty-page ambiguity in the new provider adapter via RED/GREEN tests. No financial or receipt hold was closed. Full historical backend suite, CI, RLS/database race/audit rollback, authenticated staging, live QuickBooks, model quality and all four full workflow acceptance remain NOT VERIFIED.

## Read-only canonical reconciliation milestone — 2026-12-24

Command (backend/ cwd, synthetic CI-shaped environment via `/home/developer/.hermes/cache/scratch/v3_test_runner.py`, `INVOIA_ENV_FILE=/dev/null`, loopback fake provider values, no source env/DB):

    pytest tests/test_v3_reconciliation_contract.py tests/test_v3_reconciliation_api.py tests/test_v3_reconciliation_suggestions.py tests/test_v3_quickbooks_evidence.py tests/test_v3_reconciliation_read_api.py tests/test_contract_documentation.py tests/test_money_parsing.py tests/test_vendor_statement_service.py tests/test_provider_contract.py tests/test_provider_import_mapping.py tests/test_ticket34_docs_exposure.py tests/test_ticket4_error_contract.py tests/test_ticket4_request_database_middleware.py tests/test_migration_parity.py -q --tb=short --junitxml=/tmp/opencode/v3-integrated.xml

Actual: **221 passed, 0 failed, 0 skipped** in 32.30s, one inherited Starlette/httpx deprecation warning. JUnit XML has tests=221, errors=0, failures=0, skipped=0. New read API file alone: 21 passed. No hosted DB, staging, real provider, invoice, payment, credit mutation or model call invoked; test double rejects any attempted insert/update/delete/upsert. RED/GREEN during implementation covered missing/foreign scope, required/stale version, malformed money/currency/precision, known-zero vs missing, duplicate advance exclusion, missing currency partial states, missing invoice evidence awaiting cases, credit missing amount not confirmed, credit read without expiry mutation, and statement/refund unavailability.

Static: `ruff check app tests scripts` passed; `git diff --check` passed; local manifest parity `[OK] 113 migrations listed in lexical order` with staging comparison explicitly `[SKIP]` (not configured/authorized). Contract package regenerated: 187 paths / 219 operations / 131 schemas; source fingerprint `620c274c04a67427277a411b173a984275844a25dadd9c9c49b2a2065bd521f1`; pending migration digest unchanged `35:c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`. No migration/schema file changed.

Still unverified: real PostgreSQL RLS/pagination/race/idempotency, hosted auth/permissions, durable case/review persistence, financial writeback/allocation/refund/close, live QuickBooks/accounting mapping, independent acceptance (Kevin retains it) and production readiness. Existing D1/D5/D7/D9 holds remain open. Covering matrix entries (missing/zero/invalid Decimal+currency, immutable evidence, supplier/PO/tenant identity, exact version, read-only, already-netted, expected/booked/refund distinction, partial delivery, statement unavailability, authorization) are local synthetic producer verification only.

## Batch V3-2 closure — 2026-12-25

Environment: synthetic CI-shaped variables only (`ENVIRONMENT=testing`, loopback/fake provider
values, `INVOIA_TEST_PG_BIN=/usr/lib/postgresql/16/bin`), interpreter
`/tmp/pc-venv/bin/python`, no source `.env`, no source database, no provider call. PostgreSQL
tests use the repository's disposable Unix-socket fixture.

Command (backend/ cwd):

    pytest tests/test_v3_reconciliation_api.py tests/test_v3_reconciliation_contract.py \
      tests/test_v3_reconciliation_read_api.py tests/test_v3_reconciliation_suggestions.py \
      tests/test_v3_scoped_financial_totals.py tests/test_v3_batch2_closure.py \
      tests/test_v3_onboarding_recovery.py tests/test_v3_quickbooks_evidence.py \
      tests/test_ticket4_ac7_atomic_workspace.py tests/test_ticket4_ac7_invitation_lookup.py \
      tests/test_ticket4_ac7_purchase_order.py tests/test_ticket4_ac7_workspace_plumbing.py \
      tests/test_ticket4_invitation_plumbing.py tests/test_ticket4_invitation_postgres.py \
      tests/test_ticket4_membership_routes.py tests/test_ticket4_workspace_revocation.py \
      tests/test_ticket4_workspace_bootstrap_postgres.py tests/test_ticket10_accounting_options.py \
      tests/test_ticket10_onboarding_completion_postgres.py tests/test_member_seats.py \
      tests/test_member_service_audit.py tests/test_onboarding_schema.py \
      tests/test_workspace_currency.py -q

Actual: **297 passed, 0 failed, 0 skipped** in 20.47s, one inherited Starlette/httpx
deprecation warning. Ruff `check app tests`: all checks passed.

### New release-question tests

| File | Tests | Release question |
|---|---|---|
| `test_v3_scoped_financial_totals.py` | 7 | Does a supplier/PO-scoped response report only scoped money, and do its counts, cases and totals agree? |
| `test_v3_onboarding_recovery.py` | 3 | Can a draft save erase a committed completion, and does the draft response carry the completion state verbatim? |
| `test_ticket4_invitation_plumbing.py` (+2) | 2 | Does the acceptance response bind the exact organization and principal, and does a wrong user get 403 without consuming the invitation? |
| `test_ticket4_invitation_postgres.py` (+1) | 1 | Do two simultaneous accepts of one token activate exactly one membership and one audit row? |
| `test_ticket10_onboarding_completion_postgres.py` (+1) | 1 | Is an in-flight completion invisible to a draft read, and visible with the same workspace after commit? |

### RED → GREEN, scoped totals

Against `git show HEAD:backend/app/services/reconciliation/workflows.py` (the pre-correction
file), `tests/test_v3_scoped_financial_totals.py` gives **4 failed, 3 passed**; the
organization-totals test passes in both, as required. After the correction: 7 passed.

### Not covered here

Authenticated mounted acceptance, RLS behaviour on the hosted database, the five-scenario
matching campaign, durable case/review persistence, provider writeback, deployment and
independent acceptance (Kevin) remain unverified. Producer evidence is not acceptance.
