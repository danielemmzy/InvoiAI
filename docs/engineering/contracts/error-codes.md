# Error contract — envelope, codes and every route-specific code

Every failure leaves the API in one shape. The frontend switches on `code`, never on the
message text, and never on the HTTP status alone.

```json
{
  "detail": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable, application-authored. Never provider text.",
    "error_id": "aff46653-1735-40ad-8f22-e336454533ec",
    "retryable": false,
    "request_id": "2082be89c029468aa6199bcb7c6c975f"
  }
}
```

* `error_id` identifies this occurrence; quote it in support requests.
* `request_id` is the same value as the `X-Request-ID` response header, usable to correlate a
  client-side log with a server log.
* `retryable` is the backend's own opinion. It is **not** a licence for automatic retries: see
  the upload and ERP documents for the cases where a retry is safe.
* FastAPI's own validation failures (`422`) keep the framework shape (`{"detail": [ … ]}`).

Some feature endpoints add a nested code inside their own payload — the upload batch per-file
`code`, the ERP retry refusal `detail.code`. Those are documented in their own contracts.

## 1. Generic envelope codes

| Code | Status | Retryable | Meaning |
|---|---|---|---|
| `VALIDATION_ERROR` | 422 | no | the request is structurally invalid |
| `NOT_FOUND` | 404 | no | the resource does not exist for this caller |
| `CONFLICT` | 409 | no | the request contradicts current state |
| `AUTHENTICATION_FAILED` | 401 | no | no valid session |
| `FORBIDDEN` | 403 | no | the session lacks the permission |
| `APPLICATION_ERROR` | 500 | no | an unexpected server failure |
| `RATE_LIMITED` | 429 | yes, after the window | the endpoint's rate limit |
| `HTTP_<status>` | varies | no | a plain `HTTPException` without a code |

## 2. Upstream and infrastructure codes

| Code | Status | Retryable | Meaning |
|---|---|---|---|
| `UPSTREAM_UNAVAILABLE` | 503 | yes | an external service failed (5xx) |
| `UPSTREAM_TIMEOUT` | 504 | yes | an external service did not answer |
| `UPSTREAM_REQUEST_REJECTED` | 400 | no | the external service refused the request (4xx) — retrying will not help |
| `UPSTREAM_RATE_LIMITED` | 429 | yes, after the window | the external service throttled us |
| `REDIS_UNAVAILABLE` | 503 | yes | the queue/lock backend is unavailable |
| `STORAGE_UNAVAILABLE` | 503 | yes | object storage is unavailable |
| `ATTACHMENT_SCAN_UNAVAILABLE` | 503 | yes | the virus scanner is unreachable; uploads are refused rather than scanned-blind |
| `TRUSTED_WORKER_UNAVAILABLE` | 503 | yes | the trusted worker service is unreachable |
| `AP_DISPATCH_UNAVAILABLE` | 503 | yes | AP processing could not be dispatched |
| `FX_PROVIDER_UNAVAILABLE` | 503 | yes | the exchange-rate provider is unavailable |

## 3. Authentication and session codes

| Code | Status | Meaning |
|---|---|---|
| `EMAIL_VERIFICATION_REQUIRED` | 403 | the account must verify its email first |
| `MFA_ENROLLMENT_REQUIRED` | 403 | MFA must be enrolled before this action |
| `MFA_STEP_UP_REQUIRED` | 403 | a fresh MFA check is needed for this financial action |
| `MFA_INVALID_RECOVERY_CODE` | 400 | the recovery code is wrong, used or expired |
| `MFA_STATUS_UNAVAILABLE` | 503 | the MFA provider could not be asked |
| `OTP_INVALID` | 400 | the one-time code is wrong or expired |
| `OTP_DELIVERY_FAILED` | 502 | the one-time code could not be delivered |
| `REAUTHENTICATION_REQUIRED` | 403 | the session is too old for a credential change; sign in again or use the reset link |

## 4. Document and upload codes

| Code | Status | Meaning |
|---|---|---|
| `DOCUMENT_NOT_FOUND` | 404 | no such document in this organization |
| `DUPLICATE_DOCUMENT` | 409 | the organization already holds these bytes (as an upload detail) |
| `IDEMPOTENCY_KEY_REUSED` | 409 | this key already created a *different* upload |
| `UNSUPPORTED_FILE_TYPE` | 400 | declared content type is not allowed |
| `FILE_TOO_LARGE` | 413 | over the size limit |
| `DOCUMENT_ALLOWANCE_EXHAUSTED` | 429 | monthly document allowance used up |
| `UPLOAD_FAILED` | 500 | transfer failure during a batch item |
| `REQUEST_TOO_LARGE` | 413 | the request body exceeds the limit |
| `CAPTURE_CHANGE_DENIED` | 409 | the capture cannot be edited in its current financial state |
| `LEGAL_HOLD_UNVERIFIED` | 409 | a legal hold could not be confirmed, so the write is refused |
| `UNSUPPORTED_EXPORT_FORMAT` | 400 | the requested export format does not exist |

