# Ticket 4 — execution evidence, 2026-12-02 (E9)

Ticket 4 remains OPEN. This checkpoint supersedes E8 only for changes actually described below. Branch/HEAD remain uncommitted at `a9caf8958ba6dc68a615fbd93df3321ca09249ee`. One subagent was used for caller-context plumbing; there were no commits, pushes, merges or deployments. Production and production credentials were not accessed. Existing work was inspected and preserved; no reset/discard/clean was performed.

## Final acceptance state

| Criterion | Status | Evidence / remaining gate |
|---|---|---|
| AC1 | PASS | Fresh staging catalog: 91 public tables, all 91 RLS-enabled. |
| AC2 | PARTIAL / NOT PASS | Caller-isolated client/proxy/executor/middleware foundation and actor guard tested. HTTP caller-role activation is deliberately OFF; current requests still use service-role audit transports. Actual permission-bound RLS/RPC/grant migration and public/auth-admin/capability boundaries remain implementation work. |
| AC3 | BLOCKED / PARTIAL | No private staging runtime configuration; symmetric API/storage/queue/worker matrix is not complete. Historical limited live checks retained, not relabeled as this run. |
| AC4 | BLOCKED / PARTIAL | No real staging worker/queue/sink execution. Local worker checks are explicitly not substitutes. |
| AC5 | PASS | Fresh staging audit index catalog covers org/time, actor/time, resource, action/time and request ID. |
| AC6 | BLOCKED / PARTIAL | Full real-session foreign/nonexistent HTTP/storage/mutation response pairs remain unexecuted. |
| AC7 | PARTIAL / NOT PASS | New owner-grant trigger, expiry observer/event, SOD-denial enforcement/audit, envelope plumbing verified locally. New definitions undeployed; universal reachable-mutation coverage and legacy multi-step bootstrap are not certified. |
| AC8 | PARTIAL / BLOCKED | New rule/envelope/actor/expiry/bootstrap definitions undeployed. Earlier hosted passes remain valid for unchanged definitions, not these deltas. Explicit staging deployment approval is still required. |

Totals: eight criteria, two fully passed, six outstanding. No Ticket 5 work was started.

## Implemented and exercised

### Caller persistence foundation (AC2; not closure)

- Cached containers/repositories now hold a resolving database proxy, not a permanently captured caller or service client. ContextVar scopes isolate simultaneous users and fail closed on missing/invalid caller tokens and after caller scope closure.
- Caller SDK construction uses anonymous API key plus caller Authorization; no shared auth-session mutation, token refresh or service-key fallback. Unverified local token parsing only rejects unsuitable roles; Supabase remains responsible for actual token authentication. Local synthetic JWTs in tests are NOT staging credentials or MFA evidence.
- Executor offload copies ContextVars so an inner database lookup cannot lose caller scope and silently obtain worker privilege.
- Request audit transports are isolated and registered in the real ASGI stack. Request correlation, server-selected source and an optional submitted audit reason reach PostgREST without mutating singleton headers. Authenticated caller-role mode remains disabled to avoid enabling a partial/broken or overprivileged permission model.
- The new `ticket4_require_request_actor` SQL guard binds an authenticated actor to `auth.uid()` and denies anonymous/service-role use. It is a foundation, not a blanket grant: existing privileged mutation RPCs do NOT yet call it and remain service-only.
- MFA SDK operations retain explicit caller-token behavior without `set_session`; existing MFA regressions are included in the complete run. Hosted MFA is untested.

The 199-operation service-role inventory remains the source reachability baseline. Do not mark AC2 passed merely because caller construction and its guard exist. Missing work includes narrowly migrating each real RPC's identity/authorization, appropriate RLS and minimum table grants, custom verification/recovery/auth-admin persistence, token-capability and trusted ingress boundaries, and inline worker handoff. This is unfinished engineering, not something deployment approval alone fixes.

### Durable events / enforcement (AC7)

