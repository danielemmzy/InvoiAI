# Ticket 4 — transactional delegation audit verification

Date: 2026-12-01. Backend/API only. Ticket 4 remains in progress.

## Scope and implementation

The existing delegation create/revoke routes performed the authority mutation
first, then attempted a separate best-effort audit write and swallowed failures.
They now use `create_approval_delegation_with_audit` and
`revoke_approval_delegation_with_audit`. Each RPC commits the mutation and its
actor-attributed before/after audit row together, or fails the whole operation.
There is no unaudited fallback. Missing/foreign targets yield a safe 404 at the
route; repeat revocation preserves the original timestamp and adds no second
revocation event.

The RPCs recheck the active owner/admin actor in the target organization under
lock, consistent with the current membership-derived delegation permission.
Organization locking coordinates with existing member removal; target member
and delegation locks protect references. Existing RLS, same-organization FKs,
self-delegation and time-range constraints are preserved. Execution is granted
only to `service_role`, not PUBLIC, `anon`, or `authenticated`. No changes were
made to approval decisions/history, financial limits, frontend, CI configuration,
conditional tickets, or accounting providers.

Migration: `backend/migrations/20261201_atomic_approval_delegation_audit.sql`.
The canonical manifest now lists 31 migrations. Apply this additive migration
before deploying the changed backend; a missing RPC fails closed. A code rollback
may retain these unused functions; dropping them is not required for rollback.

## Pinned local verification

Python 3.13.9; exact `backend/requirements.txt` dependencies installed into a
repository-local ignored virtual environment. Commands run from `backend/` with
CI-equivalent dummy settings, never hosted/source credentials:

    ruff check .
    python ../scripts/check_migration_parity.py
    pytest tests/test_delegation_audit.py tests/test_delegation_audit_postgres.py tests/test_tenant_isolation.py tests/test_member_service_audit.py -q
    pytest --cov=app --cov-report=term-missing

Results: Ruff passed; manifest parity passed (31); focused run 29 passed; full
suite 391 passed, 1 skipped, 1 upstream Starlette/httpx deprecation warning.
The skipped test is the existing opt-in live staging API test, not a new database
test. Read-only hosted ledger parity was not run: `STAGING_DATABASE_URL` is absent.

The 21 new tests comprise 11 HTTP/repository tests and 10 disposable PostgreSQL
tests. Red/green was observed for atomic create/revoke dispatch, actor propagation,
removing the separate audit enqueue, safe 404s, and the initially absent SQL RPCs.
Database tests execute the actual migration on a deliberately minimal persistence
fixture, not a fabricated Supabase response or a full clean-install baseline.

A privately extracted PostgreSQL 16.15 installation was used without sudo:
`INVOIA_TEST_PG_BIN` points to its bin directory and `LD_LIBRARY_PATH` to its libpq
library directory. The test fixture initializes a new private data directory and
Unix socket; it never consumes a database URL or contacts an existing server.
All inherited `PG*` variables are removed for every PostgreSQL subprocess. Before
any schema write the fixture verifies the actual data directory and Unix-socket
connection, and behaviorally checks that SQL assertions are enabled. All ten SQL
tests run with deliberately hostile `PGHOSTADDR`, `PGPORT`, and `PGOPTIONS`
settings in the parent environment; the override bug was reproduced before the
fix and the regression passed after environment sanitization.
It stops the server and verifies deletion of its directory. Tests prove that an
injected audit insert failure rolls back creation and preserves an unrevoked
existing delegation on failed revocation. They also cover current actor denial,
foreign references, audit attribution, execution grants, and retry idempotency.
The injection trigger exists only inside rolled-back disposable transactions;
none was installed on staging. CI must have PostgreSQL binaries and run these
checks rather than silently skip them.

## Hosted staging verification

The staging connector returned `https://woobcttpojvnegwnheds.supabase.co` immediately
before the additive migration was applied. Source/production was not accessed.
No customer data was copied or used.

Staging ledger readback: version `20261201162950`, name
`atomic_approval_delegation_audit`. The connector assigned this hosted version;
historical ledger discrepancies were not rewritten and full ledger parity is
not claimed. Readback of `pg_proc` verified SECURITY DEFINER, pinned
`search_path=pg_catalog, public`, service-role-only grants, and exact function
body matches to the repository (MD5 used only for equality, not security):

- create: `903b060ae0f0f9a8b455eb1eebb5d762`
- revoke: `cae86da9ac4313f8eb888872d8223fab`

Executed the SQL in `backend/tests/sql/ticket4_delegation_staging.sql` through
the staging connector. Its transaction creates two synthetic organizations and
auth users, verifies persisted create/revoke audit rows, safe foreign/missing
IDs, same-organization references, denial for foreign/inactive/unprivileged
actors, database self-delegation/time checks, and idempotent revocation. Every
assertion passed. It then rolls back all fixtures; the independent post-rollback
query returned:

    synthetic_users=0
    synthetic_organizations=0
    synthetic_delegations=0
    synthetic_audits=0

This is real hosted database/RPC evidence, not live FastAPI/auth/worker evidence.
The HTTP tests use isolated dependency overrides. Audit-failure injection is
verified on disposable PostgreSQL, separately from hosted staging checks.

## Review

Independent standards/security and spec reviews were performed against baseline
`5248066efcbff13420d4546a9465c6f6261b6fb5`. Spec review found no issues. The
standards review identified inherited libpq settings as a fixture isolation risk;
the hostile-environment regression reproduced it, sanitization and identity
checks fixed it, and independent re-review confirmed the finding resolved with
no introduced blocker. Full local verification was repeated after the fix.

## CI and remaining gates

Baseline `5248066efcbff13420d4546a9465c6f6261b6fb5` was confirmed successful in
GitHub Actions run `46542061377` before implementation.

Implementation commit `539e0079bb19b82fcf7cb0d9b485219cc9105194` passed GitHub
Actions run `46694206394` (2026-12-01). Backend, frontend and both Docker builds
all passed without changing frontend or CI files. Backend logs confirm 392
collected, 391 passed, 1 opt-in live test skipped, and all 21 new tests executed,
including the ten real disposable PostgreSQL checks. Ruff and the 31-migration
manifest check passed. `gh pr checks 9` independently reported these checks as
passing; draft PR #9 targets `main` and remains open, not merged.

PR #9 includes this integration branch's pre-existing history as well as this
slice. GitHub reports `mergeable=CONFLICTING`, `mergeStateStatus=DIRTY` against
`main`. No merge/rebase/force-push or unrelated conflict resolution was attempted;
branch integration is a separate remaining gate, not evidence that CI failed.

Ticket 4 stays open. Live two-tenant worker verification requires privately
configured staging runtime credentials, which are absent from this workspace.
The staging connector exposes SQL access but not the backend service-role key;
no credentials were extracted, guessed, or printed. Other role/access-profile,
member-limit/authority, group, and invitation mutations still need their own
required durable-audit implementation/verification. Tickets 5, 8, 10 and 16 retain
their existing remaining gates; this slice does not mark them complete.
