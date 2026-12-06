# ERP synchronization contract — history, status and retry

Established by `backend/tests/test_authoritative_erp_history_api.py` (24 tests) and
`backend/tests/test_ticket39_erp_sync_api.py` (11 tests): the real router, the real bridge and
a database restored from the staging export.

Read endpoints need `finance:view`. The retry endpoint needs `finance:manage`.

---

## 1. Endpoints

| Purpose | Method and path |
|---|---|
| History | `GET /api/v2/ap/erp-sync` |
| One attempt | `GET /api/v2/ap/erp-sync/{attempt_id}` |
| Status for an invoice | `GET /api/v2/ap/erp-sync/documents/{document_id}` |
| Request a retry | `POST /api/v2/ap/erp-sync/documents/{document_id}/retry` |

---

## 2. Attempt states

| State | Terminal? | Meaning | Retry possible |
|---|---|---|---|
| `pending` | no | queued, not yet claimed | no — `SYNC_IN_PROGRESS` |
| `claimed` | no | a worker holds a lease and is talking to the provider | no — `SYNC_IN_PROGRESS` |
| `succeeded` | yes | the provider created the bill; `external_bill_id` is set | no — `ALREADY_SYNCHRONIZED` |
| `failed` | yes | a known failure, `retryable` says whether another attempt may be requested | only when `retryable` |
| `ambiguous` | yes | the provider outcome is unknown (`provider_outcome_unknown`) | no — `RECONCILIATION_REQUIRED` |
| `abandoned` | yes | the lease expired and the recovery sweep gave up | only when `retryable` |

Two flags that are **not** the same question:

* `terminally_failed` — the attempt is terminal **and** is a bad outcome. A `succeeded` attempt
  is terminal and is **not** a failure (`terminally_failed: false`), which was defect G1.
* `reconciliation_required` — true only for `ambiguous`.

### 2.1 Failure codes (`error_code`)

| Code | Meaning | Retryable |
|---|---|---|
| `provider_unavailable` | the accounting provider could not be reached | yes |
| `provider_rejected` | the provider rejected the bill | yes, after correcting the invoice or connection |
| `provider_outcome_unknown` | the outcome is unknown (timeout mid-request) | no — reconcile first |
| `payload_reconciliation_failed` | the approved amounts do not reconcile with the bill | no — correct the invoice |
| `duplicate_external_bill` | more than one matching bill exists | no — reconcile |
| `lease_expired` | the attempt was interrupted and requeued | yes |
| `approval_version_missing` | approved before amounts were versioned; nothing was sent | no — re-approve |
| `approval_version_changed` | the invoice changed after approval; nothing was sent | no — re-approve |
| `<code>_exhausted` | automatic retries stopped after repeated failure | no automatic retry; a manual one may be requested |

`message` is always an application-authored sentence; provider payloads, responses, tokens and
raw error text are never returned. A code without a description is a defect, asserted by
`test_the_documented_failure_messages_cover_every_worker_code`.

---

## 3. History

`GET /api/v2/ap/erp-sync?document_id=&provider=&state=&limit=&cursor=`

| Parameter | Type | Notes |
|---|---|---|
| `document_id` | uuid | optional filter |
| `provider` | `xero` \| `quickbooks` | optional filter |
| `state` | one of the six states | optional filter |
| `limit` | 1–100, default 25 | page size |
| `cursor` | string | opaque; taken verbatim from `next_cursor` |

```json
{
  "items": [
    {
      "attempt_id": "0b0d1f5e-2c3a-4b6f-9a01-2f3e4d5c6b7a",
      "provider": "quickbooks",
      "state": "failed",
      "attempt_number": 3,
      "correlation_id": "9f1e…",
      "document_id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f",
      "external_bill_id": null,
      "error_code": "provider_unavailable",
      "message": "The accounting provider could not be reached. The invoice stays approved and can be retried.",
      "retryable": true,
      "retry_blocked_reason": null,
      "next_attempt_at": "2026-12-05T18:41:00+00:00",
      "created_at": "2026-12-05T18:21:04.882+00:00",
      "started_at": "2026-12-05T18:21:05.004+00:00",
      "finished_at": "2026-12-05T18:21:09.771+00:00"
    }
  ],
  "next_cursor": "2026-12-05T18:21:04.882+00:00|0b0d1f5e-2c3a-4b6f-9a01-2f3e4d5c6b7a",
  "total": null
}
```

### 3.1 Pagination rules

* The order is `(created_at DESC, id DESC)`; it is total and deterministic.
* `next_cursor` is `<created_at ISO-8601>|<attempt id>` and is **opaque**: send it back exactly
  as received, never parse or construct one.
* `next_cursor: null` means this was the last page.
* Attempts created in the same instant are not skipped and not repeated (defect G3).
* A legacy timestamp-only cursor is still accepted, but new responses never emit one; a caller
  holding an old cursor may see a tie skipped once.
