# Controlled staging migration package — Hermes critical review

2026-12-05. Verdict: **NO-GO for hosted migration execution**. Prepared, not approved for execution. No hosted connection, schema export, hosted write, production access, application/source migration edit, deployment, commit or push occurred in this review.

This supersedes deployment/replay guidance in the older audit reports. It does not erase their historical evidence. Ticket 10's six PostgreSQL tests are prior completion evidence; they were not repeated. Historical Ticket 4 acceptance is preserved, not reopened by the newer migration delta.

## 1. Boundary and complete inventory

`migration-readiness-inventory-20261205.json` enumerates **89/89** repository migrations, each with current SHA-256, recorded classification, recorded ledger version when available, and provenance. Manifest parity is exact. This is an offline evidence reconciliation, **not a live staging observation**.

Latest recorded staging boundary: **53 ledger rows**, `20261204102949 / ticket4_embedding_caller_read` (December 4). Sources: `../ticket-04/ac7-staging-rollout-20261204.md`, `../ticket-04/ticket-04-d6-staging-apply-20261204.md`, `../ticket-04/ticket-04-hosted-acceptance-20261204.md`. This supersedes the December 3 inventory's 49-row checkpoint. Do not equate 89 repository files with 89 ledger rows: baseline-attributed objects, renamed ledger variants and separately approved remediation exist.

Classification totals:

- 26 historical baseline-attributed files, per-file attribution unverified.
- 3 ledger-named variants: do not replay.
- 1 matching installed effect without ledger replay.
- 11 recorded exact ledger matches.
- 31 recorded reconciled Ticket 4 package entries: do not replay.
- 1 recorded atomic-body ledger match.
- 4 recorded December 4 additions: do not replay.
- 12 recorded pending migrations, not live-reverified.

One current-file drift was found: `20261202_ticket4_z_caller_permissions.sql` differs from its approved package copy by `alter table storage.objects enable row level security;`. Preserve that valid local addition; do not overwrite the historical payload or ledger. The original deployed payload and an approved future delta must remain distinguishable. This is not permission to replay the migration.

## 2. Exact candidate dependency order — NOT lexical order

All paths below are under `backend/migrations/`. This is the complete recorded pending list, reordered for the demonstrated dependency. It is not an executable approval, and additional defect fixes must be reviewed before it can become one.

1. `20261204_ticket5_retention_boundaries.sql`
2. `20261204_ticket6_analysis_queue_timestamp.sql`
3. `20261205_ticket25_erp_sync_intent.sql`
4. `20261205_ticket24_connection_binding.sql`
5. `20261206_ticket12_document_allowance.sql`
6. `20261206_ticket20_coa_tax_reference.sql`
7. `20261207_ticket23_approval_financial_version.sql`
8. `20261208_ticket23_atomic_approval.sql`
9. `20261209_ticket36_sync_binds_approved_version.sql`
10. `20261210_ticket38_email_attachment_claim_id.sql`
11. `20261211_ticket12_allowance_reservation_identity.sql`
12. `20261212_ticket12_allowance_ownership.sql`

**INV-F45:** the canonical manifest's lexical order puts #4 before #3, but #4 immediately alters `erp_sync_attempts`, created by #3. The existing per-ticket fixtures silently apply #3 before #4. A new real-PostgreSQL probe confirms the lexical order fails with `relation public.erp_sync_attempts does not exist`. #3 also replaces the settlement function and recreates the old 8-argument enqueue overload. Therefore even a baseline on which lexical DDL happens to run could lose connection-bound settlement. Replaying a predecessor after its successor is NOT safe merely because CREATE OR REPLACE succeeds. Do not use the old advice to rerun all 'idempotent' files. Resolve manifest/package ordering explicitly before approval; this review did not rename migrations or rewrite historical SQL.

Other required edges: #5 → #11 → #12; #7 → #8 → #9; #10 and #12 before identity-aware application callers. #12 replaces intake and reserve/settle/release, and drops the old settlement/release overloads. #9 drops the old enqueue. #3 drops the boolean readiness overload at its end. Check final signatures, not just migration exit status.

## 3. Independently reproduced risk, preservation and limits

### Open defects

- **INV-F44-d (High):** reconciliation can refund an expired reservation, then a paused worker inserts the matching document. No document INSERT trigger fences that operation against ledger state or the worker's attempt. The current intake RPC accepts an identity but no attempt token. The unique index prevents a second document, not a document without a charged reservation. An expiry delay is not fencing. Required fix: serialize document creation and refund on the same durable ownership record and validate the attempt in every ingestion path. Preserve quarantine/refund policy; do not bolt on a trigger that breaks legacy or already-adopted operations.
- **INV-F44-e (High):** settle verifies document org but not `documents.ingestion_identity = reservation.identity`. A different operation's document in the same org settles successfully. Required regression includes foreign org, wrong identity, NULL identity, retry adoption, lease takeover, audit/transaction failure and document-refund races.
- **INV-F32:** existing terminal approval transaction is preserved; child INSERT prevention remains unresolved in the current SQL. Existing locks cover selected rows, not all future children. Actual hosted foreign keys and all child writers must be checked before choosing parent-lock triggers/shared locking. Do not claim a new concurrency proof from this review: the existing approval concurrency tests passed, but no new child-INSERT race test was added.
- **INV-F43:** rotation CAS and persisted-winner adoption remain valid. NULL/invalid expiry returns false from `_expires_within`; refresh-on-401 is not implemented by the shared client's deterministic-4xx path. CAS after the provider request does not serialize provider-side token rotation; an invalid-grant loser arriving before the winner persists is still a review target. No OAuth source change or sandbox verification occurred here.
- **Payment version binding:** approval/enqueue checks have focused local evidence; payment authorization/readiness/instruction source paths do not establish an end-to-end financial-version comparison. Existing payment tests passing is not proof of that missing invariant. Before acceptance, add real-PG stale-version denial at readiness/create/release, including amount/vendor/currency changes and distinct instruction keys for the same bill. Verify the hosted uniqueness design before claiming duplicate instruction prevention beyond a repeated idempotency key. This is an unresolved verification/design gate, not a newly reproduced exploit in this review.

### Beam Session 7 containment

`vendor_statement_service.py` diff independently inspected; no Beam source edits were reverted. Valid missing awaits are present. Priority is still hardcoded `low`; the 12-month loop runs newest-first despite its oldest-first comment. Removing limit(500) adds no explicit pagination, so complete payment history is unproved. New success filtering is an exclusion list accepting any nonempty unknown status. Local provider mappers emit `completed`, while the domain status is an unconstrained nullable string; authoritative hosted/provider status semantics remain unverified. Decimal quantization followed by float conversion is not exact-money output evidence and assumes two decimal places. Trend paid totals still come from invoices while total payments comes from the filtered payment projection, so they need an explicit reconciliation contract. No supplier-statement functional test was found or run. This read-model work does not mutate payment authorization or accounting submission; ordinary pagination/priority/trend/status/serialization corrections are deferred to a cheaper implementation session with regression tests, not certified complete.

### Execution evidence

Local engine actually used: **PostgreSQL 16.15 (Ubuntu)**, not the historical PostgreSQL 17/17.12 described in prior reports. Existing fixture verifies a private newly initialized data directory and Unix socket, strips inherited PG settings, enables assertions and cleans up the cluster. Hosted engine was not queried. Rehearsal against the staging-matching engine/extensions remains required.

From `backend/`:

`../.venv/bin/python -m pytest -q --runxfail --tb=short tests/test_migration_order_readiness_postgres.py tests/test_ingestion_readiness_blockers_postgres.py`

Result: **4 failed, 1 passed, 1 warning, 4.54s**. Failure reasons: missing attempts table; restored obsolete enqueue overload; late INSERT did not raise; different-operation settlement returned settled=true. These are desired safety assertions exposing open defects, not successful regression fixes.

Focused combined command:

`../.venv/bin/python -m pytest -q --tb=short tests/test_migration_order_readiness_postgres.py tests/test_ingestion_readiness_blockers_postgres.py tests/test_ticket23_atomic_approval_postgres.py tests/test_ticket36_sync_version_binding_postgres.py tests/test_ticket25_erp_sync_postgres.py tests/test_ticket12_allowance_ownership_postgres.py tests/test_token_service_concurrent_refresh.py tests/test_v2_token_refresh_and_retry.py tests/test_payment_instruction_atomic_transition.py tests/test_ticket31_mock_payment_guard.py tests/test_ticket4_ac3_isolation_matrix_postgres.py tests/test_ticket5_retention_postgres.py tests/test_ticket6_analysis_queue_postgres.py tests/test_ticket38_email_claim_migration_postgres.py tests/test_ticket12_intake_identity_postgres.py`

Result: **126 passed, 1 skipped, 4 xfailed, 1 warning, 22.23s**. The four strict xfails are the open safety regressions above; remove xfail only after actual fixes. The skip is checked separately in the verification addendum. No full-suite/CI, real provider, hosted runtime or baseline-chain compatibility claim is made. Existing synthetic per-ticket schemas were reused, not expanded to manufacture a successful full-chain replay.

