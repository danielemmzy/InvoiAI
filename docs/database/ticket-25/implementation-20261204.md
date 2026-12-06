# Ticket 25 / 39 — durable ERP write-back implementation (2026-12-04)

**Status: implemented and locally verified. Hosted provider sandbox proof and the
Ticket 39 read API remain open.** No hosted migration, no deployment, no real
provider call, no commit.

Closes locally: INV-F01, INV-F02, INV-F02a, INV-F03, INV-F05, INV-F07 (client
side). INV-F04 (Xero adapter) stays with Ticket 26.

## Architecture as implemented

```
API process (caller mode)                    Trusted worker (service role)
─────────────────────────                    ─────────────────────────────
approval / retry endpoint                    bill-sync-queue cron (60 s)
   │                                            │
   ├─ provider.build_bill()  (no I/O)           ├─ SyncService.claim(lease)
   │                                            ├─ provider.find_bills()  ← reconcile
   ├─ RPC ticket25_enqueue_erp_sync             ├─ provider.submit_bill() ← one POST
   │     audited, finance:manage,              └─ RPC ticket25_settle_erp_sync
   │     idempotent on sync_key                      lease-fenced, audited, atomic
   └─ claim returns "not this process"             erp-sync-recovery cron (60 s)
                                                   RPC ticket25_recover_stale_erp_sync
```

Nothing in this flow writes `documents` from a database client. Every state
change is an RPC with its own permission check and audit row.

## Migration

`backend/migrations/20261205_ticket25_erp_sync_intent.sql` (additive, idempotent,
registered in `backend/schema.sql`):

| Object | Purpose |
|---|---|
| `documents.erp_sync_key` | Deterministic identity, `unique (org_id, erp_sync_key)` |
| `erp_sync_attempts` | One row per invoice version/provider: provider, external org, sync key, approved version, payload digest, correlation id, attempt number, status, lease, external bill, safe error, retryability, backoff |
| `ticket25_one_live_erp_sync` | Partial unique index: at most one live claim per invoice |
| `ticket25_enqueue_erp_sync` | Audited enqueue; permission-checked for callers, idempotent, rejects a changed payload, refuses an unapproved invoice or an existing bill |
| `ticket25_claim_erp_sync` | Service-role only, fenced lease, `SKIP`-free target update, reclaims abandoned/retryable rows |
| `ticket25_settle_erp_sync` | Service-role only, lease-fenced, writes the audit row and applies `payment_ready` only from `approved`/`syncing_to_erp` |
| `ticket25_recover_stale_erp_sync` | Service-role only, marks expired leases `abandoned` + retryable |

Grants: `authenticated` may `select` sanitized columns under an
RLS `finance:view` policy; `claim`, `settle` and `recover` are `service_role`
only. No caller gains service-role access and caller mode is untouched.

## Application changes

| File | Change |
|---|---|
| `backend/app/services/ap/erp_sync_service.py` *(new)* | Intent, lease, settlement, recovery and history; exact-decimal payload reconciliation; deterministic sync key and payload digest |
| `backend/app/workers/bill_sync_worker.py` | Rewritten: build → enqueue → claim → reconcile → submit once → settle. No direct table writes, no blind retry |
| `backend/app/services/ap/bill_sync_service.py` | Split into `build_payload` / `submit_bill` / `find_bill`; performs no persistence and reports no success |
| `backend/app/services/ap/provider/accounting_provider.py` | Provider-neutral `build_bill` / `submit_bill` / `find_bills` contract |
| `backend/app/services/ap/provider/quickbooks_provider.py` | Implements the three methods by delegation |
| `backend/app/integrations/quickbooks/client.py` | Environment-resolved host; `requestid` on create/update; `find_bills_by_number` with query escaping |
| `backend/app/integrations/base/client.py` | Mutations are retried only when `idempotent=True` (INV-F02a) |
| `backend/app/scheduler/periodic_jobs.py` | `bill-sync-queue` and `erp-sync-recovery` every minute, worker-role only |

## Verification

Disposable PostgreSQL 17 (`tests/test_ticket25_erp_sync_postgres.py`, 10 tests):

- enqueue is idempotent and writes exactly one audit row;
- the same sync key with a different payload is rejected;
- a caller without `finance:manage` is denied and nothing is written;
- an unapproved invoice cannot be enqueued;
- four concurrent claims produce exactly one winner;
- settlement with the wrong lease token settles nothing;
- an expired lease is recovered, becomes `abandoned`+retryable and is reclaimable;
- `authenticated` cannot execute claim, settle or recovery;
- attempt history is tenant-scoped through RLS (org A sees 1 of 2 rows);
- the migration is re-runnable without error or duplicate constraint.