* Filters are applied to every page: the same filter set must accompany every cursor request.
* An unparseable cursor is `400 {"detail": "Invalid cursor."}`.

---

## 4. Status for one invoice

`GET /api/v2/ap/erp-sync/documents/{document_id}`

```json
{
  "document_id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f",
  "invoice_status": "approved",
  "external_bill_id": null,
  "latest_state": "failed",
  "attempt_count": 3,
  "retryable": true,
  "terminally_failed": true,
  "reconciliation_required": false
}
```

* `attempt_count` is an exact count, not the size of a page (defect G2).
* When the invoice has never been synchronized, `latest_state` is `"not_requested"` and
  `attempt_count` is `0`.
* A document that belongs to another tenant answers `404`, identically to a missing one.

---

## 5. Retry

`POST /api/v2/ap/erp-sync/documents/{document_id}/retry`

The request re-runs the existing worker path inline, bounded by 20 seconds. It cannot bypass
approval, an active claim, a terminal success or an ambiguous outcome. **A retry request is
never a promise that an external bill now exists** — the provider may refuse, the outcome may
be ambiguous, or the request may still be running.

### 5.1 Accepted — `200`

```json
{
  "document_id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f",
  "requested": true,
  "reason": "Synchronization completed.",
  "attempt_id": "0b0d1f5e-2c3a-4b6f-9a01-2f3e4d5c6b7a"
}
```

`reason` is one of:

| `reason` | Meaning |
|---|---|
| `Synchronization completed.` | the worker finished within the timeout; `attempt_id` is the attempt to read |
| `A synchronization attempt was requested.` | the worker finished but did not reach a success state — read the history for the outcome |
| `The synchronization is still running. Check the history for its outcome.` | the 20-second bound expired; `attempt_id` is `null`. The attempt keeps its lease and the recovery sweep reclaims it |

Slow providers therefore never hold an HTTP request open indefinitely, and a client that times
out itself can poll `GET /api/v2/ap/erp-sync/documents/{id}`.

### 5.2 Refused — `409` with a machine-readable code

Every refusal is `{"detail": {"code": …, "message": …}}`:

| `code` | When | What the UI should do |
|---|---|---|
| `NOT_APPROVED` | the invoice is not `ap_enabled` / not in `approved` | hide or disable the retry button |
| `ALREADY_SYNCHRONIZED` | `erp_bill_id` is set | show the bill link, no retry |
| `RECONCILIATION_REQUIRED` | latest attempt is `ambiguous` | send the user to reconcile in the accounting system |
| `SYNC_IN_PROGRESS` | latest attempt is `pending` / `claimed` | disable, show "running" |
| `BACKOFF_ACTIVE` | a worker will retry after `next_attempt_at` | disable until that time |
| `RETRY_NOT_ALLOWED` | the failure is not retryable (`payload_reconciliation_failed`, `approval_version_*`, `_exhausted`) | explain, offer "re-approve" / "correct invoice" instead |

```json
{
  "detail": {
    "code": "RECONCILIATION_REQUIRED",
    "message": "Ambiguous outcomes must be reconciled in the accounting system first."
  }
}
```

`403` means the caller lacks `finance:manage`; `404` means the invoice is not in this tenant.

### 5.3 Concurrency

A second retry while one is running is refused with `SYNC_IN_PROGRESS` for as long as the
worker holds its lease. The worker path itself is idempotent: attempts carry a deterministic
`sync_key`, and the claim RPC refuses a second worker for the same intent.

---

## 6. Action eligibility matrix

Evaluate top to bottom; the first match decides.

| # | Condition | Retry button | Reason shown |
|---|---|---|---|
| 1 | `invoice_status != "approved"` or AP not enabled | hidden | — |
| 2 | `external_bill_id` set | hidden, show bill link | — |
| 3 | `latest_state == "ambiguous"` | hidden, "Reconcile" action | ambiguous outcome |
| 4 | `latest_state` in `pending`/`claimed` | disabled | synchronization running |
| 5 | `latest_state == "succeeded"` | hidden | already synchronized |
| 6 | `latest_state == "failed"` and `retryable == false` | hidden | correct the invoice / re-approve |
| 7 | `next_attempt_at` in the future | disabled until then | automatic retry scheduled |
| 8 | `latest_state` in `failed`/`abandoned` and `retryable == true` | **enabled** | — |
| 9 | `latest_state == "not_requested"` | enabled | — |

After a click: disable the button, call the endpoint once, then poll
`GET /documents/{id}` until `latest_state` is terminal or `requested` came back with "still
running".

---

## 7. Source references

| Concern | File |
|---|---|
| Routes, state sets, cursor, refusal codes | `backend/app/routers/erp_sync.py` |
| Worker and failure codes | `backend/app/workers/bill_sync_worker.py` |
| Attempt persistence, claim and recovery | `backend/app/services/ap/erp_sync_service.py` |
| Evidence | `backend/tests/test_authoritative_erp_history_api.py`, `backend/tests/test_ticket39_erp_sync_api.py` |
