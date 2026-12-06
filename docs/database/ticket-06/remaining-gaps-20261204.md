# Ticket 6 — remaining acceptance gaps (independent review, 2026-12-04)

Owner: ChatGPT (Hermes continuation). This review is read-only: **no source file
in Ticket 6's lane was modified**, to avoid overlapping concurrent edits. It
reports what is already verified, what is genuinely missing locally, and what is
an external hosted gate the owner must close.

## Verified in the current tree (do not redo)

| Requirement | Evidence |
|---|---|
| Fail-closed `X-Ops-Key` operator surface, no-store metrics | `backend/app/routers/ops.py`, `backend/tests/test_ticket6_operations.py` |
| Constant-time key compare; malformed/blank/non-ASCII keys do not 500 | same |
| Local alert delivery through the real route to a loopback receiver | `backend/tests/test_ticket6_operations.py`, `backend/app/services/observability/alerts.py` |
| Shared host-local metrics collector with weighted timings and gauges | `backend/app/core/shared_metrics.py`, `backend/tests/test_ticket6_metrics_collection.py` |
| Webhook timestamp lag, no fake zeroes for invalid/unverified/future events | `backend/app/routers/integration_webhooks.py`, `backend/tests/test_ticket6_execution_logging.py` |
| Route-template logging, no raw paths, safe error propagation | `backend/app/core/{logging,error_handler}.py`, `backend/app/middleware/request_logging.py` |
| Queue age emitted for `ap_outbox`, `ocr`, `analysis`, `notifications` | `backend/app/workers/_queue_age.py` + call sites |
| Billing gauges: seats, allowance, trial state, quota state | `backend/app/core/observability.py:221-227`, `backend/app/services/billing/observability.py:100-125`, scheduler binding `periodic_jobs.py:90-124` |
| Provider sync failure logs sanitized (Xero/QuickBooks/bill sync/notification) | provider worker tests in the checkpoint |
| Runbooks for stuck workers, provider outage, webhook replay, restore, customer-data deletion, secret rotation | `docs/OPERATOR_RUNBOOKS.md` sections |

## Outstanding local gaps (owner action, no dependency on me)

1. **No alert threshold evaluation exists.** `backend/app/services/observability/alerts.py`
   exposes only `send(alert)`; nothing reads the metric snapshot and decides that
   queue age, provider failures, webhook lag, quota or trial state has breached a
   threshold. The proposal's "alerts" bullet is satisfied only for delivery, not
   for firing. Needs: threshold definitions with an explicit owner per signal,
   hysteresis/deduplication to avoid alert storms, and a test proving a breaching
   snapshot produces exactly one alert and a recovered snapshot produces none.
2. **Quota state is counted, not gauged.** `record_quota_state` increments
   `quota_state_total{state=…}` per collection while
   `billing_quota_workspaces{plan,state}` is a fleet gauge. Confirm which one the
   runbook and thresholds reference, otherwise a per-collection counter will be
   misread as a current value.
3. **Collector topology is still host-local.** `OPS_METRICS_DB_PATH` (SQLite WAL)
   does not aggregate across hosts or containers. Before thresholds can back a
   production alert, the owner must state the deployed topology (single host,
   shared volume, or an external scrape) and record that decision in
   `docs/OPERATOR_RUNBOOKS.md#shared-metrics-collector`.
4. **Log-sink redaction is asserted, not audited.** `redact()` is unit-tested and
   worker/provider paths were sanitized, but no test walks the module list
   asserting every `logger.*` call site is free of raw payloads. A static
   regression (source scan over `app/`) would close this without a hosted store.
5. **Trusted-proxy and worker isolation contract is missing from the runbook.**
   INV-F11 in the [findings register](../../engineering/FINDINGS_REGISTER_20261204.md):
   rate-limit keys depend on `get_remote_address`/a gateway header and the trusted
   worker requires network isolation that no check enforces. Ticket 6 owns the
   operational half: document `FORWARDED_ALLOW_IPS`, loopback binding, and
   `TRUSTED_WORKER_KEY` rotation, and fail closed when a forwarded header arrives
   from an untrusted peer.

## External hosted gates (cannot be closed locally)

1. Deploy with `OPS_API_KEY`, `ALERT_WEBHOOK_URL` and the collector path set, then
   deliver one real alert to the production receiver and record the receipt.
2. Scrape `/ops/metrics` from the deployed collector under real traffic and record
   actual queue age, provider sync, webhook lag, notification, seat, trial,
   allowance and quota values.
3. Read a production log store and confirm no token, OTP, raw document or provider
   payload is present.
4. Approve the queue-timestamp migration and deploy it if it is not yet applied
   (currently verified only against disposable PostgreSQL).

Ticket 6 therefore stays **in progress**: local engineering is largely done, but
threshold firing, collector topology, the proxy/isolation runbook and all hosted
evidence remain open. Nothing here is a blocker for Ticket 5 or for the accounting
tickets in `INV-F01`–`INV-F05`.
