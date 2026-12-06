# Ticket 4 — membership, invitation and legacy-limit audit continuation

Date: 2026-12-01. Backend/API only. These migrations are local and uncommitted; neither staging nor production was accessed or written during this continuation. Ticket 4 remains in progress.

## Starting point and preservation

The starting HEAD was `a9caf89` (`docs(ticket-04): record authority upsert CI evidence`). The worktree already contained the partial `20261201_ticket4_membership_audit.sql`, its first role test, an unfinished group/role PostgreSQL test, worker-isolation tests and embedded-child validation in `bill_sync_service.py`. Existing passing work was verified rather than rewritten. Historical migrations were not changed. At most two subagents ran concurrently; no third agent was spawned.

## Implemented persistence boundaries

- `20261201_ticket4_membership_audit.sql` provides an additive service-role-only, SECURITY DEFINER RPC with pinned search path. Role/access-profile changes and legacy approval-limit changes persist with actor-attributed, token-redacted before/after audit rows in the same transaction.
- Current active same-organization actor authority is checked inside the RPC. Owner assignment, owner modification, wildcard access profiles and last-active-owner transitions are protected. Changing a legacy role clears its old custom profile rather than retaining stale privileges.
- Limit changes atomically synchronize `org_members` and normalized `approval_authorities`, including explicit null clears, stale currencies and expired effective intervals. Limits use finite, nonnegative, two-decimal exact numeric values. Supervisor traversal checks active same-tenant references and rejects cycles without the previous ten-node validation gap.
- Public role/access-profile/limit routes call only the audited persistence boundary. The service-level role and spending-limit methods also use that boundary. No swallowed normalized-authority fallback remains in these routes.
- `20261201_ticket4_invitation_audit.sql` adds the invitation mutation boundary while preserving historical capacity migrations. Invitation create/resend/cancel/accept and initial approval authority use one transaction with required audit events. Acceptance checks the verified recipient email against `auth.users`; invitation tokens are excluded from audits. Capacity reservations share the legacy advisory lock and organization row lock.
- Invitation route/service/repository wiring passes the current organization and authenticated actor to the RPC. The former route-side best-effort authority upsert is removed. Cancellation retries can reach the transactional no-op instead of failing a stale token precheck.
- Both additive migrations are registered in `backend/schema.sql`; the local manifest check reports 34 migrations in lexical order.

## RED/GREEN evidence

The membership subagent recorded its detailed command and failure progression locally at `/home/developer/.hermes/cache/scratch/ticket4-membership-verification.txt`. This scratch file is supporting session evidence, not a durable release artifact. Its sequence includes failing access-profile, owner/profile protection, limit synchronization, supervisor validation, delegated actor authorization, route wiring, safe HTTP error and stale-currency regressions before implementation.

Parent verification added these explicit RED/GREEN checks:

1. The inherited foreign-GL-account worker test failed because account lookup was not tenant-scoped. Adding the missing organization filter made all five worker payload isolation cases pass; the inherited embedded-child validation was preserved.
2. The new PostgreSQL stale-effective-interval regression failed because a legacy limit replacement kept an expired normalized authority interval. Clearing the interval on replacement made it pass; the membership PostgreSQL module then passed 41 cases, including real two-session owner and supervisor-cycle contention.
3. Service-level role and spending-limit tests failed on the old unaudited repository calls. Both now use the audited RPC. The service, membership-route and workspace-session subset passed 28 tests.
4. Local manifest parity initially failed on the two unregistered additive migrations. Registering them made the 34-migration local check pass; remote ledger comparison was explicitly disabled.

## Disposable PostgreSQL execution and safety

Local engine: PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1), extracted under `/home/developer/.hermes/cache/scratch/invoiai-pg`. The existing repository fixture initializes a fresh private cluster, disables TCP, strips inherited `PG*` variables, checks the exact data directory and Unix-only connection identity before schema writes, and behaviorally verifies SQL assertions are enabled. Hostile inherited `PGHOSTADDR`, `PGPORT` and `PGOPTIONS` values are exercised by the fixture.

