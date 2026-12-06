# Ticket 4 — staging execution checkpoint, 2026-12-02

Ticket 4 is NOT complete. HEAD remains `a9caf89` on `feat/backend-implementation-cloud`. This checkpoint preserves the earlier approval-group/membership/invitation work and records only newly executed work. No source/production connector was used. No subagents, commits, pushes or new CI runs were started.

## Subsequent continuation (supersedes the checkpoint totals below)

See `ap-rule-audit-verification.md` for the latest AP-rule slice, static reachability/envelope inventory and prepared live fixture/runtime plan. Full local verification is now 795 passed, one live skip, one warning; Ruff/diff checks and 40-migration manifest pass. A separate caller-bound disposable proof passed. Current staging work was identity verification and two catalog SELECTs only: 91/91 RLS and audit index dimensions reconfirmed; rule fields/enums/CHECKs inspected; new rule RPC is absent. No new hosted writes, deployments or fixtures. Earlier hosted operations and cleanup below remain historical, not repeated. AC1/AC5 PASS; AC2/AC6/AC7 PARTIAL; AC3/AC4 BLOCKED; prior AC8 evidence retained but new undeployed RPC delta makes overall AC8 PARTIAL. No commit/push/production access/subagents.

## Historical acceptance status before the AP-rule delta

| Criterion | Status | Evidence / remaining blocker |
|---|---|---|
| AC1 — RLS enabled | PASS | Fresh staging catalog read: 91 public tables, all 91 RLS-enabled. Policies were not weakened. |
| AC2 — privilege boundaries / active profiles | PARTIAL / FAIL | Fixed inactive-profile request grants and revoked accidental direct anon/authenticated grants, including TRUNCATE. The literal worker-only service-role requirement remains unmet by the documented backend-service-role architecture. No caller-scoped replacement is claimed; simply granting direct finance-table access would weaken the existing boundary. |
| AC3 — two-tenant API/storage/worker matrix | BLOCKED | Earlier live API evidence is retained. Current runtime has no privately configured staging application credentials; latest opt-in live test is skipped. SQL integration is not HTTP/Auth/Storage evidence. |
| AC4 — genuine worker isolation | BLOCKED | No actual staging worker execution occurred. The SQL connector cannot run the Python queue/worker runtime. No database mock/adapter is substituted for a live worker result. |
| AC5 — audit index dimensions | PASS | Fresh catalog confirms organization/time, actor/time, resource and event/time index coverage. Exact index-name parity/performance is not claimed. |
| AC6 — non-disclosing denials | PARTIAL / BLOCKED | Fresh hosted RPC foreign/missing checks passed; existing isolated HTTP denials remain green. The full actual HTTP/storage matrix is still unverified. |
| AC7 — durable reachable mutation audit | PARTIAL / FAIL | Role-definition creation and combined organization/settings/policy updates now have transactional audits, rollback and concurrency checks. AP-rule create/update/delete/activation and remaining reachability/envelope questions are not implemented/verified by this checkpoint. |
| AC8 — newer RPC/schema/role/reference compatibility | PASS at database boundary | All three previously local RPCs are deployed with exact body readback, compatible role labels, restricted ACLs and hosted synthetic reference/lifecycle checks. Seven relevant tenant-paired FKs read back validated. Real HTTP behavior remains under AC3/AC6. |

Canonical totals at this checkpoint: 8 criteria, 3 passed (AC1/AC5/AC8), 5 outstanding (AC2/AC3/AC4/AC6/AC7). Passing database compatibility must not be used to close the missing HTTP or worker gates.

## New implementation

### Current active-profile permissions

`OrganizationService.get_permissions()` now filters `organization_roles.is_active=True`. Expected RED was observed for inactive explicit and wildcard grants; both then passed. A third test verifies an active grant, its revocation on the next lookup, and foreign-profile rejection. These are unit checks, not a fresh live JWT/session test.

### Backend-only table privilege hardening

Staging inspection found anon/authenticated had SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER grants on org_members and organization_roles. RLS does not protect TRUNCATE. Added `20261201_ticket4_api_table_privileges.sql`, revoking these direct grants from PUBLIC/anon/authenticated while preserving service-role/owner grants, RLS and the caller-bound membership predicates. The disposable regression failed before the migration and passed afterward, including actual SET ROLE anon/TRUNCATE denial.

This hardens the existing backend-only model; it does not pretend to implement a distinct non-service-role request client. No direct authenticated finance-table grants or weaker policies were introduced.

