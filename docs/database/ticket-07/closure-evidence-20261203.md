# Ticket 7 — account registration and email OTP evidence

Status: backend changes implemented and locally verified on December 3, 2026. **Not released or finally closed.** The previous continuation-map status was stronger than its evidence. This record supersedes it for Ticket 7 only; Ticket 4 is unchanged.

## Acceptance evidence

| Ticket AC (proposal order) | Current evidence | Remaining release verification |
| --- | --- | --- |
| 1 — registration fields | Local schema/HTTP and Auth adapter tests; name, email and password required, optional country-code mobile, no card or business/tax registration fields. Trusted Auth admin creates an unconfirmed identity without returning a session. | Hosted signup with and without mobile. |
| 2 — hashed, single-use, no code exposure | HMAC storage; conditional writes prevent concurrent lost attempts and double consumption, and a short claim coordinates provider confirmation. Local HTTP/SMTP-adapter tests inspect the real MIME message and verify no code/cookies in HTTP and no OTP in captured logs. SQL tests check service-only persistence and an own-status-only view. | Live GoTrue confirmation/marker, replay denial, and secret-safe log review. |
| 3 — server gate | Local 403s on dashboard, documents, AP, approvals, integrations, export, workspaces and onboarding. A failed status lookup denies access; provider confirmation alone cannot verify a marked signup. | Deploy, enable the signup hook, then verify actual GoTrue/PostgREST and caller API gates with synthetic users. |
| 4 — rate limits and non-enumeration | Local comparison of status/code/message for wrong, unknown, expired, locked and completed cases; resend and alias return identical acknowledgements, with no delivery bit or account-specific wait. Tests verify scoped client buckets, atomic per-email cooldown/hourly cap and concurrent-attempt lockout. Response-contract parity is not a claim about all network timing. | Verify real private worker ingress, trusted proxies, shared Redis and response/log behavior on staging. |
| 5 — no SMS | Local signup-to-OTP HTTP flow works without mobile through the real SMTP message adapter and an in-process synthetic SMTP sink; a Nigerian mobile is optional and does not change the email flow. No live mail was sent. | Hosted SMTP and controlled inbox smoke. |
| 6 — backend tests | Full backend run: **1,906 passed, 1 skipped**, Python 3.13.9 and disposable PostgreSQL 16.15. Only the opt-in hosted Ticket 4 API test skipped. GitHub CI for the exact release tree has not run. | Fresh exact-tree CI, including disposable PostgreSQL, on an approved isolated review branch. |

Tests run with `INVOIA_ENV_FILE=/dev/null`, a synthetic Supabase URL, distinct test-only anon/service values and other synthetic settings. Hosted live test flag was off. Commands from `backend/`:

```sh
../.venv/bin/python -m pytest -q -rs --junitxml="$HOME/.hermes/cache/scratch/ticket07-full-final.xml"
```

`INVOIA_TEST_PG_BIN` and `LD_LIBRARY_PATH` pointed to the extracted PostgreSQL 16.15 binaries and libraries under `~/.hermes/cache/scratch/invoiai-pg/usr`. The fixture verifies the private Unix socket/data directory before schema writes, sanitizes `PG*` variables, and stops and deletes the cluster. The first integrated run used identical synthetic anon/service values; one inherited client-header test correctly rejected that setup and passed with distinct values. The reported historical count was 1,883 passes; the checkout differed and the current run adds tests. Do not equate the counts with failures or passes for a particular historical tree. From the repository root:

```sh
.venv/bin/python -m ruff check backend
git diff --check
env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py
```

All three passed (72 migration files in lexical order). The optional URL-based hosted-ledger parity comparison did not run. The separate Ticket 4 AC8 manifest inventory reported 39 Ticket 4-tagged files and no package errors; this is not Ticket 4 closure evidence.

## Read-only hosted findings and exact rollout boundary

GitHub MCP `get_commit` and PR `get_check_runs` confirmed remote `a9caf8958ba6dc68a615fbd93df3321ca09249ee` and six successful check runs on PR #9's existing head. The Backend workflow on that commit did not explicitly provision disposable PostgreSQL. Job metadata was readable through `gh`, but no log content was returned. Neither result verifies this uncommitted tree. The local CI delta explicitly provisions disposable PostgreSQL and separates test key placeholders.

Supabase staging MCP `get_project_url`, `list_migrations`, and catalog-only `execute_sql` confirmed project `woobcttpojvnegwnheds`, PostgreSQL 17.12 and 14 ledger records. The historical OTP table exists with RLS enabled, no policies, and owner/service ACLs. The app status view, reservation RPC, and signup hook definition are absent. `auth.users` has the required `id`, `email`, and `raw_app_meta_data` columns; `service_role` and `supabase_auth_admin` are present. No hosted account, user data or code hashes were read.

Ticket 7 migration order: the existing `20261013_auth_email_otp_verification.sql` schema is a prerequisite; it has been observed on staging despite incomplete ledger history. The only new Ticket 7 file is `backend/migrations/20261203_email_otp_hardening.sql`; do not rerun or repair historical migrations blindly. It allows a `confirming` challenge state, adds a self-only status view, service-only serialization/reservation RPC and Auth-admin-only signup hook, and reloads the PostgREST schema. No table data is backfilled. No triggers or tenant policies are added. Applying the SQL does **not** enable the hook in GoTrue.