## 5. AP workflow codes

| Code | Status | Meaning |
|---|---|---|
| `AP_RECORD_NOT_FOUND` | 404 | no such AP record in this organization |
| `AP_MUTATION_DENIED` | 403 | this role may not make this AP change |
| `AP_MUTATION_FAILED` | 409 | the AP change contradicts current state |
| `AP_EXCEPTION_REASON_REQUIRED` | 422 | an exception decision needs a reason |
| `AP_EXCEPTION_WORKFLOW_FAILED` | 409 | the exception could not be moved to that state |
| `AP_HUMAN_WORKFLOW_DENIED` | 403 | this role may not act on the human workflow |
| `AP_HUMAN_WORKFLOW_UNAVAILABLE` | 503 | the human workflow store is unavailable |
| `VENDOR_CONTROLS_DISABLED` | 409 | vendor controls are off for this plan/organization |
| `MAX_ATTEMPTS_EXCEEDED` | 409 | the retry budget for this action is exhausted |

## 5b. Document preview renewal codes

V3 read-only evidence preview (`POST /api/v2/ap/reconciliation/preview`) and canonical
reconciliation source/case validation add `RECONCILIATION_VERSION_CONFLICT` (409): a supplied
expected evidence digest does not match the current normalized source or case projection.
Preview is unverified caller evidence; canonical validation requires `expected_version`.
`RECONCILIATION_VERSION_REQUIRED` (400) means `expected_version` was omitted/null on a
current-source or case review validation. `RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY` (422)
means the requested kind has no authoritative current-source table (for example a tracked
claim/refund/statement/accrual kind). `RECONCILIATION_SOURCE_INVALID` (422) means an existing
source row has malformed/unavailable identity, money, currency, precision or timestamp.
`RECONCILIATION_REQUEST_INVALID` (422) means filters or a request value (UUID, period, export
format) are invalid. Foreign/unrelated organization, supplier, PO, source or case scope
returns 404. A successful validation is not persisted, not a lock, and authorizes no
financial action. See `../v3/V3_CONTRACTS.md`.

| Code | Status | Retryable | Meaning |
|---|---|---|---|
| `DOCUMENT_NOT_FOUND` | 404 | false | not in this organization (a cross-tenant id is indistinguishable from a missing one) |
| `DOCUMENT_QUARANTINED` | 409 | false | the security scan refused this file; its object is never signed |
| `DOCUMENT_ARCHIVED` | 409 | false | archived/deleted by a user; restore it first |
| `PREVIEW_UNAVAILABLE` | 409 | false | no stored path, or a path outside the organization's namespace — nothing to sign |
| `PREVIEW_OBJECT_MISSING` | 503 | **false** | the row has a path but the object is gone; retrying the same document will not help |
| `STORAGE_UNAVAILABLE` | 503 | **true** | the object store could not be reached; retry later |

## 6. Feature-specific refusal codes (nested in the payload)

| Code | Where | Meaning |
|---|---|---|
| `SYNC_RETRY_REFUSED` family: `NOT_APPROVED`, `ALREADY_SYNCHRONIZED`, `RECONCILIATION_REQUIRED`, `SYNC_IN_PROGRESS`, `BACKOFF_ACTIVE`, `RETRY_NOT_ALLOWED` | `POST /api/v2/ap/erp-sync/documents/{id}/retry` | see `erp-sync-contract.md` §5.2 |
| `DUPLICATE_DOCUMENT`, `IDEMPOTENCY_KEY_REUSED`, `UNSUPPORTED_FILE_TYPE`, `FILE_TOO_LARGE`, `VALIDATION_ERROR`, `UPLOAD_FAILED`, `DOCUMENT_ALLOWANCE_EXHAUSTED` | batch upload `results[].code` | see `upload-contract.md` §4 |

## 6b. Financial refusal codes (nested in the payload)

| Code | Where | Meaning |
|---|---|---|
| `waiver_evidence_stale` | payment readiness (`granted: false`) | a waived exception was decided about different financial evidence or a different processing generation |
| `over_receipt_unresolved` | payment readiness (`granted: false`) | goods were received in excess of the purchase order and no authorized resolution exists |
| `no_confirmed_sync` / `bill_not_confirmed_on_invoice` / `authorization_not_satisfied` / `invoice_not_eligible` | payment readiness | the pre-existing grant refusals |
| `55000` with *"no outstanding balance"* / *"no longer matches the outstanding balance"* | payment instruction create/release | the bill owes nothing, or the instruction's amount is no longer the payable balance — cancel and replace it |

## 7. Keeping this list honest

`backend/tests/test_contract_documentation.py` scans the route, service and core modules for
error-code literals and fails when one is served but not documented here, so this file cannot
drift silently.
