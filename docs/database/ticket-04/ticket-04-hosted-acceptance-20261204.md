# Ticket 4 — hosted acceptance session (2026-12-04)

Status: EXECUTED against the isolated loopback runtime on staging project
`woobcttpojvnegwnheds`. Production was never contacted. 35 of 36 acceptance
cases passed; one AC7 cell is a real application defect (below). All synthetic
fixtures were deleted and independently read back as zero.

## Runtime identity

| Item | Value |
| --- | --- |
| Staging project | `woobcttpojvnegwnheds` (Production `lyjvctomtlqqqivjjrzc` not used) |
| Release snapshot | `release-20261204T121744Z` (contains D1–D7 + the export fixes below) |
| API | `uvicorn app.main:app` on `127.0.0.1:8000`, `PROCESS_ROLE=api`, publishable key only |
| Trusted worker | `uvicorn app.trusted_worker:app` on `127.0.0.1:8001`, `PROCESS_ROLE=worker`, service key only |
| Redis | unix socket `<kit>/run-t4close01/redis.sock`, no TCP listener |
| SMTP sink | loopback `127.0.0.1:1025`, STARTTLS, accepts only `t4rt-t4close01-*@example.test` |
| Migration ledger | 53 (`ticket4_embedding_caller_read` applied earlier) |

`preflight.py --run t4close01` printed `Configuration check passed.` before any
process started. `api.env` line 1 was found carrying two leading tabs from an
earlier write and was corrected so `PROCESS_ROLE` parses.

Both staging credentials are the new key formats (`sb_publishable_…`, `sb_secret_…`).
The publishable key is valid (`/auth/v1/settings` 200); its table reads are
denied as role `anon` by grant design, not by a bad key. The application only
uses it as the PostgREST `apikey` header and delegates JWT validation to
Supabase, so no code change was needed.

## Phase 3 — isolation proofs (all PASS)

| Proof | Observation |
| --- | --- |
| API health | `GET /health` 200 |
| API has no service key | `SUPABASE_SERVICE_KEY` absent from the API config and its process environment |
| No production ref | No `lyjvctomtlqqqivjjrzc` in either process environment |
| `:8001` ownership | Only the worker binds it, loopback only |
| No TCP Redis | `ss` shows no `:6379` listener; socket-only connection did answer `PONG` |
| Wrong key | `POST /api/v2/ap/documents/{id}/submit-for-approval` → 403 `Not authorized` |
| Missing key | Same path, no header → 403 `Not authorized` |
| Duplicate keys | Two `x-invoiai-worker-key` headers → 403 `Not authorized` |
| Correct key, no caller token | 401 `Authorization header missing` (gate passed, route auth enforced) |
| Non-allow-listed path | `GET /api/v2/documents` and `POST /rest/v1/rpc/anything` on `:8001` → 404 `Not found` |
| Fail-closed delegation | A separate API instance pointed at `TRUSTED_WORKER_URL=http://127.0.0.1:1` returned `503 TRUSTED_WORKER_UNAVAILABLE` |
| Header forging | Client-supplied worker key is stripped; request still reached the worker and returned 401 |

Note: `INVOIA_ENV_FILE` values are loaded into settings, not exported into the
process environment, so the credential split is proved by behaviour plus the
absence of the service key from the API's settings path, not by `environ`.

## Phase 4/5/6 — acceptance cases

Authenticated fixtures were genuine GoTrue users with enrolled TOTP; AAL2 came
from the real `/factors/{id}/challenge` + `/verify` flow. Two tenants (A: 6
documents, B: 1) with owners, plus a low-privilege member.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| `ac2_aal1_session` | PASS | 200 on `GET /api/v2/documents` |
| `ac2_aal2_session` | PASS | TOTP step-up; AAL2 export 200 |
| `ac2_aal1_denied_coding_approve` | PASS | 403 `MFA_STEP_UP_REQUIRED` |
| `ac2_aal1_denied_export` | PASS | 403 |
| `ac2_aal1_denied_waive` | PASS | 403 |
| `ac2_revoked_membership_denied` | PASS | Deactivated member 403 with and without `X-Org-Id` |
| `ac2_revoked_user_denied` | PASS | Deleted identity 401 (not 503) |
| `ac2_stale_aal2_denied` | PASS | After >300 s: 403 `MFA_STEP_UP_REQUIRED` |
| `ac2_logout_refresh_revoked` | PASS | Logout 200; old refresh 400; old access token rejected |
| `d1_settings_read_only` | PASS | `organization_settings.sso_config`/`updated_at` identical before/after org-scoped reads |
| `ac3_list_own_rows` | PASS | A=6, B=1 |
| `ac3_list_no_cross_tenant` | PASS | Overlap 0 |
| `ac3_search_own` / `_foreign_empty` | PASS | Own match 1; foreign query empty |
| `ac3_detail_own` | PASS | 200, id matches |
| `ac6_detail` / `_workflow` / `_export_csv` / `_export_excel` / `_intelligence` / `_ap_status` / `_vendor_detail` | PASS | Foreign and random-missing both 404 with identical code/message |
| `ac6_ap_codings` | PASS | Both 200 with identical empty list |
| `ac3_export_csv_own` | PASS | 200, 356 bytes |
| `ac3_export_xlsx_own` | PASS | 200, real workbook (`PK` zip) |
| `ac3_intelligence_own` | PASS | 200 with signed URL (D6 grant in effect) |
| `ac3_signed_download_bytes` | PASS | Signed URL returned `%PDF-1.4` bytes |
| `ac3_anon_denied` | PASS | No-token request 401 |
| `ac7_coding_approve_aal2` | PASS | 200 |
| `ac7_coding_state_readback` | PASS | coding `approved` with approver; document `gl_coding_status=approved`, `ap_status=coding`; exactly one `ap.coding_approved` audit row |
| `ac7_exception_resolve` | PASS | 200; status `resolved`, note preserved |
| `ac7_exception_waive_aal2` | PASS | 200; status `waived` |
| `ac7_run_enqueue` | PASS | 200 `queued`, `ap_status=validating` |
| `ac7_run_idempotent_replay` | PASS | Second call 200; exactly one outbox row |
| `ac7_submit_for_approval` | **FAIL (application defect)** | 403 `FORBIDDEN`; see below |