After separate migration approval, verify project identity, approved migration digest, base schema/roles/owners and current migration history, and capture a staging restore point or verify PITR availability before the schema change. Use a single authorized schema transaction for the Ticket 7 file in an agreed maintenance window. Read back through catalog SELECTs only:

```sql
select c.relname, c.relrowsecurity, c.relacl, c.reloptions
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('auth_email_verifications','api_auth_email_verifications');
select pg_catalog.pg_get_viewdef(to_regclass('public.api_auth_email_verifications'), true);
select p.oid::regprocedure, p.prosecdef, p.proconfig, p.proacl, pg_catalog.pg_get_functiondef(p.oid)
from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('reserve_auth_email_otp','hook_invoiai_gate_signup');
select pg_catalog.pg_get_constraintdef(oid) from pg_catalog.pg_constraint
where conrelid='public.auth_email_verifications'::regclass and conname='auth_email_verifications_status_check';
select polname from pg_catalog.pg_policy where polrelid='public.auth_email_verifications'::regclass;
```

Expect the same base table RLS and no caller grants, only the caller's `user_id`, `status`, and `created_at` in the view, `confirming` in the check constraint, pinned `pg_catalog` search paths, service-only reservation EXECUTE and Auth-admin-only hook EXECUTE (apart from owners). Keep app and worker releases coordinated. Once the new API is running, explicitly enable and read back the Before User Created hook in staging Auth settings during the same controlled rollout, before opening registration to staging testers. Do not toggle a global signup flag blindly or break Google's separate Ticket 8 flow. On rollout failure, close registration or revert the app and hook config in a coordinated way; retain the additive schema. Do not revert to an app-only or provider-link verification bypass. Any data recovery requires separate approval and an isolated restore target.

Required infrastructure: no production connections; dedicated staging Auth project and admin/config access via a secure credential store, private trusted worker, explicit trusted public proxy addresses (not wildcard), staging Redis-backed limiter or explicitly isolated single-worker test, SMTP sender/domain, controlled inboxes and Google credentials if validating the preserved Ticket 8 provider path. For any administrator-only positive staging check use a synthetic AAL2 session; do not lower MFA. No financial queue, document storage or provider writes are required for Ticket 7; exercise denial on those existing API paths with synthetic IDs.

After separate staging-runtime approval: sign up synthetic users with and without mobile; observe email in the controlled inbox and no session before OTP; compare safe denials without logging codes; test resend alias/cooldown, expiry, attempt lockout, single consumption and reset/recovery not substituting for verification. Check direct provider registration is rejected for native email, admin-created application signup still works and Google support is not silently blocked. Sign in after verification and read the authorized workspace boundary. Remove synthetic auth identities, associated OTP rows/drafts if created, invalidate synthetic sessions, clear test mail and verify absence by synthetic IDs. Do not clear shared Redis or access customer data. A lost best-effort resend task is recoverable through another permitted resend; an acknowledgment is not proof of mail delivery.

## Release inventory and approvals

Ticket 7 implementation: `backend/app/core/auth.py`, `backend/app/core/trusted_worker.py` (Ticket 7 hunks only), `backend/app/main.py` (proxy-trust hunk only), `backend/app/repositories/auth/{auth_repository,verification_repository}.py`, `backend/app/routers/{auth_v2,onboarding,workspaces}.py`, `backend/app/schemas/auth.py`, and `backend/app/services/auth/verification_service.py`.

Required migration, manifest entry and tests: `backend/migrations/20261203_email_otp_hardening.sql`, the single manifest addition to `backend/schema.sql`, `backend/tests/{test_auth_repository_offload,test_email_otp,test_ticket7_otp_postgres}.py`, and CI provisioning in `.github/workflows/backend-ci.yml`. Evidence: this file, the Ticket 7 proposal annotation and the status row in the continuation map.

Independent review: Auth admin/GoTrue hook and recovery semantics; gateway/private worker and production proxy/Redis configuration; shared-file hunk separation in `main.py` and `schema.sql`; and the inherited, untracked trusted-worker architecture and its prerequisites. Do not stage the entire shared files or add the inherited trusted worker as an incidental Ticket 7 change. Prefer an isolated review branch based on a reviewed ingress baseline (or an explicit prerequisite release) so the exact CI tree can be reproduced without bundling unrelated dirty entries. No accidental modifications or deleted paths were observed against the starting dirty-file hash snapshot. The altered inherited paths were the three shared implementation files and the continuation-map status annotation.

Agent independently completed code, local tests and read-only hosted inspection. Founder approvals are separate: (1) isolated review branch/commit/push for exact-tree CI, (2) staging migration and readback after CI and dependency review, (3) staged application/config rollout and synthetic runtime/cleanup, with the credential owners provisioning the above infrastructure. Hosted behavior remains an unresolved verification gate, not a financial product decision. No production or staging writes, hosted migrations, deployments, commits, pushes, merges or PR changes occurred.
