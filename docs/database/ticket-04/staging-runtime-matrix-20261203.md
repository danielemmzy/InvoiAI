# Ticket 4 — exact staging runtime matrix (prepared, not executed)

**Status: PREPARED ONLY. No live API, worker, storage or Auth call was made.**
Target must be staging `woobcttpojvnegwnheds` only. This document converts the
remaining AC2/AC3/AC4/AC6/AC7 hosted gates into exact, runnable cases so the
work is not re-derived after credentials are approved.

## 0. Required preconditions (all currently missing)

1. Explicit approval for hosted runtime testing (distinct from migration apply).
2. `backend/.env.staging.local` with staging-only `SUPABASE_URL`, service key,
   anon key and secret; repo root `.env` must not be used or sourced.
3. The migration delta in `ac8-deployment-delta-20261203.md` applied and read
   back, or every cell below re-scoped to the actually deployed schema.
4. Two approved synthetic identities per tenant, plus one financial-approver
   identity with a real MFA factor/session. No fabricated AAL2 token.
5. A unique prefix `t4rt-<runid>-` for every created row, storage object,
   auth user and queue item, and a pre/post count snapshot.

## 1. AC2 / AC3 — symmetric two-tenant HTTP, storage and export

Execute each row twice, once as tenant A actor and once as tenant B actor.
Both tenants have one document, one vendor, one invoice and one member.

| # | Actor → target | Call | Expected |
|---|---|---|---|
| 1 | A → A | `GET /api/v2/documents` | 200, exactly A rows |
| 2 | A → B | `GET /api/v2/documents` (B id in query) | 200/empty or 404; never B rows |
| 3 | A → A | `GET /api/v2/documents/{A_doc}` | 200 |
| 4 | A → B | `GET /api/v2/documents/{B_doc}` | 404, body identical to a random missing id |
| 5 | A → B | `GET /api/v2/documents/{B_doc}/intelligence` | 404, no signed URL minted |
| 6 | A → B | `GET /api/v2/export/{B_doc}/csv` | 404, no `last_exported_*` change on B row |
| 7 | A → B | `GET /api/v2/export/{B_doc}/xlsx` | 404, same shape |
| 8 | A → B | `GET /api/v2/documents/{B_doc}/download` (or signed URL endpoint) | 404/403, no storage URL |
| 9 | A → B | `GET /api/v2/vendors/{B_vendor}` | 404 |
| 10 | A → B | `GET /api/v2/ap/invoices/{B_invoice}` | 404 |
| 11 | A → missing | repeat 4–10 with `uuid4()` | identical status/body to foreign |
| 12 | B → A | repeat 1–10 mirrored | symmetric results |
| 13 | A, stale | revoke A membership, keep A token, repeat 3 | 403/404, no data |
| 14 | A, inactive | set A membership `is_active=false`, repeat 3 | 403/404 |
| 15 | A, removed profile | deactivate A role profile, repeat any privileged mutate | 403 |
| 16 | anon | call 3 and 6 with anon key only | 401/403 |
| 17 | A → B storage | request signed URL for B path directly | denied; compare object path ownership |

Storage assertion: for every minted URL, parse the path and assert its first
segment is the caller's org id; assert B's object is never downloadable with an
A-issued URL. Do not assert on a URL's mere signature validity.

## 2. AC4 — worker provenance matrix

Use the real worker entrypoints with synthetic rows and a fake/controlled sink.
Do not process all staging tenants; scope each scan to the run prefix.

| Worker family | Forged input | Required observation |
|---|---|---|
| document processing (`ocr`, `analysis`, `embedding`, `ap_coding`, `ap_matching`, `bill_sync`) | A `document_id` plus B `org_id`/tenant metadata | org derived from stored document; no B reads/writes; outputs and audit carry A org |
| approval (`approval_worker`) | A `workflow_id` plus B approver/step ids | stored workflow/steps/recipients are same-org; forged child ids rejected |
| vendor (`vendor_worker`, `memory_worker`) | A `vendor_id` plus B tenant metadata | org from vendor row; memory/embeddings scoped to A |
| accounting (`quickbooks`, `xero`, `chart_of_accounts_sync`, `token_refresh`) | connection id with mismatched realm/org | org/realm from stored connection; sandbox/fake sink only |
| org-wide schedules (`reminder`, `escalation`, `insight`, `finance`) | no payload / hostile org param | trusted enumeration; scan limited to run prefix; no cross-org aggregation |
| scheduled payment | A instruction with B document/org | org/document from stored instruction; unauthorized release denied; no real transfer |
| notification | queued delivery with forged org/recipient | ownership from persisted delivery; controlled sink |
| audit | explicit org/resource payload | trusted producer binding; no queue-only ownership |

Each cell records: entrypoint command, input, observed queries/targets, state
transitions, audit rows, retries, and post-run cleanup counts.

## 3. AC6 — denial-shape equality

For every AC3 row 4–11, diff the full public response (status, error code,
message, headers that reveal existence) against the random-missing case for the
same actor and method. Any difference is a disclosure finding, not a test
tolerance. Include `409 AP_SUBMISSION_CONTRACT_UNAVAILABLE` paths, which must
not reveal whether the invoice exists.

## 4. AC7 — MFA-successful financial mutation via HTTP

1. Authenticate the financial approver with a real MFA factor and obtain a
   fresh step-up satisfying `require_fresh_financial_mfa`.
2. Perform one human decision (`approve` or `reject`) through the HTTP route on
   a synthetic invoice and assert: decision persisted, audit row written in the
   same transaction, no automatic decision executed.
3. Expire the step-up and repeat: expect 403 `MFA_STEP_UP_REQUIRED`, no state
   change, no audit row.
4. Attempt a direct RPC call with the same AAL1 token: denied at the database
   caller guard.
5. Attempt a rule write with `auto_approve`/`auto_reject` through the HTTP rule
   route and through a direct `service_role` table update: both rejected.

Do not install audit-failure triggers on staging; rollback injection stays in
disposable PostgreSQL.

## 5. Cleanup and evidence

- Delete every synthetic auth user, org, member, document, vendor, invoice,
  queue row and storage object by the run prefix; then re-count and assert
  zero.
- Preserve raw command output, response bodies (redacted of tokens) and
  before/after counts under `docs/database/ticket-04/proofs/`.
- A green local suite, a migration apply, or a catalog readback is not a
  substitute for any row above.

## 6. Explicit non-claims

No row in this matrix has been executed. AC2/AC3/AC4/AC6/AC7 remain
PARTIAL/BLOCKED until the corresponding rows produce recorded results.
