# Ticket 4 — D1–D7 remediation and central error handling (2026-12-04)

## Continuation checkpoint — AC7 submission routing

The D6 apply and corrected hosted run are recorded in
`ticket-04-d6-staging-apply-20261204.md` and `ticket-04-hosted-acceptance-20261204.md`.
Those records supersede the infrastructure blockers in the original remediation
below. The corrected run passed AC2, AC3 and AC6; AC7 submission alone returned
403, and AC4 consumer completion plus BFF/outage probes were not run.

The fixed worker checks `finance:manage` using the request's caller JWT and
reads the invoice, analysis and vendor in caller scope. Only the worker reads
same-tenant private approval rules and approver membership (including scoped
supervisor lookup). The plan is evaluated from the same rule snapshot that SQL
rechecks at commit. Only the worker can attest; only the caller can commit.
No table grants, RPC grants, migrations, API credentials or public routes changed.

Focused verification: the worker HTTP regression reproduced 403 `FORBIDDEN`
before the fix. After the fix, **89 passed** across the submission, routing,
workflow, approval-transaction, membership and migration-parity modules using
disposable PostgreSQL 17.12. Tests covered authorized submit, permission and
inactive-member denial, foreign/unavailable access, idempotent replay, private
rules/attestation ACLs, changed rules, and rollback of financial writes and plan
consumption on audit failure. Changed Python files passed Ruff. No repeat of the
full suite or D6 apply was needed. Current closure verdicts are in
`ticket-04-hosted-acceptance-decision-20261204.md`.

The controlled HTTP outage follow-up exposed raw provider exceptions in server
logs, including a synthetic refresh token from a traceback. Known PostgREST and
transport exceptions now reach the central error handler without server rethrow;
structured logs omit raw exceptions, chains and locals. The provider-fault tests
were red before the fix; all **35** focused cases passed afterwards. The **32**
dev HTTP probes found neither private diagnostic nor synthetic refresh token in
logs. D3/D7 status mapping passed against the controlled upstream and the
staging-backed SDK-fault run. The later BFF fix preserves the session on 503,
keeps revocation behavior, and passed focused tests plus dev and standalone
HTTP probes. See the hosted decision for the final evidence and cleanup.

The owner-approved staging follow-up passed AC7 end to end using the corrected
worker. The former 403 became 200; an idempotent retry reused the single audited
workflow. Coding, resolve/waive and reset/dispatch were verified via HTTP and
owner readback, with rollback independently verified. See the hosted decision
for run `t4hermes-21f0e26e0641` and the cleanup proof.

## Original remediation checkpoint

Status: **implemented and locally verified, including the full PostgreSQL-backed
suite.**
**Decision: NO-GO for the full final hosted acceptance session as currently
provisioned** — see §10. The code remediation and the PostgreSQL-backed tests
are green; two infrastructure prerequisites remain (apply D6 to staging, and
provide an isolated trusted-worker credential), plus the stale-AAL2 hosted
check.

This document records the code remediation that followed the hosted acceptance
decision in `ticket-04-hosted-acceptance-decision-20261204.md`. No hosted
runtime was launched, no staging migration was applied, and nothing was
committed, pushed, merged or deployed.

## 1. Scope

Implement the outstanding Ticket 4 defects without weakening AC7 or any
existing security boundary:

| ID | Requirement | Status |
|----|-------------|--------|
| D1 | `get_settings` is strictly read-only; NULL `sso_config` is treated as `{}`; no repair write; no RLS/permission weakening; regression test proves reads never write. | **Done (local)** |
| — | One central error system with typed exceptions, stable codes, request IDs, structured logging, safe messages and correct 400/401/403/404/409/422/429/500/503 semantics. | **Done (local)** |
| D2 | Missing and foreign document detail both return the same safe typed 404. | **Done (local)** |
| D3 | Workflow lookup uses an optional-row read, not `.single()`; missing/foreign → 404; genuine DB failure stays 503. | **Done (local)** |
| D4 | Every export missing-document path returns the same central 404; exporters/services never build HTTP responses. | **Done (local)** |
| D5 | XLSX export accepts enum or plain-string document types/statuses. | **Done (local)** |
| D6 | Minimum authenticated grants + tenant-scoped RLS for `document_embeddings` / `vendor_embeddings`; additive migration authored. | **Done (authored); migration not applied; PG test skipped locally** |
| D7 | Deleted/invalid identity → 401; genuine provider/network outages remain 503; MFA unchanged. | **Done (local)** |
| AC7 | submit/approve/resolve/waive/run transactions, idempotency, audit, permissions, fresh MFA, worker isolation, replay. | **Preserved; local tests pass; hosted acceptance still blocked** |

## 2. Root causes and fixes

### D1 — read-triggered write on organization settings

**Root cause.** `OrganizationSettingsRepository.get_settings` issued an
`UPDATE` when the stored `sso_config` was NULL. In caller mode the
`_DatabaseProxy` maps `organization_settings` to the redacted
`api_organization_settings` view, which always exposes `sso_config` as NULL.
The write guard raised `CallerWriteDenied`, classified as 403, so every
organization-scoped route failed after the settings read.

**Fix.** `backend/app/repositories/organization/organization_settings_repository.py`
now treats a NULL `sso_config` as `{}` in memory and performs no write. Repair,
if ever needed, must be a separate authorised and audited admin operation.

**Regression test.** `backend/tests/test_ticket4_d1_settings_read_only.py`
uses a table builder whose `update`/`insert`/`delete` raise immediately and
proves a NULL read, a populated read, and a missing row never write.

### Central error handling

`backend/app/core/error_handler.py` remains the single error boundary. It now
also exposes typed client/domain errors:

- `ClientError`, `NotFoundError`, `DocumentNotFoundError`
- `ValidationError`, `ConflictError`
- `AuthenticationError`, `AuthorizationError`

`AppError`/`PlatformError`, `classify_exception`, `error_response`, the
FastAPI handlers and `X-Error-ID` were already present and are reused rather
than duplicated. Domain/service code raises typed errors; only the registered
handlers construct HTTP responses. The public shape remains:

```json
{"detail": {"code": "...", "message": "...", "error_id": "...",
            "retryable": false, "service": "...", "request_id": "..."}}
```

**Regression test.** `backend/tests/test_ticket4_error_contract.py` exercises
400, 401, 403, 404, 409, 422, 429, 500 and 503 through real FastAPI responses,
including validation errors, correlation IDs and technical-detail redaction.

### D2 — document detail 404