## 4. INV-F39 — exact authorization boundary and snapshot operation

A historical authorized staging-schema restore is documented for December 4. Thus 'no authoritative schema has ever been exported' is false. What is missing here is a presently authorized, available, verified baseline and dependency set for the **new pending delta**. `backend/baselines/` is absent locally. Do not open encrypted recovery contents or request private keys to evade this boundary. Do not commit raw schema dumps; retention and sanitization require separate approval under current project rules.

Requested owner authorization, distinct from migration approval:

> Authorize a read-only native TLS schema-only export and catalog/ledger metadata capture of staging project woobcttpojvnegwnheds, using its existing approved credential mechanism, to a private owner-approved recovery location outside Git. Preserve object owners and ACLs for local verification; exclude customer rows, secrets, vault contents and production access. Permit a disposable local restore and synthetic upgrade rehearsal only. No hosted DDL/DML, migration, ledger edit, deployment or application activation is authorized.

After that authorization, an operator must validate the configured host/project and certificate privately. Reject any target other than woobcttpojvnegwnheds; `current_database()='postgres'` does not identify a Supabase project. Use the existing credential broker/anonymous passfile; no passwords in command arguments, chat, logs, repo .env or shell history. Remove inherited PG environment routing overrides. Require hostname-verified TLS. Verify current server version and use a matching supported pg_dump major (historical staging was 17.12; local 16 is not an adequate dump client if staging remains 17).

Exact dump operation, with credentials supplied by that approved mechanism (the placeholder is a private path, not a repository file):

`pg_dump --dbname='host=db.woobcttpojvnegwnheds.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full' --schema-only --format=custom --no-comments --exclude-schema=vault --exclude-schema=supabase_migrations --snapshot='<exported_snapshot_id>' --file='<approved_private_directory>/staging-schema.dump'`

Use the already verified trust store; do not lower TLS verification to make this work. If the approved connection uses a different staging-bound endpoint/role, explicitly approve that substitution rather than guessing it. The snapshot ID must come from an open native `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();` transaction. Run `migration-readiness-preflight-20261205.sql` in another read-only transaction importing the **same snapshot before any query**, or run its SELECT statements in the exporter transaction; keep the exporter alive until pg_dump finishes. Freeze concurrent staging DDL under operator coordination. Capture ordered `(version,name,statement fingerprint)` and a full ledger fingerprint in the same snapshot. Do not assume an inserted_at column exists. Store no raw ledger SQL payloads in the public report.

Before export, privately review definitions/defaults for embedded literal secrets; schema-only does not imply secret-free. If that cannot be established, stop and request a vetted/redacted scope rather than exporting secret-bearing definitions. Preserve owners/ACLs; the old procedure's --no-owner/--no-privileges cannot support a security-parity claim. Schema-only excludes row/sequence data, not necessarily sensitive function literals. Do not dump vault, Auth user rows, storage object rows, keys or credentials. Capture only required role metadata (names/attributes/membership, no password hashes). Record pg_dump/restore versions, extension versions/owners, archive checksum, permitted schemas, exclusions and any excluded dependencies. If exclusions leave required dependencies unavailable, the baseline remains incomplete: do not invent them.

Restore with captured owners, extension versions and role names into an identity-verified private socket-only matching engine. Preinstall approved extension dependencies with correct owners; use the documented Ticket 4 recovery workflow. A Supabase-managed role or extension mismatch is a blocker, not permission to fabricate application objects. Compare functions/signatures/owners/ACLs, policies, enums, foreign keys, indexes and triggers before any pending apply. Mark ledger variants/baseline effects separately from pending work. Re-read hosted boundary immediately before any separately approved future migration; this offline 53-row boundary may be stale.

## 5. Rehearsal and controlled execution sequence

1. Obtain export authorization or an explicitly authorized existing artifact plus its provenance/checksum. No hosted export was attempted here.
2. Reconcile all 89 file classifications against live ledger **and installed effects**. Resolve the current permission-file delta without editing historical ledger rows.
3. Fix INV-F45 manifest/deployment ordering and INV-F44-d/e; specify/test the INV-F32 and payment-version contracts. Freeze and hash the final ordered package. Current package is NO-GO.
4. Restore the authorized schema to a disposable matching cluster. Never replay historical files already represented by the baseline. Apply only the reconciled pending list.
5. Populate synthetic two-tenant upgrade scenarios: legacy NULL/stale approvals, active/void documents, legal holds and retained storage metadata, old NULL attachment claims, reserved/expired/consumed/refunded reservations in different months, duplicate operation attempts, disconnected/repointed ERP connections, in-flight/submitted/ambiguous sync attempts and stale payment authorization/instruction state. Seed only values allowed by captured schema.
6. Apply the full pending chain in one coordinated rehearsal, not unrelated per-module fixtures. Exercise row preservation, wrong-tenant FKs/RLS under actual roles, obsolete-overload denial, active-job/document uniqueness, refund/intake and child-insert/approval races with independent sessions, audit-failure rollback and safe retry/adoption.
7. Inject failure midway through each transactional payload on the disposable database, confirm DDL/data/ledger rollback and preserved identity. Test safe reapplication only where explicitly supported; predecessors can undo successor definitions. Test retries at the **final chain state**, not just repeated isolated files. Retention #1 is not re-runnable.
8. Measure index scans and ALTER/FK/constraint locks on representative synthetic volume. Current unknowns include the documents hash index, documents ingestion/ERP identity unique indexes, constraint validation, ledger default population and status-CHECK replacement, and access-exclusive ALTER locks even for nullable columns. Set reviewed lock/statement timeouts; do not claim only one statement can block. Check pg_locks blockers beforehand. No timing benchmark was run here.
9. Before separately authorized hosted execution: gate uploads/email/OCR producers and workers; drain or identify existing leases and external submissions; pause sync/payment export; verify a **fresh restorable encrypted backup/PITR recovery point** with custodian access. Historical backup is not proof of a current recovery point. Use the owner's approved private destination, not a new cloud service. Schema-only snapshot is NOT a data backup; backup data operations require their own authorization.
10. Apply reviewed payload+new ledger entry atomically in the established native staging deployment convention, one migration at a time; read back the exact ledger hash and affected catalog after every commit before continuing. #2 contains its own BEGIN/COMMIT: derive/hash an approved transaction-body payload if the runner owns the transaction, rather than nesting COMMIT inside an outer migration+ledger transaction. The other files also require transaction coverage; psql ON_ERROR_STOP alone is not rollback. Never silently rewrite the file or old ledger payload to fit a tool.
11. Run postflight plus full catalog readback and controlled application acceptance. Deploy API/workers only after required SQL signatures/columns are installed and verified. Do not run mixed old/new reservation clients across #12 overload removal. Enable reconciliation with its worker role before resumed intake; alerting/topology remains Ticket 6's lane. Reauthorize NULL/stale approvals; **never recompute/backfill an approval digest as evidence of consent**. Resume workers/intake gradually after owner acceptance.

## 6. Expected changes and security checks

#1 adds legal holds, retention/recovery/storage guards and documents file_url hash index (not idempotent). #2 adds documents.analysis_queued_at plus its stamping trigger; legacy queued timestamps remain unknown, not backfilled to now. #3 creates durable ERP intents, document sync key, worker RPCs and indexes; #4 binds connection identity and replaces settlement/enqueue. #5 adds atomic usage helpers; #6 adds COA tax_type. #7 adds nullable approved_financial_version without manufacturing approvals; #8 adds canonicalization/digest and atomic decision; #9 binds enqueue to the current approved record. #10 adds attachment claim_id/index; #11 creates reservations; #12 adds attempt/lease and document ingestion identity/index, replaces intake and fenced ledger RPCs, adds reconciliation and revokes direct ledger privileges. No current hosted-existing-data compatibility claim is possible.

`migration-readiness-preflight-20261205.sql` supplies read-only ledger/catalog/type/FK/index/RLS/direct-and-inherited-ACL/function-owner/path/ACL/trigger/extension inspection, using aclexplode correctly rather than casting ACL strings to roles. `migration-readiness-postflight-20261205.sql` supplies required signatures, obsolete overload refusal, required definer/pinned-path/no-PUBLIC-or-anon checks, duplicate-live-intent and index/constraint/ledger readback. They are prepared SQL, not hosted execution evidence. Column ACLs must be compared too; RLS does not prevent TRUNCATE. Match exact paths/owners/executor allowlists and definitions to baseline+approved delta, not only 'has some search_path'.

Tenant integrity: attempts and legal holds have document+org FKs; connection_id is only a single-column FK with org checks in RPC logic. Reservations have no database FK tying document_id to the same org/operation. Do not label those latter relationships tenant-scoped FK guarantees. Trusted service-role direct ERP writes remain a separate infrastructure/application boundary. Existing granted legacy/extension invoker helpers must be compared to baseline, not blanket-revoked.

## 7. Failure/recovery and go/no-go

