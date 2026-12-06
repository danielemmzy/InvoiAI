# Ticket 30 — cross-provider regression matrix (2026-12-04)

One shared matrix: every scenario runs through the same worker and the same
durable-intent contract; only the adapter differs. There is no provider-specific
synchronization engine.

## Matrix (`backend/tests/test_ticket30_cross_provider_matrix.py`, 38 tests = 19 × 2)

| # | Scenario | Xero | QuickBooks | Assertion |
|---|---|---|---|---|
| 1 | Approved invoice synchronizes | PASS | PASS | one bill, one POST, `payment_ready` |
| 2 | Repeated request | PASS | PASS | `already_synced`, still one POST |
| 3 | Crash **after** submission | PASS | PASS | second attempt reconciles, **no** new POST, ends `ambiguous` |
| 4 | Crash **before** submission | PASS | PASS | retryable failure, zero POSTs |
| 5 | Submission evidence survives | PASS | PASS | `mark_submission` before the dispatch |
| 6 | Timeout after creation | PASS | PASS | adopted, `succeeded` |
| 7 | Success then local settlement failure | PASS | PASS | one bill, still discoverable |
| 8 | Delayed lookup visibility | PASS | PASS | never treated as proof of failure |
| 9 | Existing matching bill adopted | PASS | PASS | zero POSTs |
| 10 | Multiple matches | PASS | PASS | `ambiguous`, zero POSTs |
| 11 | Wrong total | PASS | PASS | never adopted |
| 12 | Wrong supplier | PASS | PASS | never adopted |
| 13 | Wrong currency | PASS | PASS | never adopted |
| 14 | Unreconciled payload / mapping gap | PASS | PASS | `rejected`, no enqueue, no POST |
| 15 | Stale financial version | PASS | PASS | `not_eligible`, no POST |
| 16 | Unnamed/missing connection | PASS | PASS | `not_eligible`, no POST |
| 17 | Revoked credentials | PASS | PASS | one attempt, no duplicate, `ambiguous` |
| 18 | Incomplete invoice state | PASS | PASS | never reaches readiness |
| 19 | Blocked authorization | PASS | PASS | synced but `synced_pending_authorization` |
| 20 | Retry history preserved | PASS | PASS | both outcomes recorded in order |
| 21 | Retry exhaustion | PASS | PASS | claim refused, zero POSTs |

Database invariants (uniqueness, lease fencing, recovery, privileges, tenant
scoping, attempt immutability) are proven separately against disposable PostgreSQL
in `tests/test_ticket25_erp_sync_postgres.py` (25 tests) — the matrix above drives
the orchestration layer on top of those guarantees.

## Consolidated hosted acceptance checklist — Tickets 24–27, 30, 39

Nothing below has been executed. Each row is a gate, not a claim.

| Ticket | Gate | Evidence to record |
|---|---|---|
| 24 | Connect Xero Demo Company and a QuickBooks sandbox company; explicit switch between them | connection ids, tenant/realm ids, audit rows |
| 24 | Revoke the app at the provider, then run a sync | safe retryable failure, invoice stays approved |
| 24 | Disconnect during an active worker run | refusal message, then successful disconnect after settle |
| 25 | Approve → one bill with exact approved totals, currency, supplier, dates, lines | bill id + totals from the provider |
| 25 | Force a timeout after creation, re-run | still exactly one bill; attempt `succeeded` via adoption |
| 25 | Edit the bill total externally, re-run | `ambiguous` / `payload_reconciliation_failed`, no new bill |
| 25 | Confirm `payment_ready` only with an `authorized` payment_authorization row | invoice status + authorization row |
| 26 | Xero `ACCPAY` proof with account codes and tax type | Xero bill id, account codes, tax type, total |
| 26 | Xero `Idempotency-Key` replay of the same attempt | single invoice, same id returned |
| 27 | QuickBooks `requestid` replay and sandbox/production host selection | request ids, resolved base URL |
| 27 | SyncToken update path after a re-approved correction | updated bill, same id, new SyncToken |
| 30 | Run matrix rows 1, 3, 6, 10, 11, 17 against both sandboxes | pass/fail per provider with ids |
| 39 | History/retry API reflects the hosted attempts, retry refuses ambiguous | API responses |
| 39 | Attempt rows and audit rows preserved after a crash and recovery | row counts and correlation ids |

Cleanup for every row: delete the created external bills by id, disconnect the
sandbox companies, and confirm no synthetic rows remain in `erp_sync_attempts`,
`documents.erp_bill_id`, or `integration_connections`.