`DocumentService.get_document` now raises `DocumentNotFoundError` instead of
`ValueError`, and the detail route raises the same typed error for a foreign
tenant. Missing and foreign responses therefore share status 404, code
`DOCUMENT_NOT_FOUND` and message `Document not found.`

Files:
- `backend/app/services/document/document_service.py`
- `backend/app/routers/documents.py`

The existing AC6 non-disclosure matrix was updated to use the typed error in
its document-service stub so it still proves identical foreign/missing shapes.

### D3 — workflow `.single()` on zero rows

The workflow route replaced `.single()` with `.limit(1)` and raises
`DocumentNotFoundError` when no row matches. A genuine PostgREST failure still
classifies as 503 `DATABASE_UNAVAILABLE`.

File: `backend/app/routers/documents.py`

**Regression test.** `backend/tests/test_ticket4_d3_workflow_optional_lookup.py`
proves `.single()` is never called, missing rows are 404, present rows are 200,
and a simulated PostgREST failure is still 503.

### D4 — export missing-document consistency

`ExportService` now raises `DocumentNotFoundError` on every missing-document
path (`export`, `export_excel`, `export_csv`, `export_google_sheets`). The
export router raises the same typed error for a foreign tenant. Unsupported
formats raise `ValidationError` (`422`, `UNSUPPORTED_EXPORT_FORMAT`) instead of
an unhandled `ValueError` → 500. No exporter/service imports FastAPI.

Files:
- `backend/app/services/export/exporter_service.py`
- `backend/app/routers/export_v2.py`

**Regression test.** `backend/tests/test_ticket4_d2_d4_typed_not_found.py`
covers all export paths plus the typed-error classification contract.

### D5 — XLSX enum/string document types

`ExcelExporter` and the Google Sheets summary now use
`getattr(value, "value", value)`, so both `DocumentType`/`DocumentStatus`
enums and raw strings serialize.

Files:
- `backend/app/services/export/excel_exporter.py`
- `backend/app/services/google/sheet_service.py`

**Regression test.** `backend/tests/test_ticket4_d5_excel_document_type.py`
loads the generated workbook and asserts `invoice`/`approved` for both enum and
string inputs.

### D6 — embedding caller grants and RLS

New additive migration:
`backend/migrations/20261204_ticket4_embedding_caller_read.sql`

It runs after `20261202_ticket4_z_caller_permissions.sql` and, for
`document_embeddings` and `vendor_embeddings` only:

- enables RLS (idempotent);
- revokes all privileges from `public`, `anon` and `authenticated`;
- creates a permissive `ticket4_caller_read` SELECT policy and a restrictive
  `ticket4_caller_read_ceiling` SELECT policy, both using
  `ticket4_has_permission(org_id, 'documents:view')`;
- grants only `SELECT` to `authenticated`.

`backend/schema.sql` manifest updated.

**Regression test.** `backend/tests/test_ticket4_d6_embedding_caller_read_postgres.py`
asserts authenticated has SELECT only, anon has nothing, a member sees only
their own tenant's rows, a foreign member sees only theirs, and an inactive
member sees nothing.

> The D6 PostgreSQL test was **skipped** in this environment because disposable
> PostgreSQL binaries are not installed. It must run in CI or another
> PostgreSQL-capable environment. The migration has **not** been applied to
> staging.

### D7 — deleted identity vs provider outage

`classify_exception` now recognises Supabase/Gotrue messages such as
`User from sub claim in JWT does not exist` as invalid credentials (401
`AUTHENTICATION_FAILED`) instead of falling through to 503. Genuine network and
provider failures still classify as retryable 503. MFA checks in
`get_current_user` were not changed.

File: `backend/app/core/error_handler.py`

**Regression test.** `backend/tests/test_ticket4_d7_deleted_identity.py`
covers the deleted-user message, invalid credentials, a real `httpx.ConnectError`
outage, and both `validate_token_identity` outcomes.

## 3. Files changed for this remediation

Production code:
- `backend/app/core/error_handler.py`
- `backend/app/repositories/organization/organization_settings_repository.py`
- `backend/app/services/document/document_service.py`
- `backend/app/services/document/document_capture_service.py` (re-exports the central `DocumentNotFoundError`)
- `backend/app/services/export/exporter_service.py`
- `backend/app/services/export/excel_exporter.py`
- `backend/app/services/google/sheet_service.py`
- `backend/app/routers/documents.py`
- `backend/app/routers/export_v2.py`
- `backend/migrations/20261204_ticket4_embedding_caller_read.sql`
- `backend/schema.sql`

Tests:
- `backend/tests/test_ticket4_d1_settings_read_only.py`
- `backend/tests/test_ticket4_d2_d4_typed_not_found.py`
- `backend/tests/test_ticket4_d3_workflow_optional_lookup.py`
- `backend/tests/test_ticket4_d5_excel_document_type.py`
- `backend/tests/test_ticket4_d6_embedding_caller_read_postgres.py`
- `backend/tests/test_ticket4_d7_deleted_identity.py`
- `backend/tests/test_ticket4_error_contract.py`
- `backend/tests/test_ticket4_ac6_non_disclosure_matrix.py` (stub updated to the typed error)

## 4. Verification commands and results

Environment: repo `.venv` (Python 3.13.9). Test configuration used inline
synthetic values only; no `.env` file was created or committed.

### Focused D1–D7 + error contract

```bash
cd backend
SECRET_KEY=... SUPABASE_URL=... SUPABASE_ANON_KEY=... SUPABASE_SERVICE_KEY=... \
OPENAI_API_KEY=... TOKEN_ENCRYPTION_KEY=... STRIPE_SECRET_KEY=... \
STRIPE_WEBHOOK_SECRET=... REDIS_URL=... \
../.venv/bin/python -m pytest \
  tests/test_ticket4_d1_settings_read_only.py \
  tests/test_ticket4_d2_d4_typed_not_found.py \
  tests/test_ticket4_d3_workflow_optional_lookup.py \
  tests/test_ticket4_d5_excel_document_type.py \
  tests/test_ticket4_d7_deleted_identity.py \
  tests/test_ticket4_error_contract.py -q
```

Result: **34 passed**.

### Affected existing regression set

AC6 non-disclosure, tenant isolation, capture atomic/integration/options,
hosted-matrix helpers, settings HTTP, export, CSV enum, line items:

```bash
../.venv/bin/python -m pytest \
  tests/test_ticket4_ac6_non_disclosure_matrix.py \
  tests/test_tenant_isolation.py \
  tests/test_ticket4_capture_atomic.py \
  tests/test_ticket4_hosted_matrix.py \
  tests/test_ticket4_settings_http.py \
  tests/test_export_service_optional_google.py \
  tests/test_csv_exporter_enum_serialization.py \
  tests/test_line_item_service.py \
  tests/test_ticket4_capture_integration.py \
  tests/test_document_capture_options_queries.py -q
```

