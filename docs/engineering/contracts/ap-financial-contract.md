# AP financial contract — previews, receipts, waivers and payment instructions

This document is the client-facing contract for the four behaviours approved in session 21. It is
normative: the frontend switches on the codes and fields here, not on message text.

Money rules (string-typed decimals, two places, never JSON floats) are in `financial-amounts.md`.
The general error envelope is in `error-codes.md`.

---

## 1. Document preview renewal

`file_url` on a document is nullable and any URL carried on a response expires. A client that needs
to show a document again calls:

```http
POST /api/v2/documents/{document_id}/preview
Authorization: Bearer <access token>
```

No request body. Permission: `documents:view`.

### 1.1 Success — `200`

```json
{
  "url": "https://<project>.supabase.co/storage/v1/object/sign/documents/<org>/<file>?token=…",
  "file_name": "invoice-2026-11.pdf",
  "file_type": "pdf",
  "expires_in": 300
}
```

`expires_in` is seconds. Treat the URL as opaque and single-use-per-load: fetch it when the user
opens the document, do not cache it beyond `expires_in`, and call this endpoint again rather than
reusing a stale URL.

Renewal does **not** start OCR, analysis or any pipeline stage. It reads the stored path and signs
it.

### 1.2 Refusals

| Status | `detail.code` | What the UI should say / do |
|---|---|---|
| 404 | `DOCUMENT_NOT_FOUND` | "Document not found." Do not retry. A document from another organization is reported exactly like a missing one. |
| 409 | `DOCUMENT_QUARANTINED` | "This document was quarantined by the security scan." Never retry; there is no preview. |
| 409 | `DOCUMENT_ARCHIVED` | "This document was archived." Offer restore if the user may edit documents. |
| 409 | `DOCUMENT_NOT_AVAILABLE` | generic state refusal from the document action layer |
| 409 | `PREVIEW_UNAVAILABLE` | "No stored file is available." The row carries no path, or the path is not in this organization's namespace. Do not retry automatically. |
| 503 | `PREVIEW_OBJECT_MISSING` | "The stored file is no longer available." `retryable: false` — retrying will not help; surface it to support. |
| 503 | `STORAGE_UNAVAILABLE` | "Storage is temporarily unavailable." `retryable: true` — retry with backoff. |
| 403 | `PERMISSION_DENIED` (or the standard authorization body) | the caller lacks `documents:view` |

### 1.3 Interaction with the rest of the document contract

* `GET /api/v2/documents/{id}` may return `file_url: null`; that is a normal state, not an error.
* A quarantined document is never signed, in any response.
* Archived documents are refused for preview until restored.
* Retention: a document inside a legal hold or past its retention boundary cannot have its stored
  object replaced or purged outside the approved disposal workflow; preview renewal does not attempt
  either.

---

## 2. Over-receipt discrepancy

Goods may be received in excess of the purchase order. The receipt records the **actual** quantity —
it is never rejected or corrected — and the excess is a discrepancy that blocks financial approval
until a person resolves it.

### 2.1 What the client sees

* `GET /api/v2/ap/exceptions?document_id=…` includes an exception with
  `exception_type: "over_receipt"` when any confirmed receipt exceeds the ordered quantity on the
  document's purchase order. Its `expected_value` is the ordered quantity, `actual_value` the
  received quantity, `variance` the excess.
* `GET /api/v2/documents/{id}` shows the excess on the receipt lines:
  `goods_receipt_lines[].over_receipt_quantity` — derived by the database, read-only.
* Payment readiness is refused while the exception is open. The refusal reason is
  `over_receipt_unresolved` (see `error-codes.md` §6b).

### 2.2 Resolution

`POST /api/v2/ap/exceptions/{exception_id}/resolve` (or `/waive`) with a reason of at least ten
characters. `resolved` and `waived` both count as an authorized resolution; the resolving actor is
recorded. `in_review` does **not** — it is still open.

### 2.3 Rules the client can rely on

* Receipts are aggregated: two deliveries of 60 against an order of 100 produce one 20-unit excess,
  not two clean halves.
* A cancelled receipt does not contribute.
* The excess amount is read-only; there is no endpoint that edits it.
* Nothing rejects a receipt: an over-receipt is recorded, flagged and then resolved by a person.

---

## 3. Waiver evidence binding

A waiver is a decision about specific evidence. When the evidence moves, the waiver stops counting.

### 3.1 What the client sees

An exception row carries, read-only:

| Field | Meaning |
|---|---|
| `waiver_financial_version` | the approved financial digest in force when the decision was made |
| `waiver_processing_generation` | `documents.ap_processing_generation` at the time of the decision |
| `waiver_stamped_at` | when the database stamped it |

`GET /api/v2/documents/{id}/exceptions` (and the queue) return these fields; the client should show
a "review again" badge when the document's `approved_financial_version` or
`ap_processing_generation` differs from the stamped values.

### 3.2 What the backend refuses

* Payment readiness returns `granted: false` with `reason: "waiver_evidence_stale"` and the stale
  rows when a waive is the only cover for a finding and its evidence has moved.
* Payment authorization records `checks.waivers_current: false` and the blocked reason
  "… waiver(s) were made about different evidence; review the exception again."
* A fresh decision on the new evidence supersedes the stale one **for that finding**; the stale row
  stays in the history.

### 3.3 What the client must not do

Do not re-save an old waiver to "refresh" it. The stamp is set by the database on the transition into
`waived`/`resolved`, and re-saving an already-waived row deliberately does not re-bind it.

---

## 4. Payment instructions and the remaining payable