On a preflight mismatch, timeout, failed apply, unexpected catalog/ACL/ledger readback or missing backup: STOP dependent operations, keep producers/workers/payment export gated, record exact committed boundary and preserve all evidence. An unknown commit result requires independent ledger/catalog readback, not automatic replay. Roll back an open local transaction; if already committed, prefer a reviewed forward fix. Application rollback may require staying gated because old clients cannot use dropped overloads. Never drop ERP intents, submission evidence, reservations, legal holds or audit rows; never retry an uncertain external bill POST without reconciliation. Restore a backup only as a separately authorized coordinated recovery, reconciling external provider side effects that database restore cannot undo.

GO only when the owner approves the exact final hashes/order and backup, baseline parity and complete populated rehearsal pass on a matching engine, open critical financial/ownership races have passing regression evidence, live preflight matches, rollback/compatibility procedure is rehearsed and postflight/controlled runtime acceptance is staffed. **Today: NO-GO.** No baseline export or whole-chain rehearsal was performed, no runtime source defect was claimed corrected, and no hosted migration is authorized.

## 8. Continuation allocation and changed files

High-capability next task: approve/obtain baseline, reconcile installed effects, resolve migration ordering, then fix durable intake/refund fencing with two-session tests and version-bound payment acceptance. Do not restart Ticket 10 or a broad audit.

Cheaper implementation tasks: supplier statement functional tests then explicit pagination/status allowlist/oldest-first trend/priority/serialization contract; adapt existing inventory tooling to this versioned boundary without overwriting December 3 history; gather existing package provenance and generate per-object expected catalog diffs; add exact-key duplicate payment-instruction tests. Security/financial contract decisions and hosted approval stay with the owner/senior reviewer.

Changed files owned by this review: two new backend test modules (`test_migration_order_readiness_postgres.py`, `test_ingestion_readiness_blockers_postgres.py`); this package; inventory JSON; preflight/postflight SQL; updates to `docs/database/ticket-03/schema-snapshot-procedure-20261205.md`, `docs/engineering/ACTIVE_WORK_CHECKPOINT.md`, `docs/engineering/FINDINGS_REGISTER_20261204.md`, and audit `AUDIT_PROGRESS.md`, `HERMES_FINAL_REVIEW_PACKET.md`, `CHATGPT_INDEPENDENT_VERIFICATION_QUEUE.md`, `MIGRATION_VERIFICATION_REPORT.md`, `PRODUCTION_READINESS_REPORT.md`. No existing application, frontend or migration source file was edited.

## 9. Final verification addendum

- Candidate 12-file ordered digest (filename + space + lowercase SHA-256 + LF):
  `5bb581a69d77dd462d7abd3930d790411b20cb0897b9da4c7ab90b7e527618af`.
  This fingerprints a BLOCKED candidate, not an approved deployable release.
- `../.venv/bin/ruff check tests/test_migration_order_readiness_postgres.py tests/test_ingestion_readiness_blockers_postgres.py`: **All checks passed**.
- Skip isolated with `../.venv/bin/python -m pytest -q -rs tests/test_ticket23_atomic_approval_postgres.py::test_non_ascii_conformance_requires_a_utf8_server`: **1 skipped**, because the disposable cluster is SQL_ASCII. UTF8 conformance is NOT proven by this run; it must run on the matching disposable UTF8 engine, not be silently deferred to a hosted write test.
- `git diff --check` reports inherited trailing blank lines in `backend/tests/test_storage_offload.py:144` and `backend/tests/test_tenant_isolation.py:382`. Those unrelated files were not edited; repository-wide whitespace cleanliness is not claimed.
- Final scratch check: no `invoiai-delegation-pg-*` cluster directories remained in the configured scratch directory. No unrelated service or artifact was removed.
- Pre/postflight SQL and schema-export commands are prepared, not executed or certified against staging. This is intentionally different from the actually executed PostgreSQL defect probes.
- PostgreSQL 17 official `pg_dump` and snapshot-synchronization documentation was consulted for the proposed export. Restore must inspect trusted SQL before execution; schema-only still requires dependency/owner/ACL reconciliation. No hosted database endpoint was contacted by that documentation lookup.

## Addendum — implementation session 7 (2026-12-05)

This addendum records local source corrections made after this package was written.
It does **not** change the package verdict: still **NO-GO** for hosted execution,
and this addendum is not an approval.

- **INV-F45 resolved locally.** `20261205_ticket24_connection_binding.sql` is now
  `20261205_ticket25_z_connection_binding.sql` (payload unchanged). Lexical order =
  dependency order, so the "NOT lexical order" list in §2 collapses to the lexical
  order. `backend/schema.sql` is 93/93 and sorted. Static guard:
  `backend/tests/test_migration_dependency_order.py`.
- **INV-F44-d/e and the INV-F32 child-INSERT window corrected** by
  `20261213_ticket12_ingestion_commit_fence.sql` and
  `20261214_ticket23_financial_child_fence.sql`; the four safety assertions that
  failed in §3 now pass without `xfail` (13 passed under `--runxfail`).
- **New in the pending chain:** `20261215_ticket31_payment_version_binding.sql`
  (payment authorization/instruction/release/readiness bound to the approved
  digest; `uq_payment_instruction_live_document`).
- **Pre-apply asks added for Hermes** (read-only): confirm the hosted
  `payment_authorizations` columns; confirm no bill currently holds two live
  `payment_instructions` rows (the partial index would refuse to build); confirm
  `documents.approved_financial_version` is non-NULL for every `payment_ready`/`paid`
  invoice, because the readiness trigger rejects the next status write otherwise
  (intended fail-closed behaviour, but it must be a deliberate reapproval rollout).
- **New candidate digest** (15-file ordered chain, same recipe as §9: filename +
  space + lowercase SHA-256 + LF):
  `51852977a931d9ca0d2b6d1217218bf3072e9dc2d8e8609783a677ce9c3e0ac9`.
  The §9 digest fingerprints the blocked 12-file candidate and is stale.
- Beam's supplier-statement awaits were preserved; the further corrections
  (pagination, status allow-list, oldest-first trend, remaining-balance,
  currency-aware precision, evidence-based priority, supplier scoping) are
  implemented with functional tests — see INV-F48 in the findings register.

## Addendum 2 — implementation session 8 (2026-12-05)

Still **NO-GO**; this is not an approval.

- **New pending file #16:** `20261216_ticket25_claim_returns_submission_evidence.sql`
  (INV-F50). The claim RPC now returns `submitted_at` / `connection_id` /
  `recovered`. Without it the worker cannot tell "never dispatched" from
  "dispatched, response lost", which is the duplicate-bill path INV-F18 was
  accepted as closing.
- **INV-F49:** three money guards rejected every float while PostgREST+JSON
  delivers `numeric` as a float; a shared `app/services/ap/money.py` parser fixes
  the whole write-back path. No schema change.
- **INV-F51:** OAuth refresh is serialized per connection in-process; the CAS and
  `invalid_grant` adoption remain the cross-process guarantees. No schema change.
- **Candidate digest (16 files):**
  `fa9ce4e7b975659aa9bdc141581a11146439c4515f2b1a82ecd909074fb06f84`.
  The digest in addendum 1 (15 files) is superseded.
- Rehearsal evidence available locally: ordered delta apply, single-overload
  inventory, worker-only grants, `anon` denial, transactional rollback
  (`backend/tests/test_erp_integration_postgres.py`, 15 tests).

## Addendum 3 — implementation session 12 (2026-12-05)

Still **NO-GO**; this is not an approval. The pending chain grows from 16 to **19 files**.

- **#17** `20261217_ticket41_vendor_statement_aggregate.sql` — the supplier statement's
  bucket query (`ticket41_vendor_statement_aggregate`) plus two additive indexes:
  `documents (org_id, vendor_id, document_date, id) where document_type = 'invoice'` and
  `payments (org_id, vendor_id, payment_date, id)`. Replaces an O(rows/500) page walk:
  measured locally 63 → 7 statements and 2,862 → 442 ms for a 10,000-invoice supplier,
  with byte-identical output to the previous implementation.
- **#18** `20261218_ticket42_exception_variance_text.sql` — forward-only and idempotent:
  widens `invoice_exceptions.variance` to `text` if it is numeric (lossless cast), adds
  `details jsonb` if missing, and raises for any other type rather than guessing.
- **#19** `20261219_ticket43_oauth_refresh_lease.sql` — `integration_refresh_leases`
  (RLS, service-role only) plus `ticket43_acquire_refresh_lease` /
  `ticket43_release_refresh_lease`, fenced by an owner token with a 5–300 s lease.

**New pre-apply asks for Hermes (read-only, in addition to the earlier ones):**

1. `select column_name, data_type from information_schema.columns where
   table_schema='public' and table_name='invoice_exceptions' and column_name in
   ('variance','details');` — expected `text` and `jsonb`. #18 corrects a numeric column,
   but a `varchar(n)` or a domain type must be reviewed before applying.
2. `select indexname, indexdef from pg_indexes where tablename in ('documents','payments')
   and indexdef ilike '%vendor_id%';` — #17's indexes are additive; if equivalent ones
   already exist, drop the duplicates in a follow-up rather than shipping two.
3. `select count(*) from public.integration_connections c join public.payments p on
   p.vendor_id = c.org_id where false;` is pointless — instead confirm that
   `public.payments` and `public.documents(amount_paid, amount_due, is_archived)` exist
   before #17 runs, because the aggregate reads them.
