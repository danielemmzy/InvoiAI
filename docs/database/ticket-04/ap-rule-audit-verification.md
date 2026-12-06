# Ticket 4 — AP-rule audit continuation, 2026-12-02

Ticket 4 remains OPEN. This supplements, not replaces, staging-execution-progress.md and the earlier membership/invitation/group evidence. Preserved branch feat/backend-implementation-cloud and HEAD a9caf8958ba6dc68a615fbd93df3321ca09249ee. No subagents, commits, pushes, merges or deployments were performed in this continuation. Production was not accessed. Hosted operations in this continuation were catalog SELECTs only; intentional failure injection and all new mutation tests used disposable PostgreSQL only.

## AC2: remaining privilege boundary, inspected before closing the next audit slice

The existing request-service-role-inventory.csv identifies each registered method/path, source and reason. A fresh import of the actual FastAPI application under inert local settings matched all 199 inventoried business/public/health operations: no missing or extra operations (framework documentation routes excluded). This checks route coverage, not runtime authorization. Source line coordinates in the older CSV are historical; route identifiers remain unchanged.

Its classifications are 178 ordinary authenticated operations, seven ordinary unauthenticated authentication flows, one OAuth callback, three token-capability vendor-portal operations, five trusted machine-ingress operations and five handlers without a service client in their handler path. Even handlers without persistence can inherit authentication/context database work; the CSV distinguishes those chains.

Why ordinary requests currently use the service client:

- core/auth.py:validate_token_identity calls get_supabase().auth.get_user(token). Verification and administrator/MFA membership lookups also depend on service-backed persistence.
- core/supabase.py:get_supabase explicitly returns a service-role singleton; repositories and the container default to it. Organization context reads current membership/profile through these repositories. RLS predicates alone do not constrain this client.
- Document list/detail/search, intelligence/signed-source access and exports, membership/invitations, organization access/settings, AP groups/rules, accounting and other ordinary persistence are service-backed. The CSV supplies the exact method/path inventory rather than a misleading shortlist.
- Auth signup/verification/recovery/bootstrap and token-capability vendor requests require a separately designed trusted boundary; accepting a token URL is not equivalent to a caller-bound authenticated database identity.
- /api/v2/ap/documents/{document_id}/create-bill invokes BillSyncWorker inline after service-backed request reads. Moving a worker call into a request does not make the entire request a worker-only credential boundary.

Safe architectural direction, NOT an implemented replacement: validate Auth tokens using an unprivileged Auth client; inject a request-local caller-token client (never mutate the shared singleton); use narrowly granted caller-bound RPCs deriving identity from auth.uid() for bootstrap/context and tenant persistence; recheck current membership/permission server-side; keep direct finance/membership table grants revoked. Separate privileged auth/bootstrap, machine ingress and worker credentials from ordinary request persistence. Existing service-only mutation RPCs accept an explicit actor and cannot simply be granted to authenticated callers unchanged: that would permit actor spoofing. Storage signing and job enqueue/consumption also need caller/provenance boundaries. Do not blanket-grant finance tables or weaken policies to make a client swap pass.

The existing disposable proof docs/database/ticket-04/proofs/test_caller_boundary.py was rerun: 1 passed in 0.77s. It proves a synthetic caller-derived read RPC can work with no direct table grants, reject foreign/missing/inactive access and clear session-local state. It does NOT prove Supabase JWT verification, real tables, the application DI boundary, storage or mutations. A broad authentication/database refactor was not attempted or claimed. AC2 remains PARTIAL/FAIL against the literal worker-only requirement; approval of a bounded caller-scoped implementation plan is the next architectural gate, not permission to redefine the criterion.

## AC7: completed local AP-rule boundary

Changed only the existing AP-rule route/service/repository path and added 20261202_ticket4_approval_rule_audit.sql to the local migration manifest. Existing request/success-response schemas and permission checks are retained. Update/delete now receive the authenticated actor. All three routed mutations use mutate_approval_rule_with_audit; no best-effort audit or plain-write fallback is used by those service methods.

The service-only SECURITY DEFINER RPC pins search_path=pg_catalog,public, locks the organization and current actor/profile, rechecks active owner/admin/ap_manager or an active same-org profile granting ap_rules:manage or *, and allows only known rule fields. Identity/creator/system overrides are ignored. Create uses persisted database defaults; update snapshots the locked row and preserves explicit null clears; delete snapshots the deleted row. Audit events approval.rule_created, approval.rule_updated (including activation/deactivation) and approval.rule_deleted contain actual organization, actor, resource, before/after and database timestamp. No-op/missing deletes do not manufacture another event.