Result: **72 passed, 2 skipped**.

### Migration parity / auth / observability subset

```bash
../.venv/bin/python -m pytest \
  tests/test_migration_parity.py \
  tests/test_ticket4_d6_embedding_caller_read_postgres.py \
  tests/test_ticket4_caller_permissions_postgres.py \
  tests/test_observability.py \
  tests/test_v2_token_refresh_and_retry.py \
  tests/test_auth_google_oauth.py -q
```

Result: **16 passed, 15 skipped** (PostgreSQL-backed tests skipped; no
disposable PostgreSQL binaries installed).

### Full backend suite

```bash
../.venv/bin/python -m pytest -q
```

Result: **973 passed, 1162 skipped, 1 warning in 13.60s**.

The skips are the existing PostgreSQL/live-staging suites, not silently passing
tests. The D6 test is among the skipped PostgreSQL tests.

### Lint

```bash
cd backend && ../.venv/bin/ruff check <changed files>
```

Result: **All checks passed.**

`ruff check .` still reports one pre-existing, unrelated unused import in
`app/routers/ap.py` (`datetime.UTC`). It was not introduced or touched by this
remediation and was left unchanged to preserve unrelated working-tree changes.

### Frontend

```bash
cd frontend
npm test          # 17 passed, 0 failed
npm run type-check  # passed
npm run build       # passed
```

## 5. AC7 preservation

The remediation does not change submit/approve/resolve/waive/run transaction
semantics, idempotency, audit writes, permission checks, fresh-MFA checks,
worker isolation or replay handling. The full backend suite includes the AC7
contract/transaction tests that can run without a hosted database, and they
passed.

Additional AC7-focused run:

```bash
../.venv/bin/python -m pytest \
  tests/test_ticket4_ac7_deferred_contract_gates.py \
  tests/test_ticket4_ac7_mutation_inventory.py \
  tests/test_ticket4_ac7_vendor_crud.py \
  tests/test_ticket4_submission_contract_gate.py \
  tests/test_ticket4_ac7_payment_transition.py \
  tests/test_ticket4_ac7_human_workflow_service.py \
  tests/test_ticket4_ac7_approval_transactions.py -q
```

Result: **43 passed, 69 skipped** (PostgreSQL-backed cases skipped).

Hosted AC7 acceptance remains **blocked** by the same environment limits
recorded in the hosted acceptance decision: no service-role/trusted-worker
credential and no approved hosted runtime. AC4 and submit-for-approval/logout
verification are likewise not re-run.

## 6. Migration status

- Authored: `20261204_ticket4_embedding_caller_read.sql`.
- Manifest updated: `backend/schema.sql`.
- **APPLIED to staging on 2026-12-04** (ledger version `20261204102949`,
  ledger 52 → 53) after explicit authorisation. Readback, tenant-isolation and
  `service_role` checks passed. Evidence:
  `ticket-04-d6-staging-apply-20261204.md`. Not applied to production (and it
  must not be).
- The disposable-PostgreSQL D6 test had already passed 3/3 locally.

## 7. Branch and working-tree state

- Branch: `feat/backend-implementation-cloud`
- The working tree already contained many unrelated Ticket 4 modifications and
  untracked files before this remediation. They were preserved.
- Nothing was committed, pushed, merged or deployed.
- No credentials, connection strings, dumps or generated artifacts were added.

## 8. Remaining blockers and next steps

1. Run `tests/test_ticket4_d6_embedding_caller_read_postgres.py` in an
   environment with disposable PostgreSQL (or CI) and confirm it passes.
2. Obtain explicit approval to apply the D6 migration to staging, then apply it
   through the approved migration process and record parity evidence.
3. Re-run the hosted acceptance matrix under separate approval, covering:
   - D1 settings read (no 403 on org-scoped routes);
   - D2 detail foreign/missing identical 404;
   - D3 workflow foreign/missing 404 and genuine outage 503;
   - D4 export foreign/missing identical 404;
   - D5 XLSX with real staging rows;
   - D6 intelligence endpoint 200 for own embeddings and cross-tenant denial;
   - D7 deleted user 401 and provider outage 503;
   - AC7 submit/approve/resolve/waive/run with database readback.
4. Only after hosted acceptance succeeds may Ticket 4 be described as closed.

## 9. Hosted acceptance readiness

The code paths that produced the prior diagnostic failures (detail 500,
workflow 503, export 500, XLSX 500, intelligence 403, deleted user 503, settings
403) now have typed/local coverage and pass the local suite. The remediation is
ready for a separately approved hosted acceptance run; it is **not** a claim
that hosted acceptance has passed.

The final pre-staging verification, skipped-test audit, D6 migration review,
AC7 coverage map, ordered hosted checklist and the GO/NO-GO decision are in
§10.

## 10. Final pre-staging verification (2026-12-04)

**Decision: NO-GO for the full final acceptance session as currently
provisioned.** The local implementation is ready, the full PostgreSQL-backed
suite is now green, and no new code defect was found. The session is blocked by
two infrastructure prerequisites, not by D1–D7 code:

1. **D6 is not applied to staging.** Staging still has no `authenticated`
   SELECT grant on the embedding tables, so the intelligence endpoint will
   still return 403. The additive migration is authored, reviewed, and its
   disposable-PostgreSQL test passes; applying it requires separate approval.
2. **No staging service-role credential or trusted-worker/private-ingress
   runtime exists on disk.** Only `STAGING_DATABASE_URL` is present in
   `backend/.env.staging.local`. AC4, logout, and submit-for-approval cannot be
   exercised without an isolated worker.

A third, smaller gap is scheduling: the stale-AAL2 denial was skipped in the
previous window to protect the shutdown budget. It must be included in the next
session with enough time.

### 10.1 Why 1,162 tests were skipped

The full run was `973 passed, 1162 skipped`. The skip report (`pytest -rs`) has
exactly two reasons and no failures converted to skips:

| Reason | Tests | Source |
|---|---:|---|
| `Disposable PostgreSQL binaries are not installed` | 1,161 | `tests/test_delegation_audit_postgres.py:89` |
| `Set INVOIA_STAGING_LIVE_TESTS=1 to use the isolated staging project.` | 1 | `tests/test_live_staging_ticket4_api.py:20` |

