# Ticket 39 — synchronization history and retry API (2026-12-04)

**Status: locally implemented and verified. Hosted verification not applicable yet
(no deployment).** One durable store, no second history.

## Surface

`backend/app/routers/erp_sync.py`, mounted at `/api/v2/ap/erp-sync`:

| Route | Purpose | Permission |
|---|---|---|
| `GET /` | Bounded history, filters `document_id`/`provider`/`state`, `limit` 1–100, stable `created_at` cursor | `finance:view` |
| `GET /documents/{document_id}` | Current status: invoice state, external bill, latest attempt state, attempt count, retryable, terminally failed, reconciliation required | `finance:view` |
| `GET /{attempt_id}` | One attempt: provider, state, attempt number, correlation id, safe error code + application-authored message, retryability and its blocked reason, timestamps | `finance:view` |
| `POST /documents/{document_id}/retry` | Authorized retry request | `finance:manage` |

## Guarantees

- **Tenant scoping**: every read filters on the caller's organization and is also
  covered by RLS; a foreign attempt and a missing attempt both return 404.
- **No leakage**: the response schema has no provider payload, provider response,
  token or raw error text. Codes are internal; messages are ours.
- **Retry cannot bypass anything**: the endpoint refuses a non-approved invoice, an
  invoice that already has a bill, an active claim, a terminal success and an
  ambiguous outcome (`409` with a safe reason). It re-enters the existing worker
  path, which enqueues under the same deterministic identity and reconciles with
  the provider before any create.
- **Idempotent**: repeated requests re-run the same idempotent path; the worker's
  sync key makes the external mutation idempotent.
- **Survives crashes**: the API never writes sync state; the attempt row and its
  audit rows are the record, and recovery runs from the scheduler.

## Tests

`backend/tests/test_ticket39_erp_sync_api.py` (11): tenant-scoped listing,
`finance:view` requirement, field-minimal detail payload, byte-identical 404 for
foreign vs missing, terminal/ambiguous status reporting, `finance:manage`
requirement for retry, refusal for ambiguous/active/unapproved, idempotent repeat
retry, invalid cursor rejection.

Disposable PostgreSQL coverage of the underlying store is in
`test_ticket25_erp_sync_postgres.py` (16 tests: idempotency, payload conflict,
concurrency, leases, recovery, privileges, tenant-scoped history, immutability).

## Deliberately not implemented

Operator pause/resume, dead-letter management and cross-tenant operator views
(Tickets 43/D6, D10) remain unapproved and are not part of this surface.