- `20261202_ticket4_workspace_bootstrap_audit.sql`: initial active creator-owner membership INSERT generates `membership.owner_granted` in the same PostgreSQL transaction, with actual actor, organization, membership ID and row snapshot. Both legacy owner insertion and onboarding RPC persistence are covered. No best-effort callback. Audit failure rolls back the onboarding organization, membership, settings, usage and draft. Completed retry does not duplicate the grant event.
- Replaying legacy workspace creation can no longer restore a removed/inactive creator membership. Creator provenance is not continuing authority; existing active-owner idempotence remains covered.
- `20261202_ticket4_security_events.sql`: expiry observation marker and system-attributed `approval.delegation_expired` event commit together. Original grant creator is recorded as initiator, NOT falsely labeled as the actor of clock-driven expiry. Time filtering remains the authority even before the observer runs. Failed audit rolls back the marker; independent concurrent observers produce one event. Ordinary anonymous/authenticated execution is denied.
- `DelegationExpiryWorker` is registered every five minutes and derives organizations from persisted eligible delegations, with no user-supplied org envelope. It calls the transactional RPC per organization. Local seam/SQL checks are not hosted worker evidence. The new scheduler requires its migration before application rollout.
- All three canonical approval-engine SOD denials (self-approval, processor approval, separate payment authorizer) now persist actor-attributed denied events before returning denial. Missing/failed audit fails the operation; regression asserts step mutation is never reached.
- Found and fixed a security-relevant existing bypass: `_validate_industry_controls` read `.data` on an unawaited coroutine, then a broad compatibility catch swallowed the failure. Database responses are now awaited before reading data, and policy/database failures propagate rather than authorize. Current active membership and effective authority are required; absent/revoked authority cannot fall back to a stale routed limit.
- `20261202_ticket4_audit_envelope.sql`: every new audit INSERT receives source, correlation, actor type and outcome; existing reason fields take precedence over an optional request reason. Original snapshots are unchanged. Only the allowed headers are consumed; Authorization/cookies are never copied. Existing persisted rows are not rewritten.

### Inventory limits still requiring implementation/reconciliation

Existing membership/invitation/group/role/settings/authority/delegation/AP-rule transactional slices are preserved and included in the full suite. Dormant role/deactivation/ownership wrappers remain excluded only while unreachable; no new lifecycle endpoints were introduced.

Bootstrap access-grant audit is atomic, but the legacy workspace service still creates organization/settings/usage through several calls and compensation. Full atomic workspace lifecycle and failed-bootstrap compensation/history behavior are not certified by the new trigger. Canonical approval terminal decisions still use separate state/history/audit operations with best-effort helpers; payment-authorization override and accounting-tax mapping changes also remain plain persistence. These reachable security-sensitive writes must not be hidden behind the new event passes. If included under the broad security-mutation requirement, their transactional boundaries need completion. Workspace selection is not itself a persisted grant change. AuditWorker has no application producer/registration found beyond its container factory; its class name does not prove a durable outbox.

Thus AC7 is not declared locally complete, and credentials are not its only residual issue.

## Actual verification

Engine: extracted PostgreSQL 16.15, fresh private Unix sockets with TCP disabled. Each shared harness verifies data_directory and no TCP address, scrubs inherited PG variables, behaviorally verifies assertions, and stops/removes its cluster in finally. Failure injection was disposable-only. These fixtures are not a clean full-schema replay or hosted parity claim.

Focused new parent slice:

    tests/test_ticket4_audit_envelope_postgres.py
    tests/test_ticket4_security_events_postgres.py
    tests/test_ticket4_sod_events.py
    tests/test_ticket4_expiry_worker.py
    tests/test_ticket4_workspace_bootstrap_postgres.py
    tests/test_ticket4_workspace_revocation.py

Result: 24 passed, one upstream warning, in 2.84s. Secret-safe preflight slice: five passed in 0.02s. Caller-context regressions are also in the integrated run below.

