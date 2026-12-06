# Ticket 4 — Hosted acceptance decision (2026-12-04)

## Current decision — Ticket 4 acceptance passed

This checkpoint supersedes the verdict of the stale `release-20261204T070753Z`
window preserved below. The corrected `release-20261204T121744Z` covered
35 of 36 hosted cases on `woobcttpojvnegwnheds`; see
`ticket-04-hosted-acceptance-20261204.md`. The approved follow-up below closed
the remaining submission, dispatch, integration and cleanup gates without a
deployment. This is a staged acceptance decision, not a production or fresh
CI certification of the uncommitted worktree.

| Criterion | Verdict | Basis |
|---|---|---|
| AC1 — RLS baseline | PASS | Read-only staging catalog: RLS enabled on all 93 public tables. |
| AC2 — MFA, session and revocation | PASS | Corrected hosted release, including stale AAL2, deleted identity and logout. |
| AC3 — tenant-scoped reads, exports and storage | PASS | Corrected hosted release, including CSV, XLSX and signed download. |
| AC4 — AP worker completion | PASS | Exclusive staging run claimed and processed synthetic requests through the actual dispatch, matching and coding workers; success, failure, explicit retry, duplicate prevention and tenant isolation verified. |
| AC5 — indexes | PASS | Fresh read-only staging catalog confirmed audit indexes covering org, actor, resource, action and time. No performance claim. |
| AC6 — equivalent foreign/missing denial | PASS | Corrected hosted release's paired responses, including AP codings' empty result. |
| AC7 — human workflows and enqueue | PASS | Corrected loopback runtime against staging: real submit and replay, genuine AAL2 coding and waiver, resolve, reset/dispatch, durable readback and transaction rollback. |
| AC8 — same-organization references | PASS | Prior verified staging same-org membership/group/delegation/authority/audit checks (see `acceptance-closure-checklist.md`, AC8). Read-only recheck matched the 53-row ledger, all four AC7/D6 payloads and 13 AC7 function bodies; no database changes in this follow-up. |

Read-only owner verification against `woobcttpojvnegwnheds` over hostname-verified
TLS 1.3 found zero AP outbox rows and zero fixtures in the checked tenant, Auth,
and Storage tables. The prior owner cleanup already removed the outbox rows; no
deletion was necessary. Final cleanup must be repeated after any new hosted run.

## Earlier verification — consumer, D3/D7 and BFF (before the BFF fix)

- Local AC4: **43 passed, 0 skipped** on PostgreSQL 17.12 and private Redis, with
  a PostgREST transport adapter. The actual consumer skipped rolled-back work,
  completed the committed job only once, cleared its lease, and left the foreign
  tenant unchanged. Readback found three actor-attributed audits, four status
  transitions and a human coding-review exception. This is not a hosted pass.
- Controlled local D3/D7 probes ran through real FastAPI/worker plus Next.js
  dev and standalone. PostgREST HTTP 503 → `DATABASE_UNAVAILABLE`; Auth HTTP
  503 → `SUPABASE_AUTH_UNAVAILABLE`; failed connections → `UPSTREAM_UNAVAILABLE`;
  deleted identity → non-retryable 401. Stopped worker → 503
  `TRUSTED_WORKER_UNAVAILABLE` without fallback; BFF logout retained the session.
  No live Supabase outage was induced.
- The BFF relays the encrypted cookie's bearer, rejects missing/tampered cookies
  and cross-origin POSTs, and rotates the cookie on one successful refresh. It
  still masks automatic refresh 503 as 401 and clears the session; explicit
  refresh returns 503 but also clears the session. Login 422 and explicit refresh
  503 drop `X-Error-ID`; the authenticated workflow result has no explicit
  `Cache-Control: no-store`. These BFF issues prevent a full integration pass.
- The first probes detected provider diagnostics in API logs and a synthetic
  refresh token in a worker traceback. The backend now handles known provider
  errors without rethrowing them to the server and logs structured error metadata
  without exception chains/locals. Three RED→GREEN tests and 35 focused backend
  cases passed. The 32-probe dev HTTP rerun detected neither marker in any server
  log and verified all four test listeners were gone. No real credentials were
  used in these fault-injection probes. A combined run after both changes
  passed **113 focused backend tests** with no skips.