### Transactional role-definition creation

Added `create_organization_role_with_audit(uuid,uuid,jsonb)` and changed only role creation in organization_access.py to call it with the server-context actor and organization. The RPC locks/rechecks the active actor, supports active delegated roles:manage permissions without expanding the delegate's permission set, protects owner/wildcard grants, ignores caller identity/system overrides and writes organization.role_created with persisted before/after state in the same transaction. Required audit failures propagate; duplicate/authorization errors are safe HTTP 409/403 responses.

Observed RED/GREEN: missing RPC; non-owner owner/wildcard escalation; delegated permission behavior; unaudited HTTP persistence; safe HTTP database-error mapping. Real disposable tests additionally verify rollback and concurrent duplicate creation (one role, one audit).

### Role vocabulary compatibility

`20261201_ticket4_00_org_role_compatibility.sql` additively adds existing application labels finance_manager, ap_manager, ap_member and payment_approver to the legacy database enum. No label was renamed, coerced or reassigned. A real PostgreSQL compatibility regression failed on the four missing labels, then passed, including idempotent replay. Staging now contains all nine existing OrgRole values.

### Transactional organization/settings/policy updates

Added `20261202_ticket4_settings_audit.sql` with an organization-locked audited update and a restricted policy-merge helper. The HTTP handler no longer performs separate updates and swallows a best-effort audit exception. Its fresh-MFA and current-permission dependencies remain present; this checkpoint does not claim an actual AAL2 HTTP test.

The RPC updates whitelisted profile/settings fields, deep-merges only supplied policy sections against the locked persisted policy, ignores identity/raw-policy override attempts, rechecks active delegated settings:update permission, and writes real before/after audit state. Known SSO/webhook secret-bearing fields are excluded from the audit. Mandatory security audit remains required even if the policy payload sets audit.enabled=false. Audit failure rolls back organization, settings and policy together. Independent concurrent policy patches preserve both committed sections. The successful HTTP response shape remains unchanged; no frontend implementation was changed.

Observed RED/GREEN: missing RPC; multi-part persisted state/redaction; delegated active permission; raw-policy override; unaudited handler path; safe HTTP error mapping. Rollback and two-session merge checks ran against actual disposable PostgreSQL.

## Staging identity, deployments and exact readback

The staging connector identified project `woobcttpojvnegwnheds` before deployment. Engine: PostgreSQL 17.12. Migration calls used only the staging connector. Runtime credentials were not read or printed; the migration connector's privilege was not installed into the application runtime.

| Repository migration | Hosted migration name | Read-back version |
|---|---|---|
| 20261201_ticket4_api_table_privileges.sql | ticket4_api_table_privileges | 20261201205527 |
| 20261201_ticket4_role_definition_audit.sql | ticket4_role_definition_audit | 20261201210122 |
| 20261201_ticket4_00_org_role_compatibility.sql | ticket4_00_org_role_compatibility | 20261202021754 |
| 20261201_ticket4_group_role_audit.sql | ticket4_group_role_audit | 20261202021852 |
| 20261201_ticket4_membership_audit.sql | ticket4_membership_audit | 20261202021939 |
| 20261201_ticket4_invitation_audit.sql | ticket4_invitation_audit | 20261202022040 |
| 20261202_ticket4_settings_audit.sql | ticket4_settings_audit | 20261202023319 |

Supabase assigns hosted versions; historical ledger discrepancies were not rewritten and complete ledger parity is not claimed. The locally lexical role-compatibility prerequisite has been added before the dependent Ticket 4 migrations in the manifest.

Repository and hosted pg_proc body MD5 values matched (equality checks, not security hashes):

- create_organization_role_with_audit: dd46966a5ce7439ba79bbe2e14a0eb2b
- mutate_approval_group_with_audit: 55ed48e018360023aaaafd0fbbeca2e1
- mutate_org_membership_with_audit: 9301ce93701d70d31b95e126309f0d75
- mutate_org_invitation_with_audit: c5747c7ebf3395e580272809e69e57b3
- update_organization_settings_with_audit: 1314014208ece0843106cc4c242da179
- ticket4_policy_merge: f5a1b9e5a8a09746eb895483535870d4

Mutation RPCs read back SECURITY DEFINER, pinned search_path=pg_catalog, public, and EXECUTE only for owner postgres/service_role. The merge helper is not SECURITY DEFINER and has the same restricted execution grants/search path. Privilege readback showed zero PUBLIC/anon/authenticated grants on the two hardened tables, retained service-role SELECT/mutation grants and retained membership RLS.

