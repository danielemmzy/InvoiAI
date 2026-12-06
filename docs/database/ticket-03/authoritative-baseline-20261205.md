# Authoritative staging baseline and complete chain rehearsal — 2026-12-05

Status: **read-only staging export executed; complete chain rehearsed locally on a
matching engine; NO hosted migration applied.** This document supersedes the
"no baseline available" limitation recorded in
`controlled-staging-package-20261205.md` §4 and in earlier reports.

Authorization for this work: session 15 directive (temporary expansion of the database
engineering role while Hermes is unavailable). Production project
`lyjvctomtlqqqivjjrzc` was never contacted.

## 1. Connection verification before the export

| Check | Result |
|---|---|
| Host | `db.woobcttpojvnegwnheds.supabase.co` (project reference `woobcttpojvnegwnheds`) |
| Production reference present in the host | no |
| TLS | `sslmode=verify-full` against the pinned Supabase root CA (`supabase-root-2021.pem`); server verified, `pg_stat_ssl.ssl = true` |
| Server version | PostgreSQL **17.12** |
| Client | PostgreSQL **17.12** (matching major, from the existing pgtools bundle) |
| Sessions | `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` for every catalog query |
| Credential handling | `PGPASSFILE` in a private 0700 directory (0600 file); never in argv, logs or the repository |
| Data read | none: schema-only export plus catalog and ledger metadata (no table rows, no customer data) |

The export lives outside the repository at
`~/.local/share/invoiai/baseline-20261205T220147Z/` (mode 0700):

| Artifact | Content | SHA-256 |
|---|---|---|
| `staging-public-schema.dump` | `pg_dump --schema-only --format=custom --schema=public` | `f7dfda4fb6810453b6bdf621a45a7591405bf593cdacbabcd41594a9fa1a04ab` |
| `ledger.txt` | 53 migration-ledger rows (`version`, `name` only — no SQL payloads) | private |
| `cols.txt`, `catalog.txt`, `roles.txt` | column types/defaults/nullability, function signatures + owners + `search_path`, triggers, policies, RLS flags, role attributes | private |

Neither the dump nor the catalog captures contains rows, tokens, keys or vault contents.
Definitions were reviewed for embedded literals: the exported `public` schema contains no
credential material (function bodies reference `auth.uid()`/`vault.*` by name only).

## 2. Authoritative facts the local work had been guessing about