Fake-transport worker tests:

- `tests/test_ticket6_bill_sync_metrics.py` (6): one metric per attempt; adoption
  of an existing bill without a second POST; ambiguous match never posts; payload
  rejection writes no intent; transient failure settles retryable; a timeout after
  create reconciles and adopts.
- `tests/test_provider_contract.py` (42): non-idempotent POST is never blindly
  retried; idempotent retry still backs off.
- `tests/test_ticket25_payload_reconciliation.py` (20): line/subtotal/tax/total
  reconciliation, float rejection, rounding, digest and sync-key determinism,
  sandbox/production host selection, fail-closed environment, `requestid`
  presence, query escaping.

## Behaviour changes worth knowing

1. **Automatic POST retries are gone by default.** Anything relying on
   `BaseAPIClient` retrying a create must now pass `idempotent=True` and supply a
   provider token. Ticket 02's contract text is updated accordingly.
2. **The worker no longer persists success itself.** `payment_ready` is granted
   inside the settlement RPC, from `approved`/`syncing_to_erp` only.
3. **A crashed sync is recoverable.** `erp-sync-recovery` marks expired leases and
   the next attempt reconciles before any POST.
4. **Ambiguity is a terminal, human-reconciled state**, not a retry.

## Still open

1. **Ticket 39 read API** (list/detail/timeline/retry endpoints) — the durable
   history exists, the HTTP surface does not.
2. **Provider sandbox proof** for QuickBooks (`requestid` replay, real timeout
   reconciliation) and the Xero adapter (Ticket 26 / INV-F04).
3. **Hosted rollout**: the migration is not applied anywhere; rollout needs
   explicit approval, and `erp_sync_attempts` needs the same backup/custody review
   as other financial tables.
4. **Xero** has no `find_bills` implementation yet, so `INV-F05` reconciliation is
   only enforced for QuickBooks today.

---

## Hardening pass (session 3)

A focused adversarial review of the implementation above found and corrected five
defects. All are recorded in the findings register and fixed with regressions.

| Finding | Defect | Correction |
|---|---|---|
| INV-F13 | `approved_version()` read a `documents.approved_at` column that does not exist, so every invoice shared the identity `"<id>:unversioned"` and a materially edited invoice kept stale sync authorization | Identity is now the canonical digest of the outbound financial payload; any change to lines, money, tax, currency, supplier or number yields a new identity, and the enqueue refuses a stale key (`Invoice synchronization identity already exists`) |
| INV-F14 | After a submitted create failed and the lookup returned nothing, the attempt was settled retryable — so a later retry could duplicate the bill once the provider's idempotency window closed | A post-submit unreconciled outcome is `ambiguous` and terminal. Only failures that occur before any submit are retryable |
| INV-F15 | Adoption matched on `DocNumber` + vendor only and never read the bill, so a bill with different money could be adopted | Adoption now requires a full identity check (total, currency, vendor). Unprovable identity ⇒ `payload_reconciliation_failed` |
| INV-F16 | Settlement moved the invoice to `payment_ready` before payment authorization was re-evaluated | Settlement never grants readiness; a separate audited `ticket25_grant_payment_ready(attempt, authorized)` applies the transition, and only for a confirmed bill on an eligible invoice |
| INV-F17 | Retryable failures rescheduled forever | `MAX_ATTEMPTS` (5) with an `_exhausted` terminal code |

Also verified in the same pass: attempt rows cannot be deleted by `service_role` or
`authenticated` and no DELETE policy exists (financial history is immutable);
legacy invoices that already hold an `erp_bill_id` with no attempt are refused by
the enqueue and keep their stored identity; settlement writes exactly one audit row
per attempt; and an active claim still blocks a second worker.

New/updated tests: `test_ticket25_erp_sync_postgres.py` (16, disposable PG17),
`test_ticket6_bill_sync_metrics.py` (7), `test_provider_contract.py` (42),
`test_ticket39_erp_sync_api.py` (11).

### Regression recovered after approval, not lost

Approval and intent creation are deliberately separate: the approval transaction
commits first, and `bill-sync-queue` (every 60 s, worker role) synchronizes every
approved invoice that has no bill and no live claim. A crash between approval and
enqueue therefore cannot strand an invoice, and no second "intent" write is needed
inside the approval transaction.