The owner subsequently authorized the synthetic hosted window and narrow BFF
route repair. No schema rollout was needed. Do not reuse the global consumer
test on shared staging: its separate queue preflight cannot prevent a competing
producer from enqueuing before the claim. Use an exclusive window or refuse
the claim. `limit=1` alone is not a fixture or tenant boundary.

## Approved staging follow-up — AC7 passed

Run `t4hermes-21f0e26e0641` passed 27 checks on staging
`woobcttpojvnegwnheds` via the corrected loopback API/private ingress. The two
owners signed in through GoTrue, enrolled TOTP, and received genuine AAL2;
negative probes also used active viewer, inactive member and foreign owner.

- Coding returned `403 MFA_STEP_UP_REQUIRED` at AAL1 and 200 at AAL2. Readback
  confirmed coding status and approved-by identity, document processor, and one audit.
- Submit returned 200 twice with the same workflow ID and `already_submitted`
  on replay. The owner read back one `in_review` workflow, one pending step, one
  history event and one workflow audit; the invoice reached `awaiting_approval`
  and retained its coding processor. The plan was consumed. Viewer/inactive and
  foreign-org selection returned 403; foreign and missing invoices in a valid
  context returned the same 404/code.
- Resolve and AAL2 waive returned 200 with correct actor, terminal exception
  status, one recheck request and corresponding audit. AAL1 waiver and viewer
  resolve returned 403.
- AP reset/dispatch returned 200 and queued one generation increment, status
  event and audit; replay reused its request ID without a second write. Viewer
  and foreign-document runs were denied. A successful reset executed inside a
  deliberately rolled-back hosted SQL transaction left document, outbox, history
  and audit unchanged. Audit-failure injection remains disposable-only; no
  staging trigger or migration was installed.
- Owner cleanup found zero rows across the 23 measured fixture, Auth and Storage
  tables afterward. No listeners remained. Ledger remained 53 rows with the same
  fingerprint, `0e0b0a46cb3e3e95a09cb32a3f512609`.

## Approved staging follow-up — AC4 and outage probes passed

The redacted per-check readback for all three approved runs is in
`evidence/hermes-hosted-ac4-ac7-outage-20261204.json`.

- **AC4, run `t4hermes-4ad5c10c5cd3`: 33 checks.** No scheduler or competing
  worker was started. Before each claim the queue contained only the exact
  fixture, or was empty for the duplicate-claim probe. Genuine caller HTTP
  enqueued a non-PO invoice; the staged worker processed it through matching
  and coding to human review. Outbox completion, a cleared lease, timestamps,
  generation, four invoice transitions and actor-attributed request/start/end
  audits were read back independently. A second consumer call found no work.
- The controlled fixture-only business configuration produced one real
  processing failure. Durable evidence: terminal `failed` request with no
  lease, `match_exception` invoice, safe recovery message, and failure audit.
  Reusing the same key did not enqueue. Correcting the fixture and using a fresh
  key advanced its generation and completed once, preserving the failed row.
  An unauthorized caller could neither enqueue, claim nor finish; a foreign
  invoice was denied and its stored state remained unchanged. No ERP, OCR,
  external email or payment provider was invoked. This is hosted AP-dispatch
  evidence, not a live run of unrelated scheduled or provider jobs.
- **D3/D7 and worker outage, run `t4hermes-72fc2fa9e833`: 15 checks.** The
  staging-backed loopback API used a genuine AAL2 session and real staged data
  before and after injecting failures in its local SDK transport. PostgREST
  and Auth 503s, plus connection refusal, returned the expected safe retryable
  codes with error IDs. The same session recovered after fault removal. The
  worker-off submission returned `503 TRUSTED_WORKER_UNAVAILABLE` and created
  no workflow. The diagnostic marker appeared neither in responses nor process
  logs. The faults did not alter availability of the managed staging project.