### The failing cell: submit-for-approval

The route is reachable through the private ingress (it returned a real business
error, not the public stub's 503), and with a valid analysis and approved coding
it still fails. Cause:

- `backend/app/routers/ap_submission.py` wraps the whole call in
  `request_database_scope(token)`, so `db()`/`get_supabase()` resolve to the
  **caller** (`authenticated`) client, including inside `_attest`.
- Approval planning reads `public.ap_approval_rules`
  (`human_workflow_service._prepare_plan`), and `authenticated` has **no**
  `SELECT` grant on that table. PostgreSQL raises `42501`, which the error
  handler maps to `403 FORBIDDEN`.
- `ticket4_prepare_ap_approval_plan` is also not executable by `authenticated`
  (`has_function_privilege('authenticated', …, 'EXECUTE')` = false).

Either the grant/RLS posture for planning must change (RLS-scoped read for
members, and a decision on the plan RPC), or plan preparation must run on the
worker's service client with the caller's authorization already enforced. That
is a product/security decision, so it was not improvised. This cell is
**BLOCKED pending that decision**.

## Defects found and fixed during the session

1. **CSV export crashed for every invoice with line items**
   (`AttributeError: 'dict' object has no attribute 'description'`).
   `DocumentRepository.get_document_line_items` returns Supabase rows, while
   both exporters assumed `DocumentLineItem` models. `csv_exporter` and
   `excel_exporter` now read either form via a small `_value()` helper.
2. **XLSX export crashed for every document** — `_summary_sheet` used
   `document.amount_paid` / `document.amount_due`, which do not exist on the
   `Document` model (`paid_amount` / `balance_due`). Corrected.
3. `tests/test_ticket4_d5_excel_document_type.py` fixture had encoded the same
   wrong attribute names; it now matches the domain model. A regression test
   for raw-row CSV line items was added.

Focused tests after the fixes: 17 passed across the CSV/XLSX/export-service/AC6
matrix files. These are source changes in the working tree; nothing was
committed.

### Finding outside Ticket 4

`GET /api/v2/vendors` returns 500 on staging: the `vendors` row carries
`credit_limit`, which the `Vendor` domain model forbids (`extra="forbid"`).
Not fixed here because it is outside Ticket 4's acceptance surface; it will
break the vendor list screen.

## Cleanup and shutdown (all PASS)

Independent read-only readback after the run:

```
organizations 0   organization_settings 0   org_members 0
documents 0       document_line_items 0     document_analyses 0
invoice_codings 0 invoice_exceptions 0      ap_processing_requests 0
invoice_status_log 0 approval_workflows 0   approval_steps 0
audit_logs 0      vendors 0                 chart_of_accounts 0
auth.users 0      auth.identities 0         auth.mfa_factors 0
auth.sessions 0   storage.objects 0         schema_migrations 53
```

Because `service_role` has no `DELETE` on `ap_processing_requests` (by design),
outbox rows were removed as the database owner inside the fixture cleanup. All
synthetic users were deleted through the Auth admin API.

API, worker, SMTP sink and Redis are stopped; no listener remains on
`3000/8000/8001/1025/6379`; the Redis socket and the temporary SMTP key/cert
were removed. No commit, push, merge or deployment was made (`HEAD` still
`a9caf89`). Production credentials and project were never used.

## Limitations

- Backend HTTP was exercised directly on loopback; no Next.js/BFF process was
  started, so browser-session relay is not covered.
- D3/D7 provider-outage semantics were not re-proved hosted; a controlled
  unreachable upstream was not approved for this session.
- The AC4 dispatch consumer (`app.workers.ap_dispatch_worker`) was not started;
  AC7 covers enqueue + idempotency and the worker's real business errors, not
  worker completion/acknowledgement.
- Evidence JSON: `<kit>/run-t4close01/acceptance-report.json` (outside the
  repository; contains no secrets, tokens or signed URLs).