| Fact | Authoritative value | What it changes |
|---|---|---|
| `documents` columns the model did not declare | `ap_status`, `ap_enabled`, `ap_match_mode`, `amount_paid`, `amount_due`, `match_status`, `two_way_match_passed`, `three_way_match_passed`, `match_exception_count`, `gl_coding_status`, `erp_bill_id`, `erp_synced_at`, `payment_ready_at`, `goods_receipt_id`, `purchase_order_ids`, `goods_receipt_ids`, `priority`, `tags`, `processing_*`, `provider`, `last_synced_at`, `external_updated_at`, `matching_tolerance_override` | INV-F61 (Critical): every document read was a `ValidationError` |
| NULLability | `documents.file_url` and `documents.external_source_data` are nullable; `integration_connections.access_token` is nullable | INV-F67 |
| `org_members.role` | enum `org_role`, default `member`; `org_members.id` has `extensions.gen_random_uuid()` | the invitation RPC works because PL/pgSQL assigns `text` into an enum; the earlier harness needed an explicit cast |
| `invoice_exceptions.variance` / `.details` | already `text` / `jsonb` | migration #18 is a guard, not a change, on this database |
| `goods_receipts` | already has `voided_at`, `voided_by`, `void_reason` **and** `idempotency_key` | INV-F60 (session 14) and INV-F66 (this session) were live defects |
| `chart_of_accounts.tax_type` | **absent** (arrives with pending #6) | declaring it is safe: a missing column leaves the model default |
| `ap_approval_group_members.org_id` | present, `NOT NULL`, filled by trigger | INV-F62 was live |
| `vendors` | `last_synced_at`/`external_updated_at` (not `synced_at`/`last_modified_external`), `credit_limit`, `normalized_name` is a **generated column**, `monthly_spend_trend` defaults to `'[]'::jsonb` | INV-F68 |
| Extensions | `vector`, `pg_trgm`, `unaccent` live in **`public`**; `pgcrypto`, `uuid-ossp`, `pg_stat_statements` in `extensions`; `supabase_vault` in `vault` | the local restore must install them in the same schemas |
| Ledger | 53 rows, last `20261204102949 ticket4_embedding_caller_read`; **no row for any of the 22 pending files** | the pending chain is genuinely unapplied |
| Privilege drift | `anon`/`authenticated` still hold `TRUNCATE, REFERENCES, TRIGGER` on five embedding/memory tables created after the 20261203 truncate sweep | INV-F65 |
| Data volume (aggregate counts only) | `documents`, `goods_receipts`, `integration_connections`, `org_members`, `vendors` all **0 rows**; `organizations` 0 rows | no populated-data blocker exists on staging today |

## 3. Authentic local restoration

A disposable PostgreSQL **17.12** cluster (matching staging's major and minor) is created
with `initdb --encoding=UTF8` on a private socket; `listen_addresses` is empty, so nothing
is reachable over TCP.

Procedure (script: `backend/tests/support/authoritative_rehearsal.sh`):

1. Create the staging role set (names/attributes only, no passwords), the `extensions`,
   `auth`, `storage`, `vault`, `graphql`, `graphql_public` and `realtime` schemas.
2. Restore the schema dump twice (the first pass creates types; extension-dependent objects
   land on the second), with `vector`, `pg_trgm`, `unaccent` installed into `public`.
3. `auth.users(id uuid primary key)` exists before the restore so the 26
   `public → auth.users` foreign keys are created by `pg_restore` itself, exactly as in
   staging.

Restoration parity against the staging catalog:

| Object class | Staging | Local restored |
|---|---|---|
| base tables (public) | 93 | 93 |
| columns (public) | 1651 | 1651 |
| foreign keys | 167 | 167 |
| indexes | 453 | 453 |
| views | 10 | 10 |
| enum types | 42 | 42 |
| functions (public) | 254 | 254 |
| policies | 144 | 144 |
| triggers | 43 | 43 |

Documented substitutes (platform-managed, not replicated as if authentic):

* `auth.uid()/auth.role()/auth.jwt()/auth.email()` — Supabase Auth helpers, replaced by the
  documented `request.jwt.claim.*` lookups they are defined as.
* `auth.users` — primary key only (no Supabase Auth user rows are exported).
* `storage.objects`/`storage.buckets` — the columns the approved migrations and the
  retention triggers reference; no bucket or object records.

No application table or function was invented, and no security control was disabled to make
the restore succeed.

## 4. Complete chain rehearsal (22 files, populated)

Order and per-file result (one coordinated run, not per-module fixtures):

```
20261204_ticket5_retention_boundaries.sql            ok  21 ms
20261204_ticket6_analysis_queue_timestamp.sql        ok  14 ms
20261205_ticket25_erp_sync_intent.sql                ok  27 ms
20261205_ticket25_z_connection_binding.sql           ok  17 ms
20261206_ticket12_document_allowance.sql             ok  12 ms
20261206_ticket20_coa_tax_reference.sql              ok   9 ms
20261207_ticket23_approval_financial_version.sql     ok   8 ms
20261208_ticket23_atomic_approval.sql                ok  13 ms
20261209_ticket36_sync_binds_approved_version.sql    ok  11 ms
20261210_ticket38_email_attachment_claim_id.sql      ok  10 ms
20261211_ticket12_allowance_reservation_identity.sql ok  13 ms
20261212_ticket12_allowance_ownership.sql            ok  24 ms
20261213_ticket12_ingestion_commit_fence.sql         ok  15 ms
20261214_ticket23_financial_child_fence.sql          ok  16 ms
20261215_ticket31_payment_version_binding.sql        ok  18 ms
20261216_ticket25_claim_returns_submission_evidence.sql ok 13 ms
20261217_ticket41_vendor_statement_aggregate.sql     ok  16 ms
20261218_ticket42_exception_variance_text.sql        ok  21 ms
20261219_ticket43_oauth_refresh_lease.sql            ok  16 ms
20261220_ticket43_oauth_persistence_fence.sql        ok  12 ms
20261221_ticket44_capture_version_fence.sql          ok  14 ms
20261222_ticket4z_truncate_guard_reassert.sql        ok  21 ms
```

Total DDL time ≈ 0.35 s for the whole chain on an empty-data schema. That is a floor, not a
lock-duration estimate: on a populated database the cost is dominated by constraint
validation and index builds, which is why the volume rehearsal in §6 exists.

Populated upgrade: the seed inserted two organizations, users, a vendor, an account, a
purchase order + line, a goods receipt + line, five documents (legacy approved **without**
`approved_financial_version`, rejected, archived/paid, void-intent, quarantined), an
in-progress exception, an active QuickBooks connection, a payment authorization, a payment
instruction and an audit row. After the chain:

* every row count is identical (`5/2/1/1/1` for documents/organizations/exceptions/
  instructions/audit);
* `capture_version = 0`, `erp_sync_attempts = 0`, `analysis_queued_at = NULL` on legacy rows
  (no value is invented);
* `approved_financial_version` stays **NULL** on the legacy approved bill — no approval
  evidence is manufactured;
* `invoice_exceptions.variance` keeps its text value (`12.5%`).

## 5. Retry, reapplication and rollback behaviour

| Behaviour | Result |
|---|---|
| Re-apply the whole chain | **stops at #3 by design**: `ERP intent predecessor cannot be replayed after its successors`; #4 refuses with `Connection binding predecessor cannot be replayed after financial versioning`. These are the INV-F57 anti-replay guards, and stopping is the correct outcome |
| Re-apply individual files | 20 of 22 are no-ops on a second run. #1 needed corrections to reach that state (see INV-F71 below) |
| Wrap each file in `BEGIN … ROLLBACK` | catalog unchanged for all 20 replayable files: no partial state survives an aborted runner transaction. The transaction bodies are therefore safe for a runner that owns the transaction (files #1–#22 contain no internal `COMMIT`) |
| Interrupted apply (psql `ON_ERROR_STOP`) | statements before the failing one are already committed, which is why the runner must apply each migration and its ledger row in one transaction |

## 6. Financial-path verification on the migrated database

* `ticket23_financial_digest` and `ticket23_financial_canonical` compute on the real schema
  **after correcting a scalar/array mismatch** (INV-F70). Before the correction every
  digest computation raised `COALESCE types text and text[] cannot be matched`, which would
  have broken approval, enqueue and payment readiness the moment #8 was applied. No
  model-generated harness could find this: the loop probes allocation tables that the
  harness did not have.
* Payment readiness fails closed on a bill with `ap_status` at/after `payment_ready` and no
  `approved_financial_version` (`Financial record changed after approval; reapproval is
  required`), and the same write succeeds once a version is present — the documented
  reapproval rollout requirement.
* The child fence refuses adding a financial child to an approved document
  (`Approved financial children cannot be changed; reapproval is required`).
* The retention guard refuses deleting a document (`Document purge requires an approved
  disposal workflow`) — the `DELETE` cleanup used by synthetic fixtures must therefore not
  be part of any hosted procedure.
* Privileges after the chain: no `anon`/`authenticated` `TRUNCATE`/`REFERENCES`/`TRIGGER`
  remains on any `public` table, and no trigger function is executable by an untrusted role.

## 7. Application acceptance on the migrated database

`backend/tests/test_authoritative_application_acceptance.py` (5 tests) drives production
repositories/services against this database: the supplier statement (aggregate RPC + FX),
the financial digest/canonical payload, the readiness guard's fail-closed refusal, the
exception queue page, and a real `select("*")` document read.
`backend/tests/test_authoritative_schema_compatibility.py` (32 tests) validates every live
column and every live row against the domain model **and** the published response model for
the AP surfaces.

## 8. Reproducing this baseline

```bash
# 1. operator-side, read-only, on a host with a matching client
export PGPASSFILE=<private 0600 passfile>
export PGSSLMODE=verify-full PGSSLROOTCERT=<pinned supabase root ca>
pg_dump --dbname='host=db.woobcttpojvnegwnheds.supabase.co port=5432 dbname=postgres user=postgres' \
        --schema-only --format=custom --schema=public --no-comments \
        --file=<private>/staging-public-schema.dump

# 2. disposable engine (matching major)
initdb -D <private>/data -U postgres --encoding=UTF8 --locale=C.UTF-8
#   append: port=<port>, listen_addresses = '', unix_socket_directories = '<private>/sock'
pg_ctl -D <private>/data -l <private>/server.log start

# 3. rehearsal (restores, seeds, applies 22 files, verifies, fails loudly)
INVOIA_REHEARSAL_DUMP=<private>/staging-public-schema.dump \
INVOIA_REHEARSAL_SOCK=<private>/sock INVOIA_REHEARSAL_PSQL=<pg17>/psql \
INVOIA_REHEARSAL_PG_RESTORE=<pg17>/pg_restore \
INVOIA_REHEARSAL_SEED=<seed.sql> bash backend/tests/support/authoritative_rehearsal.sh

# 4. application acceptance against the same database
INVOIA_REHEARSAL_SOCK=<private>/sock INVOIA_REHEARSAL_PSQL=<pg17>/psql \
  ../.venv/bin/python -m pytest tests/test_authoritative_schema_compatibility.py \
                                tests/test_authoritative_application_acceptance.py -q
```

## 9. What this does and does not establish

Established: the pending chain applies cleanly to the authoritative staging schema, in the
recorded order, without losing or inventing data, on the engine version staging runs; the
resulting catalog enforces the intended guards; the application's models and published
response models accept real rows; and the financial digest computes.

Not established: lock durations on a populated production-sized database (§4–§6 used a
synthetic 12-row tenant); hosted runtime behaviour; any claim about production. Those remain
either rehearsal-with-volume work or hosted acceptance, and the migration verdict stays
**NO-GO** pending independent review and explicit owner execution approval.


## Package digest (final, 22 files)

`fa902ec5121c193e90afcfbc6defb713766e6fc33a5dd58dd7e80b12f04d8647`

Recipe unchanged: `filename + " " + lowercase SHA-256 + "\n"` for the 22 files in deployment
order. #21 grew after this baseline was written (`ticket44_replace_capture_lines`), which is
why this digest differs from the one in the earlier section.