4. After applying #17–#19, verify the final function bodies:
   `pg_get_functiondef('public.ticket41_vendor_statement_aggregate(uuid,uuid,text[])'::regprocedure)`,
   `pg_get_functiondef('public.ticket43_acquire_refresh_lease(uuid,text,integer)'::regprocedure)`,
   and re-confirm `mutate_approval_workflow_with_audit` mentions `ap_processed_by` (INV-F57).
5. Confirm `auth.role()` behaves as the RPCs assume in the target database (the lease RPCs
   and the aggregate both gate on it).

**Candidate digest (19 files, recipe unchanged: filename + space + lowercase SHA-256 + LF):**
`89066fbc0e7fa9faf2db0c5b9068c5885483d61331b02283c690bb676f991e8d`.
The 16-file digest `fa9ce4e7b975659aa9bdc141581a11146439c4515f2b1a82ecd909074fb06f84`
fingerprints the previous candidate and is superseded. `backend/schema.sql` carries the new
manifest entries; `tests/test_migration_parity.py` enforces parity.

## Addendum 4 — implementation session 14 (2026-12-05)

Still **NO-GO**; this is not an approval. The pending chain grows from 19 to **21 files**.

- **#20** `20261220_ticket43_oauth_persistence_fence.sql` — three service-role-only
  functions that fence the *credential write* rather than only the lease:
  `ticket43_renew_refresh_lease(uuid,text,integer)` (owner keep-alive through a slow
  provider call), `ticket43_store_refreshed_tokens(uuid,text,text,text,timestamptz,text)`
  (stores only for the current lease owner **and** only over the refresh token it replaced;
  clears a stale `reconnect_required` on success), and
  `ticket43_mark_reconnect_required(uuid,text)` (writes the failure state only while the
  rejected credential is still the stored one). Idempotent `create or replace`; no table
  change beyond #19's lease table.
- **#21** `20261221_ticket44_capture_version_fence.sql` — adds
  `documents.capture_version integer not null default 0` (idempotent) and a trigger
  `audit_logs_capture_version` that increments it when a `document.capture_edited` audit row
  is inserted. The trigger is deliberately on the audit trail instead of inside
  `ticket4_update_document_capture`, so a future redefinition of that function cannot lose
  the fence (the INV-F46/F57 principle).

**New pre-apply asks for Hermes (read-only, in addition to the earlier ones):**

1. `select column_name, data_type, column_default, is_nullable from
   information_schema.columns where table_schema='public' and table_name='documents'
   and column_name in ('ap_processed_by','approved_financial_version',
   'ap_processing_generation','erp_sync_key','erp_sync_started_at','erp_sync_error',
   'erp_sync_attempts','capture_status','capture_progress','capture_error',
   'capture_overrides','capture_version','intelligence_status','human_review_status',
   'classification_confidence','classification_reason','workflow_route','classified_at');`
   — every one of these is now declared by the `Document` domain model (INV-F61); a
   differing type or a missing column means the model and the database disagree again.
2. `select column_name, data_type from information_schema.columns where
   table_schema='public' and table_name='chart_of_accounts' and column_name='tax_type';`
   and the same for `ap_approval_group_members.org_id` (INV-F62). Both must exist before
   the API is deployed: the models now declare them, and reads are `select("*")`.
3. Confirm `public.audit_logs(resource_type, resource_id, action)` exists and that
   `resource_id` is a type the trigger can cast to `uuid` for documents (text or uuid are
   both fine; the trigger ignores non-uuid ids).
4. After applying the chain, verify the new function bodies:
   `pg_get_functiondef('public.ticket43_store_refreshed_tokens(uuid,text,text,text,timestamptz,text)'::regprocedure)`,
   `pg_get_functiondef('public.ticket43_mark_reconnect_required(uuid,text)'::regprocedure)`,
   `pg_get_functiondef('public.ticket43_renew_refresh_lease(uuid,text,integer)'::regprocedure)`,
   and that exactly one trigger named `audit_logs_capture_version` exists on
   `public.audit_logs`.
5. Confirm `invoice_exceptions.details` is `jsonb` (the waiver-generation check reads
   `details->>'input_generation'`) — #18 adds it if missing.

**Candidate digest (21 files, recipe unchanged: filename + space + lowercase SHA-256 + LF):**
`c745a1486d1655e4f6bbf11a23231ee6dc78fc29e6070e6c2b83e83b4dc4d49f`.
The 19-file digest `89066fbc0e7fa9faf2db0c5b9068c5885483d61331b02283c690bb676f991e8d` is
superseded. `backend/schema.sql` carries the new manifest entries;
`tests/test_migration_parity.py` enforces parity.

## Addendum 5 — implementation session 15 (2026-12-05): authoritative baseline captured, chain rehearsed

Still **NO-GO**. Nothing was applied to a hosted database. This addendum replaces the
"no authoritative baseline available" limitation in §4 and Addenda 1–4: the read-only
staging export was executed, a matching PostgreSQL 17.12 cluster was restored from it, and
the complete chain was rehearsed on that schema. Details and parity tables:
`authoritative-baseline-20261205.md` (same directory).

### 5.1 Authoritative staging reconciliation

* Ledger: **53 rows**, last `20261204102949 ticket4_embedding_caller_read`. **None** of the
  pending files appears in it — the chain is genuinely unapplied.
* Every object the pending chain creates was checked against the live catalog: **90 of 94
  target objects are absent**; the four present are the functions/files that are replaced or
  already installed (`mutate_approval_workflow_with_audit`, `ticket4_intake_document`,
  `invoice_exceptions.details`).
* No populated-data blocker exists today: `documents`, `goods_receipts`,
  `integration_connections`, `org_members` and `vendors` hold **0 rows**; `organizations`
  holds **0 rows**. The duplicate-live-instruction and legacy-approval questions are
  therefore vacuous on staging right now, and must be re-checked immediately before any
  execution because they depend on data, not schema.
* Privilege drift found and corrected by the chain: `anon`/`authenticated` retained
  `TRUNCATE, REFERENCES, TRIGGER` on `document_embeddings`, `document_memory`,
  `organization_embeddings`, `organization_memory`, `vendor_embeddings` (created after the
  20261203 truncate sweep). New file #22 re-asserts the guard for all three privileges.

### 5.2 Final ordered package — 22 files

| # | File | SHA-256 |
|---|---|---|
| 1 | `20261204_ticket5_retention_boundaries.sql` | `3eb89cd8ff747f43c45f27c6d6356f98150fac42b6415943f09f415cfe52bf46` |
| 2 | `20261204_ticket6_analysis_queue_timestamp.sql` | `ab01d92b3d464b64e2cf6c8e8b7a9e4ce148474c40d2b218f8b01e868b582b9f` |
| 3 | `20261205_ticket25_erp_sync_intent.sql` | `36f71c298e57cb88b1fcaf56229e15ec60a06e536b12d1d97ea00f895d5fad4d` |
| 4 | `20261205_ticket25_z_connection_binding.sql` | `bbe71e6dde8c284b1118136d92bd67ccb67d416a18748ce7fe1c3eaf891e1d66` |
| 5 | `20261206_ticket12_document_allowance.sql` | `4b016453a133ff70be416cd1081b3ad9f2d4c950d1c411a8eef2c55ed04f1176` |
| 6 | `20261206_ticket20_coa_tax_reference.sql` | `3101bb893ca19bfc38f5e9d0a3056ae53e93ffa635157581fc6ef2a4fa9ea037` |
| 7 | `20261207_ticket23_approval_financial_version.sql` | `4b6d6d82cf5dd057344a97d86bf226ba41a6530827f678ce4ddbbd5fa334fd6e` |
| 8 | `20261208_ticket23_atomic_approval.sql` | `53669aed770a599eb45a6644b5d42329f59e073573ee9de1a64e2e94032d4d6c` |
| 9 | `20261209_ticket36_sync_binds_approved_version.sql` | `2dd1a3315517577c389cb610dbe53db5e1d582b581d3be1078c23b611b57f359` |
| 10 | `20261210_ticket38_email_attachment_claim_id.sql` | `c88e2bf1e4e3afe30d61498571928e83fc3ec7d5c1e2dc96cd4eb313b71e9e4d` |
| 11 | `20261211_ticket12_allowance_reservation_identity.sql` | `89acc0716458a4ce3809661521707c402953947575dc67c52b0c30e7b73169b6` |
| 12 | `20261212_ticket12_allowance_ownership.sql` | `766d1092d664da0044283d3ff06d176b8996729944b508f9244fd1091cc2b41c` |
| 13 | `20261213_ticket12_ingestion_commit_fence.sql` | `89128a8fe1ec849d75eb66e794c8fbade13192925c8cc1dd356d2fe98c2469dc` |
| 14 | `20261214_ticket23_financial_child_fence.sql` | `7362dcb36d6450ab2096d004396359a5aa53a0c2c7b7f5678bd22603d16dfefc` |
| 15 | `20261215_ticket31_payment_version_binding.sql` | `3949487e049f9df3adaf085555865115743430094237b5306445a8e1fd525f02` |
| 16 | `20261216_ticket25_claim_returns_submission_evidence.sql` | `eb3a2966cd623463a54074cf2b86e5e0922a80a1ca542be82088214262495047` |
| 17 | `20261217_ticket41_vendor_statement_aggregate.sql` | `6b589239ba7696a4504ff18b5ca4c2342c2be27e4c3e4ee43e57eb92e7d24c6e` |
| 18 | `20261218_ticket42_exception_variance_text.sql` | `b3cbba6ec9a4739e757cb5c32560c8b6fc0796c8696ec5281cb07addd40e7e0c` |
| 19 | `20261219_ticket43_oauth_refresh_lease.sql` | `a26830ed69c54cb3870989ec3b8e9ce57edf68b7e1cb5bca661046f371896420` |
| 20 | `20261220_ticket43_oauth_persistence_fence.sql` | `3755c5cbc04adc0101829e0feeff1a2d4df3c7bea1105072f19e405372fe49a1` |
| 21 | `20261221_ticket44_capture_version_fence.sql` | `bcd19b4aa42150fa4d775c1de266f9646c8a2d7209a9392a306156d833381db6` |
| 22 | `20261222_ticket4z_truncate_guard_reassert.sql` | `0a233c1c56b19505a7f89f8c8ac94e4867f95feda8591ac25ec346892de1e7b1` |