- Both runs verified zero rows across the 23 measured fixture, Auth and Storage
  tables, a restored empty queue, the unchanged 53-row migration ledger and no
  test listeners. No application deployment or migration was performed.

## Approved BFF follow-up and final cleanup — passed

- Automatic and explicit refresh now preserve the existing encrypted session
  cookie during upstream outages and return a retryable 503 with correlation
  headers. Normal refresh rotates the cookie; a rejected refresh clears it;
  logout retains it until revocation succeeds. The BFF sends `Cache-Control:
  no-store`. No UI changed.
- **12 focused BFF tests passed** (six reproduced the defect before the fix);
  the frontend's `npm test` passed 29, and type-check and scoped ESLint passed.
  Actual loopback Next.js/FastAPI HTTP passed **34 probes each in dev and a
  fresh standalone build**, using a controlled provider. This includes recovery
  using the same cookie, rejected sessions, normal rotation, logout, error
  correlation, no-cache and no token/provider diagnostics in server output.
  See `evidence/hermes-bff-relay-20261204.json`. Hosted Auth and SDK-fault
  validation are recorded separately above.
- Final verification found no acceptance processes/listeners. The three
  temporary runtime environment files and their private directory were removed;
  dedicated staging DB and recovery configuration were left untouched. No
  synthetic tenant, outbox, Auth or Storage residue was found, and no unrelated
  records or deployment state were changed. No commit, push or merge occurred.

## Historical decision — first, superseded release window

Status: **NOT CLOSABLE**. AC2, AC3, AC6 and AC7 fail against the prepared
release; AC4 is blocked by the absence of a service-role credential. The
failures are reproducible product defects, not harness noise, and one critical
defect blocks every organisation-scoped route before the criteria under test
are reached.

- Staging project: `woobcttpojvnegwnheds` only. Production was never contacted.
- Prepared release: `release-20261204T070753Z`.
- Runtime: API `127.0.0.1:8000`, standalone Next `127.0.0.1:3000`, private Redis
  on a unix socket, loopback non-delivering SMTP sink `127.0.0.1:1025`.
- Not started: AP worker/consumer, private ingress `:8001`, scheduler. No
  listener was observed on `:8001` or `:6379` at preflight or shutdown.
- Window: runtime healthy before the first probe at ~07:40Z; full shutdown
  verified at 08:08Z. No commit, push, merge, deploy, payment, or real email.
- Evidence files:
  - `docs/database/ticket-04/evidence/ac-release-8000-20261204.json`
  - `docs/database/ticket-04/evidence/diagnostic-8002-20261204.json`

## Verdict

| Criterion | Verdict | Basis |
|---|---|---|
| AC2 — MFA / session / revocation | **FAIL** | AAL1 and AAL2 issuance pass; AAL1 export/waive denial passes; but a deleted user returns 503 instead of 401, and the AAL1 coding-approval denial is masked by the critical settings defect. Logout revocation is blocked by the unstarted trusted worker. |
| AC3 — tenant-scoped document reads/exports | **FAIL** | Against the release, every org-scoped route returns 403 (defect D1). Storage caller isolation passes independently. |
| AC4 — AP worker dispatch/completion | **BLOCKED** | No staging service-role credential exists on disk; the worker was deliberately not started, so no completion evidence is possible. |
| AC6 — foreign vs nonexistent equal denial | **FAIL** | Release returns 403/403 for both (masked). With D1 isolated, detail/export return 500/500 and workflow 503/503; only intelligence, AP status, AP codings and vendor detail give equal 404/404. |
| AC7 — AP human workflows and enqueue | **FAIL** | Release returns 403 for coding approval, exception resolve/waive and run. With D1 isolated the routes pass with DB readback, but submit-for-approval remains blocked by the unstarted trusted worker. |

Do not mark AC3, AC6 or AC7 PASS from the diagnostic run: it used a patched
copy and is root-cause evidence only.

## What ran

Two genuine hosted runs against the same staging database and real GoTrue
users (password grant + TOTP, AAL1 and AAL2):

