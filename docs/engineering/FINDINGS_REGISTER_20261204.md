# Engineering findings register — 2026-12-04

Canonical, permanent record of the twelve findings from the engineering assessment
(F1–F12), mapped to existing ticket ownership. Finding IDs are `INV-F01` … `INV-F12`
and are stable: quote them in tickets, tests, commit messages and future evidence.

This register records **requirements and defects only**. It does not authorize
deployment, does not reopen Ticket 4 acceptance, and does not change approved
architecture or product policy. Any required decision that touches policy is
recorded as a gate, never chosen here.

Legend for **Verification status**:

- `CONFIRMED (source)` — defect read directly in the current working tree.
- `CONFIRMED (test)` — reproduced by a named automated regression.
- `UNVERIFIED` — plausible, not yet reproduced; belongs to a ticket.

Legend for **Release-blocking**:

- `BLOCKING` — must be closed before any provider write-back path ships to a
  customer ledger or before launch readiness (Ticket 33).
- `GATING (hosted)` — local work can proceed; hosted acceptance cannot be claimed
  until the named gate is met.
- `NON-BLOCKING` — record only.

---

## Summary index

| ID | Title | Severity | Status | Primary ticket(s) | Release |
|---|---|---|---|---|---|
| INV-F01 | Approved-bill write-back conflicts with caller-mode database restrictions | Critical | **CORRECTED + TESTED** (local) | 25 (dep 04, 24) | local done; hosted proof open |
| INV-F02 | Duplicate external bills from non-idempotent retries and failed local persistence | Critical | **CORRECTED + TESTED** (local) | 25 (dep 39, 27) | local done; provider sandbox open |
| INV-F02a | HTTP client blindly retried non-idempotent POST mutations | Critical | **CORRECTED + TESTED** (local) | 02, 25, 27 | local done |
| INV-F03 | Unrecoverable sync claims, missing lease recovery and retry accounting | High | **CORRECTED + TESTED** (local) | 39 (dep 25) | local done; read API open |
| INV-F04 | Missing Xero write-back and ambiguous accounting-provider selection | High | **CORRECTED (local)** — write-back implemented; selection policy still open | 26, 24, 25 | sandbox gate |
| INV-F05 | Outbound financial payloads may not reconcile with approved invoice totals | High | **CORRECTED + TESTED** (local) | 25 (dep 26, 27) | local done |
| INV-F06 | Literal `"now()"` timestamp serialization defect | High | CORRECTED (test) | 15, 16, 25, 32 | done |
| INV-F07 | QuickBooks sandbox/production environment configuration | Medium | **CORRECTED + TESTED** (local) | 27 (dep 24) | local done; sandbox proof open |
| INV-F08 | Inconsistent mock-payment environment guards | High | **CORRECTED + TESTED** (local) | 31 (dep 23, 44) | done |
| INV-F09 | Malformed organization ID error handling | Medium | CORRECTED (test) | 04 (narrow defect, AC not reopened) | done |
| INV-F10 | OTP verification defence-in-depth gaps | Low | **WITHDRAWN in part — verified controls** | 07 | hosted gate only |
| INV-F11 | Trusted-worker deployment security and proxy-dependent rate limiting | High | CONFIRMED (source) | 06, 04, 07 | GATING (hosted) |
| INV-F12 | Missing realistic regression tests | High | CONFIRMED (source) | cross-cutting; per-ticket below | BLOCKING |

Implementation status (2026-12-04, sessions 2–5). Twenty-five findings are corrected
locally with regressions (INV-F01, F02, F02a, F03, F05, F06, F07, F08, F09, F13,
F14, F15, F16, F17, F18, F19, F20, F21, F22, F23, F24, F25, F26, F27, F28). **None is fully closed**: provider sandbox
and hosted evidence remain outstanding for F01/F02/F03/F05/F07/F13–F21, and
INV-F04 is open for the Xero sandbox proof. See
`docs/database/ticket-30/cross-provider-matrix-20261204.md` for the consolidated
hosted checklist.

Implementation status (2026-12-04, second session). Corrected with regressions:
**INV-F01, INV-F02, INV-F02a, INV-F03, INV-F05, INV-F06, INV-F07, INV-F08,
INV-F09**. Still open: **INV-F04** (Xero adapter, Ticket 26), **INV-F10** (partly
withdrawn, see below), **INV-F11** (hosted operational gate), **INV-F12** (its
per-ticket regression requirements are now largely satisfied by the suites listed
in each section). Each entry below carries its own status line.

---

## INV-F01 — Approved-bill write-back conflicts with caller-mode database restrictions

- **Severity:** Critical.
- **Verification status:** CONFIRMED (source). The public API process runs caller
  mode, where `_DatabaseProxy.table()` wraps every table except
  `_CALLER_DIRECT_WRITE_TABLES = {"onboarding_drafts"}` in `_CallerTableGuard`,
  which raises `CallerWriteDenied` for `insert/update/delete/upsert`
  (`backend/app/core/supabase.py:174-215`). Bill write-back performs exactly those
  writes on `documents`:
  - `backend/app/workers/bill_sync_worker.py:52-66` — compare-and-set claim
    (`ap_status` → `syncing_to_erp`).
  - `backend/app/workers/bill_sync_worker.py:105-120`, `170-180` — completion and
    failure restore.
  - `backend/app/services/ap/bill_sync_service.py:60-71` — `erp_bill_id`/
    `erp_sync_*` persistence.
  Two call paths run this work **inside** the caller-mode API process:
  `backend/app/routers/ap_workflow.py:697-728` (`db = get_supabase()` → caller
  proxy) and `backend/app/services/ap/approval_bridge.py:389`
  (`BillSyncWorker()` with no `db`, so it resolves the same caller proxy). On the
  approval path the claim write raises before any provider call, so an approved
  invoice can never reach `payment_ready`, and the raise is swallowed into a
  logged error.
- **Ticket ownership / dependencies:** Ticket **25** owns the write-back
  foundation. Depends on Ticket **04** (caller-mode/RPC contract) and **24**
  (connection lifecycle). Ticket 04 acceptance is **not** reopened: this is an
  unimplemented Ticket 25 requirement, not a Ticket 04 regression.
- **Source references:** `backend/app/core/supabase.py`,
  `backend/app/workers/bill_sync_worker.py`,
  `backend/app/services/ap/bill_sync_service.py`,
  `backend/app/routers/ap_workflow.py`,
  `backend/app/services/ap/approval_bridge.py`.