**Package digest (22 files, recipe unchanged: filename + space + lowercase SHA-256 + LF):**
`fa902ec5121c193e90afcfbc6defb713766e6fc33a5dd58dd7e80b12f04d8647`.
The 21-file digest `c745a1486d1655e4f6bbf11a23231ee6dc78fc29e6070e6c2b83e83b4dc4d49f` is
superseded.

Two files changed inside the 21-file set (both still unapplied, so no deployed object moves):

* **#1** is now retry-safe: `create or replace function` for its four guard functions,
  `create index if not exists`, `create table if not exists`, and `drop trigger if exists`
  before each trigger. Without this a re-run after a partial failure aborted on
  "already exists" (INV-F71).
* **#8** corrects `v_part text` → `v_part text[]` in `ticket23_financial_canonical`. The
  scalar declaration made **every** digest computation fail on the real schema with
  `COALESCE types text and text[] cannot be matched` (INV-F70, Critical).
* **#2 and #21** now revoke `EXECUTE` on their trigger functions from
  `public, anon, authenticated, service_role`, matching every other guard function.
* **#21** additionally adds `ticket44_replace_capture_lines(uuid,uuid,integer,jsonb)`: the
  header write was already fenced by `capture_version`, but the extracted **line items** were
  replaced unconditionally afterwards, so a correction committing between the two writes kept
  its header and lost its lines. The replacement is now one locked, fenced statement
  (`{stored, reason}`), service-role only.

### 5.3 Rehearsal evidence (local, matching engine 17.12)

* Restore parity: 93 tables / 1651 columns / 167 FKs / 453 indexes / 10 views / 42 enums /
  254 functions / 144 policies / 43 triggers — identical to the staging catalog.
* Chain apply: 22/22 files, ≈0.35 s of DDL on an empty-data schema.
* Populated upgrade: 12 seeded objects across 2 tenants, all row counts identical after the
  chain, no invented values (NULL stays NULL), variance preserved.
* Re-apply: 20/22 no-ops; #3/#4 refuse by design (INV-F57 anti-replay guards).
* Rollback: wrapping each replayable file in `BEGIN … ROLLBACK` leaves the catalog
  unchanged.
* Postflight: no `anon`/`authenticated` `TRUNCATE`/`REFERENCES`/`TRIGGER`; no trigger
  function executable by an untrusted role; `mutate_approval_workflow_with_audit` references
  `ap_processed_by`; final signatures
  `ticket41_vendor_statement_aggregate(uuid,uuid,text[])`,
  `ticket43_store_refreshed_tokens(uuid,text,text,text,timestamptz,text)`,
  `ticket43_mark_reconnect_required(uuid,text)`,
  `ticket43_renew_refresh_lease(uuid,text,integer)`,
  `ticket44_bump_capture_version()`, `ticket25_claim_erp_sync(uuid,integer)`.
* Application acceptance on the migrated database: 5 tests (supplier statement, financial
  digest/canonical, readiness refusal, exception queue, document read) and 32
  model/response compatibility checks.

### 5.4 Exact execution prerequisites (unchanged verdict)

1. Independent review of this addendum, the digest and the rehearsal evidence (ChatGPT).
2. Explicit owner execution approval naming the 22-file digest above.
3. Immediately before applying: re-run the read-only preflight (`migration-readiness-preflight-20261205.sql`)
   plus the two data-dependent checks — duplicate live payment instructions per document,
   and bills at/after `payment_ready` with `approved_financial_version IS NULL`. Both are
   currently vacuous on staging (0 rows) but are data-dependent.
4. Worker drainage: gate uploads/email/OCR producers; pause ERP sync and payment export;
   drain in-flight claims (`erp_sync_attempts`), reservation leases and refresh leases.
5. Confirmed restorable encrypted backup/PITR recovery point with custodian access. The
   2026-12-03 envelopes in `~/.local/share/invoiai/backups/ticket4/` are historical evidence,
   not proof of a current recovery point; a fresh backup needs its own authorization.
6. Apply one file at a time with its ledger row in one transaction; read back the ledger hash
   and affected catalog after each commit; stop on any mismatch.
7. Mixed-version rule: #12 removes the legacy reserve/settle/release overloads and #9 removes
   the old enqueue, so the API and workers must be deployed **after** the chain, never
   before, and old clients must not run against the new schema.

### 5.5 Final verification at freeze

* Full suite **2938 passed, 43 skipped, 0 failed** (490 s). The 37 rehearsal-gated tests were
  also run with the baseline database configured: 37/37 passed.
* Rehearsal re-run after the last migration edit (#21 gained
  `ticket44_replace_capture_lines`): 22/22 apply, all postflight assertions pass.
* Nothing in this package was applied to any hosted database. The ledger on staging still ends
  at `20261204102949`.


## Addendum 6 — implementation session 16 (2026-12-05): six more files, population rehearsal

Still **NO-GO**. Nothing was applied to a hosted database; the staging ledger still ends at
`20261204102949`.

### 6.1 Four new files, and two files changed inside the set

Running the twelve AP journeys against the restored staging schema produced defects that no
model-generated harness could show (INV-F75 … INV-F82). Two of them are repaired by new
migrations, because they are schema facts rather than application bugs:

| # | File | Why it exists |
|---|---|---|
| 23 | `20261223_ticket4zz_vendor_generated_name.sql` | `vendors.normalized_name` is `GENERATED ALWAYS`; both audited vendor RPCs wrote it, so **every** vendor create and update failed (428C9). The RPCs now supply it only where the column is ordinary. |
| 24 | `20261224_ticket4zz_approval_step_updated_at.sql` | the approval RPC and every step write set `approval_steps.updated_at`, which did not exist — **every approval decision failed**. Column added, backfilled from `decided_at`/`created_at`, never invented. |
| 25 | `20261225_ticket25_invoice_coding_document_fk.sql` | `invoice_codings` had no foreign key to `documents`, so the `invoice_codings(*)` embed in the ERP payload read had no relationship to join on: **every ERP sync of a coded invoice failed**. FK + indexes added; existing orphans refused rather than deleted. |
| 26 | `20261226_ticket45_subscription_event_fence.sql` | billing state changes were ordered only by a Redis lease and a pre-write timestamp comparison. `ticket45_apply_subscription_state` makes the write itself conditional on a row-level watermark. |

Changed inside the already-pending set: **#21** grew `ticket44_replace_capture_lines` and
`ticket44_persist_capture` (the material capture is now one fenced statement, so a failed
extraction cannot leave new amounts with old lines); **#17** now returns the ten most recent
invoices in the same statement as the totals and buckets (one snapshot instead of two).

### 6.2 Final ordered package — 26 files

