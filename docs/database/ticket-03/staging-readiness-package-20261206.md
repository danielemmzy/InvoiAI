# Staging migration runbook — release candidate 2026-12-06 (session 21: 35 files)

Everything an operator needs to apply the pending chain to staging, and everything the independent
reviewer needs to approve it. **Nothing in this document has been executed against a hosted
database.** The staging ledger still ends at `20261204102949`.

| Project | Identifier | Access |
|---|---|---|
| Staging | `woobcttpojvnegwnheds` | read-only, authorised |
| Production | `lyjvctomtlqqqivjjrzc` | **strictly forbidden** — no access of any kind |

This document supersedes the procedure in the session-19 and session-20 versions. The package is
**35 files** (digest `c362bfcf…`): four were added in session 21 for the owner's product decisions and
the durable dispatch contract, and three of those were corrected in place in session 22 (§12c). What
also changed is how they are executed, what is checked before and after, and what to do when something
goes wrong — listed in §12, §12b and §12c so a reviewer can see exactly what moved.

---

## 1. The package

| Item | Value |
|---|---|
| Files | **35**, in the order of §2 |
| Package digest | `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9` |
| Digest recipe | `<filename> <lowercase sha256 of the original file>\n` per file, deployment order, LF endings |
| Machine-readable manifest | `docs/database/ticket-03/migration-package-20261206.json` (`3673297d…`) |
| Payload builder | `backend/scripts/migration_package.py` (`1a8713b8…`) |
| Preflight | `docs/database/ticket-03/runbook-preflight-20261206.sql` (`0486249b…`) |
| Postflight | `docs/database/ticket-03/runbook-postflight-20261206.sql` (`61c4ea10…`) |
| Authoritative baseline | `20261205T220147Z` export, schema-only dump SHA-256 `f7dfda4fb6810453…` |
| Baseline compatibility | the whole chain applies to that dump; the result is the 97-table schema every authoritative test runs on |

The digest covers the **migration files only**. The builder, the two SQL files and this document are
covered by the hashes in the table above and change without moving the package digest — see §12.

## 2. Exact inventory, order and ledger identity

Deployment order is the lexical order of the filenames. The **ledger version is assigned by the
package**, not derived from the filename: eight files share a date prefix with another file, so the
prefix is not unique and cannot be the ledger's primary key. Existing staging versions are 14-digit
`YYYYMMDDHHMMSS`; the package continues that format inside a fixed window that starts after the
recorded boundary and increases by exactly one per file:

> `version = "20261205" || zero-padded deployment index (6 digits)` → `20261205000001` … `20261205000035`

