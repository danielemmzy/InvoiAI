# Upload contract — documents and batches

The behaviour below is established by `backend/tests/test_authoritative_upload_contract.py`
(21 tests) and `backend/tests/test_authoritative_ingestion_recovery.py` (14 tests), which drive
the real routes, the real upload service, the real repository and the real allowance ledger
against a PostgreSQL database restored from the staging export and migrated by the pending
chain. Only the object store and the OCR dispatch — the external boundaries — are doubled.

Frontend can implement against this document alone.

---

## 1. Endpoints

| Purpose | Method and path | Body | Rate limit |
|---|---|---|---|
| One file | `POST /api/v2/documents` | `multipart/form-data` | 10/minute per client |
| Several files | `POST /api/v2/documents/batch` | `multipart/form-data` | 5/minute per client |

Both require a bearer token and the `documents:upload` permission.

### 1.1 Single upload

| Part | Type | Required | Notes |
|---|---|---|---|
| `file` | file | yes | content type must be in `settings.allowed_file_types`; size ≤ `settings.max_file_size_mb` |
| `industry` | text | no | default `general` |
| `document_type` | text | no | enum; default `unknown` |
| `currency` | text | no | default `USD`; 3-letter code |
| `financial_account_id` | text | no | stored in `external_source_data` |
| `allow_duplicate` | text `true`/`false` | no | default `false` |

Headers:

| Header | Required | Meaning |
|---|---|---|
| `Authorization: Bearer <token>` | yes | session |
| `Idempotency-Key` | strongly recommended | names one intended creation; see §3 |
| `Content-Type: multipart/form-data` | yes | includes the multipart boundary |

### 1.2 Batch upload

| Part | Type | Required | Notes |
|---|---|---|---|
| `files` | file, repeated | yes | every file in the batch uses the same field name |
| `industry`, `document_type`, `currency`, `allow_duplicate` | text | no | apply to **every** file in the batch |

The batch size limit is `batch_upload_limit_for(plan)`; exceeding it is a `400`.

---

## 2. Idempotency identity

An operation identity is a 200-character string built as:

```
<prefix>:<sha256(Idempotency-Key)[:48]>:<scope>
```

* prefix — `upload` for the single route, `batch` for the batch route;
* scope for a single upload — the **acting user id**;
* scope for a batch — the acting user id, the **first 32 hex characters of the file's own
  SHA-256**, and the occurrence counter of that digest within the batch (`0`, `1`, …);
* without an `Idempotency-Key` the middle component is a random UUID, so an unkeyed upload is
  always a new operation.

Consequences the client can rely on:

1. **The identity follows the file, not its position.** A batch that is re-sent in a different
   order maps each file onto its own earlier document.
2. **A subset retry is a replay of the files it contains.** Re-sending only the failed files
   under the same key can never collide with the files that already succeeded.
3. **Two byte-identical files in one batch stay distinct** (occurrence counter), so an
   intentional duplicate is not collapsed into one operation.
4. **The same key in another organization, or from another user, is a different operation.**
   Identity is never shared across tenants or users.
5. **The same key with a different file, or different options, is refused** (see §5).

Request identity lifetime: the identity lives on the document row and on the allowance ledger
row permanently. There is no expiry window. A retry six months later is still a replay of the
same operation — which is why the key must never be reused for a different file.

---

## 3. Outcomes

### 3.1 First success — `202 Accepted`

The document exists, one allowance slot is spent, one storage object is written, and OCR is
queued. `Location` is not returned; use `id`.

```http
POST /api/v2/documents
Authorization: Bearer eyJhbGciOi...
Idempotency-Key: 7f3c1a2e-9b44-4f0e-8a11-2c5d6e7f8a90
Content-Type: multipart/form-data; boundary=X

--X
Content-Disposition: form-data; name="file"; filename="acme-2201.pdf"
Content-Type: application/pdf

%PDF-1.7 …
--X
Content-Disposition: form-data; name="currency"

GBP
--X--
```

