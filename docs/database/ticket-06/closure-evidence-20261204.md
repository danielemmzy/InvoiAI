# Ticket 6 — observability and operator surface evidence

## Subsequent local work (same date)

- Both operator endpoints now reject blank, non-ASCII, duplicate/combined
  and malformed keys without raising a 500. The HTTP loopback rejection test
  proves safe failure metadata with no receiver URL secret in logs or JSON.
- `OPS_METRICS_DB_PATH` adds a host-local SQLite WAL collector. Three separate
  writer processes and the actual HTTP scrape returned 75 cumulative worker
  samples, a weighted mean of 30 ms, max of 50 ms, and a timestamped gauge;
  a corrupt file returned no-store 503 without breaking ordinary requests.
  This does not claim a hosted monitoring integration or cross-host shared file.
- Verified event timestamps supply webhook lag before dispatch. Invalid,
  unverified or future timestamps do not create fake zeroes. A failure at
  the actual Stripe dispatch seam used the safe error contract without
  propagating the raw provider payload into the response or app logs.
- Request/validation/error logging now uses route templates, and public
  metrics include requests rejected by the ingress/size gates. Raw Uvicorn
  access logging is disabled. Hosted proxy/log sink settings are unverified.
- Focused `pytest` across operations, collection, execution logging,
  observability and inherited error contract: **50 passed**, one deprecation
  warning. Collector tests passed on three consecutive reruns; Ruff passed.
  All settings were synthetic. Queue/billing instrumentation is tracked
  independently in the current checkpoint; no hosted alert was sent.

## December 5 local regression update

- Broad isolated regression: 29 test files, 285 passed, one dependency warning, 14.85 seconds. Includes all Ticket 6 test modules and adjacent storage, authentication, billing, provider and worker contracts. Not the complete backend suite; no hosted acceptance claimed.

- QuickBooks and Xero pending-worker failure logs no longer include raw exception traces. Two regression failures reproduced before correction; adjacent provider and worker suite passed 67 tests with one dependency warning. Hosted provider and log-sink verification remain open.

- Bill synchronization success metrics now require local confirmation and successful cleanup; two double-counted failure paths reproduced and fixed. Adjacent provider suite: 79 passed.
- Credential redaction now normalizes key spelling and covers API keys, cookies, camel-case credentials and nested tuples. Regression reproduced before correction. Combined Ticket 6 suite: 72 passed, one dependency warning; targeted Ruff passed.
- These checks do not establish comprehensive log-sink redaction or hosted acceptance. No hosted writes.

## Independent integration verification

- Analysis queue timestamp migration and worker observation verified against disposable PostgreSQL and synthetic queue records.
- Billing scheduler, billing source collection, shared metrics and all four queue instrumentation paths passed focused regression tests.
- Worker logging regression reproduced raw synthetic provider and persistence diagnostics; base and analysis worker logging now omit exception traces while preserving failure handling.
- Combined focused suite: 67 passed, one existing deprecation warning; targeted Ruff passed in the isolated VPS runner.
- The historical remaining-work items below for queue/billing/host-local collection have advanced locally; hosted topology, alert delivery, wider log audit and migration approval remain open.

## Recovered work unit (historical snapshot)

Status: **in progress (local only)**. Ticket 4, which gated Ticket 6, reached its
staged acceptance decision on 2026-12-04
(`docs/database/ticket-04/ticket-04-hosted-acceptance-decision-20261204.md`).
This record covers the recovered Ticket 6 work unit and does not claim ticket
closure, deployment, or hosted alert delivery.

## What was recovered and repaired

The working tree already contained `backend/tests/test_ticket6_operations.py`
(untracked) plus a committed `backend/app/routers/ops.py` that authenticated the
operator routes with an organization member session (`audit:view`). The
recovered test encoded the intended design: a dedicated operator key, fail
closed, with a delivered test alert and `no-store` metrics. Running it failed:

```
ValueError: "Settings" object has no field "ops_api_key"
```

Changes made:

| File | Change |
|---|---|
| `backend/app/core/config.py` | Added `ops_api_key: str = ""`. Empty keeps the operator surface closed. |
| `backend/app/routers/ops.py` | Replaced the member-session dependency with a constant-time `X-Ops-Key` check that fails closed when unconfigured; metrics responses send `Cache-Control: no-store`; the test alert uses the dedicated runbook anchor. |
| `backend/app/services/observability/alerts.py` | Added `ALERT_RUNBOOKS["alert_delivery"]`. |
| `docs/OPERATOR_RUNBOOKS.md` | Documented `OPS_API_KEY`, the fail-closed rule, no-store, and a new `#alert-delivery` runbook section. |