The bill keeps its gross total (`total_amount`). Each supplier credit stays an individual record
(`vendor_credit_applications`). What the payment workflow prepares is the **remaining payable**
(`amount_due` when a credit has touched the bill, otherwise `total_amount`).

### 4.1 Creating an instruction

`POST /api/v2/ap/payments/{document_id}/instructions`

* requires `ap_status = payment_ready` and an authorized payment;
* `amount` in the created instruction equals the remaining payable — a partly credited bill is
  prepared for what is owed, never for the gross;
* a bill whose known balance is zero or negative is refused (`422`, *"…no outstanding balance…"*);
* the endpoint is idempotent on `idempotency_key` (and on the bill for the automatic path).

### 4.2 Releasing an instruction

Transitions to `approved_for_payment`, `authorized`, `processing` or `paid` re-check the amount
against the current payable. A credit applied **after** preparation makes the instruction **stale**:

```
55000  Payment instruction amount 100.00 no longer matches the outstanding balance 60.00;
       cancel and replace it
```

The API answers `409` for this. The instruction is **not** rewritten; that is deliberate — it
records what was issued.

### 4.3 Correcting a stale instruction

1. `POST /api/v2/ap/payments/{instruction_id}/cancel` (an authorized cancellation; the live
   instruction is released).
2. Create a new instruction for the bill; it records the current payable.

There is no endpoint that edits `amount`, `currency`, `vendor_id` or `financial_version` on an
existing instruction. Those are immutable by database trigger.

### 4.4 Prepared ≠ paid

| Status | Meaning |
|---|---|
| `requested`, `pending_approval` | prepared, awaiting approval |
| `approved_for_payment`, `authorized` | approved for release, not yet executed |
| `processing` | handed to a payment rail |
| `paid` | money moved (no rail is configured in this release; the webhook route is fail-closed `503`) |
| `cancelled`, `failed`, `returned` | not payable; a replacement may be created |

A supplier credit is never represented as a payment: it only ever reduces `amount_due` and records an
application row.

### 4.5 Approvals

The approved financial digest does **not** include `amount_due`. A credit therefore does not
invalidate the approval; it makes the *instruction* stale, which is what the release check is for. A
material change to the document, its lines, codings or allocations does invalidate the approval and
forces re-approval.

### 4.6 ERP credits

Supplier credits are not yet sent to QuickBooks/Xero as credits. Until that provider work exists the
platform prevents a second settlement locally (the balance and release rules above); the provider
acceptance requirement is recorded in `WORKSTREAM_STATUS.md`.

---

## 5. Processing retry eligibility

`POST /api/v2/documents/{document_id}/retry-processing` and `POST /api/v2/documents/{document_id}/ocr`

Both are **fail-closed** in this release: they answer `409` with
*"…requires a verified worker dispatch contract."* There is no durable dispatch queue for these
stages yet, so a retry could leave a document with no consumer. The client must treat this as
"not available", not as a transient failure, and should not retry automatically.

OCR *recovery* is automatic: a document whose extraction never produced a capture is re-dispatched
within ten minutes by the scheduled sweep (§`WORKSTREAM_STATUS.md` M1–M2). The client does not need
to do anything.

## 7. Document processing dispatch and retry (Ticket 54)

`POST /api/v2/documents/{document_id}/retry-processing` and
`POST /api/v2/documents/{document_id}/analyze` (and the legacy `POST /{document_id}/ocr`, which maps
to `analyze`) now **dispatch**, because the workers' poll is a durable queue:

| Action | From | To (queue the worker polls) | Keeps |
|---|---|---|---|
| `analyze` | `needs_review`, `ocr_complete`, `failed` | `ocr_complete` (`AnalysisWorker`) | extracted text, `capture_status`, captured financial fields |
| `retry-processing` | `failed` only | `pending` (`OCRWorker`) | nothing — the document is reprocessed from extraction |

Both return `202` with `dispatch: {queue, document_status, redispatch_after_seconds}`.

### Refusals (`409`)

| Detail | Meaning |
|---|---|
| `Document processing is already running` | the document is in `ocr_running`/`analysis_running` |
| `Only a failed document can be retried` | `retry-processing` on a document that is not `failed` |
| `Capture must be complete before analysis` | `analyze` before capture finished |
| `Quarantined documents are not re-processed` | the document is in `quarantined` |
| `Document action state conflict` | the document has entered AP (allocations, codings, approvals, ERP bill, credits, payment instruction) |

A refusal changes nothing: no status, no reset, no audit row. An archived document returns `null`
and changes nothing.

### Over-receipt decisions cover what they reviewed

`ticket51_over_receipt_open(org, document)` returns:

```json
{
  "lines": [{"line_id": "...", "sku": "W-1", "quantity_ordered": 50, "quantity_received": 160,
             "over_receipt_quantity": 110}],
  "excess_lines": 1,
  "excess_quantity": 110,
  "resolved": false,
  "covered_quantity": 10,
  "stale_resolutions": 1
}
```

`resolved` is true only when a `resolved`/`waived` `over_receipt` exception was made **against excess
at least this large**, per order line and in total. `covered_quantity` is the largest excess a live
decision covers, and `stale_resolutions` counts decisions that no longer cover the current excess —
so the refusal tells an operator that a *new* decision is required, not that the old one was ignored.

### Recovery

A worker that dies mid-run leaves the status at `ocr_running`/`analysis_running`, which no poller
looks at. `ticket54_requeue_stalled_processing(max_age, limit)` — a five-minute scheduled sweep —
requeues exactly those rows. Its `update` re-checks the state it observed, so a run that finished
concurrently is never clobbered, and a document that has entered AP is skipped.