| # | File | SHA-256 |
|---|---|---|
| 1 | `20261204_ticket5_retention_boundaries.sql` | `3eb89cd8ff747f43c45f27c6d6356f98150fac42b6415943f09f415cfe52bf46` |
| 2 | `20261204_ticket6_analysis_queue_timestamp.sql` | `ab01d92b3d464b64e2cf6c8e8b7a9e4ce148474c40d2b218f8b01e868b582b9f` |
| 3 | `20261205_ticket25_erp_sync_intent.sql` | `36f71c298e57cb88b1fcaf56229e15ec60a06e536b12d1d97ea00f895d5fad4d` |
| 4 | `20261205_ticket25_z_connection_binding.sql` | `bbe71e6dde8c284b1118136d92bd67ccb67d416a18748ce7fe1c3eaf891e1d66` |
| 5 | `20261206_ticket12_document_allowance.sql` | `4b016453a133ff70be416cd1081b3ad9f2d4c950d1c411a8eef2c55ed04f1176` |
| 6 | `20261206_ticket20_coa_tax_reference.sql` | `3101bb893ca19bfc38f5e9d0a3056ae53e93ffa635157581fc6ef2a4fa9ea037` |
| 7 | `20261207_ticket23_approval_financial_version.sql` | `4b6d6d82cf5dd057344a97d86bf226ba41a6530827f678ce4ddbbd5fa334fd6e` |
| 8 | `20261208_ticket23_atomic_approval.sql` | `53669aed770a599eb45a6644b5d42329f59e073573ee9de1a64e2e94032d4d6c` |
| 9 | `20261209_ticket36_sync_binds_approved_version.sql` | `2dd1a3315517577c389cb610dbe53db5e1d582b581d3be1078c23b611b57f359` |
| 10 | `20261210_ticket38_email_attachment_claim_id.sql` | `c88e2bf1e4e3afe30d61498571928e83fc3ec7d5c1e2dc96cd4eb313b71e9e4d` |
| 11 | `20261211_ticket12_allowance_reservation_identity.sql` | `89acc0716458a4ce3809661521707c402953947575dc67c52b0c30e7b73169b6` |
| 12 | `20261212_ticket12_allowance_ownership.sql` | `766d1092d664da0044283d3ff06d176b8996729944b508f9244fd1091cc2b41c` |
| 13 | `20261213_ticket12_ingestion_commit_fence.sql` | `89128a8fe1ec849d75eb66e794c8fbade13192925c8cc1dd356d2fe98c2469dc` |
| 14 | `20261214_ticket23_financial_child_fence.sql` | `7362dcb36d6450ab2096d004396359a5aa53a0c2c7b7f5678bd22603d16dfefc` |
| 15 | `20261215_ticket31_payment_version_binding.sql` | `3949487e049f9df3adaf085555865115743430094237b5306445a8e1fd525f02` |
| 16 | `20261216_ticket25_claim_returns_submission_evidence.sql` | `eb3a2966cd623463a54074cf2b86e5e0922a80a1ca542be82088214262495047` |
| 17 | `20261217_ticket41_vendor_statement_aggregate.sql` | `f062e54d7d00c95953690589388e5ce18e41491c30e4bf34661c88cba58671c4` |
| 18 | `20261218_ticket42_exception_variance_text.sql` | `b3cbba6ec9a4739e757cb5c32560c8b6fc0796c8696ec5281cb07addd40e7e0c` |
| 19 | `20261219_ticket43_oauth_refresh_lease.sql` | `a26830ed69c54cb3870989ec3b8e9ce57edf68b7e1cb5bca661046f371896420` |
| 20 | `20261220_ticket43_oauth_persistence_fence.sql` | `3755c5cbc04adc0101829e0feeff1a2d4df3c7bea1105072f19e405372fe49a1` |
| 21 | `20261221_ticket44_capture_version_fence.sql` | `af0bf673c72de87d5ba27ed6e3f7d87849fcfa0b6fcc5c05686f4a3c02f2d58f` |
| 22 | `20261222_ticket4z_truncate_guard_reassert.sql` | `0a233c1c56b19505a7f89f8c8ac94e4867f95feda8591ac25ec346892de1e7b1` |
| 23 | `20261223_ticket4zz_vendor_generated_name.sql` | `76ddfe865fd8196ed68179603274939b79274ade50ed6e3c0b0eb0dfeb57d496` |
| 24 | `20261224_ticket4zz_approval_step_updated_at.sql` | `7ed07bab9eea663544bf4c84801247a16b8ae7d4efead862189413241db95181` |
| 25 | `20261225_ticket25_invoice_coding_document_fk.sql` | `1781549a8682e3e78b170f314ca33175c815d4ea2808dd2152dfccb2faea5b50` |
| 26 | `20261226_ticket45_subscription_event_fence.sql` | `f6d0acdee1e692ca200739ae723184f5f6a5445ed1ca1c4a89b8c4764f9d39a5` |

**Package digest (26 files, recipe unchanged: filename + space + lowercase SHA-256 + LF):**
`ff26d909f31505a5f72f59c52c39fd60635084b04cebd556e9fda6b7b9502b43`.

Supersedes the 22-file digest `fa902ec5121c193e90afcfbc6defb713766e6fc33a5dd58dd7e80b12f04d8647`.

### 6.3 Rehearsal at 26 files, with a populated upgrade

The populated seed (`backend/tests/support/authoritative_seed.sql`) now covers two tenants,
four invoices in four different financial states, a legacy approval with **no**
`approved_financial_version`, an exception whose `variance` is formatted text, a cancelled
payment instruction, an inactive member and an audit row. After the chain:

* row counts identical (4 documents / 2 organizations / 1 exception / 1 instruction / 1 audit);
* the legacy approval still has a NULL financial version — the chain invents nothing;
* the formatted variance survives as text;
* `capture_version` and `erp_sync_attempts` take their defaults (0) on old rows;
* `vendors.normalized_name` is derived for pre-existing rows;
* no orphan `invoice_codings`, exactly one capture-version trigger, no untrusted
  `TRUNCATE`/`REFERENCES`/`TRIGGER`, no trigger function executable by an untrusted role.

### 6.4 Execution prerequisites (unchanged)

Independent review, explicit owner approval of the digest above, the data-dependent preflight
immediately before applying, worker drainage, a confirmed recovery point, one file per
transaction with ledger verification, and API/worker deployment **after** the chain. The six
new files make the ordering constraint sharper: #24 adds a column the approval RPC already
writes, so an API deployed before the chain fails approval outright.

## Addendum 7 — implementation session 17 (2026-12-05): replay rehearsal and the deploy rule it produced

Still **NO-GO**. Nothing was applied to a hosted database; the staging ledger still ends at
`20261204102949`. **The package is unchanged: 26 files, digest
`ff26d909f31505a5f72f59c52c39fd60635084b04cebd556e9fda6b7b9502b43`.**

### 7.1 The chain was applied a second time, over data

The first application is the template build. A release is never that clean: an operator
applies a file, checks the ledger, hits a transient failure, and runs the file again. So the
whole chain was applied a **second** time to a clone that already carried it, seeded with one
row in every object the package guards (vendor, document in `awaiting_approval`, approval
workflow and step, invoice coding, subscription with a billing watermark). Evidence:
`backend/tests/test_authoritative_migration_idempotency.py`, 7 tests.

What held after the replay:

* every re-applied file succeeded under `ON_ERROR_STOP`, in deployment order;
* the seeded rows keep their values — vendor name, `normalized_name` derivation, the
  document total, capture status, the approval decision, the coding's parent, the
  subscription status and its watermark;
* `approval_steps.updated_at` written by #24 is **not** reset to NULL by a second run;
* the guards are still guards: `vendors.normalized_name` is still `GENERATED ALWAYS` (a
  direct write is refused), a stale capture version is still refused by
  `ticket44_persist_capture` while the current one is accepted, an older billing event is
  still `stale_event` while a newer one applies, the financial digest still builds (INV-F70
  does not come back), and an orphan coding is still refused by the child guard.

### 7.2 Two files are deliberately not re-runnable — and that is the protection

`20261205_ticket25_erp_sync_intent.sql` and `20261205_ticket25_z_connection_binding.sql` raise
on replay once their successors exist:

```
ERP intent predecessor cannot be replayed after its successors
Connection binding predecessor cannot be replayed after financial versioning
```

This is INV-F57 working as designed: re-applying an earlier definition after a later one is how
a payment-version fence or an ERP-intent guard gets silently reverted. The rehearsal therefore
asserts the **refusal**, not a clean re-run.

**Deploy rule for the owner.** Retry a file that failed; never replay a predecessor after its
successors have applied. If a predecessor must be re-applied, the successors must be re-applied
after it, in order, in the same window.

### 7.3 A transport defect that had been hiding the atomic capture path

`ticket44_persist_capture(…, jsonb, jsonb)` could not be called from the integration harness at
all: the PostgREST bridge rendered a Python list argument as a PostgreSQL `text[]`, so the call
came back as *"function … does not exist"* — which the OCR service correctly classifies as
"the function is missing" and answers with the weaker two-statement fallback. Every capture
integration test was therefore exercising the fallback while appearing to test the atomic
write.

The bridge now resolves each parameter's declared type from the function signature and renders
`jsonb` parameters as JSON, exactly as PostgREST does when it matches a JSON body against a
signature (INV-F86). With that fix the atomic write is the path the tests actually take, and a
regression test pins both shapes (`jsonb` and a genuine `text[]`).

**This is a harness defect, not a production one**: PostgREST sends JSON, so staging and
production were never affected. It is recorded because the *evidence* was weaker than it read.

### 7.4 Unchanged prerequisites

Independent review, explicit owner approval of the digest above, the data-dependent preflight,
worker drainage, a confirmed recovery point, one file per transaction with ledger verification,
and API/worker deployment after the chain. Add §7.2 to the operating procedure.

## Addendum 8 — implementation session 18 (2026-12-05): the supplier-credit writer never worked

Still **NO-GO**. Nothing was applied to a hosted database; the staging ledger still ends at
`20261204102949`. **The package is now 27 files, digest
`208aa05eb1babd09ebd0b12e61ca4c7bd2a42f3137c3fec2a4479a725cbf46c3`** (supersedes the 26-file
`ff26d909…`).

