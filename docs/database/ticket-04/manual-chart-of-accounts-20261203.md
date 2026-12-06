# Ticket 4 — manual chart-of-accounts security slice

Date: 2026-12-03. Branch `feat/backend-implementation-cloud`, HEAD `a9caf89`.
Ticket 4 remains **OPEN**. Local implementation and disposable PostgreSQL only;
no hosted access, staging writes/migrations, deployment, commit, push or merge.

## Scope and implementation

The existing POST `/ap/chart-of-accounts`, PATCH
`/ap/chart-of-accounts/{account_id}` and DELETE
`/ap/chart-of-accounts/{account_id}` now invoke
`ticket4_mutate_chart_of_account` through the existing `APMutationService`.
They no longer perform direct writes or call the best-effort audit helper.
Starter-chart seeding, provider sync, coding rules, billing, approval/reset
contracts and other surfaces were not changed or certified by this slice.

The additive migration sorts after the existing caller guards. Its function is
SECURITY DEFINER with `search_path=pg_catalog,public`; only `authenticated` has
EXECUTE. Both actual role ACL tests and an independent JWT-role check deny
noncaller execution. The real shared `ticket4_assert_caller` binds actor to JWT
subject, checks current active membership/profile permissions and enforces the
existing fresh-MFA policy (owner/admin step-up; this slice does not redefine
MFA policy for other roles).

Membership/profile rows are share-locked. Manual mutations serialize with a
per-organization transaction advisory lock; existing account rows are locked
FOR UPDATE. The canonical guard is rechecked after blocking locks, including
on no-op retries. A test observes the waiting independent session and proves
MFA that expires during contention prevents the mutation.

JSON fields and types are allowlisted in SQL, independently of Pydantic.
Identity, organization and manual creation source are server-derived. Names
and codes are trimmed; categories and lengths are validated. Typed record
population supports both text and enum category columns. Updates cannot alter
identity, tenant, source or external ID. Nullable subtype clearing is retained;
explicit null/nonboolean flags are rejected rather than creating ambiguous
financial state. Historical coding rows, snapshots and account references
remain unchanged; deactivation is a soft update, never a delete.

Create/update retain the full account-row response; DELETE retains
`{"id": "...", "is_active": false}`. Valid foreign and missing account requests
return the same safe 404 message/code. Duplicate codes in the same organization
return 409; a code in another tenant does not conflict or leak existence.
Repeated creates are conflicts, not implicit replacements (the existing API has
no create idempotency key). Authenticated unchanged updates/deactivations return
the stored row without duplicate mutation events.

Every actual mutation writes real full before/after snapshots with the existing
`ap.chart_of_account_created`, `ap.chart_of_account_updated` or
`ap.chart_of_account_deactivated` event in the same transaction. The existing
audit-envelope trigger supplies source, correlation and outcome metadata.
Suppressed persistence/audit rows are explicitly detected, not treated as
successful SQL execution. Exceptions abort both mutation and audit. The adapter
also rejects empty, foreign or mismatched response identities and invalid
deactivation results; there is no direct-write or privileged fallback. Cache
invalidation runs only after a validated successful RPC response.

## RED and verification evidence

- Initial create tracer: **1 failed / 6 passed** (including existing cache/seed
  tests); the old route attempted the forbidden direct-table seam.
- Update/deactivate tracers: **2 failed / 1 passed** before route/RPC conversion.
- Fault injection: **6 failed / 38 passed** before detecting triggers that
  silently returned NULL for persistence or audit inserts/updates.
- Adapter/typed-category slice: **7 failed / 3 passed / 69 deselected** before
  rejecting empty/foreign RPC results and using typed category insertion.
- Final targeted/regression run: **165 passed, 0 failed, 0 skipped**, 29.24s.
- Final full backend run: **1673 passed, 1 skipped, 0 failed, 0 errors**, 78.28s.
  JUnit independently confirms 1674 cases, including **79 passing cases** in the
  new module. The only skip is the opt-in live staging API test. One upstream
  Starlette/httpx deprecation warning remains. No exclusions/deselections in
  either final run.