Vendor, approver-user and group references are checked against the current tenant, including JSON actions. Checks run before persistence so foreign and missing references have the same safe error instead of revealing which single-column FK passed. User references must be active memberships. Current actor and references are locked during the transaction. Audit insertion failure aborts the mutation. API authorization/validation failures use safe 403/422 messages; disappearing targets use the same safe 404; unexpected audit/database failures remain failures, not successful responses. Decimal/UUID encoding preserves exact Decimal strings and nested references.

Observed RED→GREEN cycles: missing create RPC; unsupported update and delete; denied valid AP-manager/delegated authority; accepted foreign top-level/action references; HTTP plain-write paths; missing repository RPC adapter; unsafe 500 mappings; disappeared-target 500/204 instead of 404. Existing passing work was verified, not rewritten to manufacture RED.

### Mutation and reachability inventory

| Surface | Producer/boundary | Current disposition |
|---|---|---|
| Member removal | members route → transactional removal RPC | Existing verified work retained; real MFA-successful HTTP cell remains open. |
| Member role/profile, invoice/payment limits, supervisor | members/access routes → membership/authority RPCs | Existing rollback/concurrency/reference proofs retained and included in full suite. |
| Invite/resend/cancel/accept and initial authority | members routes → invitation RPC | Existing verified work retained; hosted Auth/session matrix is separate. |
| Group create/delete/member add/remove | ap_workflow → group RPC | Existing verified work retained; no reimplementation. |
| Role-profile creation | organization_access → role-definition RPC | Existing locally/hosted verified boundary retained; no update/deactivate endpoints exist. |
| Organization/security/approval policy settings | organization_settings → settings RPC | Existing atomic, secret-redacted boundary retained. |
| Delegation create/revoke, authority upsert | organization_access → dedicated RPCs | Existing verified boundaries retained. |
| AP-rule create | POST /api/v2/ap/rules → new rule RPC | Locally complete; new RPC not deployed. |
| AP-rule update, activation and deactivation | PATCH /api/v2/ap/rules/{rule_id} → new rule RPC | Locally complete, including explicit nulls and current authority; hosted verification pending. |
| AP-rule delete | DELETE /api/v2/ap/rules/{rule_id} → new rule RPC | Locally complete, audit-failure rollback and safe missing result verified. |
| Legacy rule repository create/update/delete/set_active | rules_repository methods; only service/routing instantiate repository | Routed service mutations no longer use plain methods; routing only reads. set_active has no application caller. Preserve dormant code; do not describe it as an exposed audited endpoint. |
| Member activate/deactivate/ownership transfer | MemberService helpers | Application AST/text inspection found no external callers. activate/deactivate are called only by their own dormant service wrappers; transfer_ownership has no call. Do not expose/delete/reimplement these helpers to close an audit checkbox. |
| Member department/cost-center changes | MemberService helpers | Only calls are their own service-to-repository wrappers; no routed/job callers found. Same exclusion, not an audit pass for future exposure. |
| Workspace creation / initial access grant | POST /workspaces → OrganizationService.create_workspace; onboarding completion → existing bootstrap RPC | Reachable boundary requiring an access-audit decision/implementation: legacy workspace bootstrap performs separate owner membership writes; onboarding RPC is atomic but has no audit INSERT in its definition. No whole-bootstrap audit guarantee is claimed. Do not rewrite Ticket 10 or invent a workspace-switch endpoint. |
| Workspace selection | authenticated organization context / X-Org-Id | Selection is not a persisted access mutation. Membership/invite/removal changes are covered above; access-selection/denial event requirements must be explicit, not inferred from request logging. |
| Delegation expiry | ApprovalDelegationRepository.list_active filters starts_at/ends_at on reads | No expiry mutation/event producer exists. Enforcement is not proof of a durable expiry event; a reliable timer/outbox design is still needed if the spec requires an event. |
| SOD rules / denials | organization_access has GET-only SOD list; approval_engine and sod_service raise policy denials | No new SOD lifecycle endpoint is warranted. Rejection paths shown do not establish durable SOD-denied audit events; event coverage remains open. |
| Accounting tax mappings | POST/DELETE /ap/accounting-tax-mappings | Reachable plain upsert/deactivation; no transactional audit shown. Accounting configuration is not an implemented access/authority change. Flag for scope reconciliation, not an invented audit pass or new accounting ticket. |

Search covered backend/app definitions, calls and AP-rule table/repository references; this is static reachability evidence, not proof against arbitrary reflective future code. The scope of the access-control/financial-authority audit criterion is not silently narrowed to ignore the flagged bootstrap or event obligations.

