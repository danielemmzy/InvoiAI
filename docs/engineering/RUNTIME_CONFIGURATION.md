# Runtime configuration — what starts the process, and what only an acceptance run needs

Derived from `backend/app/core/config.py` (the authoritative settings model) and the code paths that
refuse to run without a value. **No values are recorded here** — only names, whether they are
required, and what breaks without them.

Three levels, deliberately separated:

* **A — required to start.** The process raises at import/startup without it.
* **B — required for the feature.** The process starts, the feature stays disabled or fails closed.
* **C — required for provider acceptance.** Needed to prove the integration against a real provider;
  nothing in normal operation depends on it.

## A. Required to start (API and workers)

| Setting | Why |
|---|---|
| `SECRET_KEY` | token signing; settings validation fails without it |
| `SUPABASE_URL` | every database call |
| `SUPABASE_ANON_KEY` | client-scoped calls |
| `STRIPE_SECRET_KEY` | settings validation |
| `STRIPE_WEBHOOK_SECRET` | settings validation |
| `SUPABASE_SERVICE_KEY` | service-role calls: the fenced RPCs, the ledger reads, worker writes. Empty means the API starts but every privileged path fails closed |

`INVOIA_ENV_FILE` selects a non-default environment file (a test isolation affordance). `ENVIRONMENT`,
`DEBUG`, `PROCESS_ROLE` (`api` | `worker` | `scheduler`), `API_HOST`, `API_PORT`, `LOG_LEVEL`,
`CORS_ORIGINS` shape the process but do not gate it.

## B. Required for a feature

| Setting | Without it |
|---|---|
| `REDIS_URL`, `REDIS_MAX_CONNECTIONS` | queues unavailable; workers idle. `API` still serves |
| `SCHEDULER_LOCK_ENABLED` / `..._TTL_SECONDS` / `..._FAIL_OPEN` | only one scheduler may reconcile; fail-open means two schedulers can both run |
| `QUEUE_NAME_DEFAULT` / `_AI` / `_SYNC` / `_EMAIL`, `WORKER_CONCURRENCY` | queue routing |
| `DB_THREAD_POOL_SIZE` | blocking database calls run on a smaller pool |
| `TRUSTED_WORKER_URL`, `TRUSTED_WORKER_KEY` | internal worker calls are refused |
| `AP_RECOVERY_LEASE_SECONDS`, `_MAX_ATTEMPTS`, `_SWEEP_LIMIT` | recovery sweep timing (defaults are the reviewed values) |
| `AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, `OPENAI_API_KEY` / `GEMINI_API_KEY` / `GROQ_API_KEY` / `LOCAL_API_KEY` | extraction falls back to the heuristic path; `AI_PROVIDER=disabled` is an explicit, supported state |
| `AP_GL_AI_ENABLED` | account coding stays deterministic |
| `AP_EMAIL_WEBHOOK_SECRET`, `AP_EMAIL_INBOUND_DOMAIN` | the inbound email webhook refuses every request (signature check) |
| `SMTP_HOST` / `PORT` / `USERNAME` / `PASSWORD` / `SENDER_NAME` / `SENDER_EMAIL` | notification delivery is skipped |
| `STORAGE_BUCKET` | uploads fail closed |
| `ATTACHMENT_CLAMD_SOCKET` | virus scanning is skipped when empty; the five ClamAV tests are the opt-in proof |
| `MAX_FILE_SIZE_MB` | request limit |
| `STRIPE_PRICE_*` | plan changes cannot map a price to a plan |
| `GOOGLE_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Google Drive import unavailable |
| `QUICKBOOKS_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` / `_ENVIRONMENT` | QuickBooks connection unavailable |
| `XERO_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | Xero connection unavailable |
| `TOKEN_ENCRYPTION_KEY` | stored provider tokens cannot be encrypted/decrypted (the script `generate_token_encryption_key.py` produces one) |
| `OTP_HASH_SECRET`, `OTP_*` | email OTP verification fails closed |
| `ACCESS_TOKEN_EXPIRE_MINUTES`, `REFRESH_TOKEN_EXPIRE_DAYS`, `PASSWORD_RESET_EXPIRE_MINUTES` | token lifetimes |
| `ENABLE_DOCS`, `ENABLE_OPENAPI` | `/docs` and `/openapi.json` (the contract package is generated from the app, not the served schema) |

## C. Required only to prove provider acceptance

| Provider | Needed | Proves |
|---|---|---|
| QuickBooks | sandbox company + OAuth app + a bill/invoice/payment | the real import path (INV-F108 is proved locally; the sandbox proves the wire) |
| Xero | demo company + OAuth app | same, plus the status translation |
| Stripe | test-mode key + a webhook endpoint reachable from Stripe | the real event delivery and the allowance change |
| SMTP | a mailbox or a local catcher | notification delivery |
| Object store | a bucket with the signed-URL policy | 300-second URL issue and renewal |
| ClamAV | `clamd` socket | the five skipped scanner tests |
| OCR provider | provider credentials | real extraction accuracy (B8) |
| Postgres | the hosted instance | the chain, the RPCs, real row counts |
| Redis | the hosted instance | the scheduler lock under two processes |
| Observability (Ticket 6) | the team's collector | metrics/traces — owned by ChatGPT's Ticket 6 work |

## What this session verified

* The settings model refuses to construct without `SECRET_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (they have no defaults); every other setting has a
  default, which is why the process starts in a degraded-but-safe state.
* A missing `SUPABASE_SERVICE_KEY` degrades to "privileged paths fail closed" rather than "privileged
  paths silently use the anon key": the fenced RPCs are service-role only and raise otherwise.
* `.env.test` (used by the suites) sets synthetic values only; no real credential exists in the
  repository.