1. **Release run** — the prepared release on `:8000`, unmodified. This is the
   authoritative result. 12 pass / 23 fail / 4 blocked.
2. **Diagnostic run** — an isolated copy on `:8002` with exactly one change:
   the legacy `sso_config` repair write was removed from
   `organization_settings_repository.get_settings`, treating a redacted NULL as
   `{}`. This isolates defect D1 so downstream defects are visible. 32 pass /
   8 fail / 4 blocked.

Both runs used disposable synthetic tenants created directly in staging
(orgs, settings, owner memberships, vendors, chart of accounts, documents, line
items, codings, exceptions) plus real GoTrue users and caller-token Storage
uploads. No fixture was reused from an earlier run.

## Release run (:8000) — authoritative

Positive evidence:

- API health 200; no `:8001` listener; no Redis TCP `:6379`.
- Genuine AAL1 and AAL2 sessions from GoTrue TOTP.
- AAL1 denial: export 403, exception waiver 403.
- Storage: own object 200 (42 bytes, `%PDF-1.4`); foreign and random-missing
  both 400; anonymous request 401.
- Revoked membership: explicit and implicit org context both 403.
- AAL1 coding approval returned 403, but with `FORBIDDEN`, not
  `MFA_STEP_UP_REQUIRED`, because D1 runs first. It is not proof of the MFA
  gate.

Failures caused by D1 (every org-scoped route):

- `GET /api/v2/documents` and search: 403.
- Document detail: 403.
- All AC6 probes: foreign and missing both 403.
- Own CSV/XLSX export: 403.
- Intelligence: 403.
- Coding approve, exception resolve, exception waive, run enqueue: 403.

Other release failures:

- Deleted user: 503 instead of 401.
- Stale-AAL2 denial (genuine 300s expiry) was skipped in both reported runs to
  protect the shutdown budget; it remains unverified in this evidence set.
- Logout: 503 `TRUSTED_WORKER_UNAVAILABLE`; refresh token still usable and the
  old access token still accepted until expiry. Blocked, not a product defect.
- `ac3_list_no_cross_tenant` "passed" only because both lists were empty; it is
  not positive isolation evidence.

## Diagnostic run (:8002) — root-cause isolation

Passing with D1 removed:

- List own rows (6), tenant B only its row (1), no cross-tenant overlap.
- Search own and foreign-empty.
- Detail own 200; CSV export own 200.
- Equal 404 denial for intelligence, AP status, AP codings, vendor detail.
- Storage own download, foreign/missing denial, anonymous denial.
- AAL1 denial for coding approval, export and waiver.
- AC7 coding approval 200 with DB readback (`gl_coding_status=approved`,
  `ap_status=coding`, owner recorded, approved coding, audit row).
- Exception resolve 200 and waive 200 with `resolved`/`waived` status, queued
  `recheck` request and audit rows.
- Run enqueue 200 with a queued `run` request, `ap_status=validating`, status
  log and audit rows; idempotent replay returns the same request.
- Revoked membership 403/403.

Still failing with D1 removed (genuine downstream defects):

| Case | Observed | Expected |
|---|---|---|
| Document detail, foreign and missing | 500 (`ValueError: Document not found.`) | 404, identical body |
| Workflow, foreign and missing | 503 (`PGRST116`, `.single()` on 0 rows) | 404, identical body |
| CSV export, foreign and missing | 500 (`ValueError: Document not found.`) | 404, identical body |
| XLSX export, foreign and missing | 500 | 404, identical body |
| XLSX export, own | 500 (`AttributeError: 'str' object has no attribute 'value'`) | 200 workbook |
| Intelligence, own | 403 (embeddings tables not granted to `authenticated`) | 200 payload with signed URL |
| Signed download byte check | no URL because intelligence failed | 200 `%PDF-1.4` bytes |
| Deleted user | 503 | 401 |

## Defects to fix before a re-run