There are **no other skip reasons**. The PostgreSQL fixture looks for
`initdb`, `pg_ctl` and `psql` under `INVOIA_TEST_PG_BIN` or
`/usr/lib/postgresql/*/bin`. At the time of that run this machine had neither,
and Docker was not available. The fixture deliberately fails (rather than
skips) when `CI` is set and the binaries are missing, so CI cannot silently
lose this coverage.

**These tests have since been executed** using the official Ubuntu 24.04
`postgresql-16` 16.15 packages extracted into user space (no root, no system
install, no staging connection). See §10.10 for the exact environment and
results: the D6 test, all AC7/AC3/caller-permission PostgreSQL tests, the
remaining PostgreSQL regression files, and the full backend suite all passed.

The largest PostgreSQL-backed buckets were:

| Area | Skipped |
|---|---:|
| Late caller guards | 217 |
| Document actions | 114 |
| Closure boundaries | 98 |
| Chart of accounts | 79 |
| Coding-rule creation | 61 |
| Invitation / membership / roles | 59 + 41 + 11 + 8 |
| Group/approval-rule audit guards | 45 + 42 |
| Capture (PostgreSQL) | 45 |
| AC7 workflow, approval transactions, vendor CRUD, financial/GL audit | 145 in the AC7-only run |
| AP reference/line coding/GL boundary | 22 + 19 + 17 |
| Settings, caller permissions, authority/delegation audit | 9 + 12 + 14 + 10 |
| OTP PostgreSQL | 3 |

These are intentional environment gates, not tests that silently passed. The
live-staging test is an opt-in smoke test and is not the full acceptance matrix.

### 10.2 Additional tests actually run

All commands used the repository `.venv` (Python 3.13.9) and inline synthetic
configuration; no `.env` file was created.

| Run | Result |
|---|---|
| All `tests/test_ticket4_ac7_*.py` (without PostgreSQL) | 71 passed, 145 skipped |
| Auth/MFA/session/token set (11 files, including D7) | **59 passed, 0 skipped** |
| Worker/isolation/dispatch + migration parity + AC8 package (10 files) | **47 passed, 0 skipped** |
| Focused D1–D7 + central error contract (6 files) | **34 passed, 0 skipped** |
| Affected existing regression set (10 files) | 72 passed, 2 skipped |
| Full backend suite (without PostgreSQL) | 973 passed, 1162 skipped |
| **D6 PostgreSQL test** | **3 passed, 0 skipped** |
| **All `tests/test_ticket4_ac7_*.py` + AC3 isolation + caller permissions** | **230 passed, 0 skipped** |
| **Remaining 36 PostgreSQL-backed regression files** | **1,027 passed, 0 skipped** |
| **Focused AC7 transaction/rollback/exception/dispatch/coding subset** | **56 passed, 0 skipped** |
| **Full backend suite (PostgreSQL 16.15 enabled)** | **2,134 passed, 1 skipped** |
| Frontend `npm test` | **17 passed** |
| Frontend `npm run type-check` | **passed** |
| Frontend `npm run build` | **passed** |
| Ruff on every changed file | **passed** |

The single remaining skip in the PostgreSQL-enabled full run is the opt-in
`tests/test_live_staging_ticket4_api.py` test, which requires
`INVOIA_STAGING_LIVE_TESTS=1` and staging credentials. It is not a disposable
database test and was intentionally not run.

`ruff check .` still reports one pre-existing unused import in
`backend/app/routers/ap.py` (`datetime.UTC`), unrelated to this work and left
untouched.

### 10.3 D6 migration review

Reviewed line by line:
`backend/migrations/20261204_ticket4_embedding_caller_read.sql`.

| Check | Finding |
|---|---|
| Only required authenticated SELECT | `revoke all privileges ... from public,anon,authenticated`, then `grant select ... to authenticated`. No INSERT/UPDATE/DELETE/TRUNCATE. |
| Tenant-scoped RLS on both tables | Enables RLS; creates permissive `ticket4_caller_read` and restrictive `ticket4_caller_read_ceiling` SELECT policies on `document_embeddings` and `vendor_embeddings`. |
| Gated by `documents:view` | Both policies use `public.ticket4_has_permission(org_id,'documents:view')`. Every built-in role that can reach the route has this permission; inactive members fail the function. |
| Foreign tenant denied | The policy predicate is evaluated against the row's `org_id`; a member of tenant A has no membership in tenant B. |
| service_role unaffected | The revoke list is `public,anon,authenticated`; `service_role` is not touched. The 2026-12-03 staging catalog shows `service_role` with all five privileges on all 91 public tables and workers rely on its RLS bypass. |
| Additive and idempotent | `to_regprocedure`/`to_regclass` guards, `drop policy if exists`, `enable row level security`, `revoke`, and `grant` are all safe to re-run. |
| Staging schema compatible | The 2026-12-03 catalog confirms both tables and `*_org_id_fkey` foreign keys exist, all public tables have RLS, and `ticket4_has_permission(uuid,text)` exists. The `ticket4_z_caller_permissions` ledger entry is present. The AC7 rollout moved staging to 52 ledger entries / 93 public tables; the embedding tables and base grant/policy function are unchanged. |
| `backend/schema.sql` | The migration is listed at the end of the manifest in lexical order. Migration-parity tests pass. |

Residual observations, not blockers:

- The older `<table>_org_member` `for all` policy remains alongside the new
  policies. It is harmless today because `authenticated` has no write
  privilege. If a future migration grants writes on these tables, it must add a
  restrictive write ceiling or drop the legacy policy.
- The grant is table-level SELECT, matching every other caller-read table in
  the base migration. Column-level SELECT would be tighter but would break
  PostgREST's normal `select` contract used by the route.
- The intelligence route filters embeddings by `document_id`/`vendor_id`
  without an explicit `org_id` predicate. The document and vendor rows are
  already org-scoped before those IDs are used, and caller-mode RLS enforces
  the tenant boundary. This is safe, but an explicit `org_id` filter would be
  useful defense in depth if the route is ever run under service role.

**PostgreSQL execution status: PASSED.** The D6 test is
`tests/test_ticket4_d6_embedding_caller_read_postgres.py`. It ran against the
official Ubuntu 24.04 PostgreSQL 16.15 binaries in user space and passed
**3/3**; the full PostgreSQL-enabled backend suite passed **2,134 tests with 1
intentional live-staging skip**. See §10.10 for the exact environment and
commands. The D6 migration itself is still **not applied** to staging.

### 10.4 Exact PostgreSQL verification steps