```http
HTTP/1.1 202 Accepted
Content-Type: application/json

{
  "id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f",
  "org_id": "11111111-2222-3333-4444-555555555555",
  "file_name": "acme-2201.pdf",
  "file_type": "pdf",
  "file_size_bytes": 48213,
  "status": "pending",
  "document_type": "invoice",
  "capture_status": "pending",
  "capture_progress": 0,
  "currency": "GBP",
  "total_amount": null,
  "vendor_name": null,
  "document_number": null,
  "validation_warnings": [],
  "pipeline_stage": "intake",
  "created_at": "2026-12-05T18:22:41.118Z"
}
```

### 3.2 Replay of a completed operation — `202 Accepted` with `Idempotent-Replay: true`

Same key, same bytes, same options. The response **is** the earlier document, and nothing is
charged again. This is the recovery path for a request whose response the client never saw.

```http
HTTP/1.1 202 Accepted
Idempotent-Replay: true
Content-Type: application/json

{ "id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f", … }
```

Treat `Idempotent-Replay: true` as "already done": do not show a second success toast, and do
not expect new work.

### 3.3 Key reused for a different request — `409 Conflict`, `IDEMPOTENCY_KEY_REUSED`

Different bytes **or** different `industry` / `document_type` / `currency` under a key that
already created a document. The earlier document is named but **not** returned, because
handing it over would replace the file the user just chose with a different one.

```json
{
  "detail": {
    "code": "IDEMPOTENCY_KEY_REUSED",
    "message": "This Idempotency-Key already created a different upload. Use a new key for a new file or new options.",
    "existing_document_id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f",
    "existing_file_name": "acme-2201.pdf"
  }
}
```

This is always a **client defect**. Do not retry it, do not fall back to another key silently:
generate a fresh key per user action.

### 3.4 The organization already holds these bytes — `409 Conflict`, `DUPLICATE_DOCUMENT`

A *different* operation uploaded the same file (a new key, or no key). The user decides.

```json
{
  "detail": {
    "code": "DUPLICATE_DOCUMENT",
    "message": "A document with the same file already exists.",
    "existing_document_id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f",
    "existing_file_name": "acme-2201.pdf"
  }
}
```

To proceed anyway, re-send with `allow_duplicate=true` and a **new** `Idempotency-Key`. The
refused attempt spends no allowance slot.

### 3.5 Other refusals

| Status | `code` | When |
|---|---|---|
| 400 | — | unsupported declared content type (`Unsupported file type: …`) |
| 413 | — | file larger than the configured limit |
| 429 | — | monthly document allowance exhausted, or the rate limit |
| 500 | — | an unexpected failure; the allowance slot is released |

---

## 4. Batch response

`202 Accepted` whenever the request itself was well formed, even if every file failed.

```json
{
  "total": 3,
  "accepted": 2,
  "failed": 1,
  "results": [
    {
      "filename": "acme-2201.pdf",
      "status": "accepted",
      "document": { "id": "6a1f0f74-…", "file_name": "acme-2201.pdf", "…": "…" },
      "document_id": "6a1f0f74-9f0f-4f4e-9f2e-1a2b3c4d5e6f"
    },
    {
      "filename": "scan-004.pdf",
      "status": "error",
      "code": "UPLOAD_FAILED",
      "error": "Upload failed. Please try this file again."
    },
    {
      "filename": "acme-2202.pdf",
      "status": "accepted",
      "replayed": true,
      "document": { "id": "8b2c…", "…": "…" },
      "document_id": "8b2c…"
    }
  ]
}
```

Per-file error codes:

| `code` | Retryable? | Meaning |
|---|---|---|
| `UPLOAD_FAILED` | **yes** | transient failure (object store, network, database) |
| `DOCUMENT_ALLOWANCE_EXHAUSTED` | after an upgrade | monthly limit reached mid-batch |
| `DUPLICATE_DOCUMENT` | only with `allow_duplicate=true` | these bytes already exist in the org |
| `IDEMPOTENCY_KEY_REUSED` | no | the key already created a different file |
| `UNSUPPORTED_FILE_TYPE` | no | declared content type not allowed |
| `FILE_TOO_LARGE` | no | over the size limit |
| `VALIDATION_ERROR` | no | content inspection refused the file (extension/content mismatch, corrupt, empty) |

`"replayed": true` marks a file that an earlier attempt of the same key already created. It
counts as `accepted`.

---

## 5. What the frontend may now enable