**D1 — Critical: organisation settings read path performs a write.**
`backend/app/repositories/organization/organization_settings_repository.py:75-91`
repairs `sso_config` with a direct `UPDATE` whenever it is NULL. The caller-mode
view `api_organization_settings` deliberately redacts `sso_config` to NULL, so
every `get_org_context` raises `CallerWriteDenied` and returns 403. This blocks
AC3, AC6 and AC7 entirely and masks the MFA step-up denial on coding approval.
Fix: never write on a read path; treat NULL as `{}`, or repair through an
audited privileged RPC. Re-run the full matrix afterwards.

**D2 — High: document detail returns 500 for foreign or missing ids.**
`backend/app/routers/documents.py:957-966` and
`backend/app/services/document/document_service.py:89`. `get_document` raises
`ValueError` before the 404 branch. Catch it and return the shared
"Document not found." 404.

**D3 — High: workflow endpoint returns 503 for missing rows.**
`backend/app/routers/documents.py:550-573` uses `.single()`, which raises
`PGRST116` on zero rows. Use `maybe_single()`/`limit(1)` and return 404.

**D4 — High: export not-found path returns 500.**
`backend/app/services/export/exporter_service.py:62,109,144,177` raises
`ValueError("Document not found.")`. Convert to the same 404 denial used by
other resources.

**D5 — High: XLSX export crashes on string document type.**
`backend/app/services/export/excel_exporter.py:105` calls
`document.document_type.value` when the value is already a `str`. Handle both
enum and string.

**D6 — High: intelligence reads ungranted embeddings tables.**
`backend/app/routers/documents.py` reads `document_embeddings` and
`vendor_embeddings`; `backend/migrations/20261202_ticket4_z_caller_permissions.sql`
does not grant or policy them for `authenticated`, so PostgREST returns 42501
and the route 403s. Add tenant-scoped grants/policies and a cross-tenant test,
or remove the dependency from the caller path.

**D7 — High: revoked/deleted user is reported as a service outage.**
`backend/app/core/auth.py:138` converts
`AuthApiError: User from sub claim in JWT does not exist` into a 503 platform
error. Classify it as 401 `AUTHENTICATION_FAILED`; a revoked identity is a
client authentication failure, not retryable infrastructure.

**D8 — Blocked by topology, not a defect.** Logout and submit-for-approval
return 503 `TRUSTED_WORKER_UNAVAILABLE` because the trusted worker/private
ingress was intentionally not launched. They need a service-role credential and
worker isolation before they can be verified.

## Worker isolation

No AP consumer, scheduler or private ingress was started. The only listeners
during the window were `127.0.0.1:3000`, `127.0.0.1:8000`, loopback
`127.0.0.1:1025`, and the Redis unix socket. `:8001` and `:6379` were not open
at any check. Exclusive worker isolation was therefore not claimed and no worker
evidence is asserted.

## Cleanup and shutdown

- All runtime processes stopped: API, diagnostic API, Next, SMTP sink, Redis.
- No listener on `3000/8000/8001/8002/1025/6379`; Redis socket removed.
- Runtime env directory `~/.config/invoiai/staging-runtime` removed.
- Fixture manifest, temporary results, patched diagnostic copy and run directory
  removed.
- Staging readback after cleanup: `organizations=0`, `organization_settings=0`,
  `org_members=0`, `documents=0`, `document_line_items=0`, `invoice_codings=0`,
  `invoice_exceptions=0`, `ap_processing_requests=0`, `invoice_status_log=0`,
  `audit_logs=0`, `auth.users=0`, `auth.identities=0`, `auth.mfa_factors=0`,
  `auth.sessions=0`, `storage.objects=0`.
- No production access, real email, payment, or business data. No Git commit,
  push, merge, or deploy.

## Closure statement

Ticket 4 cannot be closed from this window. The prepared release fails the
hosted tenant-isolation and AP criteria because of D1, and even with D1 removed
D2–D7 remain. AC4 and the submit/logout portions of AC2/AC7 remain blocked by
the missing service-role credential and unstarted trusted worker. Fix D1 first,
then D2–D7, then repeat this hosted matrix on the unmodified release; only then
can AC3/AC6/AC7 be considered.