CI already does this: `.github/workflows/backend-ci.yml` installs
`postgresql-16`, sets `INVOIA_TEST_PG_BIN=/usr/lib/postgresql/16/bin`, and
GitHub Actions sets `CI`, so missing binaries fail instead of skipping.

On a PostgreSQL-capable host, as an unprivileged user:

```bash
cd /home/developer/InvoiAI/backend
INVOIA_TEST_PG_BIN=/usr/lib/postgresql/16/bin CI=1 \
  ../.venv/bin/python -m pytest \
  tests/test_ticket4_d6_embedding_caller_read_postgres.py -q
# expected: 3 passed

INVOIA_TEST_PG_BIN=/usr/lib/postgresql/16/bin CI=1 \
  ../.venv/bin/python -m pytest -q
# expected: no PostgreSQL skips; only the opt-in live-staging test may remain
# skipped. Any failure blocks the hosted session.
```

The D6 test asserts: authenticated has SELECT only; anon has nothing; a member
sees only their own tenant's embedding rows; a foreign member sees only theirs;
an inactive member sees nothing.

**Staging apply (separate approval required; not performed here).** Use the
native `STAGING_DATABASE_URL`, never production:

1. Recompute SHA-256 of the exact migration file and record it.
2. Read-only preflight: ledger count is 52; both tables and `org_id` exist;
   `ticket4_has_permission` exists; `authenticated` has no SELECT on either
   table; `service_role` still has all privileges.
3. Apply the file and its ledger entry in one transaction, following the same
   ledger convention as the AC7 rollout (`version` timestamp, migration name,
   payload SHA-256, statements MD5). Do not replay existing entries.
4. Post-apply readback: ledger 53; `has_table_privilege('authenticated', ...,
   'select')` true for both tables; no INSERT/UPDATE/DELETE/TRUNCATE; anon has
   none; both policies exist; RLS enabled; `service_role` privileges unchanged;
   protected row counts unchanged.
5. In a rolled-back transaction, create two synthetic orgs and members, insert
   one embedding row per org, and assert each member sees only their own row
   and an inactive member sees none.
6. Never run the whole `backend/tests/sql/` glob against staging.

### 10.5 AC7 regression coverage

The four workflows and the properties requested are covered by existing tests.
The non-PostgreSQL parts ran and passed; the PostgreSQL parts are among the
skipped set and must run in CI/PostgreSQL before the hosted session.

| Workflow | Primary tests | Properties asserted |
|---|---|---|
| Submit for approval | `test_ticket4_ac7_workflow_postgres.py::test_submission_creates_canonical_workflow_and_safe_replay`, `::test_submission_requires_a_private_plan_bound_to_the_caller`; `test_ticket4_ac7_human_workflow_service.py::test_submit_attests_read_only_plan_and_checks_workflow_result` | Permission/private-plan binding, workflow + pending step + history + audit, replay returns the same workflow, processor preserved, service-only prepare functions |
| Approve invoice coding | `test_ticket4_ac7_workflow_postgres.py::test_coding_approval_atomically_persists_human_decision`, `::test_coding_denies_invalid_references_or_stale_mfa`; `test_ticket4_ac7_gl_coding_audit.py` (4 tests) | Atomic coding/document/audit write, stale-AAL1 denial, invalid/foreign reference denial, audit-failure rollback, approval revocation on override, foreign actor/missing line no-write |
| Resolve / waive exceptions | `test_ticket4_exception_workflows_postgres.py` (3 tests); `test_ticket4_ac7_deferred_contract_gates.py` | Resolve and waive statuses, resolution note/details preserved, audit row, queued recheck, audit-failure rollback, unscoped/foreign/invalid action denial, permission gate |
| Reset / dispatch AP | `test_ticket4_ap_dispatch_transaction.py` (5 tests); `test_ticket4_ac7_claim_plumbing.py` | Reset + status log + audit + queued request in one transaction, audit-failure rollback, idempotent replay, single-use worker claim, wrong-lease-token denial, foreign reference/held document denial, claim cannot precede commit |
| Cross-cutting | `test_ticket4_ac7_approval_transactions.py` (21 tests), `test_ticket4_ac7_context_denial.py`, `test_ticket4_ac7_mutation_inventory.py`, `test_ticket4_ac3_isolation_matrix_postgres.py`, `test_ticket4_caller_permissions_postgres.py` | Concurrent terminal decision yields exactly one history/audit, whole-aggregate rollback, SOD denial, group claim, tenant isolation, fresh-MFA caller guard, service-only RPC grants |

**Status:** the PostgreSQL-backed AC7 suite now passes **216/216**, including
the 56-test transaction/rollback/exception/dispatch/coding subset; the
AC7/AC3/caller-permission group passed **230/230**. No genuine regression from
D1–D7 was found. Hosted AC7 remains **blocked** only by the missing worker
credential for submit-for-approval and by the runtime prerequisites.

### 10.6 Final hosted acceptance checklist

Baseline: `ticket-04-hosted-acceptance-decision-20261204.md` and the two
evidence JSON files. The case names below are the same names used there.

**Phase 0 — approvals and inputs (no runtime yet)**

- [ ] Explicit approval for one staging session on `woobcttpojvnegwnheds` only.
- [ ] Approval to apply the D6 migration (separate from the runtime approval).
- [ ] Service-role credential placed only in the worker env file; anon key only
  in the API env file; `TRUSTED_WORKER_KEY` (32+ random characters) shared only
  between API and worker.
- [ ] Real synthetic GoTrue users with TOTP for AAL1/AAL2; two tenants A and B.
- [ ] Run prefix agreed; all fixtures tagged and deleted in `finally`.
- [ ] Staging readback baseline recorded: ledger 52 (or 53 after D6), protected
  counts zero.

**Phase 1 — local/CI gate**

- [ ] D6 PostgreSQL test: 3 passed.
- [ ] Full backend suite with PostgreSQL: no PostgreSQL skips; only the opt-in
  live-staging test may remain skipped.
- [ ] Frontend tests, type-check and build pass.
- [ ] Ruff on changed files passes.

**Phase 2 — D6 apply and readback**

- [ ] Apply `20261204_ticket4_embedding_caller_read.sql` + ledger in one
  transaction.
- [ ] Readback: SELECT-only grants, both policies, RLS enabled, service_role
  unchanged, foreign/inactive denial.
- [ ] Intelligence endpoint returns 200 for own embeddings after the runtime is
  up (checked in Phase 5).

**Phase 3 — runtime bring-up (loopback only)**

- [ ] API: `PROCESS_ROLE=api`, anon key, no service key, fixed
  `TRUSTED_WORKER_URL`, private `TRUSTED_WORKER_KEY`, private Redis unix
  socket, non-delivering loopback SMTP.