### Required audit envelope: explicit residual gap

Current transactional boundaries provide organization, actor, action/resource, real before/after and timestamp; a committed mutation event establishes success. The access spec (11-organization-access.md:75–81) additionally names reason, source, correlation and denial/expiry/workspace-access events. AuditService exposes request_id but defaults metadata to {}; new and existing mutation RPCs do not establish complete propagation of that envelope. The AP-rule RPC does not claim to close it. Do not invent user reasons or count logging CorrelationIdMiddleware as durable audit correlation. These remaining event/envelope and bootstrap boundaries still require focused implementation/contract reconciliation; AC7 remains PARTIAL, not blocked solely by credentials.

## Actual verification

Local engine: extracted PostgreSQL 16.15, fresh private Unix sockets with TCP disabled. Shared harness scrubs inherited PG* settings, behaviorally checks assertions, verifies data_directory/inet_server_addr before writing, and stops/removes each cluster in finally. Hostile PGHOSTADDR/PGOPTIONS regression remains active. Minimal fixture is not a clean-install/full-hosted-parity claim. It now includes the actual catalog approver/execution-mode CHECK expressions; fixture-only parent FKs are not represented as hosted composite-FK evidence.

AP-rule slice: 82 passed in final full-run JUnit: 14 rule SQL, 42 guard/rollback/concurrency SQL, 23 HTTP seam tests, three repository encoding tests. Real SQL checks cover all three audit-failure rollbacks, actual before/after, independent two-session update audit chains, current inactive/removed/foreign actors and profiles, correct delegated authority, foreign/missing references, identity override rejection, null clears, same-org references, inactive approver denial and actual SET ROLE execution denial. HTTP/repository mocks verify plumbing only, not hosted integration.

Final complete backend command from backend/:

    ../.venv/bin/python -m pytest -q --junitxml=/home/developer/.hermes/cache/scratch/ticket4-rule-continuation-full-tests.xml

Executed with INVOIA_ENV_FILE=/dev/null, inert local application settings/non-listening loopback URL and explicit INVOIA_TEST_PG_BIN/LD_LIBRARY_PATH. No hosted application credentials used. Result: 795 passed, 1 skipped, 1 upstream Starlette/httpx deprecation warning in 19.37s. JUnit independently parsed: 796 cases, zero failures/errors; sole skip is tests.test_live_staging_ticket4_api::test_staging_document_api_storage_download_search_export_and_isolation. No exclusions/deselections. Earlier membership/invitation/limit/group tests were included and pass.

Also passed:

    .venv/bin/ruff check backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

Manifest: 40 migrations in lexical order. Optional direct-DSN hosted ledger comparison remains skipped. No new CI result is claimed for an uncommitted tree. No frontend checks: backend-only phase and unchanged public success schemas. After tests, independently counted zero remaining audit-test cluster directories and zero corresponding postmasters; teardown assertions also passed.

## Staging read-only verification and compatibility delta

The staging-only connector first returned project woobcttpojvnegwnheds. Two catalog SELECTs, no DDL/DML, then established PostgreSQL 17.12; 91/91 public tables RLS-enabled; audit index coverage for organization/time, actor/time, resource and event/time, plus request ID. Existing AC1/AC5 passes are reconfirmed, not reimplemented.

AP-rule columns, defaults and approver/scope enums match those used by the new RPC. Actual rule CHECKs allow a supplied actions value or a matching legacy user/role/group approver, and execution modes sequential/parallel/any_one/group. Catalog shows only the existing single-column group FK on this table, not a tenant-paired AP-rule FK; explicit same-org RPC validation therefore matters. The new mutate_approval_rule_with_audit signature is ABSENT on staging. No deployment or hosted mutation test was attempted. Earlier AC8 passes for the unchanged deployed RPCs are retained, but AC8 for the expanded current worktree is PARTIAL until this delta is approved, deployed, body/ACL-read back and behaviorally verified. Catalog compatibility is not function-execution evidence.

No new hosted fixtures were created, so no hosted fixture cleanup was needed. Historical deployments/cleanup in staging-execution-progress.md are earlier evidence, not operations performed in this continuation.

## Minimum safe runtime and isolated live plan (prepared, NOT executed)

Presence-only inspection found no backend/.env.staging.local and no configured SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY, INVOIA_ENV_FILE, INVOIA_STAGING_LIVE_TESTS, REDIS_URL or TOKEN_ENCRYPTION_KEY in this runtime. No values/source .env were read or printed. The SQL connector is not an application Auth/Storage credential.

