# Release-candidate source inventory — 2026-12-06 (session 21; supersedes the session-20 figures)

The VPS working tree carries changes from several agents and is **not** a commit. This document
is the precise list of what a staging deployment would consist of, so that what was tested is
what is shipped. Nothing here is committed, pushed, merged or deployed.

## 1. Fingerprints

| Scope | Files | SHA-256 |
|---|---|---|
| `backend/app` (application) | 534 | `302cc67b3eb885cba4308928ce09b26f32541ca40b1f2eb79105e41d15574769` |
| `backend/tests` (evidence) | 292 | `b2965136b710d31812b74b876595064473985079a8358e4c8353be9baa8590af` |
| `backend/scripts` (operator tooling) | 11 | `cbe21791baeb13efa29e503fd94a8f879b943b73bca75e22adb508818cf8bbb1` |
| `backend/migrations` (all, incl. deployed) | 113 | `24137edb191e1cb4bdab49eab21502449b6a22518b60024f789ce7da05361af0` |
| Pending migration chain (31 files, deployment order) | 31 | `32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6` |
| Client-visible surface (`app/routers`, `app/schemas`, models, enums, permissions, plan, main) | — | `f64c90016a5c970f57c20489b059698aba289d3232689fd6fdecb954fdc0c060` (`docs/engineering/contracts/contract-manifest.json`; 174 paths / 206 operations / 123 schemas — one route added: `POST /documents/{id}/preview`) |

Recipe for each: SHA-256 over `<relative path>\0<file bytes>\0` for every file in the scope, in
sorted path order. The migration-chain digest is the documented package recipe
(`<filename> <sha256(file)>\n` per file, deployment order).

## 2. What must ship

### 2.1 Application

`backend/app/**` — 534 files. Session 21 adds `app/services/document/document_processing_service.py`.

| Area | File(s) | Session-19 defect |
|---|---|---|
| money read guard | `app/services/ap/money.py` (`wire_decimal`, `_from_float_with_places`) | INV-F104 |
| document models | `app/models/domain/document.py` (`MONEY_FIELDS`, `LINE_MONEY_FIELDS`, exact-decimal validators) | INV-F104 |
| extraction ambiguity | `app/services/extraction/number_parsing.py` (`parse_amount_detailed`, `currencies_in_text`) | INV-F106, INV-F107 |
| provider mappers | `app/integrations/quickbooks/mapper.py`, `app/integrations/xero/mapper.py`, `app/models/domain/payment.py` (`Payment.amount` → `Decimal`) | INV-F108 |
| OCR reconciler | `app/services/ocr/ocr_service.py` (ambiguity + multi-currency warnings, gap in the total warning) | INV-F106, INV-F107 |
| payment instructions | `app/services/payment/payment_instruction_service.py` (balance refusal) | INV-F105 |

Session 19 migrations that must ship with the chain: `20261231_ticket50_payment_requires_balance.sql`.

Session 20 changed **no application file and no migration**. It added operator tooling and evidence:
`backend/scripts/migration_package.py` (payload builder), `backend/scripts/bundle_frontend_contracts.py`
(sanitised handoff), `backend/tests/support/fresh_install_check.sh` (fresh-install verification), the
runbook SQL pair under `docs/database/ticket-03/`, and two test modules
(`test_staging_migration_procedure.py`, `test_authoritative_credit_payment_interaction.py`). The
package digest is unchanged: `32700e64…`.

The session-18 changes are in:

| Area | File(s) | Session-18 defect |
|---|---|---|
| upload routes | `app/routers/documents.py` | INV-F88 (replay of a lost race reported as a bad key) |
| upload service | `app/services/document/document_upload_service.py` | INV-F88 (same, classification at the raise site) |
| ERP sync API | `app/routers/erp_sync.py` | machine-readable retry refusals, missing failure descriptions |
| email intake | `app/services/ap/email_intake_service.py` | INV-F91, INV-F92 |
| number parsing | `app/services/extraction/number_parsing.py` (new) | INV-F93 |
| extraction engine + OCR service | `app/services/extraction/extraction_engine.py`, `app/services/ocr/ocr_service.py` | INV-F93 (both now use the shared parser) |
| billing processor | `app/services/billing/stripe_event_processor.py` | INV-F96, INV-F97, INV-F100 |
| billing service / repository | `app/services/billing_service.py`, `app/repositories/organization/subscription_repository.py`, `app/repositories/organization/organization_repository.py` | INV-F96, INV-F98 |
| event model | `app/models/domain/stripe_event.py` | INV-F95 |
| enums | `app/core/enum/database.py` | INV-F97, INV-F98 |
| password reset | `app/routers/auth_v2.py`, `app/services/auth/mfa_security.py` | INV-F102 |
| OCR recovery | `app/services/document/ocr_recovery_service.py` (new), `app/scheduler/periodic_jobs.py` | INV-F103 |