### 8.1 INV-F89 — every supplier-credit application aborted

Driving the vendor-credit service against the authentic schema (not a double) produced
`invalid input value for enum invoice_ap_status: ""` from
`apply_vendor_credit_with_audit`. Two independent faults in one already-applied function:

1. `if lower(coalesce(v_document.ap_status, '')) in ('paid', 'void', 'cancelled', 'rejected')`
   — `ap_status` is an enum, so the empty literal is cast to `invoice_ap_status` the moment the
   expression is evaluated. That raises **unconditionally**, whichever status the bill has, and
   it raises *before* any work. This is why the feature has never worked in production, and why
   the failure looked like a corrupt enum rather than a bad comparison. Every other function in
   this chain that compares this column writes `ap_status::text`; this one did not.
2. The same function then wrote `ap_status = 'credited'` / `'partially_paid'`. Neither value is
   a member of `invoice_ap_status` (the deployed vocabulary has
   `received … approved, syncing_to_erp, payment_ready, paid, reconciled, match_exception,
   coding_exception, rejected, on_hold`). Even with the comparison fixed, the update aborted.

Since both faults are inside the transaction, the credit balance, the allocation row and the
audit row were all rolled back: applying a supplier credit was impossible, and nothing recorded
that it had been attempted.

### 8.2 #27 — `20261227_ticket46_vendor_credit_status.sql`

Redefines `apply_vendor_credit_with_audit` and nothing else. The audited shape is preserved
exactly — same locks (`vendor_credits … for update`, `documents … for update`), same permission
recheck, same balance arithmetic, same application/event/audit rows — with:

* the status comparison done on `ap_status::text`, plus `on_hold` added to the "not payable"
  set (it is a real member and means exactly that);
* the bill update restricted to `amount_due` and `updated_at`. The bill keeps its status; the
  outstanding balance lives in `amount_due`, which is what the dashboard and the ageing report
  read.

Deliberately **not** decided here (owner decisions, recorded in the findings register):

* whether a fully credited bill should carry its own status — the enum has no `credited`
  member, and inventing one changes a deployed vocabulary;
* whether a payment instruction should carry the net (`amount_due`) or the gross
  (`total_amount`). The payment guard requires the gross today, so a credited bill would still
  be paid in full unless the owner decides otherwise.

Recording the allocation and reducing the balance is what the original author intended; this
file makes that intent executable without inventing policy.

### 8.3 Verified after the fix

`backend/tests/test_authoritative_vendor_credits.py` (13 tests, authentic schema, real RPC):

* creation records the credit and its audit event;
* a partial application reduces both the credit's remaining amount and the bill's
  `amount_due`, and records `applied_to_bill`;
* over-applying beyond the credit balance, beyond the bill balance, across vendors, across
  currencies, or onto a non-payable bill is refused with the credit and the bill unchanged;
* a fully applied credit cannot be cancelled, and an unused one can, with the reason recorded;
* another tenant's credit is invisible and another tenant's vendor cannot be used;
* **concurrency**: two credits that together exceed the bill produce exactly one allocation, and
  the same credit applied twice concurrently allocates once. Both hold because the RPC locks
  the credit row and the bill row before deciding.

### 8.4 Unchanged prerequisites

Independent review, explicit owner approval naming this digest, the data-dependent preflight,
worker drainage, a confirmed recovery point, one file per transaction with ledger verification,
API/worker deployment after the chain, and §7.2's rule: retry a failed file, never replay a
predecessor — which now also applies to the two `20261202` vendor-credit files that #27
supersedes.

## Addendum 9 — implementation session 18 (2026-12-05): the quarantine state the schema lacked

Still **NO-GO**. Nothing applied to a hosted database; the staging ledger still ends at
`20261204102949`. **The package is now 28 files, digest
`a2c375c1c1713670e28037968c6dca7a50a6b82a49e3c6cca4e36a2bd3cea39b`** (supersedes the 27-file
`208aa05e…`).

### 9.1 #28 — `20261228_ticket47_document_status_quarantine.sql`

`alter type public.document_status add value if not exists 'quarantined'`.

Why it is needed: the application treats quarantine as a first-class state (the upload service
writes `DocumentStatus.QUARANTINED`, the routers refuse to queue such a document for OCR, the
operator surfaces filter on it), but the deployed enum does not contain it. Every quarantined
ingestion — an infected attachment, a sender that fails SPF/DKIM — raised
`invalid input value for enum document_status: "quarantined"` and rolled back. The file was never
stored, never recorded, and for the email path the provider retried a request that could never
succeed.

Why it is safe: it adds a member and rewrites no row, moves no default and changes no existing
status. `alter type … add value` cannot be used in a transaction that also uses the new value,
and this file does not use it. A re-run is a no-op.

### 9.2 Two application fixes that came with it (no migration)

* **INV-F91** — two concurrent deliveries of one email both inserted the attachment row and one
  lost the unique constraint, failing the whole delivery with a 500. The insert is now an
  idempotent upsert on `(event_id, attachment_index)`.
* **INV-F92** — a permanent duplicate attachment (bytes already in the organization) propagated
  as a 500, which the provider retries forever. It is now recorded on the attachment row and
  reported as `rejected` in the response while the rest of the message ingests.

### 9.3 Verified after the change

`backend/tests/test_authoritative_email_webhook_recovery.py` (11 tests, real route and real
signature verification): unsigned/forged/stale signatures are refused; one delivery creates one
document and one charge; a replay adopts without charging; two concurrent deliveries create one
document; a dead delivery's claim defers an immediate retry and is taken over once the lease
expires; a refused object store leaves no half-created document; a settlement failure does not
leave an uncharged document (the ingestion trigger binds the ledger at insert); a sender that
fails authentication is stored under the quarantine prefix and never queued; identical
attachments and repeated files are reported, not retried.

### 9.4 Unchanged prerequisites

Independent review, explicit owner approval naming this digest, the data-dependent preflight,
worker drainage, a confirmed recovery point, one file per transaction with ledger verification,
API/worker deployment after the chain, and §7.2's rule (retry a failed file, never replay a
predecessor — now applying to `20261202_ticket4_zz_vendor_credit_audit.sql` as well, superseded
by #27).

## Addendum 10 — implementation session 18 (2026-12-05): billing could not be recorded at all

Still **NO-GO**. Nothing applied to a hosted database; the staging ledger still ends at
`20261204102949`. **The package is now 30 files, digest
`f4b1febc30a2128db9dd7cb9f9fa9be3e3ac3e4dd05993f3ffedc166e3c37932`** (supersedes the 28-file
`a2c375c1…`). **#21 grew in place** — see §10.1 — so this digest supersedes the 30-file
`09ca8b27…` computed earlier in the same session.

Driving the real `StripeEventProcessor` against the authentic schema produced five independent
defects in one lifecycle (INV-F94 … INV-F100). Each one alone was enough to stop a billing change
from reaching the customer, which is why the earlier suite — which doubles the repositories —
never saw them.