1. Privately configure INVOIA_ENV_FILE=.env.staging.local in backend/, with staging SUPABASE_URL (identity must be woobcttpojvnegwnheds), SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY for the current trusted setup/worker boundary, and a dedicated SECRET_KEY. Current Settings also requires STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET at startup; inert placeholders suffice when billing is not exercised. OPENAI_API_KEY is optional (empty by default), AI is disabled by default, and no live AI key is required for these non-AI paths. Never enable production billing/AI/provider connections just to satisfy configuration. INVOIA_STAGING_LIVE_TESTS=1 explicitly opts into hosted fixture writes. A direct database DSN or migration-admin credential is NOT required by routine application tests.
2. Separately approve deployment of the new additive rule RPC; inspect current catalog/body/grants first, apply only that authorized delta, read back exact definition/search_path/SECURITY DEFINER/ACL and validate synthetic references. Do not deploy changed application paths ahead of their required RPC or fall back to unaudited writes. Hosted mutation failure injection is prohibited.
3. Approve a synthetic-only A/B fixture namespace and cleanup plan. Create A-only/B-only users, an explicitly multi-workspace user, inactive/revoked members and delegated active/inactive profiles. Use real email-verified sessions and genuine recent AAL2/factor verification for protected admin mutation successes, plus AAL1 denial cases. Do not forge JWT claims. An existing AAL1-to-direct-RPC fallback in the opt-in test is NOT a successful MFA HTTP cell.
4. Extend the existing test_live_staging_ticket4_api.py procedure into the symmetric matrix before claiming it complete: A→A/B→B success; A→B/B→A denial; foreign and random-missing paired requests as the same actor for document detail, /documents?query= search, /documents/{id}/intelligence signed-source access, /export/{id}/csv and /excel, and changed member/group/rule/role/authority/delegation/settings mutations. Verify response status/schema/message equivalence, no foreign identifiers/paths/URLs and no downstream write; retain legitimate multi-workspace access. Include owned, known foreign, nonexistent, forged-prefix and traversal storage keys using actual user-token Storage clients, not the service key. Test actual signed URL download bytes for own files.
5. For the smallest genuine database-backed worker slice, invoke real BillSyncWorker.execute(document_id=...) with the staging SDK/database and persisted synthetic document/child rows. Capture database reads, claims, final states and audits, and a controlled external accounting sink. Replace only external effects, NOT the database/repository/worker. Record forged tenant data, foreign/poisoned child references, missing records, duplicate delivery/concurrency and cross-tenant destinations. No Redis is needed for this direct record-specific entrypoint; it is not proof of queue provenance or all workers.
6. For queue-specific coverage use actual registered producers/consumers and persisted jobs/deliveries. Notification delivery uses DatabaseNotificationQueue / claim_notification_deliveries, not a presumed Redis implementation. REDIS_URL is needed only for a concrete tested Redis/cache dependency. TOKEN_ENCRYPTION_KEY and sandbox OAuth credentials are needed only when exercising real encrypted provider connections; a controlled external sink avoids those unnecessary privileges. AI/OCR, email and accounting paths need separately isolated sinks/budgets. Never use global run_pending or global delivery claims against shared staging containing unrelated jobs: use a dedicated isolated runtime/project/queue or a reviewed namespace-scoped runner. The existing worker-family checklist remains the full matrix, not a claim that one direct worker closes AC4.
7. Clean only recorded fixture IDs/keys/jobs, child-first (audit/dependent records before parent memberships/organizations), including auth users/factors/sessions, storage, notifications/queue effects and sink records. Read back zero rows/objects/jobs for the namespace after cleanup, independently of success/failure. A SQL rollback alone cannot clean Auth, Storage or external sinks.

Smallest user actions: approve the bounded caller-scoped AC2 design and the rule-RPC staging deployment; privately supply the isolated application settings and authorize the reviewed synthetic fixture/session/sink plan. No production credential is required. Remaining local bootstrap/event/envelope audit implementation must not be mislabeled as merely a credential blocker.

## Current canonical status

AC1 PASS; AC2 PARTIAL/FAIL; AC3 BLOCKED; AC4 BLOCKED; AC5 PASS; AC6 PARTIAL/BLOCKED; AC7 PARTIAL; AC8 PARTIAL for the new undeployed RPC delta (prior deployed boundaries retain their PASS evidence). Eight criteria: two fully passed, six outstanding. No Ticket 4 closure, deployment or CI-success claim.
