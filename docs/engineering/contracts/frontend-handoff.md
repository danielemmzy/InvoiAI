# Frontend handoff — the contract package

Everything the PC frontend agent needs to implement against this backend, without access to the
dirty VPS repository. Nothing here contains credentials, tokens or private configuration.

## 1. What is in this folder

| File | Kind | Purpose |
|---|---|---|
| `openapi.json` | machine | the sanitized OpenAPI document (`servers` removed) generated from the running app |
| `backend-contract-inventory.json` | machine | one entry per operation: method, path, operation id, parameters, request body, responses, security |
| `contract-manifest.json` | machine | counts, the **source fingerprint**, the **migration digest**, and the SHA-256 of both files above |
| `upload-contract.md` | human | exact upload behaviour, the idempotency model, the retry verdict |
| `erp-sync-contract.md` | human | history, status, retry, the action eligibility matrix |
| `error-codes.md` | human | the error envelope and every served code |
| `financial-amounts.md` | human | how money crosses the wire |
| `frontend-handoff.md` | human | this index |

Regenerate with:

```bash
cd backend
INVOIA_ENV_FILE=.env.test PYTHONPATH=. ../.venv/bin/python scripts/generate_contract_package.py
```

## 2. Source fingerprint

`contract-manifest.json` carries two identifiers:

* `source_fingerprint` — SHA-256 over the application files a client can observe
  (`app/routers`, `app/schemas`, `app/models/domain`, `app/core/enum`, `app/core/permissions.py`,
  `app/core/plan.py`, `app/main.py`). Tests and docs are excluded: the fingerprint answers
  *"which backend is this contract?"*, not *"which commit built it?"*.
* `migration_digest` — `<count>:<sha256>` over the pending migration chain in deployment order.

Current values are recorded in `docs/engineering/ACTIVE_WORK_CHECKPOINT.md` and in
`docs/database/ticket-03/controlled-staging-package-20261205.md` (release-candidate package).
If a refresh changes either value, the contract changed and the frontend must be told.

## 3. Version-conflict contract

Optimistic concurrency is explicit, not implied:

| Resource | Mechanism | Client behaviour |
|---|---|---|
| document capture (`PATCH /api/v2/documents/{id}/capture`) | server-side capture version, bumped by the audit trail | a capture edit on an outdated view is refused, never merged silently |
| approval | the approved financial digest is bound to the amounts at approval time | any later amount change invalidates the approval; re-approval is required |
| ERP synchronization | the attempt carries the approved version | a changed invoice is refused before any provider call (`approval_version_changed`) |
| OAuth tokens | fenced keep-alive lease per connection | concurrent refreshes produce one provider call |
| billing state | per-subscription event watermark | out-of-order webhooks are refused as `stale_event` |

The frontend's rule: treat `409` as "refresh and show the current state", never as "retry
blindly".

## 4. Permissions

Permissions are checked server-side with `require_permission(...)`; the client only uses them to
decide what to render. The names the frontend needs:

| Permission | Grants |
|---|---|
| `documents:upload` | upload and batch upload |
| `finance:view` | read ERP sync history, status and attempt detail |
| `finance:manage` | request an ERP retry, approve invoices, prepare payments |
| `approve` / `payment_approver` roles | approval and payment authorization surfaces |

A missing permission is `403` with `code: "FORBIDDEN"`. Never hide a server-side check behind a
UI flag: the server is the authority.

## 5. Pagination rules

| Endpoint | Style |
|---|---|
| `GET /api/v2/ap/erp-sync` | keyset cursor `(created_at, id)`; `next_cursor` is opaque, `null` on the last page |
| document list, exception queue, invoice history | page/limit or the endpoint's documented cursor — see `openapi.json` for that operation |

Rules that hold everywhere:

* Send back the cursor **verbatim**; never build or trim one.
* Keep every filter identical across pages; changing a filter mid-walk invalidates the cursor.
* `next_cursor: null` is the only end-of-list signal. Do not infer it from a short page.

## 6. Retry semantics, in one table

| Endpoint family | Idempotent? | Safe to retry automatically? |
|---|---|---|
| `POST /api/v2/documents` with `Idempotency-Key` | yes (exact replay returns the same document) | yes, same key, same file, same options |
| `POST /api/v2/documents/batch` with `Idempotency-Key` | yes, per file | yes, including a subset of the failed files |
| `POST /api/v2/ap/erp-sync/documents/{id}/retry` | the worker path is idempotent | only after a `200` that said "still running"; never after a `409` |
| everything else | treat as non-idempotent | only on `retryable: true` and after the backoff |

## 7. Verified acceptance evidence

| Claim | Evidence |
|---|---|
| the upload matrix above behaves exactly as documented | `backend/tests/test_authoritative_upload_contract.py` (21) |
| the ERP matrix above behaves exactly as documented | `backend/tests/test_authoritative_erp_history_api.py` (24) |
| the documents in this folder match the code | `backend/tests/test_contract_documentation.py` |
| the inventory matches the served OpenAPI | same file, `test_the_inventory_lists_every_operation_the_app_serves` |

All of it runs against a PostgreSQL database restored from the staging export and migrated by the
pending chain, with only external boundaries (object store, OCR provider, mail provider,
accounting provider) doubled.

## 8. V3 local candidate delta — not part of the historical release acceptance above

`POST /api/v2/ap/reconciliation/preview` is a side-effect-free evidence preview requiring the
existing verified-user and membership-derived `finance:view` guards. It accepts unverified
caller snapshots, reports separate per-kind/per-currency observations, and never authorizes
allocation, refund, payable change or close. See `../v3/V3_CONTRACTS.md` and the shared
handoff contract for exact limitations.

Read-only canonical reconciliation routes are now mounted under
`/api/v2/ap/reconciliation`: authoritative ID-only source reads and version-required current
source validation, plus computed `overview`, `cases`, case detail/evidence/history/review
validation, supplier summary, statements, close checklist and JSON/CSV close export. Every
route requires verified user plus `finance:view`, returns `Cache-Control: no-store`, scopes
reads to the caller's organization, and returns foreign/unrelated records as 404. Responses
always state `read_only=true`, `can_apply=false`, `can_close=false`; review validation is not
persisted and not a lock. Cases are deterministic read-time projections of existing source
tables, not durable case rows. Supplier statement discrepancies, expected credit/refund
claims and refund cash remain explicitly unavailable because no authoritative source table
exists; amounts are never coerced to zero, no FX/USD fallback is applied, and delivery
estimates are not accruals. Regenerated inventory/OpenAPI describe this uncommitted V3
candidate, not deployment or fresh acceptance of the old published release.
