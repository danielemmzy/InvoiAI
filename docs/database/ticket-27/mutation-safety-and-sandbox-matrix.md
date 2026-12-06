# Ticket 27 / INV-F02a — mutation safety matrix and QuickBooks sandbox plan (2026-12-04)

## BaseAPIClient mutation classification

Every call site of the shared client, classified after removing default POST
retries. A mutation is retried automatically **only** when the provider supplies a
documented idempotency mechanism (`idempotent=True`).

| Call site | Operation | Class | Retry policy |
|---|---|---|---|
| `BaseAPIClient.get` | reads (accounts, contacts, bills, connections, CDC) | Read-only | retried (safe) |
| `QuickBooksClient.create_bill` | `POST /bill?requestid=…` | Provider-idempotency protected | retried with a stable `requestid` |
| `QuickBooksClient.update_bill` | `POST /bill?operation=update&requestid=…` (+ fresh `SyncToken`) | Provider-idempotency protected | retried with a stable `requestid` |
| `XeroClient.create_bill` / `update_bill` | `POST /Invoices` with `Idempotency-Key` | Provider-idempotency protected | retried with a stable key |
| `XeroClient.bills/contacts/invoices/payments/purchase_orders` | reads | Read-only | retried (safe) |
| `QuickBooksClient` vendor / account / PO / payment sync writes | `POST` without a request id | **Non-idempotent** | **not retried**; surfaced |
| Xero contact/vendor creation (`sync/vendor_sync.py`) | `POST /Contacts` | **Non-idempotent** | **not retried**; surfaced |
| OAuth token exchange (`TokenService`, provider `oauth.py`) | `POST /oauth2/token` with a refresh token | **Uncertain** | **not retried**. A replay of a rotated refresh token fails and can revoke the grant, so a retry here is a security regression and is deliberately disabled |
| Connection create/refresh/disconnect routes | provider + DB | Naturally idempotent at the DB level, provider call non-idempotent | not retried |

Verified: `test_provider_contract.py::test_non_idempotent_create_is_never_blindly_retried`
and the two `idempotent=True` retry cases. Token refresh behaviour is unchanged by
the policy (it never relied on automatic retries; `TokenService` performs its own
single attempt and surfaces failure).

**Deliberate consequence:** a transient 5xx during a non-idempotent provider write
now surfaces as a retryable failure instead of being silently repeated. Callers
(the workers) already handle that through the durable-intent contract.

## QuickBooks sandbox verification matrix (not executed)

Environment: `QUICKBOOKS_ENVIRONMENT=sandbox` resolves
`https://sandbox-quickbooks.api.intuit.com`; production resolves
`https://quickbooks.api.intuit.com`. An unset or unknown value raises
`QuickBooksConfigurationError` before any HTTP call.

| # | Scenario | Setup | Expected |
|---|---|---|---|
| 1 | Creation | approved, coded GBP invoice, linked supplier | one Bill, `DocNumber`/`DueDate`/`CurrencyRef`/line amounts equal to the approved invoice; `payment_ready` only when the stored authorization is `authorized` |
| 2 | Replay | re-run the worker for the same invoice | no second Bill; attempt `duplicate`/`succeeded` |
| 3 | Timeout after create | blackhole egress after the POST is accepted | attempt `succeeded` via adoption; exactly one Bill |
| 4 | Delayed visibility | hide the bill from the query API for one cycle | still no second POST (submission evidence recorded) |
| 5 | Ambiguous duplicates | create two Bills with the same number and supplier manually | attempt `ambiguous`, `duplicate_external_bill`, no POST |
| 6 | Amount mismatch | edit the Bill total in the sandbox | `ambiguous` / `payload_reconciliation_failed`, no POST |
| 7 | Different supplier, same number | second vendor with the same `DocNumber` | lookup scoped by vendor ref; no cross-adoption |
| 8 | Update path | change a line coding on an approved invoice with a re-approved version | update in place, `SyncToken` refreshed |
| 9 | Expired token | revoke the app | retryable `provider_unavailable`, invoice stays approved |
| 10 | Rate limit | drive 429s | surfaced and rescheduled with backoff; no duplicate |
| 11 | Local settlement failure | fail the settle RPC after a successful POST | next cycle adopts the existing Bill; never a second one |
| 12 | Concurrent workers | two workers, one invoice | exactly one claim, one POST |
| 13 | Wrong realm | connection bound to another company | tenant mismatch refuses before submit (connection is per organization) |

Cleanup after the run: delete every Bill created by the run (by id), disconnect the
sandbox company, and confirm no rows remain in `erp_sync_attempts` or
`documents.erp_bill_id` for the synthetic invoices.

`requestid` is treated as a *bounded* guarantee: after the provider's deduplication
window closes, only the durable local identity plus pre-flight reconciliation
prevent duplicates (INV-F14).