- [ ] Trusted worker: `PROCESS_ROLE=worker`, service key only here, same
  `TRUSTED_WORKER_KEY`, listens on `127.0.0.1:8001`; rejects missing/wrong keys
  and non-allow-listed paths.
- [ ] Scheduler not started inside the API; any run-scoped scheduler is
  separate and approved.
- [ ] Preflight: API health 200; `:8001` owned only by the worker; no TCP
  `:6379`; no production URL; no service key in the API process environment.

**Phase 4 — authentication, MFA and permissions**

- [ ] `ac2_aal1_session`: AAL1 login succeeds.
- [ ] `ac2_aal2_session`: TOTP step-up reaches AAL2.
- [ ] `ac2_aal1_denied_coding_approve`: AAL1 approval is denied with the MFA
  code (`MFA_STEP_UP_REQUIRED`/403), not a generic settings 403.
- [ ] `ac2_aal1_denied_export`: AAL1 export denied.
- [ ] `ac2_aal1_denied_waive`: AAL1 waiver denied.
- [ ] `ac2_revoked_membership_denied`: explicit and implicit org context both
  denied after deactivation.
- [ ] `ac2_revoked_user_denied`: deleted identity returns **401**, not 503.
- [ ] `ac2_stale_aal2_denied`: genuine stale AAL2 (300s+) denied; schedule it
  early so it does not crowd shutdown.
- [ ] `ac2_logout_refresh_revoked`: logout via worker revokes refresh; old
  refresh denied; old access token behaviour recorded separately.

**Phase 5 — D1–D5, D6 and AC3/AC6**

- [ ] D1: `GET /api/v2/documents` returns 200 for A; no org-scoped route
  returns 403 from the settings read. Read back `organization_settings` before
  and after and prove `sso_config`/`updated_at` did not change.
- [ ] `ac3_list_own_rows`: A sees its 6 rows; B sees only its 1.
- [ ] `ac3_list_no_cross_tenant`: no overlap.
- [ ] `ac3_search_own` / `ac3_search_foreign_empty`: own matches, foreign
  empty.
- [ ] `ac3_detail_own`: 200.
- [ ] `ac6_detail`: foreign and random-missing both **404**, identical body and
  headers, no ID leak.
- [ ] `ac6_workflow`: foreign and missing both **404**, identical.
- [ ] `ac6_export_csv`: foreign and missing both **404**, identical.
- [ ] `ac6_export_excel`: foreign and missing both **404**, identical.
- [ ] `ac6_intelligence`: foreign and missing both **404**, identical.
- [ ] `ac6_ap_status`: foreign and missing both **404**, identical.
- [ ] `ac6_ap_codings`: foreign and missing both **200 empty**, identical.
- [ ] `ac6_vendor_detail`: foreign and missing both **404**, identical.
- [ ] `ac3_export_csv_own`: 200 CSV.
- [ ] `ac3_export_xlsx_own`: **200 workbook** (D5: string and enum types).
- [ ] `ac3_intelligence_own`: **200 payload with signed URL** (D6).
- [ ] `ac3_signed_download_bytes`: signed URL returns 200 `%PDF-1.4` bytes.
- [ ] `ac3_storage_download_own`: own object 200.
- [ ] `ac3_storage_foreign_denied`: foreign and random-missing both denied
  identically.
- [ ] `ac3_anon_denied`: anon request 401/403.
- [ ] D3 outage semantics: with a controlled unreachable database/auth target
  (separate approved process), a genuine outage returns **503 retryable**, not
  404. If a controlled outage is not approved, record this as local-only and do
  not claim hosted coverage.
- [ ] D7 outage semantics: same controlled-provider approach; genuine outage
  **503 retryable**, deleted identity **401**. Local tests cover both.

**Phase 6 — AC7 human workflows**

- [ ] `ac7_coding_approve_aal2`: 200; readback `invoice_codings.status=approved`,
  `documents.gl_coding_status=approved`, `ap_status=coding`, approver recorded,
  one `ap.coding_approved` audit row.
- [ ] `ac7_coding_state_readback`: values match.
- [ ] `ac7_exception_resolve`: 200; readback status `resolved`, note/details
  preserved, queued `recheck`, audit row.
- [ ] `ac7_exception_waive_aal2`: 200; readback status `waived`, queued
  `recheck`, audit row.
- [ ] `ac7_run_enqueue`: 200; readback `ap_processing_requests` queued `run`,
  `documents.ap_status=validating`, status log and audit row.
- [ ] `ac7_run_idempotent_replay`: second call returns the same request, one
  row, one audit.
- [ ] `ac7_submit_for_approval`: through the trusted worker/private ingress;
  workflow, pending step, history, audit, initiator and preserved processor;
  replay is idempotent. Requires Phase 3.
- [ ] `ac4_worker_dispatch_completion`: worker claims only committed jobs,
  derives org from the stored row, completes with audit/status/history, and a
  foreign-injected job cannot read/write tenant data. Requires Phase 3.

**Phase 7 — readback, cleanup and shutdown**

- [ ] Database readback for every fixture: documents, line items, codings,
  exceptions, workflows, requests, status log, audit rows.
- [ ] Delete fixtures by run prefix; independent readback of
  `organizations=0`, `organization_settings=0`, `org_members=0`, `documents=0`,
  `document_line_items=0`, `invoice_codings=0`, `invoice_exceptions=0`,
  `ap_processing_requests=0`, `invoice_status_log=0`, `audit_logs=0`,
  `auth.users=0`, `auth.identities=0`, `auth.mfa_factors=0`,
  `auth.sessions=0`, `storage.objects=0`.
- [ ] Stop API, worker, frontend, scheduler, SMTP sink and Redis; remove the
  Redis socket and runtime env directory.
- [ ] Confirm no listener on `3000/8000/8001/1025/6379`; no production access;
  no real email/payment; no commit/push/merge/deploy.

### 10.7 Trusted-worker credentials and isolation

Required for: `ac2_logout_refresh_revoked`, `ac7_submit_for_approval`,
`ac4_worker_dispatch_completion`, and any scheduler/sink evidence.

- **API process:** `PROCESS_ROLE=api`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `SECRET_KEY`, `TOKEN_ENCRYPTION_KEY`, `REDIS_URL` (unix socket), SMTP sink
  settings, `TRUSTED_WORKER_URL`, `TRUSTED_WORKER_KEY`. **No
  `SUPABASE_SERVICE_KEY`.**