| # | File | Why it exists |
|---|---|---|
| 29 | `20261229_ticket48_stripe_event_attempts.sql` | every webhook write failed on `attempts`/`processing_started_at`/`last_error`/`failed_at`, columns the repository and model both use. Four additive defaulted columns plus an index for the retry sweep |
| 30 | `20261230_ticket49_subscription_status_members.sql` | `sub_status` had no `incomplete`, `incomplete_expired` (both modelled) and no `canceled` (the provider's spelling), so those states raised on write |

Application fixes in the same session, no migration: `update_plan` now writes
`organizations.document_limit` (the enforced cap) rather than only `plan`;
`SubscriptionStatus.CANCELLED` exists and `from_provider` normalises the provider's spelling;
`StripeEvent` declares `error_message`; the fence payload is JSON-safe at the transport.

**Verified:** `backend/tests/test_authoritative_billing_lifecycle.py` (9 tests, real processor and
authenticated schema): upgrade records plan and allowance; downgrade lowers the allowance and
keeps the month's recorded usage; usage above a downgraded limit reads as over-limit without
invalidating the documents; cancellation moves the organization to free *and* free's allowance;
reactivation restores both; out-of-order delivery never reverses a newer state; equal timestamps
leave plan and row agreeing; a repeated event changes nothing; a monthly rollover starts a new
window and keeps history.

### 10.1 #21 grew: a capture write is its own version (INV-F101)

`ticket44_persist_capture` now bumps `documents.capture_version` on success. Without that, two
extraction workers that both read version *N* were both "current", so the later write silently
replaced the earlier one even when it had started from staler input — the fence protected a
human's correction and an approval, but not one pipeline run against another. With the bump the
fence is first-writer-wins per version: the loser's write is refused and it writes nothing.
Verified by `test_two_competing_extractions_leave_one_consistent_capture` and
`test_a_stale_extraction_cannot_mark_the_document_complete` (real concurrent threads on the
authentic schema).

**Ordering note for the deploy:** #29 and #30 are additive and safe to apply before the API
deployment, but they must come **before** it — an API released without them still fails every
webhook write, exactly as it does today.

## Addendum 11 — implementation session 18 (2026-12-05): final package state

Still **NO-GO**. Nothing applied to a hosted database; the staging ledger still ends at
`20261204102949`.

**Final package: 30 files, digest
`f4b1febc30a2128db9dd7cb9f9fa9be3e3ac3e4dd05993f3ffedc166e3c37932`.**

No migration changed after Addendum 10. What changed since then is application-only and does not
alter the schema the chain produces:

* INV-F102 — a credential change now requires a session issued within 15 minutes;
* INV-F103 — a scheduled recovery sweep for documents whose extraction task was never run.

Both are safe to deploy with the chain (they read no new column), and both are covered by the
full regression run recorded in the checkpoint.

The runbook the operator will follow is
`docs/database/ticket-03/staging-readiness-package-20261206.md`: preflight, per-file execution,
replay rules (§6), postflight, deployment order (chain → API → workers) and the authenticated
acceptance list. It carries this digest and the rule from §7.2 (retry a failed file, never replay
a predecessor; #27 supersedes the `20261202` vendor-credit file).

---

## Addendum 12 — session 19: one more pending file, and a critical money guard (31 files)

> *Historical record, superseded by Addendum 15 (35 files, digest `c362bfcf…`).*

**Digest: `32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6`** (31 files,
deployment order). It supersedes the 30-file
`f4b1febc30a2128db9dd7cb9f9fa9be3e3ac3e4dd05993f3ffedc166e3c37932` of Addendum 11. The verdict is
unchanged: **NO-GO**, nothing applied to a hosted database, and the staging ledger still ends at
`20261204102949`.

### #31 `20261231_ticket50_payment_requires_balance.sql`

One `before insert` trigger on `public.payment_instructions`, plus its function
`public.ticket50_guard_payment_balance()`. It refuses an instruction whose parent bill has a
**known** `documents.amount_due` that is not positive.

Why it is needed: `payment_instructions.amount` is bound to `documents.total_amount` by the Ticket 31
trigger, and a supplier credit only reduces `documents.amount_due`. A bill that was
`payment_ready`, authorised, and then credited in full still satisfied every existing guard —
`ap_status` unchanged, approved financial version unchanged (the credit is not in the digest), the
authorisation still `authorized` — and produced a positive instruction for money that was no longer
owed.

Safety properties, in the order an independent reviewer will want them:

* **No schema change**: no column, no enum value, no backfill, no rewrite. It therefore needs no
  worker drain beyond the standing rule for the files that *do* add columns (#24, #28, #29, #30).
* **Ordinary bills are untouched.** `amount_due` is `NULL` for every bill no credit has ever
  touched, and `NULL` is treated as "the gross total is the balance", exactly as before.
* **It does not decide the open product question.** Whether a *partly* credited bill should be paid
  gross or net is the owner's; the guard refuses only the case where no answer exists.
* **Updates are not blocked.** An existing instruction can still be released after the balance drops
  to zero; the guard is a create-time fact.
* **Fail-closed, not fail-silent**: the exception is `55000` with a sentence, and the service
  reports the same fact as a `400` before the write.
* **Idempotent to replay**: `create or replace function` + `drop trigger if exists` before
  `create trigger`, so retrying the file is safe, and it has no predecessor relationship with any
  other file in the chain.

### Re-verified in this session

* The full chain still applies to the authoritative baseline dump: template rebuilt —
  **31 migrations**, 97 tables, 1717 columns, 292 procedures.
* `tests/test_authoritative_migration_idempotency.py` extended to the 31-file order: the whole
  chain is applied a **second time** over seeded rows and every row, backfill and guard survives.
* `tests/test_ticket50_payment_requires_balance.py` (6) drives the real DDL text on a disposable
  cluster: ordinary bill allowed, partly credited bill unchanged, fully credited bill refused with
  no row written, negative balance refused, existing instruction still releasable, service refusal
  readable.

---

## Addendum 13 — session 20: the procedure, not the SQL (package unchanged)

**Package digest unchanged: `32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6` (31
files).** No migration file changed in session 20. What changed is how the files are executed, what is
verified before and after, and what an operator does when something goes wrong — nine defects in the
session-19 procedure, recorded as INV-F109.

The authoritative document is now `staging-readiness-package-20261206.md` (rewritten), supported by
three files whose hashes are recorded there:

| File | Hash |
|---|---|
| `migration-package-20261206.json` | `aa305a014e6c0ea82b4fc910e32318d27b5b3708e072d060517a9a848ae812f2` |
| `runbook-preflight-20261206.sql` | `a06066ab98d024677dd5d7543612ab0ac7846ffa63ac75c458b0f176f47a2b6e` |
| `runbook-postflight-20261206.sql` | `769ab4fe46792d1a4aa722719dae33d461b028f97a041f02d70734ad69710152` |
| `backend/scripts/migration_package.py` | `1a8713b81d8e8da31ac12d5fe0bfedf06803f091a6b35738ff8a145365ffcf04` |

The one substantive addition to the *procedure*: each file is applied as a generated payload that
opens its own transaction, runs the file's statements, inserts the ledger row, and commits — so the
schema change and the record of it have exactly one outcome. Five files in the chain open their own
transaction and are normalised by the builder; both hashes are recorded per file.

Rehearsal evidence: `backend/tests/test_staging_migration_procedure.py` (17 cases) and
`backend/tests/support/fresh_install_check.sh` (baseline artefact + payloads → `97/1717/292`, 31
ledger rows).

Independent review and explicit owner approval naming the digest remain required. Nothing here
authorises a hosted migration, a ledger write, a backup, a restore, a worker drain or a deployment.

---

## Addendum 14 — session 21: the four product decisions are in the chain

The package is now **34 files**, digest
`c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`, one file per owner decision:

| File | Decision | Ledger version |
|---|---|---|
| `20270101_ticket51_over_receipt.sql` | 1 — record actual, flag the excess, require an authorized resolution | `20261205000032` |
| `20270102_ticket52_waiver_evidence.sql` | 2 — bind the waiver to the evidence and processing generation reviewed | `20261205000033` |
| `20270103_ticket53_net_payable.sql` | 4 — prepare the remaining payable, refuse a stale covering amount, cancel-and-replace | `20261205000034` |
| `20270104_ticket54_document_dispatch.sql` | Workstream A9 — durable `analyze`/`retry` dispatch into the workers' queue states, plus stalled-run recovery | `20261205000035` |

Decision 3 (preview renewal) adds a route, not a migration; its contract is in
`docs/engineering/contracts/ap-financial-contract.md`.

Refreshed artefacts and hashes:

| File | Hash |
|---|---|
| `migration-package-20261206.json` | `3673297d5082ee6bf43cd5b66dfe1059e3697b456926366daf42394a699685f3` |
| `runbook-preflight-20261206.sql` | `0486249be78a841755481977ab0acc20719986fff5468eb32d3caf008ead4576` |
| `runbook-postflight-20261206.sql` | `61c4ea109b54a4a1b7ee171b85172553304790133cc3b6388d7471e2028a702d` |

Post-chain shape is `97` tables / `1721` columns / `299` functions / `420` constraints /
`477` indexes / `63` triggers. Rehearsal evidence re-run after the change:
`tests/test_staging_migration_procedure.py` (17) and `tests/support/fresh_install_check.sh`
(baseline artefact + 34 payloads → `97/1722/299`, 34 ledger rows).

Three deployment facts an operator needs: **#32 rewrites `goods_receipt_lines`** (a stored generated
column), **#34 must ship with or before the API** (an older API prepares the gross amount and the new
trigger refuses it), and **#35 makes `analyze`/`retry` live** — until the matching API ships they keep
refusing with `55000`, so the order is chain → API → workers.

## Addendum 15 — session 22: final release gate (35 files, corrected in place)

The package is still **35 files**; the digest moved from `bf75e291…` to
`c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9` because three files were
corrected after independent review reproduced three genuine defects:

| File | Correction |
|---|---|
| `20270101_ticket51_over_receipt.sql` | the over-receipt decision is stamped with the excess it reviewed (`over_receipt_scope`) and stops covering a later, larger excess |
| `20270102_ticket52_waiver_evidence.sql` | the waiver digest now also covers purchase-order lines and confirmed received quantities |
| `20270104_ticket54_document_dispatch.sql` | the stalled-run sweep bumps `capture_version`, so the obsolete worker is refused |

Refreshed artefacts:

| File | Hash |
|---|---|
| `migration-package-20261206.json` | `3673297d5082ee6bf43cd5b66dfe1059e3697b456926366daf42394a699685f3` |
| `runbook-preflight-20261206.sql` | `0486249be78a841755481977ab0acc20719986fff5468eb32d3caf008ead4576` |
| `runbook-postflight-20261206.sql` | `61c4ea109b54a4a1b7ee171b85172553304790133cc3b6388d7471e2028a702d` |

Post-chain shape `97` tables / `1722` columns / `299` functions / `420` constraints / `477` indexes /
`64` triggers; fresh install from the sanitised baseline artefact plus the 35 payloads verified
(`tests/support/fresh_install_check.sh`). Rehearsal: `tests/test_staging_migration_procedure.py` (17).
