# Ticket 4 — transactional approval-group audit verification

Date: 2026-12-01. Backend/API follow-up. The group-audit failure is resolved locally; Ticket 4 as a whole remains in progress for its separately documented gates. No migration was deployed and no staging or production database was accessed or written. No commits or subagents were used.

## Checkpoint and scope

HEAD remained `a9caf89` throughout. The starting worktree contained the previously verified, uncommitted membership/invitation/limit changes and the sole failing group creation test. Those changes and their tests were preserved. Starting evidence: `membership-invitation-audit-verification.md` in this directory.

Inspected the approval-group domain schema, the existing minimal PostgreSQL fixture, tenant foreign-key/trigger migration `20261129_same_org_foreign_keys.sql`, RLS migration `20261012_tenant_isolation_rls_and_audit_indexes.sql`, group repositories/service, permission definitions and `/ap/groups` mutation routes. The existing routes persisted groups and group memberships without transactional audit; merely making the SQL test pass would not have protected application mutations.

## Implementation

`backend/migrations/20261201_ticket4_group_role_audit.sql` adds:

    mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)

Supported actions are `create`, `delete`, `add_member` and `remove_member`. This filename follows the existing failing test's migration reference; role-definition mutations are not implemented or claimed by this follow-up.

- The RPC is SECURITY DEFINER with `search_path=pg_catalog, public`, revoked from PUBLIC/anon/authenticated and executable by service_role only.
- It locks the organization row before re-reading the current active same-organization actor. Owner/admin/AP-manager roles or an active same-organization access profile granting `ap_rules:manage` or `*` can manage groups. Revoked, inactive and cross-organization profiles cannot grant access.
- Existing group targets are tenant-scoped and locked. Additions require an active same-organization user. Payload identity fields cannot override organization, creator or generated IDs.
- Creates record `approval.group_created`; membership additions/removals record `approval.group_member_added` / `approval.group_member_removed`; deletion records `approval.group_deleted` with the actual prior group and its cascaded membership rows.
- Every required audit insert shares its mutation's transaction. No audit exception is swallowed. A deletion-audit failure restores both the group and its cascaded memberships.
- Duplicate member additions return the existing row without duplicate audit; removing an absent membership from an existing group is a no-op. Deleting a missing group returns null, which the service maps to the existing not-found contract. Group-create uniqueness conflicts remain conflicts rather than falsely reporting success.
- The service and repository route all four exposed mutation paths through this RPC, passing the authenticated actor. HTTP rejection codes are safe 403/422/409 responses; unexpected audit/storage failures remain failures without an unaudited fallback. Group listing and pooled-step claiming are unchanged.
- The additive migration is registered in `backend/schema.sql`; the manifest now contains 35 migrations. Historical migrations and the previously added membership/invitation migrations were not rewritten.

## RED → GREEN evidence

All commands below used the repository virtual environment and local-only settings described under execution safety.

1. Ran the inherited group test before implementation: failed because `mutate_approval_group_with_audit` did not exist. Minimal create/audit RPC: 1 passed.
2. Added an attributed member-add/retry test: failed with `Invalid approval group action`; implemented that action: 2 passed.
3. Member-remove/audit/no-op test: same expected RED; implemented removal: 3 passed.
4. Group-delete/cascaded-members/audit test: same expected RED; implemented deletion: 4 passed.
5. Authorized AP-manager/custom-profile cases: 3 expected authorization failures before expanding the locked actor permission check; then 7 passed.
6. Null action regression: failed because SQL null comparison fell through to creation; `IS DISTINCT FROM` fixed the guard: 8 passed.
7. Service/repository atomic wiring: 4 expected failures on the old unaudited create and missing repository method; then 4 passed.
8. Actor-required service delete/add/remove wiring: 6 expected failures before implementation; then 10 plumbing tests passed.
9. HTTP actor forwarding: create already passed, while the other 3 routes failed before actor forwarding was added; then all 4 passed.
10. Safe database rejection mapping: 16 expected failures (500 rather than 403/422/409); added one shared service error boundary and all 20 HTTP tests passed. Additional existing-behavior checks cover unauthorized/missing/audit-failure responses without further implementation changes.
11. Full-suite manifest test caught the unregistered new migration; registering it removed the last integration failure.

## Real PostgreSQL rollback and concurrency verification

Local engine: PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1), extracted under `/home/developer/.hermes/cache/scratch/invoiai-pg`.

The repository fixture creates a fresh private cluster under scratch, disables TCP, strips inherited `PG*` variables, checks the exact data directory and Unix-only server identity before writes, and behaviorally verifies PL/pgSQL assertions. Tests run with hostile inherited PGHOSTADDR/PGPORT/PGOPTIONS to ensure connection and assertion settings cannot escape that boundary.

Actual repository SQL is applied to a minimal persistence fixture retaining the relevant group/member constraints. This is not a full historical migration replay or hosted-schema parity claim.

- Four fault-injection cases install an audit-failure trigger only inside rolled-back disposable transactions. Each compares groups, memberships and audits against its full pre-call snapshot. This verifies create, add, remove and cascaded delete rollback.
- Three concurrency cases use two independent psql sessions synchronized by a barrier: duplicate additions, duplicate deletions, and deletion racing an addition. They verify the final rows, exactly-once mutation audits, absence of orphan memberships and that the deletion snapshot reflects whichever addition actually committed first.
- The concurrency fixtures use committed synthetic rows solely within the disposable cluster and delete them in `finally`. Fixture teardown stops PostgreSQL and checks removal of its PID file and directory.
- Additional checks cover inactive/foreign/unprivileged actors, inactive/foreign/revoked access profiles, missing/foreign group equivalence, active same-org target users, direct authenticated-role execution denial, ACLs, search path, identity overrides, invalid names and null actions.

## Final verification

From `backend/`, with `INVOIA_ENV_FILE=/dev/null`, dummy application credentials and `SUPABASE_URL=http://127.0.0.1:1` (no hosted runtime credentials):

    INVOIA_TEST_PG_BIN=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/postgresql/16/bin
    LD_LIBRARY_PATH=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/x86_64-linux-gnu
    ../.venv/bin/python -m pytest -q --junitxml=/home/developer/.hermes/cache/scratch/ticket4-group-full-tests.xml

Result: 674 passed, 1 skipped, zero failures. Nothing was excluded or deselected. The sole skip is the opt-in live staging API test; one existing upstream FastAPI/Starlette `httpx` deprecation warning remains. JUnit counts were parsed independently:

- 8 group RPC behavior tests;
- 45 PostgreSQL guard/rollback/concurrency tests;
- 10 service/repository plumbing tests;
- 32 HTTP tests;
- 95 group cases total, all passing.

The complete run also reverified the previously completed membership, invitation, limit, authority, delegation and worker-isolation work.

From the repository root:

    .venv/bin/ruff check backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

All passed. Manifest result: 35 migrations in lexical order. The hosted ledger comparison was explicitly skipped. The JUnit report is a scratch artifact, not CI or deployment evidence.

## Remaining Ticket 4 gates

The group-audit local follow-up is verified. This does not claim that broader Ticket 4 acceptance is complete: live two-tenant workers, role-definition and other policy audit paths, and previously documented unexposed membership lifecycle/ownership paths remain separate. No hosted/auth integration or migration deployment is inferred from local PostgreSQL and dependency-isolated HTTP tests. No commits, pushes or hosted database writes were made.