### 2.2 Migrations

The 30-file pending chain (see the controlled staging package). Two files grew in place this
session (#21) and two were added (#27 supplier credits, #28 quarantine status); #29 and #30 add
billing columns and subscription states.

### 2.3 Configuration

No new setting is required by this session's changes. The existing required settings for a
staging deployment are unchanged: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`,
`AP_EMAIL_WEBHOOK_SECRET`, the Stripe keys and prices, `REDIS_URL`, storage credentials.
`AP_EMAIL_WEBHOOK_SECRET` must be set — without it inbound email answers `503` by design.

### 2.4 Tests and evidence

`backend/tests/**` — 281 files. New this session:

| File | Tests | What it proves |
|---|---|---|
| `test_authoritative_upload_contract.py` | 21 | the exact upload matrix the frontend is being handed |
| `test_authoritative_erp_history_api.py` | 24 | ERP history truthfulness and the retry eligibility matrix |
| `test_contract_documentation.py` | 13 | the contract documents match the served API |
| `test_authoritative_migration_idempotency.py` | 7 | the 30-file chain applied twice over data |
| `test_authoritative_vendor_credits.py` | 13 | supplier credit allocation, cancellation, concurrency |
| `test_authoritative_email_webhook_recovery.py` | 11 | the signed webhook path and its failure modes |
| `test_authoritative_billing_lifecycle.py` | 9 | upgrade / downgrade / cancel / reactivate / rollover |
| `test_number_parsing.py` | 36 | localised amount parsing |
| `test_extraction_quality.py` | 46 | the 22-case ground-truthed corpus and its metrics |

Support: `tests/support/authoritative_template.sh` (chain order), `tests/support/authoritative_db.py`,
`tests/fixtures/extraction_cases.json`, `backend/scripts/generate_contract_package.py` (new).

## 3. What must NOT ship as part of this candidate

| Item | Why |
|---|---|
| `docs/**` working-tree changes | documentation only; harmless but not a deployment input |
| `frontend/**` changes (13 entries in the working tree) | another agent's work, out of scope, not reviewed here |
| `.agents/**`, `scripts/**` (repo root), `tests/` (repo root), `.github/**` | tooling and CI for other agents |
| `session-*.md` at the repo root | stray session notes, not a deliverable |
| any `.env*`, dumps, backups, logs, `.scratch/` | never committed, never shipped |
| `backend/migrations/*.sql` other than the 30-file chain | 78 further files are already applied to staging; re-running them is forbidden (§7.2 of the package addendum) |

## 4. Cross-agent dependencies

* `backend/app/routers/documents.py` is another agent's rewrite which this session edited (Phase I
  identity, INV-F88 replay). The file must ship as a whole, not as a patch: re-applying either
  version alone loses the other's work.
* `backend/app/core/supabase.py` (another agent) introduced a request-scoped database resolution
  used by the upload path; the tests here run through it.
* Ticket 6 (ChatGPT) observability work touches `app/core/observability.py`; this session did not
  modify it.
* The frontend branch `feat/stitch-frontend-integration` is **not present** in this clone, so the
  contract comparison was produced as `docs/engineering/contracts/` rather than as a diff.

## 5. Verification state

The full suite is run against this exact tree with the authoritative environment configured; the
result is recorded in `docs/engineering/ACTIVE_WORK_CHECKPOINT.md`. The authoritative suites build
their database from `tests/support/authoritative_template.sh`, which applies the same 30 files in
the same order as the package, so a passing authoritative run is a statement about the code *and*
the chain that will be deployed.

**Nothing is committed.** `git status` still shows the working tree as the only record.
