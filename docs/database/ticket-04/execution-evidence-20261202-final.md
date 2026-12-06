# Ticket 4 — concurrent completion evidence (E10)

Date: 2026-12-02. Branch `feat/backend-implementation-cloud`, HEAD
`a9caf8958ba6dc68a615fbd93df3321ca09249ee` (uncommitted work preserved).
One subagent was used for AC7; the main agent owned AC2, migration consistency,
security review and full-suite verification. No further subagents were started.
No commits, pushes, merges, deployments, destructive Git operations, production
access or hosted writes occurred.

## Final acceptance state

| Criterion | Status | Evidence and remaining gate |
|---|---|---|
| AC1 | PASS (hosted catalog) | Fresh staging read: 91 public tables, 91 RLS-enabled. |
| AC2 | PARTIAL / NOT PASS | Caller-bound proxy/client/executor/middleware, caller-role HTTP activation, audited RPC identity+permission+MFA guards, explicit table ACLs, safe roster/settings/verification views, storage key tenancy, service-free API process and separate fixed-router worker are implemented and locally tested. Caller mode now fails closed at the application layer (`CallerWriteDenied` for every direct table insert/update/delete/upsert except caller-owned onboarding drafts) and database denials (`42501`) map to a non-retryable 403. Real disposable-PostgreSQL tests prove caller-role ACL denial, no service fallback, tenant/child/workflow/vendor/PO RLS isolation and stale-claim revocation. Vendor-credit create/apply/cancel now use caller-executable audited RPCs. Not every ordinary mutation route is yet migrated: purchase orders/goods receipts, vendor create/update/preferred, W-9/bank-change verification, billing and some document edit paths still contain direct repository writes that now fail closed instead of using service privilege. They are reported as unfinished, not passed. |
| AC3 | BLOCKED | No dedicated staging runtime/MFA/isolated queue/sink configuration. Runbook prepared; full two-tenant API/storage matrix not executed. New local proofs: real-PostgreSQL two-tenant RLS matrix across documents, line items, workflows, vendors, POs, vendor credits/applications/events and storage; HTTP foreign/missing equal-denial checks for status, codings, detail, export. These do not replace hosted worker/API evidence. |
| AC4 | BLOCKED | No genuine staging worker execution. Local worker/SQL checks are explicitly not substituted. New local proof: `ScheduledPaymentWorker` derives org/document from the persisted row, blocks unauthorized releases and fails closed on foreign document scope; bill-sync forged-child checks retained. |
| AC5 | PASS (hosted catalog) | Fresh staging read: 6 audit indexes including org/time, actor/time, resource and action/time dimensions. |
| AC6 | PARTIAL / BLOCKED | Local HTTP tests now prove foreign-existing vs random-missing responses are identical (404 body for document status/detail/export, empty projection for codings) and that export never reaches the exporter. Complete live HTTP/storage equal-denial matrix remains unexecuted. |
| AC7 | PARTIAL / NOT PASS | Atomic slices now include payment-instruction creation (instruction + first event + audit), vendor deactivate/block/unblock, and vendor-credit create/apply/cancel (credit + applications/events + audit with credit/bill row locks). All are rollback-proven in disposable PostgreSQL; the reachable-mutation inventory records the remaining direct-write routes. Complete reachable-mutation transactional coverage is still not certified and the new RPCs are undeployed. |
| AC8 | PARTIAL / NOT DEPLOYED | 21-file Ticket 4 migration package generated with hashes, ordering, destructive-marker and function inventory (`docs/database/ticket-04/proofs/ac8-package-20261202.json`). No staging DDL; fresh catalog shows the new functions absent. |

Totals: AC1/AC5 PASS; AC2/AC7 PARTIAL; AC3/AC4/AC6 blocked/partial; AC8 package
ready but deployment and hosted readback outstanding. Ticket 4 is OPEN.

## AC2 implementation

- `get_supabase()` resolves through a ContextVar database proxy. Repository
  handles cached in the container therefore cannot permanently retain a worker
  or another request's client.
- Caller clients use the anon API key plus explicit `Authorization`; they never
  use the service key, `set_session`, refresh, or a fallback to service
  privilege. Missing/expired caller scopes fail closed. Thread-pool offload
  copies contextvars.
- `RequestDatabaseMiddleware(enabled=True)` is active in the public API and
  carries correlation ID, request reason and a server-selected source to audit
  rows without mutating singleton headers.
- Caller table access is wrapped so every direct `insert`/`update`/`delete`/
  `upsert` raises `CallerWriteDenied` before network I/O, except the
  caller-owned `onboarding_drafts` table. Database denials (`42501`) and
  `PermissionError` map to a non-retryable `403 FORBIDDEN` instead of a
  retryable 503, so an unmigrated route cannot silently succeed or invite a
  retry loop. Real PostgreSQL confirms the same writes are revoked at the ACL
  layer, making the application guard defence-in-depth rather than the only
  boundary.