Tests apply the actual repository RPC migrations to minimal relevant schema fixtures. These are not a full historical migration replay or hosted-schema parity claim. Audit-failure triggers exist only in those disposable clusters and in rolled-back transactions. Tests compare persisted membership/authority state after injected failures. Concurrency tests use separate SQL sessions with committed synthetic rows, then explicitly delete their fixtures. Fixture teardown stops PostgreSQL and checks removal of the postmaster PID file and private directory.

Test runtime uses the repository `.venv/bin/python`, `INVOIA_ENV_FILE=/dev/null`, dummy application credentials and a non-listening loopback Supabase URL. No real hosted runtime credentials are used. Database prerequisites are supplied explicitly:

    INVOIA_TEST_PG_BIN=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/postgresql/16/bin
    LD_LIBRARY_PATH=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/x86_64-linux-gnu

From `backend/`, parent checks run:

    ../.venv/bin/python -m pytest -q tests/test_ticket4_membership_postgres.py
    ../.venv/bin/python -m pytest -q tests/test_member_service_audit.py tests/test_ticket4_membership_routes.py tests/test_workspace_membership_session_scope.py
    env -u STAGING_DATABASE_URL ../.venv/bin/python ../scripts/check_migration_parity.py

From the repository root:

    .venv/bin/ruff check backend
    git diff --check

## Final combined verification

After both subagents completed, the parent re-ran the integrated worktree:

    ../.venv/bin/python -m pytest -q --tb=short --junitxml=/home/developer/.hermes/cache/scratch/ticket4-resume-full-tests.xml

Result: 579 passed, 1 skipped, 1 failed. The sole failure is the preserved unfinished group test described below, not a passing full suite. The skipped case is the opt-in live staging API test. One upstream FastAPI/Starlette `httpx` deprecation warning remains.

    ../.venv/bin/python -m pytest -q --ignore=tests/test_ticket4_group_role_postgres.py --junitxml=/home/developer/.hermes/cache/scratch/ticket4-resume-covered-tests.xml

Result: 579 passed, 1 skipped. Counts were independently parsed from both JUnit reports. Included modules passed 41 membership PostgreSQL cases, 59 invitation PostgreSQL cases, 24 membership route/repository cases, 34 invitation plumbing cases and 5 worker payload isolation cases. The new database modules include actual audit-failure rollback and separate-session concurrency tests. Existing delegation, authority, member-removal and tenant-isolation regressions also ran in the integrated suite. Ruff for all of `backend` and `git diff --check` passed. The local manifest check passed with 34 migrations; hosted comparison was explicitly skipped.

Invitation RED/GREEN evidence includes missing audited RPC behavior, initial-authority precision consistency, safe service HTTP error mapping, cancellation retry precheck removal, removal of unused unaudited invitation helper surfaces, and six inactive-profile authorization regressions. The final inactive-profile regressions failed before adding `is_active` to the locked profile permission lookup, then passed with the full invitation subset. Obsolete/cancelled tokens, wrong/unverified recipient email, expiry, duplicate membership, wrong tenant, capacity exhaustion, owner escalation, execution ACLs and concurrent capacity are covered locally.

The reports are local scratch artifacts, not CI or deployment evidence.

## Remaining gates

The preserved `test_ticket4_group_role_postgres.py` was unfinished at this checkpoint because `mutate_approval_group_with_audit` did not exist. This historical failure was resolved in the subsequent local follow-up recorded in `group-audit-verification.md`: the complete backend suite then passed with 674 passed, 1 opt-in live test skipped and no failures. Group create/delete and member add/remove now use transactional audit RPCs. Role-definition mutations remain a separate unfinished slice.

These changes do not complete Ticket 4, deploy migrations, establish live API/auth/worker behavior, or constitute CI evidence. Live two-tenant workers and other audit paths remain unverified. Dormant activation/deactivation and ownership-transfer service methods are not claimed as covered by this exposed-route audit slice. No commits, pushes or hosted database writes were made.