- **Worker process:** `PROCESS_ROLE=worker`, `SUPABASE_SERVICE_KEY`,
  `TRUSTED_WORKER_KEY`, database/auth settings. Runs on `127.0.0.1:8001` only.
  The worker rejects a missing/wrong internal key and every path outside the
  allow-list.
- **Key handling:** generate `TRUSTED_WORKER_KEY` locally (32+ random
  characters), place it in both process env files with restrictive permissions,
  never in Git, chat, logs or the API's public environment. The service key
  exists only in the worker env file.
- **Ingress:** the API's `PrivilegedIngressMiddleware` delegates only the fixed
  privileged prefixes to `TRUSTED_WORKER_URL`; there is no local fallback. If
  the worker is unconfigured, the API returns 503.
- **Scheduler:** never inside the API. Any scheduler must be a separate
  approved process with a run-scoped fixture enumeration, not a broad staging
  scan.
- **Isolation proof:** at preflight, show the API process environment has no
  service key; `:8001` is owned by the worker; `:6379` is not listening; the
  worker rejects a wrong key and a non-allow-listed path; the API returns 503
  when the worker is stopped.

### 10.8 Remaining blockers

1. ~~D6 migration not applied to staging.~~ **Cleared 2026-12-04** — applied and
   verified; see `ticket-04-d6-staging-apply-20261204.md`.
2. No staging service-role credential; no trusted-worker/private-ingress
   runtime; AC4, logout and submit-for-approval blocked. See §11 for the exact
   env-var requirements and the prepared secure file locations.
3. Stale-AAL2 denial still needs a timed hosted check.
4. The prepared release `release-20261204T070753Z` **predates D1–D7** and must
   not be used for acceptance. Rebuilt snapshot:
   `release-20261204T104017Z` (verified to contain D1, D2, D3, D5 and D7).

The PostgreSQL-backed suite is no longer a blocker: it passed locally with
PostgreSQL 16.15 (see §10.10).

No D1–D7 code defect was found during this verification. Do not rewrite the
working implementations.

### 10.9 GO / NO-GO

**Superseded 2026-12-04:** the session was provisioned and executed; see §12
and `ticket-04-hosted-acceptance-20261204.md`. 35/36 cases passed. Ticket 4 is
not closed: `submit-for-approval` fails 403 on a grant/authorization decision
outside this change set, and AC4 worker completion was not run.

**The original gate (kept for history) was:**

The code and PostgreSQL-backed tests are ready. A session run now would still
repeat known failures: the intelligence endpoint would still 403 without D6
applied, and AC4/logout/submit would still be blocked without the worker.
Closing Ticket 4 from such a session is not possible.

**Flip to GO when all of the following are true:**

- [x] D6 PostgreSQL test passes (3/3) — done with PostgreSQL 16.15.
- [x] Full backend suite passes with no PostgreSQL skips (only the opt-in
  live-staging test remains skipped) — 2,134 passed, 1 skipped.
- [x] D6 migration is approved, applied to staging, and read back (ledger 53,
  SELECT-only grants, both policies, foreign/inactive denial, service_role
  unchanged) — done 2026-12-04, `ticket-04-d6-staging-apply-20261204.md`.
- [x] A service-role credential and isolated worker/private-ingress
  configuration are available, with the API holding no service key — done
  2026-12-04 (preflight passed; isolation proved on loopback).
- [x] The session schedule includes the stale-AAL2 denial and shutdown budget —
  done; stale AAL2 denied 403 `MFA_STEP_UP_REQUIRED` and the runtime was stopped.

Then run §10.6 in order and only mark Ticket 4 closed if every required case
passes with database readback and clean shutdown. Until then, Ticket 4 remains
open.

2026-12-04 outcome: every required case passed except `submit_for_approval`,
which is blocked on the `ap_approval_rules` authorization decision. Ticket 4
therefore remains open on that single cell plus AC4 worker completion.

### 10.10 PostgreSQL 16 user-space execution (2026-12-04)

**Environment used:** official Ubuntu 24.04 packages `postgresql-16` and
`postgresql-client-16` **16.15-0ubuntu0.24.04.1**, plus `libpq5`, downloaded
with `apt-get download` and extracted with `dpkg-deb -x` into
`/tmp/opencode/pg16`. No root/sudo, no system package install, no Docker, no
VPS, no `STAGING_DATABASE_URL`, and no Supabase connection.

```bash
# Download and extract the same PostgreSQL 16 packages CI installs.
mkdir -p /tmp/opencode/pg16-debs /tmp/opencode/pg16
cd /tmp/opencode/pg16-debs
apt-get download postgresql-16 postgresql-client-16 libpq5
cd /tmp/opencode/pg16
for d in /tmp/opencode/pg16-debs/*.deb; do dpkg-deb -x "$d" /tmp/opencode/pg16; done

export INVOIA_TEST_PG_BIN=/tmp/opencode/pg16/usr/lib/postgresql/16/bin
export LD_LIBRARY_PATH=/tmp/opencode/pg16/usr/lib/x86_64-linux-gnu
```

The repository's PostgreSQL fixture still creates a private temporary cluster
per test module on a Unix socket, strips inherited `PG*` variables, verifies it
is not writing outside the disposable cluster, and removes the cluster in a
`finally` block. The extracted binaries are used only by that fixture.

Exact test commands (synthetic app configuration set inline, same names as CI):

```bash
cd /home/developer/InvoiAI/backend

# D6
../.venv/bin/python -m pytest \
  tests/test_ticket4_d6_embedding_caller_read_postgres.py -q

# AC7 + AC3 isolation + caller permissions
../.venv/bin/python -m pytest \
  tests/test_ticket4_ac7_*.py \
  tests/test_ticket4_ac3_isolation_matrix_postgres.py \
  tests/test_ticket4_caller_permissions_postgres.py -q

# Focused AC7 transaction/rollback/exception/dispatch/coding subset
../.venv/bin/python -m pytest \
  tests/test_ticket4_ac7_workflow_postgres.py \
  tests/test_ticket4_ac7_approval_transactions.py \
  tests/test_ticket4_exception_workflows_postgres.py \
  tests/test_ticket4_ap_dispatch_transaction.py \
  tests/test_ticket4_ac7_gl_coding_audit.py -q

# Remaining 36 PostgreSQL-backed regression files
../.venv/bin/python -m pytest $(cat /tmp/opencode/pg-remaining.txt) -q

# Full backend suite
../.venv/bin/python -m pytest -q -rs
```

Results:

| Run | Passed | Failed | Skipped |
|---|---:|---:|---:|
| D6 embedding permissions/RLS | **3** | 0 | 0 |
| AC7 + AC3 isolation + caller permissions | **230** | 0 | 0 |
| Focused AC7 transaction/rollback subset | **56** | 0 | 0 |
| Remaining 36 PostgreSQL-backed files | **1,027** | 0 | 0 |
| Full backend suite | **2,134** | 0 | **1** |

The single skip is `tests/test_live_staging_ticket4_api.py` (opt-in staging
test), not a PostgreSQL test.

**Why not `workflow_dispatch`:** the workflow supports manual dispatch, but it
checks out the selected remote branch. The D6 migration and the new regression
tests are uncommitted/untracked in this worktree, so a dispatch would not test
them. No commit or push was made. The local user-space PostgreSQL run tested
the exact current worktree and was faster than provisioning a runner.

**Not performed:** no system PostgreSQL install, no Supabase connection, no
migration applied to staging, no staging runtime, no production access, no
commit/push/merge/deploy. Existing dirty files were preserved.



## 11. Continuation state after the D6 apply (2026-12-04)

### 11.1 Done in this continuation

- **D6 applied to staging and verified.** Ledger `20261204102949`, count 52 → 53.
  Full readback, rolled-back tenant-isolation proof and residue check in
  `ticket-04-d6-staging-apply-20261204.md`.
- **Prepared release rebuilt.** `release-20261204T070753Z` contained none of the
  D1–D7 fixes (verified by inspection: no typed `DocumentNotFoundError`, the
  settings repair `UPDATE` still present, `.single()` still used, no embedding
  migration). It therefore cannot be used for acceptance. A new private,
  secret-free snapshot was built from the current worktree:
  `~/.local/share/invoiai/staging-runtime-prepared/release-20261204T104017Z`,
  667 source files, `build: PASS`, 0 application processes started. D1, D2, D3,
  D5 and D7 verified present in the snapshot; the snapshot contains no `.env*`
  files.

### 11.2 Exact staging credential requirements (nothing invented)

All names come from `backend/app/core/config.py` and the runtime kit's
`preflight.py` contract.

| Setting | Env var | Needed by | Must be staging (`woobcttpojvnegwnheds`) |
|---|---|---|---|
| Public/anon (publishable) key | `SUPABASE_ANON_KEY` | `api.env` **and** `worker.env` | yes — currently only production keys are on disk |
| Service-role (secret) key | `SUPABASE_SERVICE_KEY` | `worker.env` **only** | yes |

Everything else is already generated or fixed and is **not** something the user
must supply:

- `SECRET_KEY` (≥32) and `TRUSTED_WORKER_KEY` (≥32, identical in `api.env` and
  `worker.env`) were generated locally with `secrets.token_urlsafe`.
- `BFF_SESSION_SECRET` (≥32) for `frontend.env` was generated locally.
- `SUPABASE_URL=https://woobcttpojvnegwnheds.supabase.co`,
  `ENVIRONMENT=staging`, `TRUSTED_WORKER_URL=http://127.0.0.1:8001`,
  `REDIS_URL=unix://<kit>/run-t4close01/redis.sock?db=0`,
  `FRONTEND_APP_URL=http://localhost:3000`, `AI_PROVIDER=disabled`,
  `AP_GL_AI_ENABLED=false`, `SCHEDULER_LOCK_FAIL_OPEN=false`, inert
  `STRIPE_*`, and the loopback SMTP sink settings are non-secret runtime values.
- `INVOIA_ENV_FILE` is the selector that points a process at one of these files
  (`config.py` `get_settings`).

Secure file location — outside the checkout, so it is not in Git at all:

```
~/.config/invoiai/staging-runtime/   0700, runner-owned, not a symlink
  api.env        0600
  worker.env     0600
  frontend.env   0600
```

`api.env` and `frontend.env` must **not** contain `SUPABASE_SERVICE_KEY`;
`preflight.py` rejects it as a prohibited extra setting, and
`get_service_supabase()` additionally raises `RuntimeError` whenever
`PROCESS_ROLE=api`. Those are two independent barriers.

The three files are already created and hold every value above. Exactly three
lines are empty and need the two staging keys:

```
~/.config/invoiai/staging-runtime/api.env:14     SUPABASE_ANON_KEY=
~/.config/invoiai/staging-runtime/worker.env:14  SUPABASE_ANON_KEY=
~/.config/invoiai/staging-runtime/worker.env:15  SUPABASE_SERVICE_KEY=
```

Running the kit preflight against the current files reports **only** those gaps:

```
BLOCKED: api.env lacks required settings
BLOCKED: worker.env lacks required settings
BLOCKED: worker service and public keys cannot be equal
PREFLIGHT_EXIT=2
```

with `--self-test` passing (1 valid layout, 7 refusal cases), so the rule set
itself is known-good and the files are otherwise structurally correct.

### 11.3 Still blocked, and why

Nothing else in §10.6 can be honestly executed yet. With only
`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_KEY` for production on disk and no staging
worker credential, the runtime cannot be started on staging at all: the API
would 401 on every caller request, and submit-for-approval, logout/refresh
revocation and AC4 all require the isolated worker plus its private ingress.

Not attempted, deliberately: starting API/worker/Redis/SMTP, any hosted HTTP
probe, or any staging fixture run. AC2/AC3/AC4/AC6/AC7 hosted verdicts are
unchanged from `ticket-04-hosted-acceptance-decision-20261204.md`.

## 12. Hosted acceptance executed (2026-12-04)

The staging credentials were supplied, preflight passed, and the session in
`ticket-04-hosted-acceptance-20261204.md` was executed against the rebuilt
release `release-20261204T121744Z` on staging `woobcttpojvnegwnheds` only.

Result: **35 of 36 cases passed**, 0 residue, ledger 53. AC2, AC3, AC6 and the
coding/exception/run cells of AC7 are verified hosted. One AC7 cell —
`submit-for-approval` — fails 403 because `authenticated` has no `SELECT` on
`ap_approval_rules` while planning runs on the caller-scoped client; it needs a
grant/RLS or worker-client decision and is therefore BLOCKED, not closed.

Two export defects surfaced during the session and were fixed in the worktree
(CSV line items arriving as dicts; XLSX reading non-existent `Document`
attributes), with a regression test added. AC4 worker completion, D3/D7 hosted
outage semantics and the frontend/BFF relay remain unproved.

§10.9 GO/NO-GO is therefore updated: GO for the D1–D7 change set and the
AC2/AC3/AC6 matrix; NO-GO for declaring Ticket 4 fully closed until the
submit-for-approval authorization decision is made and AC4 completion is run.