- The API process (`PROCESS_ROLE=api`, the default) refuses to construct a
  service client. Privileged Auth, signed provider webhooks, disabled payment
  webhook and vendor-portal ingress are sent over a fixed-path internal HTTP
  gateway to a separate `PROCESS_ROLE=worker` app. The gateway strips caller
  internal-key headers, requires a constant-time 32+ character key, imposes a
  10 MB limit, does not follow redirects and returns 503 when unconfigured.
  The worker gate rejects every non-allow-listed path and missing/wrong keys.
- Scheduler lifecycle moved to `python -m app.scheduler.worker`; the public API
  no longer starts cron with service privilege.
- `20261202_ticket4_z_caller_permissions.sql`:
  - `ticket4_has_permission` derives current membership and current role/custom
    permissions from the signed JWT subject.
  - `ticket4_assert_caller` requires authenticated role, matching actor,
    current permission and fresh AAL2 TOTP (or app recovery step-up) for
    owner/admin operations.
  - Reviewed audited RPCs keep their signatures/transactions and receive a
    guard at the start of the body. Existing direct table privileges are revoked.
  - SELECT-only grants and restrictive RLS ceilings were added for tenant data;
    write financial/access state remains RPC-only.
  - Roster/settings/verification views redact invitation tokens, SSO config and
    outbound webhook secrets. Only the caller's verification status is exposed.
  - Storage policies derive org from the first path segment and deny malformed
    and traversal keys; read/upload/edit/delete require their distinct permission.
  - Bootstrap/onboarding wrappers bind `auth.uid()` to the supplied actor and
    force free-plan/default entitlements rather than trusting caller plan fields.
- `20261202_ticket4_y_document_caller.sql`: caller-safe document intake and
  export RPCs use a field whitelist, force pending/intake non-AP state, scope
  storage path to org+actor, and write `document.uploaded`/`document.exported`
  in the same transaction. Foreign and nonexistent export IDs both return NULL.

## AC7 subagent work

New service-only RPCs and service/repository plumbing cover: atomic workspace
creation, initial owner audit existing trigger, approval start/decision/
delegation/escalation/reminder/claim/terminal transitions, rule auto-decision,
SOD denial persistence, GL coding overrides, payment override, accounting
tax mapping changes, payment-instruction creation and vendor lifecycle
(deactivate/block/unblock). Approval workflow persistence, step history,
document state and audit now share one transaction; audit failure rolls back all
rows. The service no longer swallows audit failure.

The final AC7 continuation added `create_payment_instruction_with_event`
(instruction + first `payment_instruction_events` row + `audit_logs` in one
transaction, idempotent replay, same-org document/vendor checks) and
`mutate_vendor_with_audit` (deactivate/block/unblock with real before/after and
required block reason). Both are `SECURITY DEFINER`, pin
`search_path=pg_catalog, public`, recheck active actor membership and current
permission, and are revoked from `public`/`anon`/`authenticated` with execution
granted to `service_role` only. Audit failure aborts the whole transaction.
Remaining direct-write routes (vendor create/update/preferred, vendor credits,
bank-change verification, purchase orders, goods receipts, document capture
edits) are recorded as unmigrated in
`docs/database/ticket-04/ac7-mutation-inventory.md`; they fail closed under
caller mode but are not successful AC7 paths.

## Verification actually executed

Full backend suite, repository root:

    cd backend
    INVOIA_ENV_FILE=/dev/null SECRET_KEY=local-test-secret \
    SUPABASE_URL=http://127.0.0.1:1 SUPABASE_ANON_KEY=local-anon \
    SUPABASE_SERVICE_KEY=local-service STRIPE_SECRET_KEY=sk_test_local \
    STRIPE_WEBHOOK_SECRET=whsec_local OPENAI_API_KEY=sk-local-test-placeholder \
    INVOIA_TEST_PG_BIN=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/postgresql/16/bin \
    LD_LIBRARY_PATH=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/x86_64-linux-gnu \
    ../.venv/bin/python -m pytest -q tests --junitxml=/home/developer/.hermes/cache/scratch/ticket4-final-full.xml

Actual: **1003 passed, 1 skipped, 1 upstream warning, 30.21s**. The single skip is
the opt-in live staging test. No deselections/exclusions. JUnit must be parsed
independently for the final closure record.

Additional checks:

- `ruff check backend`: PASS.
- `git diff --check`: PASS.
- migration manifest: 52 files, lexical order, Ticket 4 package ordered.
- AC8 package: 20 Ticket 4 migrations, all hashes computed, no destructive
  markers, deployment explicitly `NOT PERFORMED`
  (`docs/database/ticket-04/proofs/ac8-package-20261202.json`).
- Disposable PostgreSQL 16.15: caller ACL/RLS/redaction/storage isolation,
  two-tenant row-family matrix, bootstrap/expiry/SOD rollback, approval
  aggregate rollback and concurrency, payment-instruction and vendor-lifecycle
  audit rollback; each harness verifies identity/no TCP and cleans its private
  cluster.