| # | File | Ledger version | Ledger name | Transaction control in the file |
|---|---|---|---|---|
| 1 | `20261204_ticket5_retention_boundaries.sql` | `20261205000001` | `ticket5_retention_boundaries` | — |
| 2 | `20261204_ticket6_analysis_queue_timestamp.sql` | `20261205000002` | `ticket6_analysis_queue_timestamp` | **BEGIN/COMMIT stripped** |
| 3 | `20261205_ticket25_erp_sync_intent.sql` | `20261205000003` | `ticket25_erp_sync_intent` | — |
| 4 | `20261205_ticket25_z_connection_binding.sql` | `20261205000004` | `ticket25_z_connection_binding` | — |
| 5 | `20261206_ticket12_document_allowance.sql` | `20261205000005` | `ticket12_document_allowance` | — |
| 6 | `20261206_ticket20_coa_tax_reference.sql` | `20261205000006` | `ticket20_coa_tax_reference` | — |
| 7 | `20261207_ticket23_approval_financial_version.sql` | `20261205000007` | `ticket23_approval_financial_version` | — |
| 8 | `20261208_ticket23_atomic_approval.sql` | `20261205000008` | `ticket23_atomic_approval` | — |
| 9 | `20261209_ticket36_sync_binds_approved_version.sql` | `20261205000009` | `ticket36_sync_binds_approved_version` | — |
| 10 | `20261210_ticket38_email_attachment_claim_id.sql` | `20261205000010` | `ticket38_email_attachment_claim_id` | — |
| 11 | `20261211_ticket12_allowance_reservation_identity.sql` | `20261205000011` | `ticket12_allowance_reservation_identity` | — |
| 12 | `20261212_ticket12_allowance_ownership.sql` | `20261205000012` | `ticket12_allowance_ownership` | — |
| 13 | `20261213_ticket12_ingestion_commit_fence.sql` | `20261205000013` | `ticket12_ingestion_commit_fence` | — |
| 14 | `20261214_ticket23_financial_child_fence.sql` | `20261205000014` | `ticket23_financial_child_fence` | — |
| 15 | `20261215_ticket31_payment_version_binding.sql` | `20261205000015` | `ticket31_payment_version_binding` | — |
| 16 | `20261216_ticket25_claim_returns_submission_evidence.sql` | `20261205000016` | `ticket25_claim_returns_submission_evidence` | — |
| 17 | `20261217_ticket41_vendor_statement_aggregate.sql` | `20261205000017` | `ticket41_vendor_statement_aggregate` | — |
| 18 | `20261218_ticket42_exception_variance_text.sql` | `20261205000018` | `ticket42_exception_variance_text` | — |
| 19 | `20261219_ticket43_oauth_refresh_lease.sql` | `20261205000019` | `ticket43_oauth_refresh_lease` | — |
| 20 | `20261220_ticket43_oauth_persistence_fence.sql` | `20261205000020` | `ticket43_oauth_persistence_fence` | — |
| 21 | `20261221_ticket44_capture_version_fence.sql` | `20261205000021` | `ticket44_capture_version_fence` | — |
| 22 | `20261222_ticket4z_truncate_guard_reassert.sql` | `20261205000022` | `ticket4z_truncate_guard_reassert` | **BEGIN/COMMIT stripped** |
| 23 | `20261223_ticket4zz_vendor_generated_name.sql` | `20261205000023` | `ticket4zz_vendor_generated_name` | **BEGIN/COMMIT stripped** |
| 24 | `20261224_ticket4zz_approval_step_updated_at.sql` | `20261205000024` | `ticket4zz_approval_step_updated_at` | **BEGIN/COMMIT stripped** |
| 25 | `20261225_ticket25_invoice_coding_document_fk.sql` | `20261205000025` | `ticket25_invoice_coding_document_fk` | **BEGIN/COMMIT stripped** |
| 26 | `20261226_ticket45_subscription_event_fence.sql` | `20261205000026` | `ticket45_subscription_event_fence` | — |
| 27 | `20261227_ticket46_vendor_credit_status.sql` | `20261205000027` | `ticket46_vendor_credit_status` | — |
| 28 | `20261228_ticket47_document_status_quarantine.sql` | `20261205000028` | `ticket47_document_status_quarantine` | — |
| 29 | `20261229_ticket48_stripe_event_attempts.sql` | `20261205000029` | `ticket48_stripe_event_attempts` | — |
| 30 | `20261230_ticket49_subscription_status_members.sql` | `20261205000030` | `ticket49_subscription_status_members` | — |
| 31 | `20261231_ticket50_payment_requires_balance.sql` | `20261205000031` | `ticket50_payment_requires_balance` | — |
| 32 | `20270101_ticket51_over_receipt.sql` | `20261205000032` | `ticket51_over_receipt` | — |
| 33 | `20270102_ticket52_waiver_evidence.sql` | `20261205000033` | `ticket52_waiver_evidence` | — |
| 34 | `20270103_ticket53_net_payable.sql` | `20261205000034` | `ticket53_net_payable` | — |
| 35 | `20270104_ticket54_document_dispatch.sql` | `20261205000035` | `ticket54_document_dispatch` | — |

Each payload also carries an `idempotency_key` of the form
`invoiai-rc-package-20261206:<nn>:<source sha256 prefix>`. The ledger's `idempotency_key` column is
`UNIQUE`, so the same payload cannot be recorded twice under two versions.

### 2.1 Statements with transaction restrictions