Python 3.13.9; disposable PostgreSQL 16.15. No server/client binaries or Docker
were available, so PostgreSQL packages were downloaded/extracted only beneath
the Hermes scratch directory; no system package installation was performed.
The existing fixture verifies the newly initialized data directory and private
Unix socket, disables TCP and strips inherited libpq routing/options. Tests
used `/dev/null` configuration and inert synthetic service settings, with the
live staging toggle and remote-parity URL unset. Source/default environment
files were not opened or modified. Fault injection was disposable-only.

Commands from `backend/`, after the isolated environment and existing extracted
PostgreSQL bin/library paths were exported:

    ../.venv/bin/python -m pytest -q tests/test_ticket4_chart_of_accounts.py tests/test_ap_manual_gl_coding_api.py tests/test_ap_chart_of_accounts_cache.py tests/test_ap_chart_of_accounts_seed.py tests/test_ticket4_gl_coding_boundary.py tests/test_ticket4_ac7_gl_coding_audit.py tests/test_ticket4_ap_line_coding.py tests/test_ticket4_capture_integration.py tests/test_ticket4_caller_permissions_postgres.py tests/test_ticket4_ac2_caller_write_boundary.py tests/test_ticket4_audit_envelope_postgres.py --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-coa-regression.xml
    ../.venv/bin/python -m pytest -q tests --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-coa-full.xml

Root checks passed:

    .venv/bin/ruff check --no-cache backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

Manifest: **65 migrations**, exact local file coverage and lexical ordering;
remote comparison explicitly skipped. Migration replay preserves rows and ACLs.
Concurrency tests use independent database sessions: duplicate creates, competing
renames, update/deactivate audit snapshot chains and MFA expiry while waiting.
Fault-injection snapshots compare accounts, historical codings and audits.
Final teardown inspection found **zero** disposable delegation-cluster
directories and **zero** scratch PostgreSQL server processes.

Migration SHA-256:
`56e5fd7927eeb1f4ab79f0416ef8a9a3429b2a4c953e8e965999049612732d69`.
JUnit output and preservation hashes remain scratch artifacts, not tracked data.

## Exact repository files changed by this slice

- `backend/app/routers/ap.py`
- `backend/app/services/ap/mutation_service.py`
- `backend/migrations/20261203_ticket4_manual_chart_of_accounts.sql` (new)
- `backend/schema.sql`
- `backend/tests/test_ticket4_chart_of_accounts.py` (new)
- `docs/database/ticket-04/manual-chart-of-accounts-20261203.md` (new)
- `docs/database/ticket-04/ac7-mutation-inventory.md`
- `docs/database/ticket-04/acceptance-closure-checklist.md`

Inherited work outside these explicitly scoped paths is preserved. No existing
tests, historical migration bodies, seed/sync paths or unrelated code were
rewritten to obtain green tests.

## Acceptance and remaining gates

The local manual create/update/deactivate AC7 boundary is implemented and tested.
No canonical criterion is promoted: AC1/AC5 retain historical evidence; the other
six remain partial/blocked. Ticket 4 stays **OPEN**.

The prior line-coding continuation incorrectly describes vendor CRUD/preferred,
purchase orders and goods receipts as wholly unmigrated. Current actor-bound
adapters and audited RPCs are already present; this work preserves them rather
than reimplementing them. W-9/banking is disabled, not delivered. Intake
accept/decline/archive is restricted to early quiescent intake; analyze/retry
and coding approval remain fail-closed pending their dispatch/approval contracts.

The manual-writer lock does not certify concurrent provider-sync/seed behavior;
those trusted/different surfaces remain outside this slice. Local minimal
fixtures (including a text/enum compatibility exercise) are not deployed-schema
or full clean-install proof. Existing target constraints/triggers and dependencies
still require approved compatibility review. The new function is **undeployed**;
application rollout requires its reviewed staging deployment first. No hosted
function/ACL readback, real JWT/PostgREST/MFA/session-revocation test, symmetric
API/storage matrix, live isolated worker/queue/sink verification, cleanup or
current CI success is claimed. None of those gates is bypassed by local tests.