## Hosted behavior actually executed

The following repository scripts were executed through the staging SQL connector, using only generated synthetic fixture identities, with statement timeouts and assertions behaviorally verified:

1. backend/tests/sql/ticket4_role_definition_staging.sql — persisted role/audit and current actor, duplicate rejection, foreign/inactive actor rejection, owner/wildcard protection, ACL and TRUNCATE denial. Rolled back; users/organizations/roles/audits read back zero.
2. backend/tests/sql/ticket4_new_rpcs_staging.sql — membership role and profile assignment, ap_manager enum compatibility, foreign/missing targets, foreign profile/supervisor denial, last-owner protection, invoice/payment authority sync and null clears; group create/add/retry/remove/cascaded delete and foreign/missing groups; ap_member invitation create/resend, initial authority, replaced-token denial, wrong verified recipient denial, correct acceptance, cancellation retry, actor attribution, audit token redaction and inactive actor denial. Rolled back; users/organizations/memberships/groups/authorities/audits read back zero.
3. backend/tests/sql/ticket4_settings_staging.sql — typed currency/array settings and organization updates, deep policy merge, before/after audit, known-secret redaction, audit persistence despite disabled policy audit flag, inactive actor denial and restricted execution. Rolled back; users/organizations/settings/audits read back zero.

A separate final readback confirmed no synthetic users or organizations from all three namespaces remained. The seven relevant composite FKs for supervisors, group membership, delegations, authorities and audit actors were present and validated. No hosted failure-injection trigger or rollback stress test was installed; intentional audit failures/concurrency remain isolated to disposable PostgreSQL 16.15.

These are real hosted SQL tests. They are NOT actual FastAPI/Auth/Storage/queue/worker integration tests.

## Integrated local verification

Current tool output, after all source/test/migration changes:

    cd backend
    ../.venv/bin/python -m pytest -q --junitxml=/home/developer/.hermes/cache/scratch/ticket4-continuation-full-tests.xml

Runtime: repository Python 3.13 environment; INVOIA_ENV_FILE=/dev/null, dummy local application settings/non-listening loopback Supabase URL, and explicit private PostgreSQL binary/libpq paths. No hosted credentials were used for this run.

Result: 713 passed, 1 skipped, zero failures, no exclusions/deselections. The skipped case is the existing opt-in live staging API test. One upstream Starlette/httpx deprecation warning remains. JUnit was parsed independently; new modules passed 3 active-profile, 1 privilege, 1 role-enum compatibility, 11 role-definition PostgreSQL, 6 role-definition HTTP, 9 settings PostgreSQL and 8 settings HTTP cases.

From repository root:

    .venv/bin/ruff check backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

All passed; local manifest contains 39 migrations in lexical order. The optional direct-DSN hosted ledger comparison is skipped because STAGING_DATABASE_URL is unavailable; this is separate from the actual staging connector readbacks above.

Frontend checks were not run: no success-response contract or frontend code changed, and the current project phase is backend/API only. No new GitHub Actions result is claimed for this uncommitted worktree. Existing draft PR #9 remains the integration PR; it has not been updated/pushed by this checkpoint.

## Remaining blockers and next safe work

- AC2: general backend persistence still uses the service-role client. Implementing the literal worker-only service-role boundary safely requires a caller-scoped API persistence design and live privilege/session tests; blanket table grants or silently amending the acceptance text are not acceptable substitutes. Active-profile handling and unsafe direct table grants are fixed, but that architectural requirement remains open.
- AC3/AC4/AC6: no backend/.env.staging.local exists and no staging application credential variables are configured in this runtime. The SQL connector does not expose the service/anonymous application credentials. Missing current real AAL2 test sessions, worker/queue runtime and controlled external test sinks also prevent claiming those live gates. Configure credentials privately; never paste or log them. No production credential is needed.
- AC7: the role-definition and organization-settings gaps are now addressed, but AP-rule mutation audits remain missing. Reachability of legacy lifecycle/ownership/department/cost-center helpers and the complete required event/envelope inventory still needs closure. These are real outstanding implementation/scope checks, not tests declared passing because the local suite is green.
- Commit/push/CI delivery is gated on the remaining acceptance verification. No commit was made merely to obtain a CI badge. HEAD and all earlier uncommitted work remain preserved.