Rationale for the gate: metrics must be readable during an incident in which
customer auth or a tenant database is degraded, so a member session is the wrong
credential. The surface also must not be exposed publicly, and it is not a
customer route.

## Verification

Environment: repository `.venv` (Python 3.13.9), `INVOIA_ENV_FILE=/dev/null`,
synthetic inline settings only. No `.env`, staging connection, deployment or
commit.

```sh
cd backend
../.venv/bin/python -m pytest tests/test_ticket6_operations.py tests/test_observability.py -q
```

Result: **8 passed** (previously 1 failed). Coverage in that run:

- missing and wrong `X-Ops-Key` return 403 on both `/ops/metrics` and
  `/ops/alerts/test`, and no alert is emitted;
- with the correct key, the test alert is delivered to a real loopback HTTP
  sink (`202`), carrying `name`, `severity`, `summary`, `runbook`, `owner` and
  `occurred_at` only;
- `ALERT_OWNER` is surfaced as the alert owner;
- the runbook link resolves to `#alert-delivery`;
- `/ops/metrics` responds with `Cache-Control: no-store`;
- redaction removes bearer tokens, OTPs, passwords and refresh tokens
  recursively, and no secret reaches the alert body.

```sh
cd backend
../.venv/bin/python -m ruff check app/routers/ops.py \
  app/services/observability/alerts.py app/core/config.py
```

Result: **All checks passed.**

This is loopback delivery through the real FastAPI route, not a production
webhook receiver.

## Acceptance-criteria state

| Criterion | State | Basis |
|---|---|---|
| Metrics and structured logs cover API latency/errors, queue age, OCR/extraction failures, provider sync by provider, webhook lag, notifications, plan usage, seat usage, trial state, allowance usage | **Partial** | API latency/errors (`app/middleware/request_logging.py`), provider sync (`bill_sync_worker`), extraction (`ocr_worker`), webhooks (`integration_webhooks`), notifications (`notification_worker`) and quota/redaction helpers are wired or unit-tested. `record_queue_age`, `record_billing_state` and `record_quota_state` exist in `app/core/observability.py` but are **not emitted** by any scheduler/worker path, so queue age and billing/quota state are not yet observable. |
| Alerts have a named owner and a runbook | **Pass (local)** | `ALERT_OWNER` is surfaced in the payload; `ALERT_RUNBOOKS` maps every alert class to a section in `docs/OPERATOR_RUNBOOKS.md`. |
| Runbooks cover stuck workers, provider outage, webhook replay, restore, customer-data deletion, secret rotation | **Pass (documented)** | `docs/OPERATOR_RUNBOOKS.md`; quota/allowance is also covered. |
| A test alert is delivered end to end | **Pass (loopback only)** | Real FastAPI route → real HTTP loopback receiver, 8 passing tests. A production receiver requires deploying with `ALERT_WEBHOOK_URL` and `OPS_API_KEY`, which is an external deployment gate. |
| Logs never contain tokens, OTPs, raw documents, or provider payloads | **Partial** | `redact()` is tested and alert payloads are covered; the wider logging path is asserted by the existing error-contract/provider-fault suites, not by a new retention or log-sink audit. No production log store was inspected. |

The proposal checkboxes remain unchecked in `docs/AP_MVP_TICKET_PROPOSAL.md`
except where stated there explicitly.

## Remaining work before Ticket 6 can close

1. Emit `queue_age_seconds` from each worker/scheduler queue (AP outbox,
   OCR, analysis, notifications) and add a test proving the gauge appears.
2. Emit `billing_seats`, `billing_allowance` and quota state from the
   plan/usage path, including trial state; avoid per-tenant label explosion.
3. Wire a real collector: the registry is process-local and resets on restart,
   so it cannot back production alert thresholds as-is.
4. Deploy with `OPS_API_KEY` and `ALERT_WEBHOOK_URL` and deliver one test alert
   to the production receiver; record the result as hosted evidence.

## Boundaries preserved

- No frontend, schema, migration, or customer-facing route changed.
- The operator surface does not grant tenant data access; it returns only the
  process-local metric snapshot.
- No credentials, connection strings, dumps, or generated artifacts added.
- Nothing committed, pushed, merged, or deployed.