- **Required correction:** state transitions and sync-attempt persistence must run
  through an audited, org-scoped RPC (or an authenticated internal worker dispatch
  that is explicitly *not* caller mode), never through a direct caller-mode table
  write. Provider network I/O must stay outside the DB transaction; the RPC
  boundary must fence the claim so two workers cannot both enter. Ticket 25 must
  record which of the two sanctioned mechanisms is used; choosing a new service
  credential or widening `_CALLER_DIRECT_WRITE_TABLES` is **prohibited** (it would
  weaken Ticket 04's caller-mode restriction).
- **Mandatory regression tests:** (a) approval → `payment_ready` end-to-end with a
  fake provider transport under caller-mode request scope, asserting no
  `CallerWriteDenied`; (b) the same path asserting exactly one audited RPC/worker
  dispatch and one `documents` transition; (c) a caller-mode test asserting the
  guard still denies a direct `documents` update from a router; (d) concurrent
  claim contention yields exactly one provider POST.
- **Release-blocking:** BLOCKING for Tickets 25–27 and 33.
- **Status (2026-12-04):** CORRECTED. `backend/migrations/20261205_ticket25_erp_sync_intent.sql` adds `erp_sync_attempts`, `documents.erp_sync_key` and four audited RPCs; `backend/app/services/ap/erp_sync_service.py` is the only writer of the lifecycle and `backend/app/workers/bill_sync_worker.py` performs no direct table write. Enqueue is permission-checked (`finance:manage`); claim, settle and recovery are service-role only. Tests: `tests/test_ticket25_erp_sync_postgres.py` (including 'worker RPCs are not executable by a caller') and `tests/test_ticket5_timestamp_serialization.py` (the service performs no document write).

## INV-F02 — Duplicate external bills from non-idempotent retries and failed local persistence

- **Severity:** Critical.
- **Verification status:** CONFIRMED (source).
  - No deterministic `erp_sync_key` column, unique constraint or `requestid`
    exists anywhere in `backend/` (`grep -rn erp_sync_key` → no matches), so the
    Ticket 25 bullet "deterministic `erp_sync_key` and unique constraint" is
    unimplemented.
  - `QuickBooksClient.base_url`/`create_bill` issue `POST /bill` with no
    `requestid` query parameter (`backend/app/integrations/quickbooks/client.py`,
    `backend/app/services/ap/bill_sync_service.py:47-59`).
  - There is no pre-flight duplicate lookup before create: the only branch is
    `erp_bill_id` present → update, absent → create
    (`backend/app/services/ap/bill_sync_service.py:48-52`).
  - Ordering is create-then-persist. If the provider POST succeeds and the local
    update then fails (network, PostgREST error, or `CallerWriteDenied` per
    INV-F01), the `except` branch re-reads `documents`, finds no `erp_bill_id`
    (nothing was written), restores `approved`, and the retry posts a **second**
    bill (`backend/app/workers/bill_sync_worker.py:105-160`).
- **Official-provider verification (required by this assessment):** Intuit
  documents `requestid` as an **optional query parameter** on mutation endpoints
  (`POST .../bill?requestid=<uuid>`), deduplicated per company file, with verbatim
  response replay for a repeat id; absent a request id a duplicate transaction is
  created. Sources: Intuit developer blog "QuickBooks Online API Best Practices"
  (<https://blogs.intuit.com/2018/09/10/quickbooks-online-api-best-practices/>) and
  Intuit help "What is RequestId and its usage". Consequence for Ticket 25/27:
  `requestid` is a *supplement*, bounded in time and scoped per realm — it does not
  replace the durable local `erp_sync_key` + unique constraint + pre-flight
  reconciliation contract.
- **Ticket ownership / dependencies:** Ticket **25** (idempotency, pre-flight
  adoption, persistence ordering); Ticket **39** (retry orchestration must not
  duplicate the key); Ticket **27** (QuickBooks `requestid` mapping).
- **Source references:** `backend/app/services/ap/bill_sync_service.py`,
  `backend/app/workers/bill_sync_worker.py`,
  `backend/app/integrations/quickbooks/client.py`.
- **Required correction:** add `erp_sync_key` (deterministic from
  org + document + provider + approved-version) with a unique constraint; persist
  the attempt/key *before* the first provider POST; send a stable per-attempt
  `requestid`; on any post-POST exception run a pre-flight reconciliation lookup
  (adopt exactly one match, create on zero, stop on more than one or on mismatch)
  instead of blind retry. Persistence failure must leave the attempt in a
  reconcilable state, never `approved`-as-if-never-attempted.
- **Mandatory regression tests:** (a) provider POST succeeds + local persist
  raises → retry performs lookup and creates no second bill; (b) timeout after
  create → reconciliation adopts the existing bill; (c) two concurrent workers →
  one POST; (d) zero/many/mismatched lookup matches → create/ambiguous-stop;
  (e) `requestid` is stable across retries of the same attempt and differs across
  attempts.
- **Release-blocking:** BLOCKING for Tickets 25–27, 30, 39 and 33.
- **Status (2026-12-04):** CORRECTED. The intent row (with `sync_key` and `payload_digest`) is persisted before the first provider POST; `unique (org_id, document_id, provider, sync_key)` plus the partial live-claim index make a second identity impossible; the pre-flight `find_bills` lookup adopts exactly one match, creates on zero and stops on ambiguity; a post-POST exception reconciles before deciding. QuickBooks now sends a stable `requestid`. Tests: `test_ticket25_erp_sync_postgres.py` (idempotent enqueue, payload-conflict rejection, concurrent claim winner) and `test_ticket6_bill_sync_metrics.py` (adoption without a second POST, timeout reconciliation).

## INV-F03 — Unrecoverable synchronization claims, missing lease recovery and retry accounting

- **Severity:** High.
- **Verification status:** CONFIRMED (source).
  - The claim moves `documents.ap_status` to `syncing_to_erp`
    (`backend/app/workers/bill_sync_worker.py:52-66`). `RECOVERABLE_STATUSES` in
    `backend/app/services/ap/recovery_service.py:30-34` contains only
    `validating`, `matching`, `coding`, and `recovery_step()` returns `None` for
    `syncing_to_erp` (`:47-53`). The periodic sweep
    (`backend/app/scheduler/periodic_jobs.py:72`) therefore never revisits a
    crashed sync, and `run_pending` only selects `approved`
    (`bill_sync_worker.py:169-186`).
  - No lease/fencing column is read on recovery: `erp_sync_started_at` is written
    but never compared to a lease deadline anywhere.
  - No retry accounting: `erp_sync_attempts` is only ever set to `0`
    (`bill_sync_worker.py:100-108`, `:124-133`); nothing increments it, and there
    is no attempt row, correlation id or actor.
- **Ticket ownership / dependencies:** Ticket **39** owns shared retry/lease
  accounting; Ticket **25** owns the claim/fencing write path. Depends on
  INV-F01's RPC boundary.
- **Source references:** `backend/app/services/ap/recovery_service.py`,
  `backend/app/workers/bill_sync_worker.py`,
  `backend/app/scheduler/periodic_jobs.py`.
- **Required correction:** persist attempts with correlation id, system actor,
  timestamps, outcome and `next_attempt_at`; add a bounded lease plus a
  lease-expiry sweep that reconciles (pre-flight lookup) before any re-POST;
  make `syncing_to_erp` explicitly recoverable through that sweep only, so a
  stuck claim cannot block an invoice permanently. Retry eligibility and
  orchestration stay in Ticket 39 (no second state machine, no second history
  store).
- **Mandatory regression tests:** (a) claim-then-crash leaves a row that the
  lease sweep recovers exactly once; (b) an unexpired lease is not stolen by a
  second worker; (c) attempt count, correlation id, actor and outcome persist per
  attempt; (d) recovery never re-POSTs when reconciliation finds the bill.
- **Release-blocking:** BLOCKING for 25/39 and 33.
- **Status (2026-12-04):** CORRECTED. Claims carry `lease_token`/`lease_expires_at`; `ticket25_settle_erp_sync` is lease-fenced; `ticket25_recover_stale_erp_sync` returns expired leases to the retry queue and the `erp-sync-recovery` cron runs every minute; `attempt_no`, correlation id, actor, error code, `retryable` and `next_attempt_at` persist per attempt, and each terminal outcome writes an audit row. Ticket 39's public read API remains to be exposed. Tests: `test_ticket25_erp_sync_postgres.py` (concurrent claim, lease fencing, expired-lease recovery and reclaim) and `test_ticket6_bill_sync_metrics.py` (retryable transient failure).

## INV-F04 — Missing Xero write-back and ambiguous accounting-provider selection

- **Severity:** High.
- **Verification status:** CONFIRMED (source).
  - `get_accounting_provider()` implements only QuickBooks and raises
    `NotImplementedError("Chart of Accounts import for {provider} is not
    implemented…")` for Xero (`backend/app/services/ap/provider/accounting_provider.py:86-113`). `BillSyncService.push_to_quickbooks`
    is the only write-back implementation
    (`backend/app/services/ap/bill_sync_service.py:15-73`), so Ticket 25's
    "factory returns Xero, QuickBooks and Sage adapters" is unimplemented.
  - Selection is inferred from "exactly one active connection"
    (`accounting_provider.py:92-100`). There is no org-level explicit accounting
    provider selection, so an org holding one active Xero and one active QBO
    connection gets `AmbiguousAccountingProviderError` with no product-approved
    way to resolve it, and an org with QBO plus an inactive Xero connection gets
    silent QBO routing.
- **Ticket ownership / dependencies:** Ticket **26** (Xero vertical slice,
  write-back and one-bill proof), Ticket **24** (connection lifecycle and explicit
  organization selection), Ticket **25** (factory completes for both providers).
- **Source references:** `backend/app/services/ap/provider/accounting_provider.py`,
  `backend/app/services/ap/bill_sync_service.py`,
  `backend/app/integrations/xero/`.
- **Required correction:** implement `XeroAccountingProvider`
  (`create_bill`/`update_bill` to `ACCPAY`) behind the same
  `AccountingProvider` contract and consume the Ticket 39 orchestration; read the
  provider from an explicit, audited org selection rather than inferred
  connection count, keeping the typed
  `NoActiveAccountingProviderError`/`AmbiguousAccountingProviderError` fallbacks.
  Sage stays deferred (Ticket 1) and must not be implemented.
- **Mandatory regression tests:** (a) factory returns Xero and QBO adapters and
  raises the typed errors for missing/ambiguous selection; (b) explicit selection
  beats connection-count inference and is audited; (c) Xero create produces one
  `ACCPAY` with the correct `Xero-tenant-id` header (fake transport); (d) an
  ambiguous-selection org cannot reach any provider POST.
- **Release-blocking:** BLOCKING for Ticket 26 acceptance and 33.

## INV-F05 — Outbound financial payloads may not reconcile with approved invoice totals

- **Severity:** High.
- **Verification status:** CONFIRMED (source). `BillSyncService._build_payload`
  builds `Line[].Amount` from `document_line_items.amount` and posts
  `VendorRef`, `TxnDate`, `DueDate`, `CurrencyRef`, `DocNumber`
  (`backend/app/services/ap/bill_sync_service.py:75-147`). It never reads the
  document's approved total or tax fields, never compares the payload subtotal or
  grand total against the approved invoice, and omits any tax representation.
  Child rows are validated for tenant/document ownership only (`:79-93`), so a
  stale or partial coding is exported as-is. Rounding uses `float(...)`, so
  payload amounts can drift from stored decimal totals.
- **Ticket ownership / dependencies:** Ticket **25** (pre-POST verification
  bullet: approved coding, linked supplier, currency policy); Ticket **26** and
  **27** (provider-specific tax/line mapping); depends on Ticket **20** for
  approved coding and **23** for the approved amount.
- **Source references:** `backend/app/services/ap/bill_sync_service.py`,
  `backend/app/services/ap/provider/quickbooks_provider.py`.
- **Required correction:** before any POST, reconcile the constructed payload
  against the approved invoice: subtotal = sum(approved line amounts), grand
  total = subtotal (+ approved tax), every code amount equal to its document line
  amount, one-to-one line mapping (no missing/extra/stale lines), and provider
  tax mapping recorded explicitly or declared unsupported (blocking auto-post).
  Use exact decimal arithmetic, never float. Mismatch must fail closed with a
  typed, non-retryable reconciliation error and must not POST.
- **Mandatory regression tests:** (a) subtotal/total mismatch blocks the POST;
  (b) missing, extra or cross-document line blocks the POST; (c) rounding with
  3-decimal amounts matches to the cent; (d) unsupported tax mapping blocks and
  keeps the invoice approved and exportable; (e) a reconciled payload posts and
  its amount equals the approved total.
- **Release-blocking:** BLOCKING for 25–27 and 33.
- **Status (2026-12-04):** CORRECTED. `validate_financial_payload` in `erp_sync_service.py` reconciles line amounts, subtotal, tax and total in exact decimal cents before any POST and rejects binary floats; the payload digest is part of the sync identity. Tests: `tests/test_ticket25_payload_reconciliation.py`.

## INV-F02a — HTTP client blindly retried non-idempotent POST mutations

- **Severity:** Critical (duplicate external financial transactions).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `BaseAPIClient._request` retried *every* request on 5xx and on
  `httpx.TimeoutException`/`NetworkError` (`backend/app/integrations/base/client.py`).
  For `POST /bill` that means an uncertain create was automatically re-sent up to
  `max_retries`, which is exactly how a provider ends up holding two bills. This
  was the transport half of INV-F02 and was not visible at the worker level.
- **Ticket ownership / dependencies:** Ticket **02** (provider contracts),
  consumed by **25**, **26**, **27**.
- **Source references:** `backend/app/integrations/base/client.py`,
  `backend/app/integrations/quickbooks/client.py`,
  `backend/app/integrations/xero/`.
- **Required correction:** retry an uncertain outcome only when the request
  carries a provider idempotency token (`idempotent=True`). Otherwise raise so the
  durable-intent layer reconciles first.
- **Mandatory regression tests:** added —
  `tests/test_provider_contract.py::test_non_idempotent_create_is_never_blindly_retried`,
  plus the two idempotent retry cases that now pass `idempotent=True`.
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F13 — Approved-version binding used a non-existent timestamp column

- **Severity:** High (stale synchronization authorization).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `approved_version()` read `documents.approved_at`, a column that does
  not exist on the document model or schema. Every invoice therefore produced the
  identity `"<id>:unversioned"`, so a materially edited but still approved invoice
  kept the same synchronization identity and its old intent stayed "authorized".
- **Ticket ownership:** 25 (identity), 23 (material-change reapproval).
- **Required correction:** derive the identity from the outbound financial payload
  digest, so any change to lines, amounts, tax, currency, supplier or number
  produces a new identity and a stale intent can never be authorized.
- **Mandatory regression tests:** `test_ticket25_payload_reconciliation.py`
  (identity changes with the payload) and the PostgreSQL payload-conflict test.
- **Release-blocking:** was BLOCKING; corrected.

## INV-F14 — Uncertain provider outcome was treated as retryable

- **Severity:** Critical (duplicate external financial transactions).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** after a submit attempt failed and the reconciliation lookup returned
  nothing, the worker settled `failed`/`retryable=true` and re-raised. A provider
  idempotency window is bounded (QuickBooks `requestid` is per realm and
  time-limited), so a later retry could create a second bill once that window
  closed. The code treated "lookup found nothing" as proof the create failed.
- **Ticket ownership:** 25 (outcome semantics), 39 (retry policy), 27/26 (provider
  idempotency windows).
- **Required correction:** after a create has been submitted, an unreconciled
  failure is `ambiguous` and terminal — never retryable. Only failures that occur
  before any submit may be retried.
- **Mandatory regression tests:** `test_ticket6_bill_sync_metrics.py`
  (`test_uncertain_after_submit_with_no_lookup_result_is_ambiguous_not_retried`,
  `test_failure_before_any_submit_is_retryable`), `test_provider_contract.py`
  (adoption/ambiguity worker cases), `test_ticket25_erp_sync_postgres.py`
  (`test_ambiguous_outcome_is_terminal_and_never_reclaimed`).
- **Release-blocking:** was BLOCKING; corrected.

## INV-F15 — External bill adoption validated only the invoice number

- **Severity:** Critical (adopting the wrong financial record).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** the pre-flight lookup matched on `DocNumber` + vendor and the worker
  adopted the single result without reading it, so a bill with a different total,
  currency or supplier could be adopted as "this invoice's bill".
- **Ticket ownership:** 25, consumed by 26/27.
- **Required correction:** adopt only after a full identity check — total equal to
  the reconciled payload, currency equal, vendor equal — and fail closed with
  `payload_reconciliation_failed` when the identity cannot be proven.
- **Mandatory regression tests:** worker adoption cases in
  `test_ticket6_bill_sync_metrics.py`/`test_provider_contract.py` plus
  `_bill_matches` coverage.
- **Release-blocking:** was BLOCKING; corrected.

## INV-F16 — Settlement granted payment readiness without an authorization check

- **Severity:** Critical (premature payment readiness).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `ticket25_settle_erp_sync(..., p_payment_ready=true)` moved the
  invoice to `payment_ready` inside the settlement RPC, before the worker
  re-evaluated payment authorization. The evaluation ran afterwards and only
  logged its result, so a blocked invoice stayed payment ready.
- **Ticket ownership:** 25 (settlement), 23/31 (authorization boundary).
- **Required correction:** settlement never grants readiness; a separate audited
  RPC `ticket25_grant_payment_ready(attempt, authorized)` applies the transition
  only for a confirmed bill on an eligible invoice and only when the caller
  reports a satisfied authorization.
- **Mandatory regression tests:**
  `test_ticket25_erp_sync_postgres.py::test_payment_ready_requires_a_confirmed_bill_and_eligibility`,
  `::test_grant_rejects_an_attempt_without_a_confirmed_bill`.
- **Release-blocking:** was BLOCKING; corrected.

## INV-F17 — No retry budget on synchronization failures

- **Severity:** Medium (unbounded retry loop).
- **Verification status:** CONFIRMED (source); CORRECTED.
- **Defect:** `retryable` failures scheduled a next attempt indefinitely; nothing
  bounded the number of attempts per invoice version.
- **Ticket ownership:** 39.
- **Required correction:** `MAX_ATTEMPTS` (5) in `ErpSyncService._settle`; past the
  budget the failure is recorded non-retryable with an `_exhausted` code.
- **Mandatory regression tests:** covered by the settlement/backoff unit
  assertions; the terminal state is asserted in
  `test_ticket25_erp_sync_postgres.py` ambiguity/terminal cases.
- **Release-blocking:** no; corrected.

## INV-F18 — A dispatched create left no evidence after a crash or lease expiry

- **Severity:** Critical (a blind re-create after a crash could duplicate a bill).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** submission was only implied by the lease. If a worker died after the
  provider accepted the create but before settlement, recovery marked the lease
  expired with nothing recording that an external mutation had been dispatched, so
  the next attempt could not distinguish "never sent" from "sent, response lost".
- **Ticket ownership:** 39 (recovery), consumed by 25/26/27.
- **Required correction:** `erp_sync_attempts.submitted_at`, written by
  `ticket25_mark_submission(attempt, lease_token)` immediately before the POST and
  preserved across recovery. A claimed attempt with `submitted_at` set may never
  create: it must reconcile and, if the lookup proves nothing, settle `ambiguous`.
- **Mandatory regression tests:**
  `test_ticket25_erp_sync_postgres.py::test_submission_evidence_survives_lease_recovery`,
  `test_provider_contract.py` (submit-then-ambiguous ordering).
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F19 — The readiness grant trusted a caller-supplied boolean

- **Severity:** Critical (unauthorized payment readiness).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `ticket25_grant_payment_ready(attempt, authorized boolean)` accepted
  the worker's assertion. A buggy or compromised worker, or a decision that changed
  between evaluation and grant, could release an invoice that was not authorized.
- **Ticket ownership:** 25 (settlement), 23/31 (authorization).
- **Required correction:** the grant takes no caller assertion. It re-reads
  `payment_authorizations` for the invoice **inside its own transaction** and
  refuses unless the stored status is `authorized`. The boolean overload was
  dropped, so it cannot be called the old way.
- **Mandatory regression tests:**
  `test_ticket25_erp_sync_postgres.py::test_payment_ready_requires_a_stored_authorization`
  (absent, blocked and authorized decisions) and
  `::test_grant_rejects_an_attempt_without_a_confirmed_bill`.
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F20 — A settled synchronization could never regain payment readiness

- **Severity:** High (invoices stuck after a crash).
- **Verification status:** CONFIRMED (source); CORRECTED.
- **Defect:** after settlement the invoice holds `erp_bill_id` and stays `approved`.
  `run_pending` only selects invoices **without** a bill, so a crash between
  settlement and the readiness evaluation left the invoice permanently approved.
- **Ticket ownership:** 39 (recovery), 25 (settlement).
- **Required correction:** `BillSyncWorker.grant_pending_readiness()` plus the
  `erp-sync-readiness` cron (every 2 minutes) re-evaluate authorization and grant
  readiness for settled invoices; it never creates a bill.
- **Mandatory regression tests:** covered by the grant RPC tests and the sweep's
  guardrails; the sweep itself is exercised by the same authorization path.
- **Release-blocking:** was BLOCKING for operations; corrected.

## INV-F21 — A synchronization intent was not bound to its accounting connection

- **Severity:** Critical (a bill could attach to a different external ledger).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `erp_sync_attempts` stored the provider and the external
  organization name but not the connection. A disconnect, a replacement
  connection, or a re-pointed connection therefore left pending intents that would
  settle into whatever the provider factory resolved next.
- **Ticket ownership:** 24 (lifecycle), consumed by 25/26/27/30.
- **Required correction:** `connection_id` on the intent with a restrictive FK;
  the enqueue requires it and proves it belongs to the organization, matches the
  provider, is active, and points at the same external organization. Settlement
  refuses when the bound connection is no longer active, and an audited
  `ticket24_deactivate_connection` refuses while a claim is live.
- **Mandatory regression tests:** the eight Ticket 24 cases in
  `tests/test_ticket25_erp_sync_postgres.py` (binding, unnamed connection, foreign
  tenant, external-organization mismatch, inactive connection, live-claim
  disconnect, audited disconnect, settlement after disconnect).
- **Release-blocking:** was BLOCKING; corrected locally. Hosted proof still
  required.

## INV-F22 — The monthly document allowance was never enforced or consumed

- **Severity:** High (plan allowances could be exceeded without limit).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `UsageService.record_document_processed` had no call site, so the
  monthly counter never moved; the upload routes gated on
  `ctx.remaining_documents`, a value computed when the request context was built.
  Even with a counter, check-then-increment in two statements let concurrent
  uploads pass the same stale limit.
- **Ticket ownership:** 12 (billing/entitlements).
- **Required correction:** `usage_consume_document_allowance` checks and increments
  in one transaction under a lock on the organization and the monthly usage row;
  `usage_release_document_allowance` returns an unused reservation when the upload
  fails. Both single and batch upload routes reserve atomically.
- **Mandatory regression tests:** `tests/test_ticket12_document_allowance_postgres.py`
  (concurrent 8-way consumption against a limit of 3 accepts exactly 3; exhausted
  consumption does not increment; release is idempotent and never negative;
  service-role-only grants) and the route tests in
  `tests/test_storage_intake_security.py`.
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F23 — A concurrent duplicate email delivery failed instead of deduplicating

- **Severity:** High (5xx on provider retries; a race could double-upload an
  attachment).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `EmailIntakeService.ingest` read the intake event and then inserted
  it. Two deliveries of the same provider message raced past that read; the losing
  insert hit `uq_ap_email_intake_message` and surfaced as an error. A concurrent
  second worker also re-uploaded an attachment already marked `processing`.
- **Ticket ownership:** 16 (email intake).
- **Required correction:** the unique index is treated as the idempotency boundary
  — a failed insert re-reads the winning event (duplicate response when processed,
  or resumes it); an attachment already claimed by another delivery is deferred and
  the event is deliberately left unprocessed so a later retry finishes it.
- **Mandatory regression tests:** `tests/test_ap_email_intake.py`
  (`test_concurrent_duplicate_delivery_reuses_the_winning_event`,
  `test_attachment_claimed_by_another_delivery_is_not_uploaded_twice`).
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F24 — An incomplete or unreconciling invoice could be marked approved

- **Severity:** Critical (approval authorizes payment and accounting sync).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `APApprovalBridge.sync_after_decision` set `status='approved'` and
  `ap_status='approved'` whenever the approval workflow said approved. Nothing
  checked that the stored financial record had a supplier, currency, dates, invoice
  number, billable lines, or a reconciling subtotal/tax/total, so an incomplete or
  uncertain extraction could become an approved payable.
- **Ticket ownership:** 17 (extraction/validation), 18 (review), 23 (approvals).
- **Required correction:** `app/services/ap/financial_record.py` reuses the outbound
  ERP reconciliation rules (`validate_financial_payload`) as the approval gate; the
  approval endpoint refuses the decision with 422 before it is recorded, and the
  bridge re-asserts the same gate as a fail-closed second barrier.
- **Mandatory regression tests:** `tests/test_ticket17_approval_financial_gate.py`
  (12 tests: complete record accepted; each missing field refused; no lines
  refused; unreconciling totals refused; lines not summing to the subtotal refused;
  foreign tenant refused; non-decimal amounts refused).
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F25 — Usage month was a string, so every usage read and write failed

- **Severity:** High (document allowances unreadable and unrecordable at runtime).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `UsageService.current_month()` returned `"YYYY-MM"`, while every
  consumer — `get_current_usage`, `update_usage_metrics`,
  `consume_document_allowance`, `release_document_allowance`,
  `complete_onboarding_workspace` and `create_workspace_with_audit` — calls
  `month.isoformat()` on a `date`. The first usage read in any request path raised
  `AttributeError`. Session 6's allowance tests only exercised the SQL function and
  a route-level double, so this stayed hidden.
- **Ticket ownership:** 12 (billing/entitlements), 10 (workspace bootstrap month).
- **Required correction:** `current_month()` returns the first day of the current
  UTC month as a `date`; the API-facing summary formats it with `isoformat()`.
- **Mandatory regression tests:** `tests/test_ticket12_document_allowance_postgres.py`
  (per-month scoping, release of a missing month row) plus the existing usage and
  onboarding suites.
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F26 — Document allowance was bypassed by email intake and AP reference uploads

- **Severity:** High (two ingestion paths spent no allowance).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** Only the interactive single and batch document routes reserved
  allowance. `EmailIntakeService.ingest` and `POST /ap/reference-documents/upload`
  called `document_upload_service.upload` directly, so forwarded email attachments
  and PO/receipt uploads were unlimited. A crashed email worker could also strand an
  attachment in `processing` for ever, because a claim had no reclaim window.
- **Ticket ownership:** 12, 16.
- **Required correction:** the email intake service takes an optional usage
  collaborator and reserves/releases per attachment; the AP reference route does the
  same and releases on duplicate reuse, quarantine and error; a claim older than
  `ATTACHMENT_CLAIM_TIMEOUT` (15 minutes) is reclaimed instead of deferred.
- **Mandatory regression tests:** `tests/test_ap_email_intake.py`
  (failed upload releases the allowance; a stale claim is reclaimed; a fresh claim is
  still deferred) and `tests/test_storage_intake_security.py`.
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F27 — Approval evidence was not bound to the financial version submitted

- **Severity:** Critical (a changed invoice could be approved, or an approved
  invoice could be synchronized with different amounts).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `documents` stored `approved_at` but no digest of the amounts that
  were approved. The synchronization payload digest is a sync *identity*, computed
  at submission time, so an invoice edited after approval would submit the new
  amounts under the old approval.
- **Ticket ownership:** 23 (approvals), 18 (review), 25/30 (synchronization).
- **Required correction:** additive migration
  `20261207_ticket23_approval_financial_version.sql` adds
  `documents.approved_financial_version`; `financial_version()` derives a digest of
  the material fields (supplier, currency, number, dates, subtotal, tax, discount,
  total and every line amount). The approval bridge writes the version it validated,
  refuses when the version changed between validation and the authoritative write,
  and `BillSyncWorker` refuses to submit when the stored version no longer matches.
- **Mandatory regression tests:** `tests/test_ticket17_approval_financial_gate.py`
  (version stability, every material field changes the digest, line change changes
  the digest) and `tests/test_ticket6_bill_sync_metrics.py`
  (changed amounts are never submitted; a matching version still synchronizes).
- **Release-blocking:** was BLOCKING; corrected locally.

## INV-F28 — Matching invented D1/D2 tolerance percentages

- **Severity:** High (an unconfigured organization auto-accepted up to 5% quantity,
  2% price and 50 absolute variance).
- **Verification status:** CONFIRMED (source); CORRECTED with regressions.
- **Defect:** `MatchingService._get_tolerance` fell back to
  `DEFAULT_QTY_TOL = 5`, `DEFAULT_PRICE_TOL = 2`, `DEFAULT_AMOUNT_TOL = 50` whenever
  no `matching_tolerances` row existed, which is invented product policy.
- **Ticket ownership:** 22.
- **Required correction:** an unconfigured organization gets exact matching only
  (zero tolerance, `configured: false`, `match_mode: "review"`), so any real variance
  becomes a reviewable exception. Configured rows are used verbatim.
- **Mandatory regression tests:** `tests/test_ticket22_matching_tolerances.py`.
- **Release-blocking:** was BLOCKING; corrected locally. The tolerance policy itself
  (D1/D2) stays an open product decision.

## INV-F06 — Literal `"now()"` timestamp serialization defect

- **Severity:** High (silent data corruption or 22007 cast failure on write).
- **Verification status:** CONFIRMED (source); CORRECTED with regression tests in
  this session (see Correction log).
- **Defect:** Python string literals `"now()"` were passed as *values* into
  PostgREST column updates. PostgREST serializes them as the string `now()`, which
  Postgres cannot cast to `timestamptz` (`invalid input syntax for type timestamp
  with time zone: "now()"`, SQLSTATE 22007) — or, on a permissive column, stores
  a bogus value. Affected sites:
  - `backend/app/workers/bill_sync_worker.py:60` — `erp_sync_started_at`
  - `backend/app/services/ap/bill_sync_service.py:65,67` — `erp_synced_at`,
    `payment_ready_at`
  - `backend/app/repositories/document/document_repository.py:765` —
    `archived_at`
  - `backend/app/services/ap/email_intake_service.py:275,284` — `processed_at`
    (both the failure and success branches)
- **Ticket ownership / dependencies:** Ticket **15** (intake/archive path),
  Ticket **16** (email intake), Ticket **25** (sync timestamps), Ticket **32**
  (dashboard/archive cleanup). Independent of provider work — corrected now.
- **Required correction:** use a real ISO-8601 UTC timestamp from a single
  clock seam (`datetime.now(UTC).isoformat()`), never a SQL-function literal in a
  value position. If a database-side clock is genuinely required, it must be an
  RPC/`default` expression, not a payload string.
- **Mandatory regression tests:** added —
  `backend/tests/test_ticket5_timestamp_serialization.py` asserts no
  `"now()"`-style literal reaches a write payload for bill sync claim/success,
  archive, and email-intake success/failure branches, and that the persisted
  timestamp parses as timezone-aware ISO-8601.
- **Release-blocking:** BLOCKING until corrected (done locally).

## INV-F07 — QuickBooks sandbox/production environment configuration

- **Severity:** Medium (blocks sandbox proof; misconfiguration risk in production).
- **Verification status:** CONFIRMED (source).
  `QuickBooksClient.base_url` is hardcoded to
  `https://quickbooks.api.intuit.com/v3/company/{realm_id}`
  (`backend/app/integrations/quickbooks/client.py:41-47`); there is no
  `QUICKBOOKS_ENVIRONMENT`/`sandbox` switch, no sandbox host, and no configuration
  guard that refuses a sandbox realm in production or a production realm in a
  sandbox run. Ticket 27 requires a recorded sandbox proof, which this
  configuration cannot express.
- **Ticket ownership / dependencies:** Ticket **27** (QuickBooks vertical slice),
  Ticket **24** (connection lifecycle/environment), Ticket **02** (provider
  evidence template).
- **Source references:** `backend/app/integrations/quickbooks/client.py`,
  `backend/app/core/config.py`.
- **Required correction:** add an explicit environment setting
  (`quickbooks_environment ∈ {sandbox, production}`) resolved from the connection
  record and configuration, mapping to the documented sandbox vs production host,
  validated at startup, recorded in the connection and echoed in the provider
  evidence. Never infer the environment from a realm id. Production must fail
  closed if the setting is unset or a sandbox realm is presented in production.
- **Mandatory regression tests:** (a) sandbox setting targets the sandbox host;
  (b) production setting targets the production host; (c) unset/invalid setting
  raises a typed configuration error before any HTTP call; (d) evidence record
  captures the resolved environment.
- **Release-blocking:** BLOCKING for Ticket 27 acceptance (sandbox proof gate) and 33.
- **Status (2026-12-04):** CORRECTED. `QuickBooksClient` now resolves `QUICKBOOKS_ENVIRONMENT` (present in settings but previously unused) to the documented sandbox or production host and raises a typed configuration error for any other value. Tests: `tests/test_ticket25_payload_reconciliation.py`. A hosted sandbox proof is still required for Ticket 27.

## INV-F08 — Inconsistent mock-payment environment guards

- **Severity:** High (money-release guard).
- **Verification status:** CONFIRMED (source). Two guards exist and disagree:
  - Fail-closed allowlist —
    `backend/app/services/payment/payment_instruction_service.py:230`:
    `if self.provider.name == "mock" and settings.environment.strip().lower() not in {"development","dev","test","testing"}: raise ValueError(...)`.
  - Fail-open debug flag —
    `backend/app/workers/scheduled_payment_worker.py:41`:
    `if self.instructions.provider.name == "mock" and not settings.debug:` →
    transitions straight to `PROCESSING` (releases funds) whenever `DEBUG` is
    truthy, regardless of `environment`. It also sits *before* the
    authorization re-check at `:46-53`, so the release-time compliance gate is
    skipped on that path.
- **Ticket ownership / dependencies:** Ticket **31** (payment instruction
  export/customer-reported status boundary), Ticket **23** (authorization), Ticket
  **44** conditional (persistent batch lifecycle) — no scope decision taken here.
- **Source references:** `backend/app/services/payment/payment_instruction_service.py`,
  `backend/app/workers/scheduled_payment_worker.py`,
  `backend/app/services/payment/provider/mock_provider.py`.
- **Required correction:** one shared, fail-closed predicate
  (`mock_payments_allowed()` → environment allowlist only, never `debug`) used by
  the service, the scheduled worker and any future executor; the worker must run
  the authorization evaluation *before* any provider or mock branch, and a mock
  provider outside the allowlist must block the instruction (never advance it).
- **Mandatory regression tests:** (a) `DEBUG=True` in a production/staging
  environment blocks and never reaches `PROCESSING`; (b) allowlisted environment
  still blocks at release-time when authorization denies; (c) both code paths call
  the same predicate (single source of truth); (d) the blocked instruction keeps a
  safe reason and an audit event.
- **Release-blocking:** BLOCKING for 31 and 33.
- **Status (2026-12-04):** CORRECTED. One fail-closed `mock_payments_allowed()` predicate is shared by `payment_instruction_service.py` and `scheduled_payment_worker.py`; `DEBUG` is no longer consulted and the release-time authorization check now runs before any provider branch. Tests: `tests/test_ticket31_mock_payment_guard.py` plus the updated Ticket 4 worker-matrix case.

## INV-F09 — Malformed organization ID error handling

- **Severity:** Medium (error contract; no tenant crossing observed).
- **Verification status:** CONFIRMED (source); CORRECTED with regression tests in
  this session (see Correction log).
- **Defect:** `OrganizationService.build_context` calls `UUID(org_id)` on the
  `X-Org-Id` header with no validation
  (`backend/app/services/organization_service.py:344`). A malformed value raises
  `ValueError`, which surfaces as an unhandled 500 on every OCM-protected route
  instead of a 4xx. The same shape is reachable from
  `backend/app/core/ocm.py:41-52`.
- **Ticket ownership / dependencies:** Ticket **04** owns the organization
  context dependency. This is recorded as a **narrow defect**, and Ticket 04
  acceptance AC1–AC8 is **not** reopened: no acceptance criterion is violated and
  no isolation/audit behaviour changes. The corrected behaviour returns the same
  deny-shaped 4xx for malformed, absent and foreign ids.
- **Source references:** `backend/app/services/organization_service.py`,
  `backend/app/core/ocm.py`.
- **Required correction:** parse the header as a UUID and raise
  `HTTPException(400, "X-Org-Id must be a valid organization identifier.")` before
  any tenant read, keeping membership authorization unchanged. Error text must not
  echo the raw value.
- **Mandatory regression tests:** added —
  `backend/tests/test_org_context_error_contract.py` covers malformed, empty,
  whitespace, non-UUID, and valid-but-foreign ids, asserting 400/403 (never 500),
  no tenant read, and no raw header echo.
- **Release-blocking:** NON-BLOCKING (corrected locally).

## INV-F10 — OTP verification defence-in-depth gaps

- **Severity:** Medium.
- **Verification status:** CONFIRMED (source).
  Positive controls already present: HMAC-SHA256 with pepper and
  `hmac.compare_digest` (`backend/app/services/auth/verification_service.py:62-69`),
  single-use `confirming` lease with CAS transitions (`:112-158`), attempt
  accounting and lock (`:140-150`), `6`-digit ASCII validation (`:112-113`), and
  generic resend messaging (`backend/app/routers/auth_v2.py:591-611`).
  Gaps found:
  1. `verify_otp` returns `{"verified": true}` for the `already_verified`
     outcome (`backend/app/routers/auth_v2.py:562-590`), so an unauthenticated
     caller holding any email can learn whether it is verified and can "succeed"
     without possessing a code.
  2. `status` → HTTP mapping is not exhaustive: `already_verified`, `expired`
     and `locked` all collapse into one 400 `OTP_INVALID` shape, which is safe
     against enumeration but also hides `locked` state from legitimate support.
  3. Verification has no binding to the requesting session/device: the challenge
     is looked up by email, so a code is a bearer secret with no origin binding.
  4. The two OTP limiters are keyed on a gateway-supplied header or client IP
     (`backend/app/core/trusted_worker.py:27-29`,
     `backend/app/core/limiter.py:8-16`), i.e. proxy-dependent (see INV-F11).
  5. Per-email issuance has no global budget: `resend` is throttled per client
     key, so N distinct clients can drive unbounded sends for one address.
- **Ticket ownership / dependencies:** Ticket **07** (registration/email OTP),
  dependencies **04** (privileged ingress) and **06** (observability/limiting).
  Hosted Auth/SMTP verification stays an external gate; nothing here authorizes
  changing the approved OTP product policy.
- **Source references:** `backend/app/routers/auth_v2.py`,
  `backend/app/services/auth/verification_service.py`,
  `backend/app/core/trusted_worker.py`.
- **Required correction:** treat `already_verified` as a neutral non-success
  response (no `verified: true` without a code in this request), keep one uniform
  client-visible error, bind the challenge to the issuing user/session when a
  session exists, and add a per-email send budget in addition to the per-client
  limiter. Any change to visible OTP product behaviour needs product-owner
  approval first; the neutral `already_verified` response is the only
  security-motivated adjustment proposed.
- **Mandatory regression tests:** (a) `already_verified` does not return
  `verified: true`; (b) malformed/expired/locked/invalid all share one shape; (c)
  attempts increment and lock atomically under concurrency; (d) resend budget
  holds across distinct client keys for one email; (e) no OTP value appears in
  logs or responses.
- **Release-blocking:** GATING (hosted) for Ticket 07 closure.
- **Status (2026-12-04):** PARTLY WITHDRAWN after verification. Original item 1 was wrong: `verify_otp` returns `{"verified": true}` only for the `verified` outcome; `already_verified` falls through to the same 400 `OTP_INVALID` shape as an unknown email, and `tests/test_email_otp.py::test_verify_http_failure_does_not_disclose_email_state[verified]` proves the responses are identical. Item 5 was also already satisfied: the `reserve_auth_email_otp` RPC enforces a per-email hourly budget alongside the cooldown (`test_ticket7_otp_postgres.py`). What remains is INV-F11's proxy-dependent limiter and a hosted Auth/SMTP run. Severity lowered to Low.

## INV-F11 — Trusted-worker deployment security and proxy-dependent rate limiting

- **Severity:** High (release-gate for privileged ingress).
- **Verification status:** CONFIRMED (source) for the code-level facts; the
  network-isolation property is **UNVERIFIED** and cannot be proven locally.
  - `TrustedWorkerGate` requires a single `X-…` worker header ≥ 32 bytes and
    `compare_digest`, and serves only `privileged_ingress` paths
    (`backend/app/core/trusted_worker.py:90-106`); the module docstring states
    network isolation **and** `TRUSTED_WORKER_KEY` are both required at
    deployment, but nothing in code asserts isolation, TLS, loopback binding or
    the absence of a public route to the worker app.
  - The worker app's lifespan refuses to start without
    `PROCESS_ROLE=worker` and a service key
    (`backend/app/trusted_worker.py:21-26`), which is necessary but not
    sufficient: a correct key on a publicly reachable port still exposes
    privileged routes to the internet.
  - Rate limiting is proxy-dependent: `rate_limit_key` uses
    `get_remote_address(request)` + `X-Org-Id`
    (`backend/app/core/limiter.py:8-16`) and OTP uses a gateway-set header
    (`backend/app/core/trusted_worker.py:27-29`). Both are only meaningful if
    Uvicorn/Starlette are configured with trusted-proxy forwarded-address
    resolution (`backend/app/main.py:67` is a comment, not an enforced setting),
    and the org component of the key is client-controlled for partitioning.
- **Ticket ownership / dependencies:** Ticket **06** (operational hardening +
  runbook), Ticket **04** (privileged ingress contract), Ticket **07** (OTP
  limiter). Hosted verification is an external gate.
- **Source references:** `backend/app/core/trusted_worker.py`,
  `backend/app/trusted_worker.py`, `backend/app/core/limiter.py`,
  `backend/app/main.py`.
- **Required correction:** document and enforce the deployment contract — worker
  bound to loopback/private network only, no public ingress, TLS terminated by
  the trusted gateway, `TRUSTED_WORKER_KEY` ≥ 32 random bytes with rotation, and
  `FORWARDED_ALLOW_IPS` restricted to the gateway; fail closed when a forwarded
  header is present from an untrusted peer. Add the provider/gateway to
  `docs/OPERATOR_RUNBOOKS.md` and a startup assertion for the missing settings.
- **Mandatory regression tests:** (a) loopback/API-process tests asserting the
  worker app 404s unlisted paths and 403s a wrong/short/duplicate key; (b) a
  forwarded-header test showing an untrusted peer cannot influence the rate-limit
  key; (c) a settings test that startup fails closed when proxy trust is
  unset in production.
- **Release-blocking:** GATING (hosted) for 06/33.

## INV-F12 — Missing realistic regression tests

- **Severity:** High (systemic risk; these gaps are why F01–F05 were not caught).
- **Verification status:** CONFIRMED (source): no test in `backend/tests/`
  exercises the caller-mode *API process* path of bill write-back, no test
  simulates post-POST local-persistence failure, no test covers lease/crash
  recovery of `syncing_to_erp`, no test compares payload totals to approved
  totals, and `backend/tests/test_ticket6_bill_sync_metrics.py` exercises metrics
  counting only.
- **Ticket ownership / dependencies:** per-ticket. Each finding above carries its
  own mandatory list; the shared requirements are:
  - **25:** caller-mode end-to-end approval → provider POST → `payment_ready`
    against a fake transport; persistence-failure and reconciliation paths;
    idempotency-key uniqueness under concurrency; totals reconciliation.
  - **39:** crash/lease recovery, attempt accounting, retry rejection for
    succeeded/ambiguous/non-retable outcomes, bounded sanitized timeline.
  - **27:** sandbox environment selection, `requestid` stability, ambiguity stop.
  - **26:** single `ACCPAY` proof with tenant header, timeout reconciliation.
  - **31:** mock-payment guard parity across service and worker.
  - **07:** OTP defence-in-depth set above.
  - **05:** scanner matrix (clean/infected/unavailable/malformed/timeout) against
    a real daemon, populated recovery, cross-tenant isolation.
- **Source references:** `backend/tests/` (inventory), this register.
- **Required correction:** each ticket's acceptance criteria must name the
  regression test that proves it, and no ticket may be marked complete on a test
  that stubs the seam the defect lives in (e.g. metrics counting standing in for
  write-back success).
- **Release-blocking:** BLOCKING for closure of every ticket listed.

---

## INV-F29 — The Xero bill payload multiplied the approved line amount by quantity

- **Severity:** Critical (an invoice line of quantity 3 and amount 100.00 posted a
  300.00 ACCPAY line, overstating the supplier liability in the customer ledger).
- **Verification status:** CONFIRMED (test) and CORRECTED (2026-12-05 audit session).
- **Defect:** `backend/app/services/ap/provider/xero_provider.py::build_bill` set
  `Quantity = money(item["quantity"])` and `UnitAmount = money(item["amount"])`,
  i.e. it sent the *whole line total* as the unit price. The official Xero Invoices
  contract computes `LineAmount = Quantity * UnitAmount` (ACCPAY supports no line
  discount), so any line with quantity ≠ 1 multiplied the approved total. The
  payload reconciliation did not catch it because it compared `UnitAmount` — not the
  provider's own `LineAmount` — against the approved line amounts.
- **Ticket ownership:** 26 (Xero adapter), 25 (payload reconciliation), 30 (matrix).
- **Why the 38-test cross-provider matrix missed it:** that matrix drives the worker
  through *provider doubles*; it never executes `XeroAccountingProvider.build_bill`,
  so no real payload is constructed. This is the evidence-quality gap INV-F12
  describes, now demonstrated on a live defect.
- **Correction:** the payload sends `Quantity = "1"` and `UnitAmount = <approved
  line amount>`, the only representation that keeps `Quantity * UnitAmount` equal to
  the approved cents under Xero's default two-decimal unit-amount rounding. Line
  quantity is therefore not transmitted to Xero; that fidelity gap is recorded, not
  silently rounded.
- **Mandatory regression tests:**
  `tests/test_ticket26_provider_payload_exactness.py`
  (`test_xero_line_amount_equals_quantity_times_unit_amount`,
  `test_xero_fractional_quantity_keeps_the_approved_line_total`).
- **Release-blocking:** was BLOCKING; corrected locally. Xero sandbox execution of a
  multi-quantity invoice remains a hosted acceptance step.

## INV-F30 — The QuickBooks bill payload used binary floats and failed closed

- **Severity:** High (every QuickBooks bill build raised before submission, so
  QuickBooks write-back was non-functional; a float that survived would have posted
  an inexact amount).
- **Verification status:** CONFIRMED (test) and CORRECTED (2026-12-05 audit session).
- **Defect:** `backend/app/services/ap/bill_sync_service.py::_build_payload` emitted
  `"Amount": float(item.get("amount") or 0)`. `validate_financial_payload`
  (`_money_to_cents`) deliberately refuses binary floats, so every real QuickBooks
  `build_payload` raised `ErpSyncPayloadError`; `BillSyncWorker` then reported
  `payload_reconciliation_failed` and never submitted. No test exercised
  `BillSyncService.build_payload` with a real amount.
- **Ticket ownership:** 27 (QuickBooks), 25 (reconciliation), 30 (matrix).
- **Correction:** amounts are built as exact `Decimal` (`_money`), reconciled as
  `Decimal`, and converted to a JSON-safe two-decimal value only at the HTTP
  boundary (`_json_safe`), whose `json.dumps` round-trip is exact for cents.
- **Mandatory regression tests:**
  `tests/test_ticket26_provider_payload_exactness.py`
  (`test_quickbooks_payload_amounts_are_exact_decimals_not_floats`,
  `test_quickbooks_wire_payload_is_json_serialisable_and_exact`).
- **Release-blocking:** was BLOCKING; corrected locally. QuickBooks sandbox
  execution remains a hosted acceptance step.

## INV-F31 — The approved financial version was not canonically deterministic

- **Severity:** Medium (false refusals: an unchanged approved invoice stops being
  synchronizable after any unrelated line-row rewrite; and equivalent invoices do
  not share an identity).
- **Verification status:** CONFIRMED (test) and CORRECTED (2026-12-05 audit session).
- **Defect:** `backend/app/services/ap/financial_record.py::financial_version`
  digested the line amounts as an **ordered list** produced by a query with no
  `order by`, and canonicalised each value with `str()` unless it was already a
  `Decimal`. PostgREST returns child rows in unspecified (heap) order, so a
  legitimate `UPDATE` to any line row could reorder the list and change the digest
  of an unchanged invoice; and `"100.00"`, `100`, `Decimal("100.00")` and `100.0`
  produced four different digests for one amount.
- **Ticket ownership:** 23 (approval version).
- **Correction:** money fields and line amounts are canonicalised through `Decimal`
  (`_canonical_money`, normalise never re-quantise) and the line amounts are
  digested as a sorted multiset. NaN/Infinity are kept literal rather than treated
  as an amount.
- **Migration consequence:** because the digest algorithm changed, any value stored
  in `documents.approved_financial_version` before this correction is stale. The
  20261207 migration is unapplied everywhere, so no production row is affected;
  the staging packet requires a post-migration check that no approved invoice
  carries a pre-correction digest.
- **Mandatory regression tests:**
  `tests/test_ticket23_financial_version_canonicalisation.py`.
- **Release-blocking:** NO (fail-closed direction), but required before the
  approval-version feature is accepted on staging.

## INV-F32 — A failed approval bridge left an approved workflow with an unapproved invoice

- **Severity:** High (split-brain financial state; the approver is told the
  approval succeeded while nothing was financially authorized).
- **Verification status:** CONFIRMED (source); **partly corrected (2026-12-05
  session 2)** — self-healing repair sweep, metric and truthful failure accounting;
  the atomic fix stays owner-gated.
- **Defect:** `backend/app/routers/approvals.py::decide_step` commits the workflow
  decision via `ApprovalEngine.process_decision`, then calls
  `APApprovalBridge.sync_after_decision(expected_financial_version=…)` inside a
  `try/except Exception: logging.exception(...)`. Any failure there — a financial
  version that changed between validation and the authoritative write, or an
  ordinary transient database error — leaves `approval_workflows.status='approved'`
  with `documents.ap_status` unchanged, and the route still returns HTTP 200.
  There is no compensation, retry sweep or alert for that state.
- **What remains safe:** nothing is synchronized or paid, because
  `ticket25_enqueue_erp_sync` requires `ap_status='approved'`. The defect is
  consistency, recoverability and truthful operator/approver feedback, not
  unauthorized release.
- **Ticket ownership:** 23 (approvals), 04 (approval transaction), 39 (recovery).
- **Why not corrected here:** the invariant-grade fix moves the financial-version
  check and the `documents` write into the same `security definer` RPC that records
  the decision (Ticket 4's accepted approval transaction). Rewriting it without the
  Ticket 4 owner would reopen an accepted acceptance boundary. Recorded for an
  explicit decision; the interim option is an audited compensating rollback plus a
  409 response.
- **Required evidence before closure:** a disposable-PG17 test where the line
  amounts change between the workflow write and the bridge, asserting that either
  both states commit or neither does.
- **Session-2 mitigation (implemented):** `BillSyncWorker.repair_approved_without_ap_state()`
  replays only the interrupted post-decision write for workflows the database already
  records as `approved`, attributed to the actor in `approval_history`, never
  dispatching a provider call; cron `approval-ap-state-repair` runs every 2 minutes in
  the worker role. `record_approval_bridge` exposes
  `completed|failed|repaired|needs_human`. Regression:
  `tests/test_ticket23_approval_repair.py` (8).
- **Still open:** the single-transaction fix (option (a) in
  `FINANCIAL_INVARIANTS.md` §4), which changes Ticket 4's accepted approval RPC.
- **Release-blocking:** the atomic fix is BLOCKING for launch; the split-brain state
  is now recoverable and observable in the meantime.

## INV-F33 — Any member could start or upgrade the organization's paid subscription

- **Severity:** High (an unauthorized member could commit the business to a paid
  Stripe plan; a financial action with no permission boundary).
- **Verification status:** CONFIRMED (test) and CORRECTED (2026-12-05 audit session).
- **Defect:** `backend/app/routers/billing_v2.py::checkout` required only
  authentication and org context, while `POST /billing/cancel` required
  `billing:manage` and the billing reads required `billing:view`. Stripe session
  creation itself (`stripe_service.checkout`) performs no role check either, and
  accepts caller-supplied `success_url`/`cancel_url`.
- **Ticket ownership:** 12.
- **Correction:** the route now declares
  `Depends(require_permission(MANAGE_BILLING))`.
- **Mandatory regression tests:** `tests/test_billing_checkout_permission.py`
  (403 without `billing:manage`; structural assertion that the dependency cannot
  disappear).
- **Residual (recorded, not fixed):** caller-supplied redirect URLs are still
  passed to Stripe; Stripe restricts them to configured domains, so the residual
  is an allow-list hardening item rather than an open redirect. The Stripe SDK
  call is synchronous inside an `async def` route (event-loop blocking), the same
  class of defect the database layer already fixed.
- **Release-blocking:** was BLOCKING; corrected locally. Stripe test-mode replay
  remains a hosted gate.

## INV-F34 — API documentation was exposed in every environment

- **Severity:** Low (information disclosure of the complete route and schema
  surface).
- **Verification status:** CONFIRMED (source), NOT corrected.
- **Defect:** `backend/app/main.py` constructs `FastAPI(docs_url="/docs",
  redoc_url="/redoc")` unconditionally, so `/docs`, `/redoc` and
  `/openapi.json` are public in production.
- **Ticket ownership:** 03/33 (deployment hardening).
- **Required correction:** gate the three URLs on `settings.environment`
  (`None` outside development). One-line change; not made in this session to keep
  the audit's source footprint minimal and because it touches deployment
  configuration rather than a financial invariant.
- **Release-blocking:** NO (harden before public launch).

## INV-F35 — Legacy approved invoices bypass the approval-version check entirely

- **Severity:** Medium (fail-open migration behaviour: an invoice approved before
  the version column existed was synchronized without any approval binding).
- **Verification status:** CONFIRMED (source); **CORRECTED (2026-12-05 session 2)**.
- **Defect:** `backend/app/workers/bill_sync_worker.py::run` reads
  `documents.approved_financial_version` and only performs the comparison
  `if authorized:`. A NULL value (every invoice approved before migration
  `20261207_ticket23_approval_financial_version.sql`, which adds the column
  nullable and **backfills nothing**) therefore skips the check completely instead
  of failing closed.
- **Why it is not Critical today:** post-approval edits are refused by the RPC
  state guards (`FINANCIAL_INVARIANTS.md` F3b), so the unversioned invoice can
  normally only submit the data it was approved with. The moment any new mutation
  path appears, the missing binding becomes exploitable.
- **Ticket ownership:** 23, 25.
- **Required correction (choose one, do not fabricate evidence):**
  (a) backfill `approved_financial_version` at migration time for invoices whose
  `ap_status='approved'` **with an explicit audit event stating that the version was
  derived at migration time**, or
  (b) treat a NULL version as not-eligible in the worker after a documented
  cut-over date. Option (a) invents less and keeps existing invoices syncable, but
  it must be recorded as a derived-at-backfill version, not as original evidence.
- **Session-2 implementation:** `BillSyncWorker.run` now refuses an invoice with no
  stored version *before any provider work* (`approval_version_missing`), and
  `backend/scripts/backfill_approved_financial_version.py` derives the version for
  historical approved invoices (dry-run default, `IS NULL` guard so it is idempotent
  and never overwrites, exit code 2 when a record no longer reconciles). The
  deployment order is migrate → backfill → enable. Regression:
  `tests/test_ticket23_approval_repair.py` (`test_worker_refuses_an_invoice_with_no_approved_financial_version`).
- **Release-blocking:** yes for staging acceptance until the backfill has run; the
  code no longer fails open.

---

## Correction log — narrow fixes applied in this session

| Finding | Change | Regression test |
|---|---|---|
| INV-F06 | Replaced literal `"now()"` write values with timezone-aware ISO-8601 timestamps from `datetime.now(UTC)` in `backend/app/workers/bill_sync_worker.py`, `backend/app/services/ap/bill_sync_service.py`, `backend/app/repositories/document/document_repository.py`, `backend/app/services/ap/email_intake_service.py` | `backend/tests/test_ticket5_timestamp_serialization.py` |
| INV-F09 | `OrganizationService.build_context` now rejects a malformed `X-Org-Id` with a 400 before any tenant read | `backend/tests/test_org_context_error_contract.py` |

Everything else in this register is recorded as ticket acceptance work for the
owning ticket. No architecture, RLS, caller-mode, MFA or authorization behaviour
was changed, and Ticket 4 acceptance was not reopened.

---

# Audit session 3 findings (2026-12-05)

Three confirmed defects were reproduced, corrected and pinned by regression tests;
one verification gap is recorded without a code change. Details and residuals:
`docs/database/ticket-23/financial-version-material-fields-20261205.md`,
`docs/database/ticket-24/token-refresh-concurrency-20261205.md`,
`docs/database/ticket-16/attachment-lease-ownership-20261205.md`,
`docs/database/ticket-03/fresh-install-probe-20261205.md`.

## INV-F36 — the approved version did not bind coding, tax, quantity, unit price or allocations

- **Severity:** High (financial-integrity evidence).
- **Verification status:** CONFIRMED (source + executable reproduction); **CORRECTED
  (2026-12-05 session 3)**.
- **Defect:** `financial_version` digested header identity, header money and line
  *amounts* only. GL account, tax code/rate, quantity, unit price and matching
  allocation were outside the approval identity, so an invoice whose coding or
  allocation changed still matched its stored `approved_financial_version`. The
  worker also built the provider payload from `invoice_codings` *after* the version
  check, leaving a TOCTOU window in which such a change would be posted under the
  earlier approval.
- **Ticket ownership:** 23, 25.
- **Correction:** the digest now includes the full line identity, header tax rate,
  `invoice_codings` rows and every known allocation relation;
  `assert_document_is_approvable` loads them; `BillSyncWorker.run` re-derives the
  version after the payload build and refuses to enqueue if it changed.
- **Regression:** `tests/test_ticket23_financial_version_material.py` (9).
- **Deployment caveat:** any value already stored under the old digest must be
  recomputed before the worker is enabled.
- **Release-blocking:** was yes (fail-open evidence); the code is corrected, but the
  backfill caveat and hosted verification remain.

## INV-F37 — expired OAuth tokens were never refreshed; concurrent refreshes could invalidate the connection

- **Severity:** High (availability of every accounting synchronization).
- **Verification status:** CONFIRMED; **CORRECTED (session 3)**.
- **Defect:** `TokenService.get_access_token` returned the stored token without
  checking `expires_at`. An expired token caused a provider 401;
  `BillSyncWorker._is_transient` treats `TokenExpiredError` as non-transient, so the
  durable intent was settled `failed/retryable=false`. Separately, the hourly sweep
  and the request path could both refresh a rotating refresh token and the loser
  could overwrite the winner's valid credential.
- **Ticket ownership:** 24 (connection lifecycle), 25/26/27 (consumers).
- **Correction:** proactive refresh inside a 120 s skew (callers pass their OAuth
  client), compare-and-swap write on the refresh token actually used, losing racer
  adopts the winner's credential; sweep uses the same CAS.
- **Regression:** `tests/test_token_service_concurrent_refresh.py` (6).
- **Residual:** connections with `expires_at` NULL are not proactively refreshed; a
  401 that still occurs remains a deterministic failure.
- **Release-blocking:** no (single refresh fixes the connection), but it would have
  caused recurring permanent sync failures in production.

## INV-F38 — email attachment claims had no owner; a superseded stale worker could upload and complete

- **Severity:** Medium (duplicate documents; lost final state).
- **Verification status:** CONFIRMED; **CORRECTED (session 3)**.
- **Defect:** stale reclaim rewrote `created_at`/`error_message` unconditionally on
  the idempotency key. Two reclaimers could both proceed, and the original slow
  worker could upload a duplicate and overwrite the reclaimer's row with
  `processed`/`document_id`.
- **Ticket ownership:** 16.
- **Correction:** `created_at` is a lease token; takeover is a compare-and-swap;
  the worker re-checks ownership before upload and completion is fenced by the
  token.
- **Regression:** 2 tests in `tests/test_ap_email_intake.py`.
- **Residual:** a worker already mid-upload can still create a duplicate document;
  final row ownership is guaranteed, exactly-once upload is not.
- **Release-blocking:** no.

## INV-F39 — the repository cannot provision a fresh database (verification gap)

- **Severity:** High for release process; not a code defect.
- **Verification status:** CONFIRMED by execution (2026-12-05 session 3).
- **Evidence:** applying all 84 migrations in lexical order to a disposable
  PostgreSQL 17 cluster with Supabase-compatible shims fails at the first file:
  `20260926_industry_standard_org_approval_controls.sql` →
  `relation "public.organizations" does not exist` (0 of 84 applied). No file in
  the repo creates the base schema; `backend/schema.sql` states it intentionally
  does not duplicate the legacy schema.
- **Consequence:** "fresh-install compatibility" and true "populated database
  compatibility" are unverifiable from this repository and have no automated test.
- **Required correction:** commit a schema-only snapshot, add a fresh-install +
  idempotent re-apply CI test, then re-issue `MIGRATION_VERIFICATION_REPORT.md`.
- **Release-blocking:** yes for a released installation path; not for code merge.

---

# Session 4 — residual architectural gaps (2026-12-05)

## INV-F32 — approval atomicity (now closed on the authoritative path)

- **Severity:** High.
- **Verification status:** CONFIRMED and **CORRECTED (session 4)** for the
  financial half; the repair sweep is retained only for historical recovery.
- **Defect:** `documents.approved_financial_version` was written by
  `APApprovalBridge.sync_after_decision` in a transaction separate from the
  workflow decision, and was skipped when the bridge failed. Material child rows
  (lines, codings, allocations) were not locked by the decision, so the record the
  approver validated and the record committed could differ.
- **Correction:** `20261208_ticket23_atomic_approval.sql` replaces
  `mutate_approval_workflow_with_audit`. A terminal approval now locks the document
  (`for update`) and its material child rows (`for share`), recomputes
  `ticket23_financial_digest` inside the transaction, refuses a supplied version
  that differs, and writes `ap_status` + `approved_financial_version` in one
  statement. Audit/history/step/workflow writes are unchanged in the same
  transaction. The bridge no longer writes a version at all.
- **Regression:** `tests/test_ticket23_atomic_approval_postgres.py` (12 real-PG
  tests incl. deterministic two-connection ordering) and
  `tests/test_ticket23_approval_bridge_version.py` (7).
- **Design/limits:** `docs/database/ticket-23/atomic-approval-transaction-boundary-20261205.md`.
- **Residual:** a child row **INSERT** committed after the digest statement but
  before commit is not locked out; it yields a stored version the synchronizer
  rejects (fail closed, reapproval required). Full prevention needs serializable
  isolation or advisory locks in every child-writing RPC (recorded, not claimed).
- **Release-blocking:** yes until applied (migration #7 must precede it).

## INV-F34 — API documentation exposed in production (closed locally)

- **Severity:** Low.
- **Verification status:** CONFIRMED; **CORRECTED (session 4)**.
- **Defect:** `FastAPI(docs_url="/docs", redoc_url="/redoc")` in every environment,
  so `/docs`, `/redoc` and `/openapi.json` were public in production.
- **Correction:** `app.main.create_app(environment)` disables all three in
  `production` (case/space insensitive) and keeps them in development/test/staging.
  This is attack-surface reduction, not an authorization control, and is not
  presented as one.
- **Regression:** `tests/test_ticket34_docs_exposure.py` (7 route-level tests).
- **Release-blocking:** no.

## INV-F36 — the enqueue did not bind the approved version (closed locally)

- **Severity:** High.
- **Verification status:** CONFIRMED; **CORRECTED (session 4)**.
- **Defect:** `BillSyncWorker` re-derived the financial version after building the
  payload, but that read and `ticket25_enqueue_erp_sync` are separate transactions
  and the enqueue only checked `ap_status='approved'`. A material edit committed in
  the interval was synchronized under an approval that never covered it, and a
  legacy approval with a NULL version was enqueued without any approval evidence.
- **Correction:** `20261209_ticket36_sync_binds_approved_version.sql` requires the
  document's stored version (NULL fails closed) and recomputes
  `ticket23_financial_digest` inside the enqueue transaction, refusing a record
  that changed. It replaces the connection-bound 9-arg signature and keeps exactly
  one reachable overload (a stray overload silently shadowed the checks once during
  this session — pinned by a test).
- **Regression:** `tests/test_ticket36_sync_version_binding_postgres.py` (5,
  including deterministic concurrent-edit ordering).
- **Residual:** an edit committed after the enqueue but before submission is not
  re-checked; post-approval capture is already refused by state guard, and the
  provider payload is reconciled against the stored amounts at submission.
- **Release-blocking:** yes until applied.

## INV-F40 — a multi-stage approval marked the document approved at an intermediate stage (corrected)

- **Severity:** High (false "approved" state visible to users and to payment paths).
- **Verification status:** CONFIRMED by reading the RPC; **CORRECTED (session 4)**.
- **Defect:** `mutate_approval_workflow_with_audit` applied the `sync_ap` document
  update on every approval step, so after step 1 of a two-stage sequential
  workflow the document was `ap_status='approved'` while the workflow was
  `in_review`. The router then skipped the AP side effect, leaving an approved
  document with no approved financial version (which the worker refuses, so no
  provider call occurred — the failure was a false state, not a bad bill).
- **Correction:** the document AP state is applied only when the workflow reaches
  `approved`.
- **Regression:** `test_intermediate_stage_does_not_approve_the_document`.

## INV-F41 — a rejection never updated the document (corrected)

- **Severity:** Medium.
- **Verification status:** CONFIRMED by reading; **CORRECTED (session 4)**.
- **Defect:** the rejection branch read `doc.ap_status` and updated
  `documents ... where id=doc.id` without ever loading `doc`; `doc.id` was NULL, so
  the update matched no row and the document stayed `awaiting_approval` after a
  rejection.
- **Correction:** the rejection branch locks and loads the document.
- **Regression:** `test_rejection_updates_the_document`.

## INV-F42 — the repair sweep could manufacture approval evidence (corrected)

- **Severity:** High for audit integrity.
- **Verification status:** CONFIRMED; **CORRECTED (session 4)**.
- **Defect:** `sync_after_decision` recomputed a digest from current data and
  stored it as `approved_financial_version`, including for legacy approvals that
  had none. A digest derived today is not evidence that today's record was
  approved.
- **Correction:** the sweep completes an interrupted AP state only when a stored
  version already equals the current record. A document with no stored version is
  reported `needs_human` (`ReauthorizationRequired`) and is never annotated. The
  version is never rewritten.
- **Regression:** `test_bridge_never_invents_a_version_for_a_legacy_approval`,
  `test_bridge_completes_an_interrupted_write_without_rewriting_the_version`,
  `test_ticket23_approval_repair.py`.

## INV-F43 — a concurrent refresh could fail with `invalid_grant` although a valid rotated token existed (corrected)

- **Severity:** Medium.
- **Verification status:** CONFIRMED by contract analysis; **CORRECTED (session 4)**.
- **Defect:** when the provider revoked the token family after a rotation by
  another worker, the second refresher's failure propagated even though the winner
  had already persisted a valid access token.
- **Correction:** on a provider refresh error, re-read the connection; if the
  stored refresh token differs from the one presented, adopt the stored access
  token; otherwise re-raise (a genuinely revoked grant still fails closed).
- **Regression:** 3 tests added to `test_token_service_concurrent_refresh.py`.
- **Residual (documented, not fixed):** `expires_at IS NULL` is still never
  proactively refreshed and there is no refresh-on-401 retry; a provider that
  invalidates an unexpired access token causes a deterministic sync failure. A
  crash after the provider rotates but before persistence loses the grant — this is
  unavoidable external-side-effect uncertainty, not an application bug.

## INV-F44 — allowance reservations had no durable identity (corrected locally)

- **Severity:** Medium (quota under/over-counting).
- **Verification status:** CORRECTED in session 4; verified on disposable PostgreSQL.
- **Defect:** `consume_document_allowance` / `release_document_allowance` were called
  by the ingestion path but the reservation had no durable per-operation identity. A
  process that died after reserving and before creating the document leaked the
  reservation; a retry after a crash could reserve, meet duplicate detection and
  release a reservation it did not own, refunding another operation's slot.
- **Correction:** `migrations/20261211_ticket12_allowance_reservation_identity.sql`
  adds `document_allowance_reservations` (unique `(org_id, identity)`,
  `status ∈ {reserved, consumed, released}`) and three RPCs:
  `ticket12_reserve_document_allowance` (consumes the existing counter once per
  identity, reuses a live reservation, re-consumes only after a release),
  `ticket12_settle_document_allowance` (binds the document, idempotent) and
  `ticket12_release_document_allowance` (refunds at most once, and never a settled
  reservation). Counter accounting stays in `organization_usage`.
- **Wiring:** `UsageService.reserve|settle|release_document_allowance_for(...)` →
  `UsageRepository`; the inbound-email path reserves with identity
  `email:{idempotency_key}` before upload, settles after document creation and
  releases on failure or duplicate adoption. Exhaustion aborts the whole statement,
  so a rejected reservation leaves no ledger row.
- **Regression:** `tests/test_ticket12_allowance_reservation_postgres.py` (7 tests,
  real PostgreSQL: reuse, double release, settled-reservation refund refusal,
  idempotent settle, retry-after-release, exhaustion, concurrent same-identity
  reservations) plus 4 email-intake unit tests.
- **Residual (open):** the interactive single/batch upload and AP-reference upload
  call sites still use the counter-only API, so a crash between reservation and
  document creation still leaks one slot there. There is no reconciliation sweep for
  rows left `reserved` by a crash after the document was created. Both are recorded
  as follow-ups in `AUDIT_PROGRESS.md`.

## INV-F38 — attachment claims now carry an explicit identifier (corrected locally)

- **Verification status:** CORRECTED in session 4; verified with fake-DB race doubles.
- **Defect:** the claim on an `ap_email_intake_attachments` row was identified by
  rewriting `created_at`, so ownership metadata and claim age were the same mutable
  column: two claims taken in the same instant were indistinguishable, and the
  staleness window could not change without also rewriting the ownership token. A
  superseded worker that resumed after another delivery completed the attachment hit
  duplicate detection and either failed the message or released a reservation it no
  longer owned.
- **Correction:** `migrations/20261210_ticket38_email_attachment_claim_id.sql` adds a
  nullable `claim_id text` (additive; legacy rows stay valid) plus a partial index.
  `EmailIntakeService` now writes a fresh `claim_id` per claim, takes over a stale
  claim by compare-and-swap on the prior `claim_id` (falling back to `created_at`
  only for pre-migration rows), and fences completion on `claim_id`. `created_at`
  records when the claim was taken and is used only for staleness. When upload raises
  `DuplicateDocumentError` **and the attachment row was completed by another
  delivery**, the existing document is adopted and the losing reservation released;
  an unrelated pre-existing file with the same bytes still surfaces to the caller.
- **Regression:** `tests/test_ap_email_intake.py` (18 tests, including a
  same-timestamp ownership test, a pre-upload supersession test, a mid-upload
  supersession test and duplicate adoption) and
  `tests/test_ticket38_email_claim_migration_postgres.py` (additive, re-runnable).
- **Residual (open):** adoption relies on `document_id` already being on the row; a
  worker that creates a document and dies before completion still leaves the row
  `processing` until the reclaim window. The upload path itself has no
  database-enforced idempotency key, so a concurrent second upload of identical
  content is caught by hash duplicate detection rather than by constraint.

## Session 6 — durable-ingestion closure (supersedes the INV-F38/F44 residuals)

Independent inspection of `20261211_ticket12_allowance_reservation_identity.sql`
found two authority gaps, and the session-5 residuals were closed by extending the
existing mechanism rather than replacing it. All evidence is disposable-PostgreSQL
or real service code; nothing was applied, deployed or committed.

### INV-F44-a — settlement accepted any document id (corrected, session 6)

- **Defect:** `ticket12_settle_document_allowance` recorded the caller's
  `p_document_id` without checking that the document exists in `p_org_id`. A settle
  with a nonexistent, NULL or foreign-organization document consumed the
  reservation and left a false binding.
- **Correction:** the settle RPC locks the reservation, rejects any attempt token
  that does not own it, and refuses a document that is not present in
  `(id, org_id) = (p_document_id, p_org_id)` with
  `{settled:false, reason:"invalid_document"}`. A second, different document for an
  already-consumed reservation returns `reason:"document_mismatch"`; replaying the
  same document returns `{settled:true, replayed:true}`. Missing attempt tokens
  raise `22023`.
- **Regression:** `tests/test_ticket12_allowance_ownership_postgres.py` —
  nonexistent document, NULL document, foreign-organization document, conflicting
  second document, missing token.

### INV-F44-b — release trusted the identity, not the attempt (corrected, session 6)

- **Defect:** release matched only `(org_id, identity)`. A superseded worker could
  refund a reservation that a new attempt had reacquired for the same operation,
  crediting allowance to an operation that still owned a document.
- **Correction:** reservations now carry `attempt_id uuid` and `lease_expires_at`.
  Reserve returns the current attempt, reuses a live one, and takes over an expired
  lease with a fresh `attempt_id` **without charging the counter again** (one
  operation keeps one charge). Settle and release are fenced on the attempt token;
  a stale attempt gets `{..., reason:"stale_attempt"}` and no state change.
- **Regression:** same file — takeover does not recharge, stale release refused,
  stale settle refused, live reservation not stolen, and only one signature remains
  for each RPC (the superseded overloads are dropped to avoid shadowing).

### INV-F44-c — reservation rows were not reconcilable (corrected, session 6)

- **Defect:** a crash between reserving and creating the document, or between
  creating the document and settling, left a `reserved` row with no way to decide
  whether the operation finished.
- **Correction:** `documents.ingestion_identity` records the operation that created
  the document, and `ticket12_reconcile_document_allowances(p_org_id, p_limit,
  p_grace)` is bounded and idempotent: it settles a reservation whose document
  exists and refunds one only when the lease expired **and** the document provably
  does not exist (status `abandoned`, month taken from the reservation). It never
  deletes a document and never refunds a live operation because it is old.
  `periodic_jobs._allowance_reconciliation` runs it every 5 minutes in the worker
  role only, emitting `allowance_reconciliation_total{result=settled|abandoned}`.
- **Regression:** same file — settles document-backed rows, leaves live rows,
  refunds exactly once, honours the grace period, never deletes a document, refunds
  the charged month, is bounded across three sweeps, and does not refund a
  document-backed row that a bounded settle pass missed (this last test was added
  because the first mutant survived).

### INV-F38 — upload-level idempotency is now constraint-enforced (corrected, session 6)

- **Defect (residual from session 5):** duplicate document creation relied on the
  file hash at application level; two workers racing on one ingestion operation
  could create two documents, and the allowance identity had no document binding.
- **Correction:** `documents.ingestion_identity` has a partial unique index
  `uq_documents_org_ingestion_identity` on `(org_id, ingestion_identity)` where not
  null. Single upload, batch (per file, index-scoped) and AP-reference upload accept
  an optional `Idempotency-Key`, derive a stable hashed identity from it, and stamp
  it on the document. A retry of a completed operation raises
  `DuplicateDocumentError(same_operation=True)` **before storage**, so the caller
  settles the existing document rather than refunding it; a lost insert race deletes
  the losing storage object and adopts the winner. Uploads without a key keep
  distinct identities, so intentional separate uploads remain possible. The
  caller-safe intake RPC whitelists the new column with a bounded string check.
- **Regression:** `tests/test_document_ingestion_identity.py` (retry adoption,
  lost race cleanup, no-identity hash policy, identity stamping, helper stability),
  `tests/test_ticket12_allowance_ownership_postgres.py` (one document per
  `(org, identity)`; six concurrent inserts produce one row),
  `tests/test_ticket12_allowance_call_sites.py` (retried upload is one operation and
  one charge; batch files are separate operations) and
  `tests/test_ticket12_intake_identity_postgres.py` (the intake RPC stores a bounded
  identity and refuses a forged/unbounded one).

### Residuals that remain open after session 6 (not claimed as fixed)

- Reconciliation runs only when the scheduler is running; a deployment without the
  `allowance-reconciliation` job leaves `reserved` rows unrepaired. Wiring the job
  into the hosted scheduler and alerting on `allowance_reconciliation_total` is a
  Ticket 6 (ChatGPT) deployment decision; this session registers the job and names
  the metric only.
- AP-reference quarantine deliberately refunds the reservation while the document
  row exists (pre-existing approved billing semantics preserved). If that policy is
  wrong, it needs a product decision, not a local change.
- Direct table privileges are revoked from `anon`, `authenticated` and
  `service_role`, and RLS is enabled with no policy; a superuser/owner connection can
  still write the ledger, which is an infrastructure control, not an application one.
- INV-F32 child-INSERT window, INV-F43 NULL-expiry/refresh-on-401, INV-F39 hosted
  verification gap, dependency scanning, performance measurement, the real
  provider+PG harness and the hosted staging surface are unchanged.

## Hermes critical takeover — 2026-12-05

Current migration/readiness authority:
`docs/database/ticket-03/controlled-staging-package-20261205.md`.
No hosted access or existing application/migration source edits. Local engine
was PostgreSQL 16.15, not the historical PG17. Ticket 10 was not repeated.

### INV-F45 — documented migration order fails; predecessor replay weakens final RPC surface

- Severity: High; OPEN, hosted release-blocking.
- `20261205_ticket24_connection_binding.sql:7` ALTERs erp_sync_attempts, but
  lexical successor `20261205_ticket25_erp_sync_intent.sql:30` creates it.
  The manifest and previous migration package recommended lexical order;
  existing test fixtures apply intent BEFORE binding instead.
- Real PG reproduction: lexical binding fails with missing relation. Intent →
  binding succeeds and leaves one bound enqueue overload. Reapplying intent
  afterwards restores the obsolete 8-argument overload (and replaces settlement
  with its predecessor definition). Do not treat isolated idempotent DDL as
  safe final-chain replay. Do not repair by rewriting a historical ledger.
- Regression: `backend/tests/test_migration_order_readiness_postgres.py`:
  --runxfail gives 2 failed, 1 passed within the combined 4-failure probe.
  Two strict xfails document OPEN defects. The corrected candidate deployment
  order is recorded, but manifest/source/deployment approval is unresolved.

### INV-F44-d — expired worker may create a document after reconciliation refunds it

- Severity: High; OPEN, staging acceptance-blocking.
- Reproduce reserve → expire → reconcile refund → resume document INSERT with
  the same org/ingestion_identity. INSERT succeeds with the counter already zero.
  The ingestion unique index prevents duplicates, not uncharged late creation.
- No shared ledger lock/attempt check fences all document persistence against
  refunds. Intake accepts identity but no ownership attempt token. Required fix
  must cover interactive/email/trusted workers, retry adoption and quarantine
  billing semantics, not just add an earlier preflight check.
- Real-PG desired safety assertion fails in
  `backend/tests/test_ingestion_readiness_blockers_postgres.py` (strict xfail).
  This reproduces the stale ordering sequentially; a new deterministic
  two-session intake/refund race remains required for the correction.

### INV-F44-e — settlement accepts another operation's document in the same org

- Severity: High; OPEN.
- The fenced 4-argument settlement checks document existence/org but never
  compares document.ingestion_identity with reservation.identity. Reserve A,
  create document B in that org, settle A with B: returns settled=true.
- Regression in `test_ingestion_readiness_blockers_postgres.py`; strict xfail,
  observed failure under --runxfail. Foreign-org denial already works and is
  preserved. Null/wrong identity, adopted document, refund races and token
  ownership all need positive/negative acceptance before fixing this contract.

### Reconciled evidence and remaining scope

- Focused combined run: 126 passed, 1 skipped, 4 xfailed, 1 warning, 22.23s.
  All four xfails fail for intended reasons under --runxfail (4 failed, 1 passed).
  No full-suite, CI, hosted-schema compatibility or runtime source fix claimed.
- 89 migration files/manifest parity; complete hash inventory written; 12
  recorded pending; latest recorded staging boundary 53 rows/20261204102949,
  not December 3's 49. Existing-file drift in caller-permissions is retained
  separately from approved historical bytes. No live ledger reread.
- INV-F39: old owner/ACL-stripping export and blanket replay guidance superseded;
  exact read-only staging-only authorization and dependency-aware snapshot/
  rehearsal procedure prepared. No authorized current baseline is available.
- INV-F32 child insertion, INV-F43 NULL expiry/401 and end-to-end payment-version
  binding/duplicate-instruction acceptance remain unclosed. Existing passing
  tests are not evidence of those untested scenarios.
- Beam reporting awaits preserved; hardcoded priority, newest-first order,
  missing pagination, status-exclusion semantics and float output are documented
  for cheaper regression-first follow-up, not accepted as complete.

---

# Session 7 (2026-12-05) — migration ordering, durable intake, payment binding, reporting

Defects found and corrected in this session, newest first. Numbers continue the
register; nothing here reopens an accepted ticket.

## INV-F48 — the supplier statement endpoint always raised and could have mixed suppliers (corrected)

- Severity: **Critical** (the endpoint was non-functional at runtime; a naive fix
  would have leaked other suppliers' invoices into a statement).
- `VendorStatementService.get` called
  `self.dashboard.list_invoice_projection(org_id, vendor_id=…)`.
  `APDashboardRepository.list_invoice_projection` accepts `date_from`, `date_to`
  and `currency` only, so the call raised `TypeError: unexpected keyword argument
  'vendor_id'`. In the committed HEAD the same line additionally omitted `await`
  (`TypeError: 'coroutine' object is not iterable`). No test exercised the service,
  so every "reporting verified" claim in the previous sessions referred to code
  that could not run.
- Three further defects were visible in the same method and are corrected:
  - No pagination: `payments` was capped by the provider page limit and invoices
    were unbounded, so totals silently covered an arbitrary prefix of history.
  - `total_balance` was `total_purchases - total_payments` rather than the sum of
    invoices' remaining balance, which is wrong across periods and with credits.
  - Supplier priority was hardcoded `"low"`.
- Also corrected: the payment-status test was an exclusion list (`not in
  {voided, cancelled, failed, pending, refunded}`), so any unknown status counted
  as paid; the 12-month trend was newest-first despite its "oldest first" comment;
  the trend's `paid` came from invoices while `total_payments` came from the
  payment projection, so the statement did not reconcile; money was quantised to 2
  decimal places and converted with `float()` regardless of the currency.
- Correction: the repository gained a `vendor_id` filter (used by the query), the
  service paginates both collections with an explicit bound and reports
  truncation, an allow-list of successful statuses is used (unknown statuses are
  excluded and reported), the trend is oldest → newest and is built from exactly
  the rows that feed the totals, the outstanding balance is the sum of remaining
  balances, priority is derived from overdue evidence, and money honours the
  reporting currency's minor-unit exponent with exact Decimal strings exposed
  beside the legacy numeric fields.
- Evidence: `backend/tests/test_vendor_statement_service.py` (10 functional tests:
  tenant/vendor scoping on the query itself, unknown-vendor rejection before any
  invoice read, status allow-list, reconciliation, balance, exponent handling, FX
  per row date, priority, empty history, pagination + truncation).
- Before/after: the committed version raised `TypeError: 'coroutine' object is not
  iterable`; with only the `await` restored it raised `TypeError: unexpected
  keyword argument 'vendor_id'`. Both reproduced against a scripted query double.
- Not claimed: no hosted provider data was read; the statement is a read model and
  mutates no payment authority.

## INV-F47 — an unknown or early-revoked token could never be refreshed (corrected)

- Severity: High (INV-F43 residual).
- `TokenService._expires_within` returned `False` for a NULL or unparsable
  `expires_at`, so a connection without a recorded expiry used the stored token
  until the provider rejected it; and the shared client treated every 401 as a
  deterministic, unretryable failure, so a token revoked early durably failed the
  synchronization it belonged to.
- Correction: an absent/unparsable expiry is no longer treated as "valid forever"
  (it refreshes once and persists a real expiry); `get_access_token(..., force=)`
  performs one forced refresh; `BaseAPIClient` retries a 401 exactly once after
  `refresh_credentials()` succeeds, re-sending the same request with the new token.
  The refresh path is bounded (one refresh, one retry) and never loops; if the
  refresh itself fails the original 401 stays the caller's error. A 401 rejects the
  request at the provider's authentication layer, so the single replay cannot
  duplicate a created bill.
- Regression updated deliberately: `test_unknown_expiry_is_used_without_refreshing`
  pinned the old behaviour and is replaced by
  `test_unknown_expiry_is_refreshed_once_before_use` (asserts one refresh and a
  persisted expiry) — the previous assertion encoded the defect.
- Evidence: `backend/tests/test_ticket43_token_lifecycle.py` (10 tests: expiry
  classification, refresh-then-retry with the new token, bounded persistent 401,
  single replay of a create POST, failed refresh preserving the 401, no-refresh
  client behaviour, NULL-expiry refresh, no needless refresh, forced refresh).

## INV-F46 — nothing bound payment authorization, instructions or release to the approved record (corrected)

- Severity: **High**.
- Approval binds the ERP enqueue to `documents.approved_financial_version`
  (INV-F36), but the payment half had no equivalent: the authorization upsert,
  instruction creation, readiness grant and instruction release all trusted
  `documents.ap_status` alone. A record that changed after approval could still be
  authorized, turned into an instruction and released. Separately, two instructions
  for the same bill could be created under different idempotency keys, so the
  "unique idempotency key" design did not prevent a duplicate payment.
- Correction: new additive `backend/migrations/20261215_ticket31_payment_version_binding.sql`
  installs three guard triggers plus a partial unique index. Triggers were chosen
  over replacing the existing RPC bodies because a replayed predecessor migration
  cannot restore an older *trigger* by re-running an earlier `create or replace`,
  and because the invariant must hold for every writer, not only the service-role
  RPC:
  - `payment_authorizations`: a write claiming `authorized` re-derives the canonical
    digest under a share lock of the document; a NULL/different approved version or
    an ineligible `ap_status` downgrades the row to `blocked` with an explicit
    reason (fail closed, observable, no exception the API would turn into a 500).
    An `authorized` row is stamped with the version it was decided against.
  - `payment_instructions` INSERT: requires a non-NULL approved version equal to
    the freshly derived digest, an `authorized` authorization bound to that same
    version, amount/currency/vendor equal to the approved record, and no other live
    instruction for the bill. The parent document is locked `for update` so
    concurrent creators serialize; `uq_payment_instruction_live_document` is the
    independent database guarantee.
  - `payment_instructions` UPDATE: financial identity is immutable and any move to
    `approved_for_payment`/`authorized`/`processing`/`paid` re-checks the stored
    version against the current digest (this is the instruction-release gate).
  - `documents`: `ap_status` moving to `payment_ready`/`paid` requires an unchanged
    approved record.
- Evidence: `backend/tests/test_ticket31_payment_version_binding_postgres.py`
  (17 disposable-PostgreSQL tests: stamping, amount change, child INSERT after
  approval, legacy NULL version, missing/stale authorization, version mismatch,
  amount/currency/vendor mismatch, second idempotency key refused, cancelled
  release, 4-way concurrent creation with exactly one winner, release refused after
  a child insert, immutable identity, readiness gate, cross-tenant attempt,
  idempotent reapplication leaving exactly one trigger per table).
- Residual (recorded, not claimable here): the real hosted `payment_authorizations`
  column set must be confirmed before applying; the partial unique index will fail
  to build if the hosted table already holds two live instructions for one bill,
  which would itself be a finding. Partial payments are not supported by the
  product today, so the exact-amount rule is not a regression of an approved
  workflow.

## INV-F45 — resolved: dependency-aware migration ordering (corrected)

- Severity: High. The canonical manifest and the deployment convention apply
  `backend/migrations` in lexical order, but
  `20261205_ticket24_connection_binding.sql` sorts **before**
  `20261205_ticket25_erp_sync_intent.sql`, which creates `erp_sync_attempts`.
  Lexical application therefore failed, and replaying the predecessor afterwards
  restored the obsolete unbound `ticket25_enqueue_erp_sync` overload.
- Correction: the file is renamed to `20261205_ticket25_z_connection_binding.sql`
  so its own name states which migration it extends and so lexical order equals the
  declared dependency order. Historical ledger identity is preserved by the
  inventory's recorded file hash/name mapping; the *payload* is not rewritten, so a
  previously deployed copy and a future delta remain distinguishable. `schema.sql`
  is synchronized (93/93 manifest parity, lexically sorted).
- New static guard: `backend/tests/test_migration_dependency_order.py` (10 tests)
  rejects any migration that alters/indexes/triggers a table created by a
  later-sorting file (it fails on the old filename — verified), asserts the
  documented dependency edges (#5→#11→#12→#13, #7→#8→#9, #8→#15), and asserts the
  newest definition in lexical order of each replaced RPC is the hardened one
  (`ticket25_enqueue_erp_sync`, `ticket12_settle_document_allowance`,
  `ticket12_release_document_allowance`, `ticket4_intake_document`), so a
  predecessor replay that would restore an obsolete signature fails CI.
- The real-PostgreSQL probes in `test_migration_order_readiness_postgres.py` (3) and
  `test_ingestion_readiness_blockers_postgres.py` (10) now pass without `xfail`.

## INV-F44-d / INV-F44-e / INV-F32 child-INSERT — verified corrected

The fences written earlier in this session (`20261213_ticket12_ingestion_commit_fence.sql`,
`20261214_ticket23_financial_child_fence.sql`) make document creation share one row
lock with allowance accounting and make every material child writer lock and
re-check the approving parent. All 13 previously strict-xfailed safety assertions
now pass with their original assertions intact and no `xfail` markers
(`pytest --runxfail` → 13 passed). New static coverage guarantees these files stay
present and ordered (`test_migration_dependency_order.py`).

### Still open after this session

- INV-F39 schema export (owner-gated) and therefore the fresh-install/reapply CI
  test; the real provider+PostgreSQL end-to-end harness; dependency-vulnerability
  scanning (no approved scanner, no package installation); representative
  performance measurement; hosted staging gates. Payment-version binding is
  implemented and locally verified but the hosted `payment_authorizations` shape
  and the partial-index build must be confirmed by Hermes.

---

# Session 8 (2026-12-05) — cross-system integration and adversarial verification

## INV-F50 — a claimed synchronization never exposed its submission evidence (corrected)

- Severity: **Critical**. INV-F18's protection reads
  `SyncClaim.submission_may_exist`, which is `bool(self.submitted_at)`.
  `ticket25_claim_erp_sync` never returned `submitted_at`, so the field was always
  `None` and the worker always concluded "nothing was dispatched". A crash (or a
  lease lapse) between `ticket25_mark_submission` and the provider call therefore
  led the next worker to create the bill again — the exact duplicate-bill path
  INV-F18 was accepted as closing.
- Why the existing evidence missed it: `test_ticket30_cross_provider_matrix.py`
  drives a `SyncRecorder` double whose `claim()` *invented* `submitted_at`. The
  real RPC was never asked for it. This is the "a passing mock conceals a real
  database failure" class.
- Found by: the new real-PostgreSQL harness
  (`tests/test_erp_integration_postgres.py::test_crash_after_submission_is_reconciled_after_restart`),
  which runs the real worker, the real `ErpSyncService`, the real RPCs and a real
  HTTP provider double.
- Correction: additive
  `backend/migrations/20261216_ticket25_claim_returns_submission_evidence.sql`
  replaces the claim RPC so it returns `submitted_at`, `connection_id` and a new
  `recovered` flag (true when a previous worker already started the attempt). The
  function also locks the candidate row in its own `select … for update` before the
  update, so the eligibility re-check and the claim are one decision.
- Mutation evidence: deleting the `'submitted_at', saved.submitted_at` key makes
  `test_crash_after_submission_is_reconciled_after_restart` fail; restoring it
  makes it pass. The static guard
  `test_migration_dependency_order.py::test_the_newest_claim_definition_exposes_submission_evidence`
  fails if a later migration drops the field again.

## INV-F49 — every real invoice was refused as "binary float" (corrected)

- Severity: **Critical**. The application reads financial amounts through
  PostgREST, which serialises `numeric` as a JSON number; the Supabase client's
  JSON decoder turns that into a Python `float`. All three money guards on the
  write-back path (`erp_sync_service._money_to_cents`,
  `bill_sync_service._money`, `xero_provider.money`) raised on *any* float, so
  `assert_document_is_approvable` failed with
  `IncompleteFinancialRecord("Financial values must not be binary floats.")` for
  every invoice that came from the database. `BillSyncWorker.run` then returned
  `not_eligible` / `payload_reconciliation_failed` and **no bill was ever
  synchronized**, for either provider, while 2 656 tests passed (they fed
  `Decimal`/`str` values).
- Correction: one shared parser `app/services/ap/money.py::parse_money` converts
  wire values exactly with `Decimal(repr(value))`, refuses binary noise
  (`0.1 + 0.2`), booleans, non-finite values and unparsable text, and keeps the
  previous banker's-rounding quantisation. A missing amount still fails closed in
  `_money_to_cents` ("A financial amount is missing") rather than becoming zero.
- Evidence: `tests/test_money_parsing.py` (6), the real-PostgreSQL harness (which
  now builds and posts a QuickBooks bill from database rows), and updated
  assertions in `test_ticket25_payload_reconciliation.py` and
  `test_ticket26_xero_adapter.py`. The two tests that asserted "floats are
  refused" encoded the defect and were replaced by "wire float is exact / noise is
  refused".
- Residual: the shipped `quickbooks_environment` and `xero` adapters were verified
  against the stateful doubles only; hosted provider acceptance is still a gate.

## INV-F51 — OAuth refresh calls were serialized only at persistence (corrected)

- Severity: Medium (INV-F43/F47 residual). Concurrent refreshers of the same
  connection both called the provider. Because providers rotate the refresh token,
  the loser receives `invalid_grant`; the previous fix only adopted the winner's
  credential *after* the failure, which still depended on the winner having
  persisted first.
- Correction: `TokenService` now takes a per-connection `asyncio.Lock` around the
  refresh decision and re-reads the stored credential inside it. If the stored
  refresh token differs from the one the caller observed, the waiter adopts it
  without contacting the provider. Cross-process safety is still provided by the
  existing compare-and-swap plus `invalid_grant` adoption.
- Evidence: `tests/test_ticket43_token_lifecycle.py`
  (`test_concurrent_forced_refreshes_call_the_provider_once` asserts exactly one
  provider call for two waiters;
  `test_a_waiting_refresher_adopts_the_serialized_result_without_rotating` pins
  the sequential behaviour).

## Priority-2 verification of the session-7 corrections

| Question | Result |
|---|---|
| F45 obsolete references | No code, script, CI or test referenced the old filename. Two deployment-facing docs updated to the current name with a rename note. The inventory JSON keeps the historical name deliberately — it records the audited boundary, and rewriting it would destroy provenance. |
| F44 covers direct service-role writes | The guard runs as the cluster owner in tests and still refuses an insert without a reservation, so a less privileged writer cannot bypass it; a regression now asserts the function has no role-dependent exemption (`auth.role()`/`current_user`/`service_role` must not appear) and pins SECURITY DEFINER + `search_path`. |
| Reservation consumption atomic with creation | Verified: a rolled-back INSERT leaves the reservation `reserved` and the attempt reusable; a suppressed insert consumes nothing. |
| F32 child triggers cover INSERT/UPDATE/DELETE and parent identity changes | Covered by `test_financial_child_fence_postgres.py` (7) — before `insert or update or delete`, parent identity immutable, re-check under the parent lock. |
| Deadlock between financial writers and approval | The child fence and the instruction guard both take the parent document row first and then children, in that order; the payment authorization guard takes a share lock on the same parent and then writes only its own row. No test exercised a true cycle; recorded as a residual lock-ordering review item, not a claim. |
| F46 partial payments / replacements | Replacement after `cancelled`/`failed`/`returned` is allowed and tested; `paid`/`reconciled` keep blocking; a partial amount is refused because the product has no partial-payment workflow — now an explicit documented boundary with a regression that will fail if the trigger is relaxed without the contract. |
| F47 serializes provider refreshes | Now yes (INV-F51 above). |
| refresh-on-401 replay safety | A 401 is rejected at the provider's authentication layer, so the single replay cannot have created anything; the retried request is byte-identical and carries the same idempotency token. A 4xx/5xx is never retried on a mutation. |
| F48 deterministic pagination / statuses / FX dates | Invoices and payments now order by a unique key (`id`) as the final tiebreak; the payment status test is an allow-list with an `unclassified_payments` surface; each row converts at its own document/payment date, proven with a date-aware FX double. |

---

# Session 9 (2026-12-05) — whole-system acceptance, precision review, concurrency

## INV-F53 — a database financial guard surfaced as HTTP 500 instead of a 4xx (corrected)

- Severity: Medium (API contract / error consistency).
- `PaymentInstructionService.get_or_create` let a PostgreSQL invariant violation
  escape as an exception: a second instruction for the same bill under a different
  idempotency key (`23505` on `uq_payment_instruction_live_document`) and a stale
  approved record (`55000`) both became `500 INTERNAL_SERVER_ERROR`, telling the
  client "try again later" for a deterministic refusal.
- Correction: the two financial guards are translated into `ValueError`, which the
  route already maps to `422` with the reason preserved.
- Evidence: `tests/test_whole_system_journey.py::test_a_different_key_for_the_same_bill_cannot_duplicate_the_obligation`
  and `...::test_a_stale_financial_record_cannot_reach_payment` (real route, real
  RPC, real PostgreSQL).

## INV-F52 — the payment domain models rejected the new financial-version column (corrected)

- Severity: **High** (every payment API response would have failed after the
  migration was applied).
- `PaymentInstruction` and `PaymentAuthorization` are `extra="forbid"` pydantic
  models mapped straight from the row. `20261215` adds
  `payment_instructions.financial_version` and
  `payment_authorizations.financial_version`, so the mapper raised
  `Extra inputs are not permitted` → the route answered 422 and the payment screens
  would have shown nothing.
- Correction: both domain models carry `financial_version: str | None = None`.
- Evidence: the whole-system journey creates, cancels and replaces instructions
  through the real routes; without the field the journey fails at the first POST.
- Residual: any other read model that maps a table touched by a new migration must
  be checked the same way before deployment — recorded as a deployment checklist
  item rather than a claim that all models were audited.

## Priority 3 review — money precision (`app/services/ap/money.py`)

| Question | Finding | Evidence |
|---|---|---|
| Currency-specific precision | Provider payloads are two-decimal by contract; the statement read model uses the currency's ISO minor-unit exponent (`CURRENCY_EXPONENTS`). No blanket 2-dp rounding is applied to reporting. | `test_vendor_statement_service.py`, `test_money_parsing.py` |
| Missing amount vs legitimate zero | `parse_money(0) == 0.00` everywhere; `_money_to_cents(None)` and `_money_to_cents("")` still fail closed as "missing". | `test_zero_is_a_legitimate_amount_and_only_absence_is_missing` |
| Unit prices, quantities, tax rates | No production caller routes those through `parse_money`; the parser is explicit about `places`, and a test pins that a 4-decimal unit price / 6-decimal rate survives. | same file |
| Precision at the PostgREST boundary | A wire amount that needs more than 15 significant digits cannot be carried by a double; the parser now **refuses** instead of posting a different number. A decimal-aware decode (`parse_float=Decimal`) and a `::text` projection both agree. | `test_a_wire_amount_that_lost_precision_is_refused_not_rounded`, `test_a_decimal_aware_decoder_is_preferred_and_agrees` |
| Rounding policy consistency | Approval identity keeps every stored digit (`_canonical_money`), the payload posts exact cents, and reconciliation compares integer cents; all three agree for the only amount shape the provider contracts accept. | `test_rounding_policy_is_consistent_between_identity_and_payload` |

Only one behavioural change was introduced in session 9: the >15-significant-digit
refusal. It rejects a value that is already wrong, not a valid financial record, and
both alternative exact readings are covered by tests.

# Session 10 — verification-integrity corrections and two boundary observations

Session 10 did not add product features. It replaced weak evidence with evidence
that would fail if the production code were wrong, and it recorded what the
replacement proved. Four claims from the session-9 report were withdrawn because
a reviewer could not reproduce them from the repository:

| Withdrawn claim | Why it was withdrawn | What replaces it |
|---|---|---|
| "ERP claim vs disconnect concurrency verified" | The probe issued `update … where false`, so nothing was actually contended. | `tests/test_erp_claim_concurrency_postgres.py` — real `ticket25_claim_erp_sync`, `ticket25_settle_erp_sync`, `ticket24_deactivate_connection`. |
| "Approval concurrency verified against production" | The probe called test-only functions instead of the approval RPC. | `tests/test_approval_concurrency_postgres.py` — real `mutate_approval_workflow_with_audit` and real `ticket23_guard_financial_child`, both directions plus UPDATE/DELETE. |
| "Cross-process OAuth rotation verified" | Two `TokenService` instances in one interpreter share the in-process lock, so the test never left one process. | `tests/test_oauth_cross_process_postgres.py` — four OS processes, a real HTTP endpoint that enforces **single-use** refresh tokens, and a mutation probe. |
| "CAS persistence prevents duplicate rotation" | Persistence alone does not show that a loser cannot overwrite the winner. | Repository-level CAS test that asserts a stale `expected_refresh_token` matches **no row**, plus the process-level assertions above. |

## INV-F54 — the local PostgREST bridge could not execute a repository UPDATE (corrected, test-infrastructure)

- Symptom: `_Table.execute()` built `with t as (update public.x set …  where t.id = …)`. The
  `t.` alias belonged to the read shape, so any repository `update()`/`delete()` routed
  through `PgDb` raised `missing FROM-clause entry for table "t"`.
- Consequence before the fix: no test could exercise a real repository write through the
  bridge, so the OAuth CAS path was only verifiable with hand-rolled fakes — which is
  exactly how session 9's evidence became weak.
- Correction: write statements alias their target `u` and the read-side fragments are
  re-aliased; both `update` and `delete` return the affected rows.
- Evidence: `tests/test_oauth_cross_process_postgres.py` runs the real
  `IntegrationConnectionRepository.update_tokens_if_current` (with its
  `.eq("refresh_token", expected)` filter) through the bridge and asserts the stored row
  is the provider's live credential.
- Residual: the bridge still supports only the PostgREST surface the tests use; `or_`,
  embedded filters and `count=` are unimplemented and a test needing them must not pretend
  otherwise.

## INV-F55 — the QuickBooks create body carries no document total (accepted boundary, not a defect)

- Observation: the bill create payload posts `Line[].Amount` only; `TotalAmt` is absent
  and QuickBooks derives the document total from the lines.
- Why it is safe: `validate_financial_payload` refuses an invoice whose lines do not sum
  to the approved subtotal before any provider call, so the provider cannot derive a
  total that differs from the approved one.
- Evidence: `test_wire_floats_never_add_binary_noise_to_the_provider_amount` asserts the
  line amount received by the provider is exactly `0.10`, that the approved total is
  `0.30`, and that the stored `subtotal + tax_amount` still reconciles;
  `test_large_amounts_keep_every_significant_digit` pins `12345678901.23` end to end.
- Residual: a provider that *requires* an explicit total would need the payload extended;
  recorded as a provider-contract assumption, not verified against a live QuickBooks
  sandbox (no hosted access).

## What session 10 did **not** establish

- No hosted or production verification of any kind.
- No migration was applied; the 16-file chain digest and the NO-GO verdict are unchanged.
- The continuous capture → coding → matching → goods-receipt journey is still not
  executable on the local bridge (it needs `upsert`/`in_`/`or_` write shapes beyond the
  `documents` read path); the write shapes are now partially available, `or_` is not.

## INV-F56 — a scheduler lock never cleared its own `acquired` flag after release (corrected, Low)

- Symptom: `DistributedLock.release()` returned before the `finally` when the lock had
  no Redis handle — the case for a deployment with `scheduler_lock_enabled = false`.
  The object kept `acquired = True` after `release()`.
- Why it matters: the flag is the object's only statement that it holds singleton work.
  A scheduler that reuses a lock object (or inspects `.acquired` to decide whether to run
  cleanup) could act on a claim that no longer exists. The Redis path was already correct.
- Correction: the flag is now cleared on every return path; the Redis release is
  unchanged.
- Evidence: `tests/test_scheduler_distributed_lock.py` — a disabled lock admits its owner,
  releases, and reports `acquired is False`; a production deployment with an unreachable
  Redis is refused (`fail-closed`), and only the token owner can release or extend.
- Residual: the in-process `asyncio.Lock` in `TokenService` and this distributed lock are
  still different mechanisms; cross-process single-flight depends on the PostgreSQL CAS,
  which the dedicated test covers.

# Session 11 — continuous AP journey, bridge semantics, local performance

## Workstream A — the bridge is now a modelled PostgREST client, not a lookup helper

`backend/tests/support/postgrest_bridge.py` implements the query surface the
application uses (filters incl. `or_`/`in_`/`is_`/`not_`, projections with casts,
generic FK-resolved embeds, ordering/nulls, limit/offset/range, `single`/
`maybe_single`, `count="exact"`, insert/upsert with conflict targets, update,
	delete, void/setof RPC, SQLSTATE→`PostgrestError`). `tests/test_postgrest_bridge_semantics.py`
pins 21 behaviours, including four that must **fail** (shapes PostgREST cannot
express raise instead of silently succeeding).

Five differences from a live PostgREST are recorded in the module docstring (no HTTP
layer, no JWT simulation beyond `auth.role()`, no `Content-Range` pagination, no
media-type features, and refusal of shapes PostgREST would reject). The ERP harness
and the whole-system journey previously carried a private copy of this bridge; both
now use this one, so a semantic fix lands everywhere.

## Workstream B — a continuous AP journey over real persistence

`backend/tests/test_ap_journey_postgres.py` (8 journeys) drives the application's own
services and SQL against one cluster:

1. non-PO invoice → real GL coding → real atomic approval RPC → real `BillSyncWorker`
   against a stateful QuickBooks double → real `PaymentAuthorizationService` policy →
   real `ticket25_grant_payment_ready` → payment instruction create → cancel →
   replacement, asserting rows, audit events and amounts at each stage;
2. PO-backed invoice matching three ways (PO lines + goods receipt);
3. partial goods receipt raising a quantity exception;
4. invoice above PO price raising a price exception with a recorded variance;
5. vendor and currency mismatch refused;
13. duplicate payment attempts (same key idempotent, second key refused by the DB);
14. a non-member cannot approve (RPC refuses with SQLSTATE 42501, no history written);
15. a foreign tenant cannot read, write or digest another tenant's invoice.

Two of those journeys required the *real* financial policy rather than a stand-in, and
it blocked the first version of the test: payment readiness refused until the vendor's
bank change was verified, exactly as designed. The harness now verifies the vendor
instead of bypassing the policy.

## INV-F57 — approval RPCs must be applied in deployment order (verified hazard)

- Observed while building the journey cluster: applying
  `20261202_ticket4_ac7_approval_transactions.sql` **after**
  `20261208_ticket23_atomic_approval.sql` silently reverted
  `mutate_approval_workflow_with_audit` to the earlier definition, which writes the
  retired `documents.status` and `documents.processed_by` columns and fails on any
  database where they were dropped.
- Consequence: a migration runner that applies files out of lexical order (or a
  partially replayed package) breaks approval entirely, and the error surfaces at the
  first approval, not at migration time.
- Guard: the journey fixture now applies the package in lexical order and asserts the
  applied order equals the declared order; `tests/test_migration_dependency_order.py`
  keeps the file names consistent with the dependency graph.
- Hermes: apply the pending chain in lexical order, and re-verify that
  `pg_get_functiondef('public.mutate_approval_workflow_with_audit')` mentions
  `ap_processed_by` (not `processed_by`) after the run.

## INV-F58 — `invoice_exceptions.variance` must be text (deployment checklist)

- `InvoiceException.variance` is `str | None` and the matcher stores formatted values
  such as `"40.00%"`. A schema whose `variance` column is `numeric` rejects every
  exception the matcher raises (SQLSTATE 22P02), i.e. matching exceptions cannot be
  recorded at all.
- Verified: with a `numeric` column the journey's price-exception test fails at insert;
  with `text` it passes and the variance is preserved verbatim.
- Hermes: confirm `invoice_exceptions.variance` is `text` in the captured schema before
  the matcher is relied on in staging.

## Workstream J — local performance measurements (real numbers, stated limits)

`backend/tests/test_performance_benchmarks.py` seeds 100 / 1,000 / 10,000 invoices in
SQL and measures the read paths with the application's repositories
(`INVOIA_PERF_ROWS` to change the sizes, `INVOIA_PERF_ARTIFACT` to dump JSON).

| Dataset | Dashboard invoice page | Supplier statement |
|---|---|---|
| 100 | 2 statements, 67 ms median / 71 ms p95 | 5 statements, 170 ms / 198 ms |
| 1,000 | 2 statements, 69 ms / 69 ms | 6 statements, 216 ms / 220 ms |
| 10,000 | 2 statements, 73 ms / 88 ms | 23 statements, 1,009 ms / 1,202 ms |

Concurrent ingestion (8 workers × 50 invoices) totals 0.48–0.52 s with a 0.07–0.08 s
worst worker, at every size: no serialization introduced by the ingestion path.

`EXPLAIN (ANALYZE)` for the dashboard's page query on 10,000 rows shows a sequential
scan (8.4 ms, 10,000 rows) because the harness schema carries no indexes.

Interpretation, honestly stated:

- The dashboard page is O(1) in statements and flat in time. Good.
- The supplier statement is **O(rows / 1000)** *by design*: it walks every page of a
  supplier's invoices and payments so a truncated balance is never reported as a total.
  At 10,000 invoices that is 23 statements. Locally each statement costs ~45 ms of
  `psql` process start, so the walk costs ~1 s; on hosted PostgREST the same statements
  are one round trip each. The scaling shape carries over; the absolute numbers do not.
- Recommended next step (not implemented): a server-side aggregate RPC returning the
  statement totals would collapse the walk to one statement. It was not implemented in
  this session because the statement converts each row at its own FX date, so an
  aggregate must reproduce that per-row conversion exactly — a change that deserves its
  own migration, its own regression suite and a fresh package digest, not a late-session
  gamble on financial reporting.
- Recommended index for the captured production schema:
  `documents (org_id, created_at desc)` and `payments (org_id, vendor_id, payment_date)`.
  The harness cannot validate them (it has no production indexes); the sequential-scan
  observation above is the reason to check that the captured schema has them.
- An overlap attempt (`asyncio.gather` for the two independent statement reads) was
  measured and made no difference locally (1.07 s vs 1.01 s, process-start bound), so it
  was reverted rather than kept as unjustified churn.

# Session 12 — product implementation: reporting, migration contracts, OAuth ownership

## Ticket 41 — supplier statement is now a bounded query (implemented, measured)

`20261217_ticket41_vendor_statement_aggregate.sql` adds
`public.ticket41_vendor_statement_aggregate(org, vendor, success_statuses)`, which returns
the statements's rows grouped by exactly the dimensions the reporting conversion depends
on — currency, each row's own date, due date, status class — plus the unclassified
payments (bounded, so the disclosure survives) and exact counts.

Why grouping is sound: the statement converts every row at *its own* rate and then sums,
with no intermediate rounding. Converting a bucket total is therefore the same arithmetic
(the conversion still runs in `FXService`; SQL performs no FX at all). The proof is a test
rather than an assertion: `tests/test_vendor_statement_aggregate_postgres.py` runs the
aggregated path and the original paged path over the same real rows (multi-currency,
partial payments, settled, overdue, archived, unrecognised statuses) and requires
**byte-identical** output at 1, 25 and 400 rows.

Measured locally (`tests/test_performance_benchmarks.py`, same dataset, same machine):

| Invoices | Before: statements / median / p95 | After: statements / median / p95 |
|---|---|---|
| 100 | 5 / 178 ms / 235 ms | 7 / 256 ms / 272 ms |
| 1,000 | 10 / 408 ms / 548 ms | 7 / 295 ms / 330 ms |
| 10,000 | 63 / 2,862 ms / 2,944 ms | 7 / 442 ms / 598 ms |

Honest notes:

- At 100 invoices the aggregate path is **slower** (256 ms vs 178 ms) because it costs two
  extra FX cache round trips and the walk is only one page. The crossover is between 100
  and 1,000 invoices; the function is still the right default because its cost no longer
  depends on the supplier's size.
- The figures are local `psql`-per-statement numbers on a harness schema. Statement counts
  transfer to hosted PostgREST; absolute milliseconds do not.
- Two indexes ship with the migration and are additive/idempotent:
  `documents (org_id, vendor_id, document_date, id) where document_type = 'invoice'` and
  `payments (org_id, vendor_id, payment_date, id)`. The harness has no production indexes,
  so their effect is not measurable here. Hermes must confirm the captured schema does not
  already carry equivalent ones (duplicates cost write throughput for nothing).
- The previous pure-application fallback is retained: an older deployment answers exactly
  the same numbers, only slower.

A real defect was found while doing this: the test bridge rendered a Python list as
`jsonb`, which cannot bind to a `text[]` RPC argument, so the aggregate call failed and the
service silently fell back. The bridge now renders column values as `jsonb` and RPC
arguments as array literals — the distinction PostgREST makes.

## Ticket 42 / INV-F58 — `invoice_exceptions.variance` is text (forward-only correction)

`20261218_ticket42_exception_variance_text.sql` is idempotent and forward-only: if the
column is numeric it is widened with a lossless cast (`40.00` → `'40.00'`); `details`
(a column the matcher already writes) is added when absent; any other type raises with an
explicit message instead of guessing. `comment on column` records the contract.

Producers and consumers verified: `MatchingService._exc` builds `"40.00%"`-style strings,
`InvoiceException.variance` is `str | None`, and the API returns it verbatim. A numeric
column made **every** matching exception unwritable — and only when an invoice actually
mismatched, which is why the earlier suites missed it.
`tests/test_exception_variance_contract.py` applies the migration to a numeric schema and
then runs the real matcher to prove price, quantity and currency variances persist.

## INV-F59 — `InvoiceException` forbade the `metadata` column (corrected)

The domain model (`extra="forbid"`) had no `metadata` field while the exception table
carries one; every read of a row with it raised. This is the INV-F52 failure mode again,
and it was found because two independently written harness schemas both included the
column. The field is now part of the domain model (default empty object).

Deployment checklist item extended: any new read model must be checked against the
captured column list *both* ways — a missing field fails reads, an unknown column fails
`extra="forbid"`.

## INV-F57 — obsolete function restoration is now guarded statically

`tests/test_migration_function_definition_order.py` keeps a registry of every function the
chain redefines: its registered winner (which must be the lexically last file defining it),
markers the live definition must contain and markers of the retired definition it must not
reintroduce. A new migration that quietly reinstalls an older body fails the suite until
the registry is updated deliberately.

## Ticket 43 — distributed refresh ownership (implemented)

`20261219_ticket43_oauth_refresh_lease.sql` adds `integration_refresh_leases` (RLS,
service-role only) and two fenced RPCs:

- `ticket43_acquire_refresh_lease(connection, owner_token, ttl)` — connection-scoped,
  5–300 s, takes over an expired lease, refuses a live one and reports the holder;
- `ticket43_release_refresh_lease(connection, owner_token)` — deletes only if the caller
  still owns it, so a superseded worker cannot release the new owner's lease.

`TokenService` now takes the lease around a provider refresh (waiting up to 40 s for a live
holder, then adopting the persisted result), and keeps the existing compare-and-swap as the
second line of defence. If the provider rejects a credential nothing has renewed, the
service records `health_status = 'reconnect_required'` and raises `ReconnectionRequired`,
because no retry can succeed and a generic provider failure would mislead the operator.

Evidence (`tests/test_oauth_cross_process_postgres.py`, 8 tests): one owner at a time;
fenced release; expired-lease takeover after a dead owner; the RPC refuses application
roles; four real OS processes against a single-use provider rotate exactly once and all end
with the live token; a rejected credential records the reconnect state.

Not claimed: recovery of a rotation the provider accepted but whose response was lost and
which the provider also invalidated — that is not technically recoverable, and the service
now says so instead of retrying.

## INV-F61 — a strict `Document` model without the migration's columns would break every document read (corrected, Critical)

**Verification status:** `CONFIRMED (test)` — `tests/test_model_schema_compatibility.py`.
**Release-blocking:** `BLOCKING` for the pending chain (not for today's hosted database).

Every document read in the repository layer is `select("*")` and every row is validated into
`Document`, which inherits `extra="forbid"`. The model was missing fourteen columns that the
pending chain and the baseline add:

`capture_status`, `capture_progress`, `capture_error`, `capture_overrides`,
`intelligence_status`, `human_review_status`, `ap_processed_by`,
`approved_financial_version`, `ap_processing_generation`, `erp_sync_key`,
`erp_sync_started_at`, `erp_sync_error`, `erp_sync_attempts`, and (from this session)
`capture_version` — plus `classification_confidence`, `classification_reason`,
`workflow_route` and `classified_at`, which the OCR writer sets.

Applying the pending chain would therefore have made **every** read of a document raise
`ValidationError`, on the same code path as upload, OCR, matching, approval and ERP sync.
The fields are declared and the class is now covered by a static scan that fails on the next
drift instead of waiting for a runtime failure.

## INV-F62 — two more strict models were missing migration columns (corrected, High)

**Verification status:** `CONFIRMED (test)` — the same scan.
**Release-blocking:** `BLOCKING` for two routes once their migrations are applied.

- `ChartOfAccount` lacked `tax_type` (`20261206_ticket20_coa_tax_reference.sql`), and
  `ChartOfAccountRepository.list_by_org` / `get_by_id` are `select("*")` — every
  chart-of-accounts read (coding, GL selection, ERP account mapping) would raise.
- `ApprovalGroupMember` lacked `org_id` (`20261129_same_org_foreign_keys.sql`, NOT NULL,
  filled by a trigger), and `ApprovalGroupMemberRepository.list_members` is `select("*")` —
  approval-group membership reads would raise, breaking approval routing.

## INV-F63 — a stale provider webhook could reverse newer billing state (corrected, High)

**Verification status:** `CONFIRMED (test)` — `tests/test_v2_stripe_webhook.py`.
**Release-blocking:** `GATING (hosted)` — the provider contract must confirm delivery order
is not guaranteed, which its own retry documentation states.

`StripeEventProcessor` was idempotent per event id but not ordered: a retried, older
`customer.subscription.deleted` would revoke a plan that had since been re-subscribed, and an
older `customer.subscription.updated` would grant a plan that had since been cancelled.
Handlers now compare the event's own `created` timestamp with the stored
`metadata.last_event_created` and ignore an older event (still marking it processed so the
provider stops retrying). A provider object fetched live during checkout is unaffected
because it is the provider's current state, not an event.

## INV-F64 — the PostgREST test bridge dropped `.not_()` (test infrastructure, corrected)

**Verification status:** `CONFIRMED (test)` — `tests/test_postgrest_bridge_semantics.py`.
**Release-blocking:** none directly; it is a *false-negative generator*.

The bridge stored the negation flag and never applied it, so `query.not_().in_("ap_status",
[…])` — the exact shape of the ticket-44 capture fence — executed as a positive filter in
tests while behaving correctly in production. Predicates now pass through a single negating
push, and three bridge tests pin `not_().in_()`, `not_().is_("null")` and `not_().eq()`.

## Ticket 44 — the capture write is fenced (implemented)

`documents.capture_version` increments through a trigger on the audit trail whenever a
`document.capture_edited` row is written, and the OCR pipeline writes its extraction with a
single conditional UPDATE: correct version **and** not in a financially settled AP state.
A correction or an approval committing between the read and the write now makes the write a
no-op. If the fence cannot be evaluated, nothing is written (fail-closed), and the run
reports `superseded_at_write` so the UI says the extraction was discarded rather than
silently doing nothing.

Evidence (`tests/test_capture_fence_postgres.py`, 8 tests; `tests/test_v2_ocr_pipeline.py`,
14): the exact race (read, correct, write) keeps the human value; an approval between read
and write keeps the approved amount; a matching version accepts the extraction; the trigger
bumps on capture edits only; the blocked labels are real `InvoiceAPStatus` values and the
filter works against a real enum column; re-applying the migration leaves one trigger.

## Ticket 43 addendum — the credential *write* is fenced too (implemented)

Session 12 fenced the lease. A lease does not by itself make the following write safe: an
owner whose provider call overran the lease could still write afterwards, and a worker whose
call failed could still mark a repaired connection for reconnection. Three functions in
`20261220_ticket43_oauth_persistence_fence.sql` close that window (renew, store-if-owner,
mark-reconnect-if-authoritative), and `TokenService` keeps its lease alive during the
provider call so expiry means *dead owner* rather than *slow owner*.

Evidence (`tests/test_oauth_cross_process_postgres.py`, 18 tests): renewal keeps ownership
through a slow call; an expired owner cannot renew; a superseded owner cannot persist; the
owner cannot persist over a credential it did not replace; a successful store clears the
reconnect state; a stale worker cannot mark a healthy connection; the three RPCs refuse
application roles; an owner that loses the lease reports `ReconnectionRequired` rather than
writing silently.

## Session 15 — authoritative baseline findings

Session 15 executed the read-only staging export and rehearsed the complete chain on a
matching PostgreSQL 17.12 cluster. Every finding below was reproduced against that schema,
not against tables generated from the models. Details:
`docs/database/ticket-03/authoritative-baseline-20261205.md`.

### INV-F66 — `GoodsReceipt` forbade `idempotency_key` (corrected, High)

**CONFIRMED (test).** `goods_receipts.idempotency_key` exists in staging and every receipt
read is `select("*")`, so receipt reads raised `ValidationError` — the same class as
INV-F60, found by the new authoritative-schema check rather than by a runtime report. Field
declared.

### INV-F67 — nullable columns were declared required (corrected, High)

**CONFIRMED (test).** `documents.file_url`, `documents.external_source_data` and
`integration_connections.access_token` are **nullable** in staging, but the domain model
required the first two to be present and the response model published `file_url: str`.
Any row with a NULL in those columns was an unreadable row (a 500 for a real user). The
domain model now accepts NULL (`external_source_data` normalises NULL to `{}`), and
`DocumentResponse.file_url` is `str | None` because that is what the database guarantees.
This is an API contract change: a client must tolerate `file_url: null`.

### INV-F68 — the `Vendor` model used column names that do not exist (corrected, High)

**CONFIRMED (test).** The model declared `synced_at` and `last_modified_external`; the table
has `last_synced_at` and `external_updated_at`. Reads therefore never carried the sync
state, and any write of the model's names failed with "column does not exist". It was also
missing `credit_limit`, treated three nullable statistics (`median_spend`, `largest_amount`,
`smallest_amount`) as non-null, and typed `monthly_spend_trend` as an object while the
column default is `'[]'::jsonb`, so a vendor created without statistics was unreadable.
Real names declared (with the old names kept as read-only properties), statistics normalise
NULL to zero (the API contract publishes a number), and an empty trend array reads as `{}`.

### INV-F69 — a fresh document could not be serialized (corrected, Critical)

**CONFIRMED (test).** This was the standing document-intake failure. `DocumentResponse`
requires `capture_progress: int` and `capture_overrides: dict`, but an in-memory `Document`
carried `None` for both, so `POST /api/v2/documents` returned 500 on **every** successful
upload. The database columns are `NOT NULL DEFAULT 0` / `'{}'`, so the model now mirrors
them (and `capture_status`, `intelligence_status`, `human_review_status`, `processing_*`,
`ap_processing_generation`, `erp_sync_attempts` likewise). Verified by
`tests/test_storage_intake_security.py` (47) and by a new case that serializes a
freshly-created document.

### INV-F70 — `ticket23_financial_canonical` could not compute on the real schema (corrected, Critical)

**CONFIRMED (test).** Pending migration #8 declared `v_part text` while the assignment
`v_alloc_rows := v_alloc_rows || coalesce(v_part, array[]::text[])` expects an array.
Applying #8 would have made **every** financial digest raise
`COALESCE types text and text[] cannot be matched`, breaking approval, enqueue and payment
readiness. It was invisible to every earlier harness because the loop probes allocation
tables (`document_receipt_line_allocations` and friends) that model-generated fixtures did
not contain. Corrected to `v_part text[]` and verified against the restored staging schema
(digest returns a 64-character hash; canonical payload carries the line items).

### INV-F71 — the retention migration could not be retried (corrected, Medium)

**CONFIRMED (test).** `20261204_ticket5_retention_boundaries.sql` used `create function` and
`create trigger`/`create index`/`create table` without guards, so a re-run after a partial
failure aborted on "already exists" and left the operator without a ledger row. Now
`create or replace` + `if not exists` + `drop trigger if exists`: re-application is a no-op.

### INV-F65 — anonymous `TRUNCATE`/`REFERENCES`/`TRIGGER` survived the 20261203 sweep (corrected, High)

**CONFIRMED (schema).** `20261203_ticket4_public_truncate_guard.sql` is a point-in-time
sweep, not a default-privileges rule, so five tables created afterwards
(`document_embeddings`, `document_memory`, `organization_embeddings`, `organization_memory`,
`vendor_embeddings`) still granted `TRUNCATE`, `REFERENCES` and `TRIGGER` to
`anon`/`authenticated`. `TRUNCATE` bypasses RLS entirely, so an anonymous caller could erase
every tenant's derived data. New pending file #22 re-asserts the guard for all three
privileges and raises if any residue remains; verified on the migrated database.

### Verified as correct (no change made)

* The pending chain applies cleanly, in the recorded order, to the authoritative schema.
* Populated upgrade preserves every row and invents no value (`approved_financial_version`
  stays NULL on legacy approvals; `capture_version`/`erp_sync_attempts` default to 0).
* Re-application: 20 of 22 files are no-ops; #3 and #4 refuse by design (INV-F57).
* Each replayable file is transaction-safe: wrapping it in `BEGIN … ROLLBACK` leaves the
  catalog unchanged.
* Retention, child-fence and readiness guards all refuse the operations they are meant to
  refuse on the real schema.

### INV-F72 — billing ordering was guarded against time, not against concurrency (corrected, High)

**CONFIRMED (test).** INV-F63 made the *newest* webhook event win by comparing
`event["created"]` with the stored watermark. That comparison is a read followed by a write:
two handlers for the same subscription running concurrently both read the same value, both
pass, and the loser can commit last — so the ordering guarantee held across time but not
across processes. `StripeEventProcessor` now takes a per-organization distributed lock around
each subscription mutation (checkout completion, update, deletion, payment failure) and, when
it cannot take it, fails the event so the provider retries instead of writing unordered. The
timestamp guard remains necessary for the case a lock cannot cover: a delayed event delivered
long after a newer one.
Evidence: `tests/test_v2_stripe_webhook.py` (13), including a refused lock and lock release
on failure.

### INV-F73 — extracted line items were not covered by the capture fence (corrected, High)

**CONFIRMED (test).** Ticket 44 fenced the document **header** write with `capture_version`.
The line items were then replaced unconditionally in a separate statement, so a correction
committing between the two writes kept its header and silently lost its lines — the same
defect class, one level down. New function
`ticket44_replace_capture_lines(uuid,uuid,integer,jsonb)` locks the document row, re-checks
the version **and** the settled-status list, and replaces the children in the same statement,
returning `{stored, reason}`. The service fails closed when the fence cannot be evaluated.
Evidence: `tests/test_capture_fence_postgres.py` (10) — a machine replace succeeds, a
human correction during the run is kept, and a settled bill never gains lines.

### INV-F74 — a signed preview URL cannot be revoked once issued (recorded boundary, not a defect)

**CONFIRMED (test + architecture).** Preview URLs are issued per request, scoped to the
document's own organization path, refused for quarantined documents, refused when the storage
key does not belong to the caller's tenant, capped at 300 s and marked `no-store`. A member
whose access was revoked cannot obtain a **new** URL: organization context construction denies
before any storage call (both the header and no-header paths). A URL already handed to them,
however, remains valid until it expires, because the storage provider signs stateless
capabilities and InvoiAI cannot withdraw one. That is a property of the storage architecture,
not of this code, and it is why the lifetime is short and the response is never cached.
Evidence: `tests/test_storage_intake_security.py` (50).

## Session 16 — findings from the authoritative schema and the twelve journeys

Session 16 ran the continuous AP journeys, the email/batch recovery, the atomic-capture and
the billing-fence suites against a database restored from the staging export. Every finding
below was reproduced on that schema; none of them was visible to the model-generated harness,
which is exactly what "the application agrees with itself" hides.

### INV-F75 — the vendor write RPCs wrote a GENERATED ALWAYS column (corrected, Critical)

**CONFIRMED (test).** `vendors.normalized_name` is
`GENERATED ALWAYS AS (normalize_vendor_name(name))`. PostgreSQL refuses an explicit value on
insert (428C9) and refuses to SET it at all ("can only be updated to DEFAULT"), and both
`create_vendor_with_audit` and `update_vendor_with_audit` supplied one. Verified before the
fix:

    ERROR: cannot insert a non-DEFAULT value into column "normalized_name"
    ERROR: column "normalized_name" can only be updated to DEFAULT

So **every** vendor creation and every vendor update failed — the whole vendor surface plus
the ERP supplier import that reuses it. Corrected in the RPCs (pending #23, which supplies the
column only where it is ordinary), in `VendorRepository` (a `database_derived_columns` filter
on every write payload) and in `VendorService` (never adds it). The derived value is still
exactly `normalize_vendor_name(name)`.

### INV-F76 — `approval_steps.updated_at` was written but never existed (corrected, Critical)

**CONFIRMED (test).** `mutate_approval_workflow_with_audit` sets
`updated_at = clock_timestamp()` on every decision, claim, delegation, escalation and
reminder; the pending atomic-approval migration does the same; `StepRepository.update_step`
and `update_steps` add it to every step write. The deployed table has no such column, so
**every approval decision failed**:

    ERROR: column "updated_at" of relation "approval_steps" does not exist

Corrected by pending #24 (column added, backfilled from `decided_at` then `created_at`, so no
history is invented) rather than by removing six call sites from code that already treats the
column as part of the record.

### INV-F77 — the bill-sync worker selected a column that does not exist (corrected, High)

**CONFIRMED (test).** `BillSyncWorker.run` selected `approved_at` from `documents`, which the
deployed schema does not have, so the ERP synchronization failed at its first read (42P01).
The column was never used; approval evidence is `approved_financial_version` plus the
`approval_history` row the RPC writes. Removed from the projection.

### INV-F78 — `invoice_codings` had no foreign key to `documents` (corrected, Critical)

**CONFIRMED (test).** `BillSyncService` and the Xero provider read an invoice with
`select("*, document_line_items(*), invoice_codings(*)")`. PostgREST resolves an embed through
foreign-key metadata; with no FK from `invoice_codings` to `documents` there is no
relationship to join on, so **every ERP sync of a coded invoice failed**. `document_line_items`
has its FK, `invoice_codings` did not. Corrected by pending #25 (FK + indexes, with existing
orphans refused loudly rather than deleted).

### INV-F79 — `InvoiceException.metadata` was declared against a column that does not exist (corrected, Critical)

**CONFIRMED (test).** Session 14 added `metadata` to the model on the belief that the database
carried it (INV-F59). The authoritative export shows `invoice_exceptions` has no such column —
the free-form evidence lives in `details`. Declaring it made every exception **write** fail
(`column "metadata" of relation "invoice_exceptions" does not exist`) while adding nothing to
reads, so raising a matching exception (a core control) failed. The field is removed; the
model/schema self-check now asserts `details` instead.

### INV-F80 — PO quantity matching read a column name that does not exist (corrected, High)

**CONFIRMED (test).** `MatchingService` read the ordered quantity as
`po.get("quantity") or po.get("qty")`, but the deployed `purchase_order_lines` column is
`quantity_ordered`. The ordered quantity therefore resolved to 0, and the
"invoice exceeds the PO quantity" control silently never fired — a financial control that was
present in the code and absent in effect. Corrected with an explicit first-present lookup that
honours a genuine zero (`quantity_ordered`, then `quantity`, then `qty`).

### INV-F81 — a document upload could not be written at all (corrected, bridge fidelity, High)

**CONFIRMED (test).** `documents.validation_warnings` is `text[]`; the test bridge rendered
every Python list as a jsonb literal, so the insert failed with
`column "validation_warnings" is of type text[] but expression is of type jsonb`. Real
PostgREST converts an incoming JSON array through the *column's* type, so this was a harness
fidelity gap, not a product defect — and a dangerous one, because it would have hidden real
array-column breakage. The bridge now converts structured values through
`jsonb_populate_record(null::table, …)`, which is what PostgREST does, for both inserts and
updates.

### INV-F82 — the capture's material write was two statements (corrected, High)

**CONFIRMED (test).** Ticket 44 fenced the header write with `capture_version`, and
`ticket44_replace_capture_lines` fenced the children — but separately. A failure between them
left a document whose amounts came from the new extraction and whose lines came from the
previous one: an internally inconsistent financial record, which no background process should
be able to create. Corrected by `ticket44_persist_capture` (pending #21): one row lock, one
version check, one statement; the service uses it when it exists and falls back to the two
writes otherwise.

### INV-F83 — billing ordering needed a conditional write, not only a lock and a timestamp (corrected, High)

**CONFIRMED (test + reasoning).** INV-F63 compares `event["created"]` with a stored watermark
and INV-F72 serializes handlers behind a per-organization Redis lease. Neither is sufficient on
its own: a lease can expire while a handler is still working, `scheduler_lock_fail_open`
deliberately admits concurrent work in some configurations, and a compare-then-write is a race
even while the lock is held. `ticket45_apply_subscription_state` (pending #26) makes the write
conditional inside the row: it locks the subscription, compares the stored watermark and
applies the new state only when the event is not older, telling the loser `stale_event`. The
processor uses it when deployed, keeps the lock path otherwise.

### Verified as correct (no change made)

* Allowance reconciliation: an abandoned reservation is refunded and a reservation whose
  document exists is consumed — verified on the authentic tables with the deployed RPC.
* ERP lease recovery: a live claim is never stolen, an expired one becomes `abandoned`.
* AP processing recovery: a document with a committed outbox row is left to its owner ("age is
  not a fencing token"), terminal documents are never candidates, fresh ones are never picked.
* Email intake: duplicate delivery produces one document and one attachment row; a stale claim
  is taken over; a superseded worker cannot settle another's claim.
* Ingestion fence: an ingestion identity with no reservation cannot create a document at all.

## Session 17 findings (2026-12-05)

### INV-F84 (High, corrected) — an unusable recovery link was reported as an outage

`classify_exception` mapped **any** `httpx.HTTPStatusError` to `503 UPSTREAM_UNAVAILABLE`. A
password-reset link that had expired or already been used is a `4xx` from the hosted Auth
provider, so the user was told an external service was down and that retrying would help. No
retry can fix a dead link, and the message points the operator at the wrong subsystem.

Corrected in `app/core/error_handler.py`: `4xx` other than `429` → `400
UPSTREAM_REQUEST_REJECTED` (non-retryable), `429` → `429 UPSTREAM_RATE_LIMITED` (retryable),
timeouts → `504`, `5xx` → `503`. Covered by
`tests/test_auth_password_recovery_contract.py::test_an_expired_reset_link_is_a_rejected_request`.

### INV-F85 (Medium, corrected) — an invoice with no total was presented as a complete capture

The reconciliation in `OCRService` compared totals that existed. When the extraction model
returned no `total_amount` at all, nothing compared, nothing warned, and the document was
stored with `capture_status = 'complete'` and no `validation_warnings`. Everything downstream —
three-way match, coding, the approval digest, the ERP bill, the payment instruction — would then
treat an amount nobody read as an amount that reconciles.

An absent total is not a tolerance problem: nothing downstream can distinguish an invoice worth
5 from one worth 5,000. It now raises a reconciliation warning and reaches a human.

Found by the Phase D corpus (`backend/tests/fixtures/extraction_cases.json`, case
`missing-total`), which is exactly why the corpus exists.

### INV-F86 (Medium, corrected) — the integration harness could not call a `jsonb` RPC parameter

The PostgREST bridge rendered a Python list argument as a PostgreSQL `text[]`. `ticket44_persist_capture`
takes `(…, jsonb, jsonb)`, so the call failed with *"function … does not exist"* and the OCR
service — correctly, since a missing function is not a failed write — fell back to the weaker
two-statement path. Every capture integration test was exercising the fallback.

The bridge now resolves each parameter's declared type from `pg_get_function_arguments` and
renders `jsonb` parameters as JSON, which is what PostgREST does when it matches a JSON body
against a signature. A genuine `text[]` parameter keeps its array rendering. **Harness-only
defect**: the production transport sends JSON and was never affected. Recorded because the
test evidence read stronger than it was.

### Verified in this session (no change to the product)

* **MFA recovery codes** (`tests/test_authoritative_mfa.py`, 13): single use under two OS-level
  concurrent redemptions (exactly one wins), regeneration invalidates the previous set, per-user
  binding, ten-unique-hash enforcement, `service_role`-only execution, step-up bound to the
  session with a 5-minute life, freshness boundaries with clock skew, and no code or hash in the
  audit trail. Hosted Auth's own factor/challenge/verify endpoints remain a hosted acceptance
  item.
* **ERP sync history API** (G1–G3, `tests/test_authoritative_erp_history_api.py`, 12): a
  successful sync no longer reports `terminally_failed`, `attempt_count` is an exact `count`
  rather than the length of a page, and paging is a stable `(created_at, id)` cursor that
  neither skips nor duplicates when many attempts share a timestamp.
* **Deterministic extraction quality** (`tests/test_extraction_quality.py`, 25): a fixed
  ground-truthed corpus of 12 provider payloads is pushed through the real normaliser,
  validation and reconciliation. 31 of 31 checked fields reproduced, 0% incorrect, review
  raised on exactly the 4 documents that need it, and 1 of 8 high-confidence documents still
  reviewed. The OCR provider and the extraction model themselves cannot be measured here — no
  paid calls — so this number describes the downstream, not an OCR engine.
* **Chain replay** (`tests/test_authoritative_migration_idempotency.py`, 7) — see Addendum 7 of
  the controlled staging package.

### INV-F87 (High, corrected) — a plan change did not change the document allowance

`StripeEventProcessor._document_limit(plan, current)` returned `current` whenever a subscription
row already existed, to protect an administrator's custom limit. But `current` is *almost
always* just the previous plan's default, so both directions were inert:

* a customer who **upgraded** stayed capped at the old plan's allowance — the paid-for volume
  was never granted;
* a **downgrade** kept the larger allowance indefinitely — a free upgrade.

The two cases are now distinguished without a new column: a stored limit that equals the
previous plan's default came from the plan and follows the new one; a limit that differs from
it was set deliberately and is preserved. Unknown previous plans keep the stored value rather
than guess. Covered by `tests/test_v2_stripe_webhook.py` (upgrade raises, downgrade reduces,
custom limit survives, unknown previous plan kept).

## Session 18 findings (2026-12-05)

### INV-F88 (High, corrected) — a valid replay lost a race and was reported as a bad key

Two concurrent identical uploads with one `Idempotency-Key` both created a document in the
earlier code path? No: the database unique index decided, and the loser was turned into a
`DuplicateDocumentError(same_operation=True)`. The router could not tell that apart from "this
key already created a *different* file", because the race-adoption path never classified the
request. So the honest retry — the one the client must be able to make after a timeout — came
back `409 IDEMPOTENCY_KEY_REUSED`, telling the user their key was invalid when their file was
sitting there.

Both requests now answer `202` with the **same** document id and one charge
(`tests/test_authoritative_upload_contract.py::test_concurrent_identical_uploads_create_exactly_one_document`).

### INV-F89 (Critical, corrected) — every supplier-credit application aborted

`apply_vendor_credit_with_audit` could never succeed against the deployed schema. Two faults:

1. `lower(coalesce(v_document.ap_status, ''))` cast the empty literal to the
   `invoice_ap_status` enum, which raises `invalid input value for enum invoice_ap_status: ""`
   as soon as the expression is evaluated — before any comparison, whatever the bill's status.
2. It then wrote `ap_status = 'credited'` / `'partially_paid'`, neither of which is a member of
   that enum.

The whole transaction rolled back, so the credit balance, the allocation and the audit row were
all lost and the API surfaced a nonsensical enum error. Fixed by pending **#27**
(`20261227_ticket46_vendor_credit_status.sql`): the comparison uses `ap_status::text` (and adds
`on_hold` to the not-payable set), and the bill update touches only `amount_due`/`updated_at`.
Verified by `tests/test_authoritative_vendor_credits.py` (13), including two-credit and
same-credit concurrency races on the authentic schema.

**Owner decisions surfaced by #27** (recorded, not implemented):

* the enum has no `credited` member, so a fully credited bill keeps its previous status with
  `amount_due = 0`. A status of its own would change a deployed vocabulary.
* a payment instruction must equal `total_amount` (the payment guard), so a credited bill is
  still paid gross. Whether the instruction should carry the net `amount_due` instead is a
  product decision with money consequences.

### Contract delivery (Workstreams A–C)

The upload and ERP contracts are now written down, generated and continuously checked:
`docs/engineering/contracts/` (OpenAPI, operation inventory, manifest with a source fingerprint
and the migration digest, upload contract, ERP contract with an action eligibility matrix,
error-code inventory, financial-amount rules, handoff index). `backend/tests/test_contract_documentation.py`
fails when a served error code, route or ERP state is undocumented. The ERP retry refusals are
now machine-readable (`NOT_APPROVED`, `ALREADY_SYNCHRONIZED`, `RECONCILIATION_REQUIRED`,
`SYNC_IN_PROGRESS`, `BACKOFF_ACTIVE`, `RETRY_NOT_ALLOWED`) and every worker failure code has a
safe description.

### INV-F90 (Critical, corrected) — a quarantined document could not be stored

`DocumentStatus.QUARANTINED` is a first-class application state: the upload service stores an
infected or sender-unauthenticated attachment under the quarantine prefix and records the
document with that status, the routers refuse to queue it for OCR on that basis, and the
operator surfaces filter on it. The deployed `document_status` enum has no such member, so every
quarantined ingestion raised `invalid input value for enum document_status: "quarantined"` and
rolled back. A malware-positive attachment therefore produced a `500` instead of a quarantine,
and for the email path put the provider into a retry loop on a request that could never succeed.

Fixed by pending **#28** (`20261228_ticket47_document_status_quarantine.sql`, `add value if not
exists`). Nothing existing changes; the application state was already shipped.

### INV-F91 (High, corrected) — two concurrent deliveries of one email failed one with a 500

Both deliveries saw "no attachment row yet" and both inserted one. The table allows one row per
`(event_id, attachment_index)`, so the loser raised a unique violation and the whole delivery
failed with a 500 — the provider then retried and could lose the race again. The insert is now
an `upsert … ignore_duplicates` on that key: the duplicate is ignored and the ownership check
that follows decides who proceeds. (`app/services/ap/email_intake_service.py`.)

### INV-F92 (High, corrected) — a permanent duplicate in an email was an endless retry

When an attachment's bytes already existed in the organization under a *different* attachment,
the service re-raised `DuplicateDocumentError` "so the caller sees it". For the webhook caller
"seeing it" meant a 500, which the provider retries indefinitely for a message that can never be
ingested. The attachment is now recorded as processed with the reason and reported in the
response as `rejected: [{filename, reason: "DUPLICATE_DOCUMENT", message, existing_document_id}]`,
the rest of the message still ingests, and the provider is not sent round the loop. A quarantine
or duplicate therefore never blocks the other attachments in one email.

### INV-F94 (Critical, corrected) — no billing webhook could be recorded

`StripeEventRepository` records every webhook with `attempts`, `processing_started_at`,
`last_error` and `failed_at`; the model declares all four and the retry accounting reads them.
The deployed `stripe_events` table has none of them. The first write of any delivery raised
`column "attempts" of relation "stripe_events" does not exist`, so **upgrades, downgrades,
cancellations, reactivations and payment failures could never be applied** — every webhook
answered 500 and the processor never reached the subscription at all.

Fixed by pending **#29** (`20261229_ticket48_stripe_event_attempts.sql`): four additive,
defaulted columns plus an index for the retry sweep.

### INV-F95 (High, corrected) — reading a Stripe event row raised instead of returning it

After #29, `StripeEvent` (`extra="forbid"`) still rejected the row's real `error_message`
column: "Extra inputs are not permitted". Any audit read of a processed webhook would have
failed. Declared in the model.

### INV-F96 (Critical, corrected) — a plan change never changed the enforced allowance

Session 17 corrected the number computed for the *subscription* row. But enforcement reads
`organizations.document_limit`, and `OrganizationRepository.update_plan` wrote **only**
`organizations.plan`. So the customer who upgraded stayed capped at the old allowance and the
customer who downgraded kept the larger one — the defect survived in the half that costs money.
`update_plan` now takes and writes the allowance, every caller passes the already-computed value
(so an administrator's custom limit is still preserved), and a cancellation moves the
organization to free *and* to free's allowance.

### INV-F97 (Critical, corrected) — a cancellation event could not be stored

Stripe spells the state `canceled`; the deployed `sub_status` enum spells it `cancelled`. The
processor wrote the provider's spelling straight into the column, so every cancellation (and
every `deleted` event that marks the row) raised `invalid input value for enum sub_status:
"canceled"`. `SubscriptionStatus.from_provider` now normalises the provider's vocabulary before
any write, and pending **#30** adds the provider spelling as a member so a future caller cannot
reintroduce the failure.

### INV-F98 (High, corrected) — `SubscriptionStatus.CANCELLED` did not exist

`app/services/billing_service.py` compares `subscription.status` against
`SubscriptionStatus.CANCELLED` in four places; the enum had only `CANCELED`. Every one of those
code paths (cancel, resume, reactivate) raised `AttributeError` at runtime. The member now
exists, with the stored spelling.

### INV-F99 (Medium, corrected) — two modelled subscription states could not be stored

`incomplete` and `incomplete_expired` — the states of a subscription whose first payment never
completed — are declared by the application and absent from `sub_status`. Pending **#30** adds
them (additive; no row rewritten).

### INV-F100 (High, corrected) — the fenced billing write could not be serialised

`ticket45_apply_subscription_state` takes `jsonb`, so its payload goes through `json.dumps`. The
state dict carries the organization as a `UUID` (and datetimes), which raises `TypeError: Object
of type UUID is not JSON serializable` **in the transport**, before the database is touched. The
fence therefore never applied a state. `StripeEventProcessor._wire_safe` encodes UUID, datetime,
date and Decimal at that boundary only — the row keeps its own types.

### INV-F101 (High, corrected) — one extraction run could overwrite another

`ticket44_persist_capture` checked `capture_version` but never advanced it. The version was only
bumped by a human correction or an approval, so two OCR workers that both read version *N* were
both "current": the later write replaced the earlier one wholesale, even when it had started
from staler input. The fence protected a person's correction and an approved record — the two
cases it was written for — but not one pipeline run against another.

`ticket44_persist_capture` (pending **#21**, grown in place) now bumps the version on success, so
the fence is first-writer-wins per version: the loser's write is refused and it writes nothing.

Verified on the authentic schema with real concurrent threads:
`test_two_competing_extractions_leave_one_consistent_capture`,
`test_a_stale_extraction_cannot_mark_the_document_complete`,
`test_a_human_correction_between_the_read_and_the_write_is_kept`
(`backend/tests/test_authoritative_ap_journeys.py`).

### INV-F102 (High, corrected) — any live session could change the password

`POST /api/v2/auth/reset-password` — the endpoint a recovery link feeds — required only a valid
access token. A session that had been open for days, including one whose token was stolen, could
rotate the account's password without knowing the current one. The endpoint is documented as the
*recovery* flow but never checked that the session was one.

It now requires a session issued within the last 15 minutes
(`is_fresh_session`, `CREDENTIAL_CHANGE_MAX_AGE_SECONDS`). A recovery link, a fresh sign-in and a
re-authenticated session all satisfy that; a long-lived session gets `403
REAUTHENTICATION_REQUIRED` and is told to sign in again or use the link. An absent `iat` is
treated as **not** fresh: the caller cannot prove when the session started, and guessing in the
permissive direction is the mistake the check exists to prevent.

Verified: `tests/test_auth_password_recovery_contract.py` — a recent session (0 s, 60 s, 840 s)
may change the password; an old one (901 s, 1 h, 24 h) is refused; an unknown age is refused; a
refused request never reaches the provider (`reset_password` and `revoke_sessions` are not
awaitable-called).

**Still hosted-acceptance:** that a Supabase recovery link session actually carries a fresh `iat`
in the JWT, and that the provider's own reset flow is configured to expire links. Both are
provider-side facts this environment cannot observe.

### INV-F103 (High, corrected) — a document whose OCR was never run was never recovered

Extraction is dispatched as a background task. If the process died between the database commit
and the task starting — or the task was simply lost — the document sat at
`capture_status = 'pending'` forever. Every other stage has a recovery sweep (`ap-*`,
`erp_sync_attempts`, allowance reservations, notification deliveries); this one had none, and
there was no `ocr_recovery` entry in the scheduler at all.

Added `app/services/document/ocr_recovery_service.py` and an `ocr-recovery` schedule (every 10
minutes, bounded to 25 documents, oldest first). The sweep is deliberately narrow:

* only a document that has never produced a capture (`capture_status = 'pending'`) and has made no
  progress for 30 minutes;
* never a quarantined document — a refused attachment must not reach the extraction model;
* never an archived document;
* never a document whose AP processing already has an outbox row: that request owns it, and age
  is not a fencing token;
* re-dispatch is safe because the capture write is fenced on the capture version.

Verified: `tests/test_authoritative_worker_recovery.py` — a stranded document is re-dispatched; a
fresh one is not; a captured one is not; a quarantined one is not; an outbox-owned one is skipped;
the sweep is bounded and oldest-first; and the schedule entry exists, so the sweep is reachable
rather than dead code.

---

## Session 19 — Workstreams A–Z continuation

### INV-F104 (High, corrected) — reading money back from the database trusted an unguarded decode

Every amount crosses the same boundary on the way *in*: PostgREST serialises `numeric` as a JSON
**number**, and the JSON decoder turns that into an IEEE-754 double before any application code
sees it. The outbound path had been fenced (INV-F49, `parse_money`); the **read** path had no
guard at all — `Decimal` fields on the domain models accepted whatever float arrived.

The deployed schema makes this recoverable, and the measurement is the finding: money is
`numeric(15,2)`, so the largest storable amount is `9,999,999,999,999.99` — exactly fifteen
significant digits, which is exactly the shortest round-trip budget of a double. `Decimal(repr(v))`
therefore recovers **every** amount the column can hold; nothing is lost in practice. What was
missing was the other half: a value the decoder *could not* have carried (sixteen or more
significant digits, or binary noise) was still accepted and used as if it were the stored amount.

`app/services/ap/money.py` gained `wire_decimal()` — the same rule as `parse_money`, applied in
the read direction — and `Document` / `DocumentLineItem` now validate every monetary field with
it (quantities get a nine-place budget, since `numeric(15,4)` units can be finer than money).
A value beyond the decoder is refused with a sentence naming the boundary instead of becoming a
slightly different payable.

Verified: `tests/test_money_boundary.py` (10) — the decoder really does produce a `float`; every
storable amount is recovered exactly; a 17-digit amount is refused rather than rounded; binary
noise, `NaN` and booleans are refused; absent stays absent and zero stays zero; a stored amount
round-trips through the repository unchanged; the schema decides the precision and the read
matches it; the largest storable amount survives; and the approval digest does not move because
a value was decoded and re-encoded.

### INV-F105 (Critical, corrected) — a fully credited bill could still be paid in full

`payment_instructions.amount` is bound to `documents.total_amount` by the Ticket 31 trigger, and a
supplier credit only reduces `documents.amount_due`. Nothing compared the two. A bill of 120.50
that was `payment_ready`, authorised, and then **fully credited** still satisfied every guard —
`ap_status` unchanged, approved financial version unchanged (the credit is not in the digest), the
authorisation still `authorized` — and produced a positive instruction for 120.50. The money was
no longer owed and would have been sent.

Two fences, because a pre-check is not a fence:

* pending migration **#31** `20261231_ticket50_payment_requires_balance.sql` — a `before insert`
  trigger that refuses an instruction whose parent bill has a **known** balance that is not
  positive. `amount_due` is `NULL` for every bill a credit has never touched, so ordinary bills
  are unaffected; the guard refuses only "nothing is owed".
* `PaymentInstructionService.get_or_create` reports the same fact as a `ValueError` so the caller
  gets a sentence rather than a driver error.

This deliberately does **not** decide the open product question (whether a partly credited bill
should be paid gross or net); it refuses only the case where no answer exists.

Verified: `tests/test_ticket50_payment_requires_balance.py` (6) — an ordinary bill is unchanged; a
partly credited bill is unchanged; a fully credited bill is refused and leaves no row; a negative
balance is refused; an existing instruction can still be released after the balance drops to zero
(the guard is a create-time fact); and the service refuses first with a readable message.

### INV-F106 (Medium, corrected) — amounts that could mean two things were resolved silently

`1,234` is one thousand two hundred and thirty-four in one country and one point two three four in
another. The parser (INV-F93) resolves the form the way accounting text overwhelmingly means it —
and said nothing. A guess is acceptable; a *silent* guess reaching a payable is not.

`parse_amount_detailed()` now returns `(amount, ambiguous)`, and the OCR reconciler collects every
ambiguous value into one review warning that lists the written forms. The stored value is
unchanged; the document is flagged for a human instead of trusted.

### INV-F107 (Medium, corrected) — two currencies in one document were not noticed

A document that says `Currency: EUR` in the header and marks its total line `USD` produced a
document with one currency and no warning. `currencies_in_text()` counts the distinct currency
codes and symbols in the document text, and the reconciler warns when there is more than one.
No arithmetic check could catch this: the numbers still add up.

Related, same session: when a captured total could not be reconciled because a component was
absent, the warning said which component was missing and never **how much** the total differed.
A reviewer needs the number to find the unextracted charge; the warning now states the gap
(`"...differs from subtotal plus tax by 15.00"`).

Verified: extraction corpus grown from 22 cases / 86 fields to **28 cases / 106 fields**
(`tests/fixtures/extraction_cases.json`), adding ambiguous grouping, an unextracted freight and
service fee, a missing currency, conflicting currency indicators, a repeated invoice number in the
footer, and a delivery note that is not an invoice. All seven metrics hold: field accuracy 1.0,
incorrect extraction 0.0, missing-field detection 1.0, false acceptance 0, false review 0,
document-type accuracy 1.0, required review rate 0.4286 (6 of 19 high-confidence cases still
reviewed).

### INV-F108 (Critical, corrected) — every provider bill, invoice and payment import failed validation

The QuickBooks and Xero mappers build domain models directly from a provider payload. Both built
`Document` and `Payment` without the fields their own schemas require, and **no test ever
constructed a mapper output**, so nothing noticed:

* `Document` and `Payment` inherit `TimestampedEntity`, which requires `created_at` and
  `updated_at`; neither mapper passed them;
* `documents.file_name` and `documents.file_type` are **NOT NULL with no default**, and neither
  mapper passed them;
* `Document.source`, `document_type`, `industry` and `pipeline_stage` are required by the model and
  were not passed;
* the Xero mapper wrote Xero's own `Status` (`AUTHORISED`, `VOIDED`, …) straight into
  `Document.status`, whose enum is `document_status`.

So the first real provider payment or bill import raised `ValidationError` before any database
write. QuickBooks payments were worse: `Payment.amount` was declared `float`, so the value the
provider's JSON decoder produced would have been the recorded amount (the same defect as INV-F104,
one layer up).

Fixed:

* one helper per provider supplies the not-null fields. An imported record has no uploaded file, so
  `file_name` names the provider and the record it came from
  (`quickbooks-bill-184.json`, `xero-invoice-abc-123.json`) and `file_type` is `json` — the payload
  *is* the document. `pipeline_stage` is `complete`: the record already exists in the ERP and never
  runs our pipeline.
* timestamps come from the provider's own metadata (`MetaData.CreateTime`,
  `Metadata.LastUpdatedTime`, `Date`, `UpdatedDateUTC`) and only fall back to "now" when the
  provider sends none, so an old bill imported today stays an old bill.
* Xero's status vocabulary is **translated** at the boundary (`AUTHORISED` → `approved`,
  `DRAFT` → `pending`, `SUBMITTED` → `needs_review`, `VOIDED`/`DELETED` → `rejected`, anything
  unknown → `approved`) rather than written into a column whose enum does not contain it — the
  INV-F97 rule again.
* provider amounts go through the single guarded conversion (`wire_decimal`), so a value with more
  significant digits than a JSON number can carry is refused with a sentence instead of failing at
  the insert.

Verified: `tests/test_provider_import_mapping.py` (17) — each mapper output satisfies its model,
the provider timestamp is used instead of "now", amounts survive exactly, a 17-digit amount is
refused for both a document and a payment, Xero statuses are translated, the QuickBooks identity
fields survive, and the Xero `invoice` alias behaves like `bill`.

Still **not** verified here: a full live import against a hosted QuickBooks/Xero sandbox, which
needs hosted provider access this environment does not have.

---

## Session 20 — executable migration procedure, and the residual credit risk

### INV-F109 (High, **corrected**) — the staging runbook could not have applied the package correctly

Found by independent review of the runbook, then reproduced locally. Nine separate defects; the
first two would each have produced a schema change with no record of it:

1. `psql "$STAGING_URL" --single-transaction -f backend/migrations/<file>` runs the file's
   statements but writes **no row** to `supabase_migrations.schema_migrations`. The package would
   look unapplied afterwards, and the next operator (or `supabase db push`) would apply it again.
2. The filename's eight-digit date was assumed to be a ledger version. Eight files share a prefix,
   `version` is the ledger's primary key, and existing staging versions are 14-digit timestamps — so
   the mapping was neither unique nor consistent.
3. Five files carry their own `BEGIN; … COMMIT;`. Inside an outer transaction the inner `COMMIT`
   ends it early, so the ledger insert that was supposed to be atomic would land in a different
   transaction.
4. The preflight queried `erp_sync_attempts` (created by file #3) and
   `documents.approved_financial_version` (added by #7) *before* they exist — it raised on the very
   schema it was written for.
5. The postflight's enum query selected an undefined column (`enums`).
6. The postflight ledger check was a date range that excluded #31 and proved nothing about
   membership.
7. The postflight asserted a trigger `ticket44_capture_version` that the chain never creates.
8. The document still said "30 files", "28 of the 30 replayable", and referenced superseded addenda.
9. "If a file fails: fix forward or restore" gave no answer for the case that actually happens — an
   unknown commit outcome.

Corrected by making the procedure executable rather than prose:

* `backend/scripts/migration_package.py` derives one **execution payload** per file:
  `begin; <the file's statements> INSERT INTO supabase_migrations.schema_migrations … COMMIT;`. It
  strips only a file's own top-level `BEGIN`/`COMMIT` (recording the original and payload hashes and
  explaining the transformation), assigns unique ordered ledger versions
  (`20261205000001 … 20261205000031`), and records a unique idempotency key per file.
* `runbook-preflight-20261206.sql` runs against the **predecessor** schema: anything the chain has
  not created yet is resolved through the catalog or dynamic SQL and reported as `NOTICE … absent`;
  every real stop condition is a `RAISE` with its own sentence.
* `runbook-postflight-20261206.sql` asserts exact 31-version membership by version **and** name, the
  21 columns, the 15 triggers with instance counts, the repaired enum members, function bodies by
  **marker** (so a stale body fails), structure (generated column, no invalid index, no unvalidated
  constraint) and three data invariants.
* `staging-readiness-package-20261206.md` was rewritten around those files, with a per-situation
  failure table whose first rule is: read the ledger for that version before re-running anything.

Verified by `backend/tests/test_staging_migration_procedure.py` (17): the payload path reproduces the
plain-apply schema exactly (`97` tables, `1717` columns, `292` functions, `417` constraints, `475`
indexes, `62` triggers), a second application is refused by the ledger key and changes nothing, a
failing statement leaves no schema change and no ledger row, a failed ledger insert rolls the
migration back, an interrupted connection leaves nothing applied, and a failed file can be re-run and
the package resumed.

**The migration SQL did not change.** The package digest is still
`32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6`; only the execution procedure
changed.

### INV-F110 (High, **documented, awaiting owner decision**) — an existing payment instruction is never adjusted when its bill is credited

INV-F105 stopped a *new* instruction being created for a bill whose balance is gone. It does not
touch an instruction that already exists, and the approved financial digest does not include
`documents.amount_due`, so the release guard sees nothing wrong. Measured on the authentic schema
(current behaviour, pinned by tests rather than asserted from reading):

| Order | Result |
|---|---|
| instruction → credit | instruction stays at the **gross** amount |
| credit → instruction | instruction is created at the **gross** amount |
| instruction → credit that clears the balance | instruction stays at gross and **can be released** (`approved_for_payment`) |
| released instruction → later credit | instruction keeps its status; payment history untouched |

So a gross instruction can still be paid for a bill that was fully credited after payment
preparation. This is the residual half of the credited-bill decision and it is **not** implemented,
because it changes what the platform pays: gross-vs-net is the owner's call. The exact change set
(one migration, one service line, ~6 test changes) and the measured consequences are in
`docs/engineering/OWNER_DECISIONS_20261206.md` §4. Pinned by
`tests/test_authoritative_credit_payment_interaction.py` (9), so the behaviour cannot drift silently
in either direction.

### INV-F111 (Medium, corrected) — a fresh install could not be built from the repository

The migration directory begins at `20260926_industry_standard_org_approval_controls.sql`, and the
first statement of that file `ALTER`s `public.org_members` and references `public.organizations`. No
migration in the repository creates them: the base schema predates the directory. Restoring an empty
database and applying `backend/migrations/*` therefore fails on the first file.

`backend/tests/support/fresh_install_check.sh` now proves the working path end to end: restore the
schema-only baseline artefact, apply the 31 payloads, assert the ledger has exactly 31 rows and the
result has `97` tables / `1717` columns / `292` functions. Verified locally against the authentic
dump. What remains is publishing the baseline artefact and wiring the CI job — both owner-gated
(`docs/engineering/RELEASE_SOURCE_PLAN.md` §2–§3).

---

## Session 21 — the four owner decisions, and what implementing them revealed

### INV-F112 (High, corrected) — the published package digest would have silently dropped new migrations

`generate_contract_package.py` computed the pending-chain digest from `migrations/2026*.sql`. That
was correct for a chain that happens to sit inside one calendar year, and it meant the four session-21
migrations (`2027010*`) were excluded from the digest the contract package publishes — the file said
`31:` while the package had 34 files. A digest that quietly omits files is worse than no digest: it is
the number an approver compares.

The glob is now `*.sql` with the boundary filter (`>= 20261204_ticket5_retention_boundaries.sql`),
which is what defines the chain. Verified: the generator's digest equals
`backend/scripts/migration_package.py`'s digest over the same order
(`34:f56f1531…`), and `test_staging_migration_procedure.py` compares the manifest against the files.

### Owner decision 1 — over-receipt (implemented)

The receipt keeps the true quantity: nothing rejects or "corrects" a physical count. What was missing
was that the excess was **invisible**. Now:

* `goods_receipt_lines.over_receipt_quantity` is a **stored generated column** (derived, unwritable,
  so two writers cannot disagree);
* `ticket51_over_receipt_open(org, document)` aggregates **per order line across every confirmed
  receipt** — two deliveries of 60 against an order of 100 are one 20-unit excess — and ignores
  cancelled receipts;
* `ticket25_grant_payment_ready` refuses `payment_ready` while that excess is unresolved, returning
  `over_receipt_unresolved` with the line and quantity;
* an `over_receipt` exception resolved **or** waived by an actor unblocks it; `in_review` or a
  resolution with no actor does not;
* the matching service raises the exception so a person can act on it.

Verified: `tests/test_authoritative_over_receipt.py` (17) — exact recording, derived excess, partial
and repeated receipts, allocation conservation, voided receipts, the gate, and every resolution
permutation.

### Owner decision 2 — waiver evidence binding (implemented)

A waiver used to record who and why, not *what*. Now `invoice_exceptions` carries
`waiver_financial_version`, `waiver_processing_generation` and `waiver_stamped_at`, stamped by a
`before insert or update` trigger **from the database** at the moment of the decision — so no caller
can claim a waiver without the evidence. `ticket52_stale_waivers` reports decisions whose evidence has
moved, and both financial gates refuse them: the readiness grant returns `waiver_evidence_stale` and
payment authorization records `checks.waivers_current: false` with a review-again reason.

Three deliberate details:

* re-saving an already-waived row does **not** re-stamp it — otherwise a stale waiver could be
  refreshed into looking current;
* a **fresh** decision on the new evidence supersedes the stale one *for that finding*, so a document
  is never permanently unapprovable after a change;
* nothing is deleted: both decisions stay in the history.

Verified: `tests/test_authoritative_waiver_evidence.py` (11).

### Owner decision 3 — preview renewal (implemented)

`POST /api/v2/documents/{document_id}/preview` issues a fresh 300-second signed URL for an authorized
caller, without touching the pipeline, and distinguishes every state the client must handle: 404
other-tenant/missing, 409 quarantined, 409 archived, 409 no stored path, 409 path outside the
organization namespace, 503 object missing (**not** retryable), 503 storage outage (retryable), 403
without `documents:view`. Contract: `docs/engineering/contracts/ap-financial-contract.md` §1.
Verified: `tests/test_authoritative_preview_renewal.py` (12).

### Owner decision 4 — net payable (implemented)

A payment instruction now records the **remaining payable**, not the gross: `amount_due` once a credit
has touched the bill, otherwise the approved total. Two fences, both in the database:

* `ticket31_guard_payment_instruction` requires `NEW.amount = ticket53_remaining_payable(...)` on
  insert, and on release re-checks that the amount still equals the payable;
* `ticket50_guard_payment_balance` fires on insert **and** on the release transitions, refusing a
  bill with no balance and an amount that no longer matches;
* `create_payment_instruction_with_event` writes the payable (it wrote `total_amount`).

The correction path is cancel-and-replace; existing rows are never rewritten (the financial identity
is immutable by trigger), and a prepared instruction is never represented as a completed payment.
The approval digest is deliberately untouched — `amount_due` is not part of the approved financial
identity, and re-digesting would invalidate every approval in flight; the release check is the right
place for this rule. Verified: `tests/test_authoritative_credit_payment_interaction.py` (12), including
concurrent credit + instruction preparation (both paths take the same `for update` lock on the bill).

Still unavailable, and recorded rather than faked: **supplier credits are not sent to the ERP.** The
provider work and its acceptance are named in `WORKSTREAM_STATUS.md`; locally the balance and release
rules prevent a second settlement.

### Deployment notes added to the runbook

The chain is now 34 files. #32 is the only one that rewrites a table (a stored generated column on
`goods_receipt_lines`), #33 and #34 replace function bodies, and #34 must ship **with or before** the
API — an older API prepares the gross amount and the new trigger refuses it.

### INV-F113 (Medium, corrected in flight) — the waiver was bound to the wrong digest

The first implementation of decision 2 stamped the waiver with `ticket23_financial_digest`, the
**approval** digest. That digest also covers `invoice_codings` and the allocation views, so the
end-to-end waiver journey (`test_ap_journey_postgres.py::test_journey_7`) began refusing a
legitimately waived invoice — because coding an invoice *after* the match review is the normal order
of work, not a change of evidence.

The waiver is a decision about the **document's financial content**: its header amounts, currency,
vendor and line items. A purpose-built `ticket52_waiver_evidence_digest(org, document)` now covers
exactly that. Consequences:

* a variance waiver survives GL coding, allocation and approval — which is what a controller expects;
* a changed amount, quantity, price or currency still invalidates it;
* the approval digest is left alone. Re-digesting approvals to carry `amount_due` or waiver facts
  would invalidate every approval in flight and would conflate two different questions ("what was
  approved" vs "what was waived").

Verified by both the focused module (11) and the end-to-end journey, which now passes unchanged.

### Workstream A9 — what "durable dispatch" actually required

The refusal was correct while no dispatch contract existed. Writing one turned out to require no new
infrastructure: extraction polls `documents.status='pending'` and analysis polls
`documents.status='ocr_complete'` (`DocumentRepository.list_pending_ocr`/`list_pending_analysis`), so
a committed state transition *is* a durable dispatch — the request process schedules nothing, and a
dispatcher that dies after the commit leaves the row where the next poll finds it. Staleness is
handled by the existing capture fence (`capture_version`), not by a timer.

The one gap that remained was a worker dying **between** claiming and finishing: the status stays at
`ocr_running`/`analysis_running`, which no poller reads. `ticket54_requeue_stalled_processing`
requeues exactly those rows every five minutes, with a `for update skip locked` selection and an
update fenced on the status it observed. 18 cases in `test_authoritative_document_dispatch.py`.

---

## Session 22 — final release gate: four targeted questions, three defects

An independent reviewer asked four specific questions about the session-21 work. Reproducing each one
before changing anything was the whole point: three reproduced, one was already protected. All four
now live in `backend/tests/test_authoritative_release_gate_fences.py` (8).

### INV-F114 (High, corrected) — a resolved over-receipt authorized any later, larger over-receipt

`ticket51_over_receipt_open` reported `resolved: true` when **any** authorized `over_receipt`
exception existed on the document. So: a vendor delivers 60 against an order of 50 (excess 10); a
controller resolves a 10-unit over-receipt; a second delivery of 100 arrives, making the excess 110 —
and the payment gate still saw `resolved: true` and granted `payment_ready` for 110 units nobody
reviewed. Owner decision 1 says the resolution must support *the* excess that is being approved.

The decision is now stamped with the evidence it reviewed: `invoice_exceptions.over_receipt_scope`
(`{excess_quantity, excess_lines, lines:{line_id: qty}, stamped_at}`), written by the `before insert
or update` trigger `ticket51_stamp_over_receipt_scope` from the database. `resolved` is true only when
a decision's stamped scope covers the **current** excess, per order line and in total. Re-saving a
decided row does not re-stamp it, so a stale decision cannot be refreshed into looking current, and
`ticket51_over_receipt_open` now also reports `covered_quantity` and `stale_resolutions` so the refusal
explains itself.

### INV-F115 (High, corrected) — a waiver ignored receipt and purchase-order evidence

The waiver was bound to the document's financial evidence (header + line items), so a waiver of a
quantity variance stayed "current" when the receiving clerk recorded another delivery, or when the
order's quantity changed — precisely the events that decide whether the variance still means what the
reviewer thought. `ticket52_waiver_evidence_digest` now also hashes the purchase-order lines
(quantity, price, amount) and the confirmed received quantity per order line. A price-only waiver is
untouched by an unrelated document edit (proved by a test that edits `documents.notes` and expects the
waiver to stay current), which is the material/immaterial line this session already had to get right
once (INV-F113).

### INV-F116 (High, corrected) — stalled-process recovery did not supersede the run it replaced

`ticket54_requeue_stalled_processing` moved a dead run's document back into the queue but left
`capture_version` alone. The presumed-dead worker still held that version, so when it finally finished
its `ticket44_persist_capture(..., expected_version)` succeeded — `stored: true` in the reproduction —
and overwrote whatever the replacement run had produced. A requeue is now a new processing generation:
the sweep increments `capture_version`, so the obsolete run is refused with `superseded_capture` and
its report is visible rather than silently winning. The sweep's own update stays fenced on the state
it observed.

### The fourth question — already protected, now demonstrated

A credit and a payment-instruction release: `apply_vendor_credit_with_audit` takes `for update` on the
document; `ticket31_guard_payment_instruction` takes `for share` on the same row before any release, so
the release genuinely blocks (proved by observing `wait_event_type='Lock'` for the releasing session
while the credit holds the row), and the money comparison in `ticket50_guard_payment_balance` runs in a
volatile trigger, so it reads a fresh snapshot after the wait. The reproduction asserts the release
waits **and** that the instruction is still `requested` with the bill's payable now 400.00. No code
change was needed; the two-session test now proves it instead of asserting it in prose.

### INV-F117 (High, corrected) — 124 Python advisories and 20 Node vulnerabilities in the release

`pip-audit` and `npm audit` had never been run, and the package set that had shipped for many sessions
carried reachable advisories in `pyjwt` (JWT verification), `starlette` (ASGI layer), `pillow`
(untrusted upload decoding), `cryptography` (provider-token sealing), `urllib3` and `next` (routing).
Seventeen Python pins and `next` were raised; the second scan pass showed six "fix versions" had been
superseded again (e.g. `pillow` 12.3.0 → 13.0.0), so the pins are the versions that made the scanner
report **zero**, not the versions an advisory listed. `tests/test_dependency_floor.py` (19) keeps the
installed set and the pins from drifting back below the scanned floor. Details:
`docs/engineering/DEPENDENCY_SCAN_STATUS.md`.