Complete backend command, from backend/ (with explicit INVOIA_ENV_FILE=/dev/null, inert loopback application settings and INVOIA_TEST_PG_BIN/LD_LIBRARY_PATH pointing to the extracted scratch engine; no hosted keys):

    ../.venv/bin/python -m pytest -q tests --tb=short --junitxml=/home/developer/.hermes/cache/scratch/ticket4-execution-full-tests.xml

Actual result: 859 passed, one skipped, one upstream Starlette/httpx warning, 21.80s. JUnit independently parsed: 860 cases, zero failures, zero errors. Sole skip: `tests.test_live_staging_ticket4_api::test_staging_document_api_storage_download_search_export_and_isolation`. No exclusions/deselections. The earlier setup attempt without an inert OpenAI placeholder failed collection; it was corrected without real credentials. An intermediate integrated run had the obsolete MFA test contract and missing manifest entries fail; both were fixed, not excluded.

Additional actual checks:

    .venv/bin/ruff check backend scripts/ticket4_staging_preflight.py
    git diff --check
    .venv/bin/python scripts/check_migration_parity.py

Ruff and whitespace checks passed. Manifest: 44 migrations, lexical order. Optional direct-DSN staging ledger comparison was skipped because no STAGING_DATABASE_URL is configured. No new GitHub Actions/CI pass is claimed for this uncommitted tree.

Independent local teardown inspection: zero remaining `invoiai-delegation-pg-*` scratch directories; zero matching disposable test postmasters. Existing unrelated databases/processes were not modified.

## Staging observations and exact gates

The staging-only connector first returned the exact project URL for `woobcttpojvnegwnheds`. Catalog SELECTs only established PostgreSQL 17.12, RLS on 91/91 public tables, and audit indexes `idx_audit_org`, `idx_audit_user`, `idx_audit_resource`, `idx_audit_action`, `idx_audit_request` plus primary key. Definitions cover the acceptance dimensions; no performance/parity claim is inferred. Catalog returned none of `mutate_approval_rule_with_audit`, `audit_workspace_initial_owner`, `expire_approval_delegations_with_audit`, `complete_security_audit_envelope`.

No staging DDL/DML, test users, MFA factors, queue jobs, storage objects or sink records were created in this continuation. Consequently no new hosted-fixture cleanup is owed or claimed. Historical E7 cleanup is not represented as a fresh matrix cleanup. No migration deployment approval was bypassed.

Executable preparation:

    .venv/bin/python scripts/ticket4_staging_preflight.py --env-file backend/.env.staging.local

Actual result: exit 2, `BLOCKED: dedicated staging configuration is absent.` It reports required private variable NAMES only. It refuses source/default env files and nonexact HTTPS staging hosts. Passing preflight would establish configuration presence only, never MFA, queue/sink isolation, deployment approval or acceptance success.

Specific external action requested: privately provision the dedicated staging runtime/test-account/MFA/isolated-queue/controlled-sink capability for project `woobcttpojvnegwnheds`, and explicitly approve only the reviewed Ticket 4 staging migration delta. Do not send secrets in chat. Application startup currently also imports OpenAI clients and requires Stripe settings; inert local placeholders suffice when those integrations are not exercised. Real providers/payments are not needed or authorized. This action unlocks live work; it does NOT erase the unfinished AC2/AC7 engineering or missing full live harness coverage.

After those gates, the existing live API test command is:

    cd backend
    INVOIA_ENV_FILE=.env.staging.local INVOIA_STAGING_LIVE_TESTS=1 ../.venv/bin/python -m pytest -q tests/test_live_staging_ticket4_api.py

That existing command is intentionally NOT advertised as the complete matrix: it still lacks symmetric tenant/session/negative-storage/mutation cells and full actual worker/queue coverage. Its AAL1-to-direct-RPC fallback is not MFA-successful HTTP proof. Before broader hosted execution, scope worker enumeration/claims to the fixture namespace and use real workers with the real database, replacing only controlled external effects. Never run unrestricted shared-staging cron scans or fabricate MFA claims. Read back deployed bodies/grants and independently verify cleanup for every fixture namespace.