| Capability | Verdict |
|---|---|
| Retry the whole batch with the same key after a network failure | **safe** — every file either lands once or comes back `replayed` |
| Retry only the failed files with the same key | **safe** — identity follows the file's bytes |
| Reorder the batch on retry | **safe** |
| Automatic retry of `UPLOAD_FAILED` / 5xx / timeout | **safe**, with the same key, but only while the *selection* is unchanged and only for those error codes |
| Automatic retry of `UNSUPPORTED_FILE_TYPE`, `FILE_TOO_LARGE`, `VALIDATION_ERROR`, `IDEMPOTENCY_KEY_REUSED` | **unsafe and pointless** — permanent refusals |
| Automatic retry of `DUPLICATE_DOCUMENT` | **unsafe** — it is a user decision, not a failure |
| Automatic retry of `429` | **safe** after the retry window, but do not spin: the allowance will not change by itself |
| Reusing one `Idempotency-Key` for two different files or two different option sets | **forbidden** — 409 by design |
| Using the same key across organizations or users | allowed, but pointless: they are separate operations |

Recommended client rule:

1. Generate one key per user action (per "Upload" click, per file selection), keep it for the
   lifetime of that action including all retries, and discard it afterwards.
2. On timeout or 5xx, retry the same selection with the same key, at most a few times with
   backoff.
3. On `DUPLICATE_DOCUMENT`, ask the user; on `IDEMPOTENCY_KEY_REUSED`, treat as a client bug.
4. Never reuse a key for a different file or different options.

### 5.1 Worked scenarios

| Scenario | Result |
|---|---|
| Initial single upload | 202, one document, one charge |
| Repeated identical single upload | 202 + `Idempotent-Replay: true`, same id, no charge |
| Same key, changed file contents | 409 `IDEMPOTENCY_KEY_REUSED`, no new document |
| Same key, changed options (`currency`, `industry`, `document_type`) | 409 `IDEMPOTENCY_KEY_REUSED` |
| Same key in another organization | separate operation, separate document, separate charge |
| Same key from another user in the same org | different operation, then 409 `DUPLICATE_DOCUMENT` (the bytes are already there) |
| Initial batch | 202, all accepted, one charge per file |
| Exact batch replay | 202, all `accepted` with `"replayed": true`, same ids, no charge |
| Reordered batch replay | same as above: each file maps to its own document |
| Failed-file subset replay | 202, the re-sent file accepted, no change to the others |
| Partial batch success | `accepted` + `failed` counts, charges only for what was created |
| Duplicate filenames, different bytes | both accepted (identity is content-based) |
| Identical bytes, different filenames, one batch | second is `DUPLICATE_DOCUMENT` unless `allow_duplicate=true` |
| Identical bytes twice in one batch | distinct operations (occurrence counter); the second meets `DUPLICATE_DOCUMENT` unless `allow_duplicate=true` |
| Timeout after the document was created | retry → 202 replay with the same id |
| Timeout before the document was created | retry → 202 first success; the failed attempt charged nothing |
| Two concurrent identical requests | both `202` with the **same** document id, one charge |
| Released/abandoned reservation, then retry | 202, one document, one charge |
| Allowance settlement | one consumed ledger row per created document |
| Previously completed operation replayed | 202 replay (see above) |

---

## 6. Fields the client must tolerate

* `file_url` is `string | null` in this release (the column is nullable in the deployed schema,
  INV-F67). A `null` means "no stored object path"; show the unavailable-file state.
* `total_amount`, `subtotal`, `tax_amount`, `discount_amount`, `currency`, `vendor_name`,
  `document_number` are `null` until extraction completes. Amounts are **strings** on the wire
  (see `financial-amounts.md`) — never parse them as floats.
* `validation_warnings` is a list of application-authored sentences; a non-empty list means the
  document needs review, not that the upload failed.

---

## 7. Source references

| Concern | File |
|---|---|
| Routes | `backend/app/routers/documents.py` (`upload_document`, `upload_documents_batch`) |
| Identity | `backend/app/services/document/ingestion_identity.py` |
| Creation, duplicate and race adoption | `backend/app/services/document/document_upload_service.py` |
| Allowance reserve/settle/release | `backend/app/routers/documents.py`, `backend/app/services/usage_service.py` |
| Evidence | `backend/tests/test_authoritative_upload_contract.py`, `backend/tests/test_authoritative_ingestion_recovery.py` |