Every one of the 35 files was inspected for `BEGIN`/`COMMIT`, `VACUUM`, `CREATE INDEX
CONCURRENTLY`, `CREATE DATABASE`, `REINDEX CONCURRENTLY` and `ALTER TYPE … ADD VALUE`:

* **Five files carry their own `BEGIN; … COMMIT;`** (#2, #22, #23, #24, #25). Inside an atomic
  payload that inner `COMMIT` would end the transaction *before* the ledger row is written, which is
  the defect this runbook removes. The builder strips only those top-level statements, keeps the
  comments attached to them, and records both hashes.
* **#28 and #30 use `ALTER TYPE … ADD VALUE IF NOT EXISTS`** and never reference the new value in
  the same file. On PostgreSQL 12+ this is allowed inside a transaction block and rolls back with
  it; nothing needs transforming.
* No file uses `VACUUM`, `CREATE INDEX CONCURRENTLY`, `REINDEX CONCURRENTLY` or `CREATE DATABASE`.

Transformation record (identical for all five): the original file hash is in §2's manifest
(`source_sha256`), the transformed payload hash is `payload_sha256`, and the transformation is
"remove the top-level `BEGIN`/`COMMIT` statements, keep everything else byte-for-byte". The rehearsal
proves it is behaviour-preserving: the schema built from payloads is identical to the schema built
from the raw files (§9.3, `97/1722/299/420/477/63`).

## 3. Apply-time ordering constraints

* **Schema before application.** #24 adds `approval_steps.updated_at` which the approval RPC writes;
  #29 adds the columns every Stripe webhook writes; #30 adds subscription states. An API deployed
  before the chain fails approvals and webhooks outright.
* **#27 supersedes `20261202_ticket4_zz_vendor_credit_audit.sql`.** Never replay the older file after
  #27.
* **Two predecessor guards** (`20261205_ticket25_erp_sync_intent.sql`,
  `20261205_ticket25_z_connection_binding.sql`) raise if replayed after their successors. That
  refusal is the protection, not a fault.
* **#31 refuses a payment instruction for a bill with a known non-positive balance.** The preflight
  checks for such bills before the package starts, so the operator meets the condition at a moment
  when nothing has been applied.

## 4. Step 0 — build and verify the payloads (on the operator workstation)

```bash
cd backend
python scripts/migration_package.py verify \
  --out /tmp/invoiai-package \
  --manifest ../docs/database/ticket-03/migration-package-20261206.json
```

`verify` rebuilds every payload from the files in the repository and compares three things: the
package digest, each file's source hash and each payload's hash. It prints
`{"ok": true, "problems": [], "digest": "32700e64…"}` on success and exits non-zero on any
difference. **Do not continue on a difference**: it means the repository is not the reviewed
package. `build` (same script, same `--out`) writes the payloads; `verify` also writes them, so one
command is enough.

The 35 payloads are `01-<file>` … `35-<file>` in `/tmp/invoiai-package`, in deployment order.

## 5. Step 1 — preflight (read-only)

```bash
psql "$STAGING_URL" -X -v ON_ERROR_STOP=1 \
  -f docs/database/ticket-03/runbook-preflight-20261206.sql
```

Attach the full output to the approval record. The file is written to run against the **predecessor**
schema, where the objects the package adds do not exist yet:

* anything that may be missing (`erp_sync_attempts`, `documents.approved_financial_version`) is
  resolved through the catalog or through dynamic SQL inside a `DO` block and reported as
  `NOTICE … absent`, not as an error;
* every real stop condition is a `RAISE`, so `ON_ERROR_STOP=1` aborts the run.

**Stop conditions**, each with its own message:

| Message | Meaning |
|---|---|
| `STOP: N package version(s) already recorded` | the package is partly applied; stop and investigate |
| `STOP: ledger newest version is …, expected 20261204102949` | the ledger is not the baseline this package was built against |
| `STOP: … already has invoice_exceptions.over_receipt_scope` | the database already carries the session-22 over-receipt scope from another change |
| `STOP: the package is partly applied — these already exist: …` | objects from the chain are present without ledger rows |
| `STOP: % live ERP synchronization claim(s)` / `% AP processing request(s) in flight` / `% background job(s) in flight` | workers are not drained |
| `STOP: % payment-ready/paid document(s) without an approved financial version` | legacy approvals the owner must accept before #7 |
| `STOP: % bill(s) with more than one live payment instruction` | data the package's guards would trip over |
| `STOP: % payment-ready bill(s) with no outstanding balance` | a bill #31 would refuse to pay |

Also read (not assertions): `vendors.normalized_name` must show `attgenerated = 's'`; the orphan
`invoice_codings` count must be zero; the two enum ranges must **not** contain `quarantined` /
`incomplete` / `canceled` / `incomplete_expired`.

## 6. Step 2 — maintenance window and recovery point

1. Owner approval naming the digest in §1 (and the runner hashes in §1/§4).
2. Drain the workers: AP dispatch, OCR, bill sync, allowance reconciliation. Re-run §5 and confirm
   the three queue counts are zero.
3. Confirm a recovery point exists **and that restoring it has been tested**. The supported rollback
   (§10) is that restore; there is no forward "undo" for #28/#30's enum values.
4. Stop the API (the schema will move under it). A running API during the chain is what #24/#29/#30
   make fail.

## 7. Step 3 — apply the payloads, one transaction each

For each payload **in numeric order**, one command per payload:

```bash
psql "$STAGING_URL" -X -v ON_ERROR_STOP=1 \
  -f /tmp/invoiai-package/01-20261204_ticket5_retention_boundaries.sql
```

Why a payload and not the migration file:

* the payload opens the transaction (`begin;`), runs the file's statements, inserts the ledger row
  **inside that transaction**, and commits — so the schema change and the record of it have exactly
  one outcome;
* the ledger insert is a plain `INSERT`: a duplicate `version` (or duplicate `idempotency_key`) raises
  `23505` and aborts the transaction, so an already-applied file cannot apply twice and cannot leave
  a half-applied schema;
* the five files with their own `BEGIN/COMMIT` have already been normalised, so an inner `COMMIT`
  cannot separate the ledger row from the change.

Do **not** add `--single-transaction`: the payload owns the transaction, and an outer one would make
the embedded `commit;` end it at the wrong place. (`ON_ERROR_STOP=1` is what makes a failed
statement abort the transaction: psql stops, the session ends, the server rolls back.)

### 7.1 One operator, one window

The chain is applied by **one operator, in one window, from one shell**. Two operators running the
package concurrently is not made safe by the ledger: the second would read the ledger, see a partly
applied package, and stop — or collide on a `23505` mid-file. If the window has to be split, the
resume rule in §11 applies, and the resuming operator re-runs the **preflight** and the §7.1 ledger
query before touching a payload.

Every command in §5–§9 is copy-paste runnable; nothing in the procedure reads or writes a session
that the previous operator left behind.

### 7.2 After every payload

```bash
psql "$STAGING_URL" -X -A -t -c \
  "select version, name from supabase_migrations.schema_migrations
    where version between '20261205000001' and '20261205000035' order by version;"
```

The list must grow by exactly one row per payload, in order, with the name from §2. If a payload
exits non-zero, or the row is missing, or the row's name is not the expected one: **stop** and go to
§11.

## 8. Step 4 — postflight (read-only)

```bash
psql "$STAGING_URL" -X -v ON_ERROR_STOP=1 \
  -f docs/database/ticket-03/runbook-postflight-20261206.sql
```

Every assertion raises on failure. It checks, in order:

1. **Exact ledger membership** — 35 rows, by version **and** name, and no version inside the window
   that is not in the package. A date range is not membership.
2. The four tables the chain creates.
3. The 25 columns the application writes (the deployment contract; a missing one is an immediate
   runtime failure in the path that writes it).
4. The 16 triggers, all enabled, with their instance counts (`ticket23_guard_financial_child` has 5).
5. The repaired enum members, and that `invoice_ap_status` did **not** gain `credited` /
   `partially_paid` / `cancelled`.
6. Function bodies by **marker**, not by count: `ticket44_persist_capture` must contain
   `superseded_capture`; `ticket45_apply_subscription_state` must contain `stale_event`;
   `apply_vendor_credit_with_audit` must contain `amount_due = v_balance`;
   `ticket50_guard_payment_balance` must contain `no outstanding balance`;
   `ticket4_document_action` must contain `Verified worker dispatch contract required`. It also
   refuses a sensitive function that is publicly executable.
7. Structure: `vendors.normalized_name` still `attgenerated = 's'`; zero invalid indexes; zero
   unvalidated constraints.
8. `document_allowance_reservations` is not writable by `anon`/`authenticated`.
9. Data invariants: no payment-ready bill without a balance, no orphan live instruction, no live ERP
   claim.

## 9. Deployment and acceptance

### 9.1 Order

**chain → API → workers.** Workers last because a worker that starts before the chain hits the same
missing columns and burns its retry budget.

| Change | Deployed API must be |
|---|---|
| #24 `approval_steps.updated_at` | after #24, or approvals fail |
| #28 `document_status.quarantined` | after #28, or a quarantined upload fails |
| #29 `stripe_events.*` | after #29, or every webhook fails |
| #30 `sub_status` members | after #30, or those states fail to write |
| #27 credit writer | after #27; the API does not depend on it, but credits do |
| #31 payment balance guard | any order; the API does not call it directly |
| `DocumentResponse.file_url: string\|null` | any client must tolerate `null` |

### 9.2 Authenticated acceptance (in this order, real requests with a real session)

1. Upload one invoice → `202` and one document row; repeat with the same `Idempotency-Key` → `202` +
   `Idempotent-Replay: true` and the **same** document id.
2. Post a signed inbound-email payload → one document; post it again → the duplicate is adopted, no
   second charge.
3. Approve an invoice → the approval digest is written; the ERP history endpoint reports the attempt
   with the expected state.
4. Request an ERP retry → either `Synchronization completed.` or the documented "still running"
   answer; then read the status endpoint.
5. Apply a supplier credit → the bill's `amount_due` falls by that amount and the application row
   exists; a second application beyond the remainder is refused.
6. Deliver a Stripe `customer.subscription.updated` test event → the plan **and** the allowance
   change on the organization.
7. Upload a file carrying the scanner's test signature → stored under `quarantine/`, status
   `quarantined`, never queued for OCR.
8. Create a payment instruction for a bill, then apply a credit that clears the balance, then try a
   second instruction → refused with `no outstanding balance` (the #31 guard, on real data).

### 9.3 What the rehearsal proves (and what it does not)

Verified locally against the authentic restored predecessor schema, in a disposable database, with a
ledger replica (`version` PK, `idempotency_key` unique):

* the preflight runs clean against the predecessor schema and refuses a wrong boundary, a partly
  applied package, and a payment-ready bill with no balance;
* the 35 payloads apply in order and reproduce the raw-file schema exactly (`97` tables, `1717`
  columns, `292` functions, `417` constraints, `475` indexes, `62` triggers — identical to the
  plain-apply template);
* a second application of a payload is refused by the ledger primary key and changes nothing;
* a failing statement leaves no schema change and no ledger row;
* a failed ledger insert rolls the migration's own statements back;
* an interrupted connection (backend terminated mid-payload) leaves nothing applied;
* a failed file can be re-run after the cause is removed, and the rest of the package continues to
  the point where the postflight passes.

Not proved here, because they are hosted facts: the real ledger's `created_by`/`idempotency_key`
columns accept these values (the preflight reads the live column list — confirm it matches
§1's replica before continuing); the staging roles' privileges over `supabase_migrations`; provider
acceptance; and the acceptance list in §9.2.

## 10. Rollback

* The chain is additive except where it replaces function bodies (#8, #17, #21, #26, #27). A
  rollback that re-applies older function bodies is **forbidden** — that is the INV-F57 failure.
* Because #28/#30 add enum values, `ALTER TYPE` cannot remove them and there is no in-place undo.
  The supported rollback is restoring the recovery point taken in §6.3.
* Rolling the ledger back without rolling the schema back is forbidden: the ledger is the record of
  what ran. If the schema is restored, the ledger goes back with it (same restore).

## 11. Failure handling — stop and investigate

Do not improvise. Do not "repair" the ledger to make a failed run look applied.

| Situation | What it means | Action |
|---|---|---|
| Preflight raised | the baseline is not what the package was built for | stop; attach output; resolve the cause; re-run §5 |
| An unexpected object already exists | someone applied part of the package by hand | stop; identify what exists; the package is no longer applicable as a whole |
| A payload exits non-zero | its transaction rolled back: no schema change, no ledger row | fix the cause if it is environmental (lock, connection), then re-run **that** payload only |
| The ledger row is missing after a successful exit | the payload did not include the insert, or it ran as a different role | stop; do not proceed; do not insert the row by hand |
| The ledger row's name is unexpected | wrong payload, or a hand-written row | stop; investigate before any further payload |
| Postflight raised | the schema is not the reviewed one | stop; the message names the failing object or function |
| Connection lost / outcome unknown | the transaction may or may not have committed | **reconnect and read the ledger for that version first.** Row present → it committed, continue with the next payload. Row absent → re-run that payload. Never re-run blind. |
| API fails to start after the chain | usually a missing column or a model/schema mismatch | stop the rollout; workers stay stopped; investigate; the recovery point is still available |
| Worker fails to start | same, plus queue configuration | stop the rollout |
| An incompatible application version was deployed | e.g. an API built before #24 | redeploy the release-candidate build; do not apply further migrations |
| Restore is required | a payload changed the schema in a way that must be undone | **separate owner authorisation** for a hosted restore; nothing here authorises one |

**Safe resume.** The unit of work is one payload. Resume = read the ledger, compare with §2, and
continue from the first version that is missing. A payload that is already recorded is never re-run.
A payload that failed cleanly (non-zero exit, no row) may be re-run once the cause is gone — that is
exactly what the rehearsal's resume case exercises.

## 12. What session 20 corrected, and why

| # | Defect in the session-19 runbook | Correction |
|---|---|---|
| 1 | `psql --single-transaction -f <migration>` applied the SQL but wrote **no ledger row**, so the package looked unapplied afterwards | payloads carry the ledger insert inside their own transaction; §7 |
| 2 | The filename's 8-digit date was assumed to be a ledger version; eight files share a prefix, and the ledger's PK is `version` | the package assigns unique, ordered 14-digit versions; §2 |
| 3 | Five files carry `BEGIN/COMMIT`, so an outer single transaction could not contain the ledger insert | the builder strips only those statements and records both hashes; §2.1 |
| 4 | The preflight queried `erp_sync_attempts` (created by #3) and `documents.approved_financial_version` (added by #7) **before they exist** | existence-safe checks through the catalog and dynamic SQL; §5 |
| 5 | The postflight's enum query selected an undefined column `enums` | rewritten; §8 |
| 6 | The postflight ledger check used a date range that excluded #31 and proved nothing about membership | exact 31-version membership by version **and** name; §8.1 |
| 7 | The runbook still said "30 files", "28 of the 30 replayable", and referenced older addenda | all counts reconciled to 31; §1, §13 |
| 8 | The postflight asserted a trigger `ticket44_capture_version` that the chain does not create | assertions are built from the measured schema delta; §8.4 |
| 9 | "If a file fails: fix forward or restore" gave no answer for an unknown commit outcome | per-situation decision table with the ledger-first rule; §11 |

## 12b. What session 21 changed

The package grew from 31 to 34 files with the four approved product decisions, and the digest moved
to `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`:

| File | Change | Deployable with the API? |
|---|---|---|
| `20270101_ticket51_over_receipt.sql` | enum member `over_receipt`, generated column `goods_receipt_lines.over_receipt_quantity`, `ticket51_over_receipt_open`, and the over-receipt refusal inside `ticket25_grant_payment_ready` | **after** this file, or payment readiness keeps granting without the check |
| `20270102_ticket52_waiver_evidence.sql` | waiver evidence columns, stamping trigger, `ticket52_stale_waivers`, and the stale-waiver refusal inside the same grant | **after** this file, for the same reason |
| `20270103_ticket53_net_payable.sql` | `ticket53_remaining_payable`, balance/amount rules in `ticket31_guard_payment_instruction` and `ticket50_guard_payment_balance`, and `create_payment_instruction_with_event` writes the payable | **with or before** this file: an API built earlier prepares the gross amount and the trigger refuses it |
| `20270104_ticket54_document_dispatch.sql` | durable dispatch for `analyze`/`retry` (the workers' own queue states) and `ticket54_requeue_stalled_processing` | with the API: the older API's `analyze`/`retry` refuse with `55000` until it ships |

All three are additive except the replaced function bodies; none rewrites a row. The over-receipt
column is a stored generated column, so the `ALTER TABLE` rewrites `goods_receipt_lines` once — on
staging that table holds receipts, so allow for the rewrite in the maintenance window.

## 12c. What session 22 changed (same 35 files, new digest)

Three of the session-21 migrations were corrected in place after an independent reviewer's four
questions were reproduced against the real schema. No file was added or removed.

| File | Correction | Why it blocked the release |
|---|---|---|
| `20270101_ticket51_over_receipt.sql` | `invoice_exceptions.over_receipt_scope` + stamping trigger; `ticket51_over_receipt_open` now reports `resolved` only when a decision covers the **current** excess, and also reports `covered_quantity` and `stale_resolutions` | a 10-unit resolution authorized a 110-unit excess |
| `20270102_ticket52_waiver_evidence.sql` | the waiver digest now also covers purchase-order lines and confirmed received quantities | a waiver survived the delivery that changed the variance it decided |
| `20270104_ticket54_document_dispatch.sql` | the recovery sweep bumps `capture_version` when it requeues | the presumed-dead worker's capture was still accepted and overwrote the newer run |

New digest `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`; post-chain shape
`97` tables / `1722` columns / `299` functions / `420` constraints / `477` indexes / `64` triggers.
The preflight now also refuses a database that already has `invoice_exceptions.over_receipt_scope`,
and the postflight asserts the scope column, the stamping trigger and the three new function markers.

## 13. Replay behaviour, file by file

Verified by `backend/tests/test_authoritative_migration_idempotency.py` (the whole chain applied a
second time over seeded rows) and by the payload rehearsal:

* **32 files re-apply cleanly** under `ON_ERROR_STOP` (all of them, once their own transaction control
  is normalised — which the payload does).
* **2 files refuse replay by design** (`20261205_ticket25_erp_sync_intent.sql`,
  `20261205_ticket25_z_connection_binding.sql`): each defines a function body that a later file
  replaces and refuses to install itself over the successor (INV-F57). Their refusal after the chain
  is the protection.
* **#27 supersedes** `20261202_ticket4_zz_vendor_credit_audit.sql`; never replay the older file.
* In practice replay is unnecessary: the ledger refuses a second application of any payload (§7), so
  an operator never replays a whole chain — only the single payload that failed cleanly.

## 14. Independent review checklist

Submit with this document:

* the digest `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9` and the manifest
  `migration-package-20261206.json`;
* the preflight and postflight SQL files, by hash (§1);
* the payload rehearsal result (`backend/tests/test_staging_migration_procedure.py`, 17 cases);
* the replay rehearsal (`test_authoritative_migration_idempotency.py`);
* the authoritative apply result (`docs/engineering/audit/MIGRATION_VERIFICATION_REPORT.md`);
* the release-candidate source inventory (`release-candidate-source-inventory.md`).

**Explicit owner approval naming the digest in §1 remains mandatory before any hosted execution.
Nothing in this document authorises a hosted migration, a ledger write, a backup, a restore, a
worker drain or a deployment.**