- Local teardown: zero remaining `invoiai-delegation-pg-*` directories or
  matching postmasters.

## Fresh hosted readback (read-only, no DDL/DML)

PostgreSQL 17.12, staging project `woobcttpojvnegwnheds`: 91 public tables,
91 with RLS, 6 audit indexes, zero occurrences of `ticket4_assert_caller`,
`ticket4_has_permission`, `ticket4_storage_org`, `ticket4_intake_document`,
`ticket4_record_document_export`, `create_workspace_with_audit`,
`mutate_approval_workflow_with_audit` or `override_gl_coding_with_audit`.
This readback predates `create_payment_instruction_with_event` and
`mutate_vendor_with_audit`; both are likewise undeployed. No staging deployment
was attempted or implied by this readback.

## Remaining exact blockers

1. **AC2 functional migration gap (engineering, not credentials).** Direct
   writes remain in route families listed in the status table. They now fail
   closed under caller mode. Completing them requires audited RPCs or
   permission-scoped RLS with transactional audit, plus regressions.
2. **AC3/AC4/AC6 external staging gate.** Need a privately provisioned
   `backend/.env.staging.api.local` and `.env.staging.worker.local`, synthetic
   MFA-capable accounts, an isolated queue/sink namespace, and explicit approval
   for hosted fixture writes/deployment. Runbook:
   `docs/database/ticket-04/staging-matrix-runbook.md`. Do not send secrets.
3. **AC8 deployment approval.** Run
   `python scripts/ticket4_ac8_package.py --output review.json`, review the 20
   hashes, obtain staging approval, deploy only the delta, then read back
   definitions/ACLs and run hosted rollback scripts.
4. **AC7 closure.** Complete the remaining direct mutation paths and certify the
   full reachable inventory; do not infer success from green tests alone.

## Git/security confirmation

- Production untouched; no production credentials or data accessed.
- Existing uncommitted and inherited work preserved; no reset/discard/clean.
- No commit, push, merge or deploy. No secret values written to docs or chat.
- HEAD and branch remain as stated above; working tree intentionally dirty with
  the reviewed implementation and evidence.

## Continuation E11 — vendor-credit audited mutations (current counts)

The E10 run above remains the historical record for its slice. This continuation
adds one caller-executable, transactional vendor-credit slice and supersedes the
E10 counts only (not its conclusions).

### Implementation

- `backend/migrations/20261202_ticket4_zz_vendor_credit_audit.sql` adds
  `create_vendor_credit_with_audit`, `apply_vendor_credit_with_audit` and
  `cancel_vendor_credit_with_audit`. Each SECURITY DEFINER function pins
  `search_path=pg_catalog, public`, checks `auth.uid() = p_actor_id` for
  authenticated callers, rechecks active membership and current
  `vendors:manage`, and writes the credit/application/event plus `audit_logs` in
  one statement.
- The file sorts after `20261202_ticket4_z_caller_permissions.sql` so its explicit
  `authenticated, service_role` grants survive that migration's blanket function
  revoke. No existing migration was edited.
- `backend/app/services/vendor/vendor_credit_service.py` prefers the RPCs and
  keeps the dependency-injected fallback; the fallback no longer writes the
  derived `payment_status` field.
- `backend/tests/test_ticket4_ac7_vendor_credit.py` proves success, identity
  mismatch, foreign/missing targets, inactive actor, audit-failure rollback,
  applied-credit cancellation denial, SECURITY DEFINER/search-path/ACL, and the
  service's RPC-first/fallback plumbing in disposable PostgreSQL.
- The AC3 real-PostgreSQL two-tenant matrix now also seeds and checks
  `vendor_credits`, `vendor_credit_applications` and `vendor_credit_events`, so
  the new credit tables have the same foreign-row invisibility proof as the
  existing document/vendor/PO/storage families.

### Actually executed

- Full backend suite: **1022 passed, 1 skipped, 1 upstream warning, 32.62s**.
  The single skip is the opt-in live staging API test.
- Focused vendor-credit/lifecycle/inventory run: **33 passed**.
- `ruff check backend`: PASS (changed files rechecked).
- Migration parity: **`[OK] manifest OK: 53 migrations listed in lexical order`**;
  staging comparison skipped because no `STAGING_DATABASE_URL` is configured.
- AC8 package regenerated: **21 Ticket 4 migrations, 53 total, ordered, no
  destructive markers, no errors**, deployment `NOT PERFORMED`.
- No disposable PostgreSQL cluster remains; no hosted write, DDL, deployment,
  commit, push, merge, reset or production access occurred.

### Remaining direct-write finance surfaces (unchanged)

Purchase orders and goods receipts, vendor create/update/preferred,
W-9/bank-change verification, document capture financial edits, and billing
routes. They remain fail-closed in caller mode and are not claimed as audited.
