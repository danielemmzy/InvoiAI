# V3 progress

## Read-only canonical reconciliation MVP — 2026-12-24, 20:26 CET

Implemented the authoritative ID-only current-source layer and all four read-only reconciliation families on the existing router prefix, using only existing organization-scoped tables and existing verified-user + `finance:view` guards. No migration, durable case table, accounting writeback, allocation, refund, journal, accrual, provider call or period close was added.

- Canonical source reads/validation: `GET /api/v2/ap/reconciliation/sources/{source_kind}/{source_id}` accepts only existing source kinds (`invoice`, `purchase_order`, `goods_receipt`, `advance`, `credit_note`) mapped to `documents`, `purchase_orders`, `goods_receipts`, `payments`, `vendor_credits`. It verifies exact caller org, supplier and optional purchase-order identity, binds material row content plus related PO lines / receipt lines / credit applications into a deterministic SHA-256 digest, preserves canonical Decimal equivalence (`1250` vs `1250.00`), refuses malformed money/currency/timestamp/precision, and never treats missing values as zero. `POST /sources/validate` requires non-null `expected_version` (400 when absent, 409 on stale digest); success states `authoritative_current_source`, `read_only=true`, `can_apply=false`, `can_close=false`, `validation_is_not_lock=true`.
- Four read-only families: advances/pro forma from payments and explicit pro-forma markers, excluding payments linked to visible invoices from unapplied candidates and excluding ambiguous duplicates from totals; credits from `vendor_credits`/applications direct reads (never `VendorCreditService.list_for_vendor`) with expected credits and refunds/refund cash explicitly unavailable and credit events not invented as a refund contract; delivery-vs-invoice from POs/lines/receipts/invoices with accepted-quantity x receipt/PO line price as an estimate, existing accrual always `unknown`, and GRNI/INR/open commitments separate non-additive buckets; statement discrepancies explicitly unavailable because no authoritative statement-line table exists.
- Canonical read APIs: `GET /overview`, `/cases` (filters/search/deterministic sort/pagination with stable UUID5 case IDs and evidence digests), `/cases/{id}`, `/cases/{id}/evidence`, `/cases/{id}/history`, `POST /cases/{id}/validate` (requires `expected_version`, returns `persisted=false`, `is_lock=false`), `/suppliers/{id}/summary`, `/statements`, `/close-checklist`, `/close-export?format=json|csv`. Every response is read-only and no-store; foreign/unrelated scope returns 404; unknown/unavailable source kinds return coded 422; `as_of` filters current available rows by recorded timestamps and is not historical reconstruction; close export is an evidence pack, not a period lock.
- Missing/unknown/partial/known-zero states are explicit and per-currency; no FX or USD fallback; duplicate advances excluded with a partial reason; missing linked invoice evidence produces awaiting-evidence cases rather than silent zero or omission.
- Published versioned contract and actual-response fixtures at `/home/developer/invoiai-v3-handoff/contracts/backend-reconciliation-read-v1/` (README, two request JSON schemas, 13 fixture files); preview contract remains unchanged as unverified caller evidence. Regenerated candidate contract inventory/OpenAPI: 187 paths / 219 operations / 131 schemas, source fingerprint `620c274c04a67427277a411b173a984275844a25dadd9c9c49b2a2065bd521f1`; pending migration digest unchanged `35:c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`.
- Verification: focused synthetic suite `221 passed, 0 failed, 0 skipped`, one inherited Starlette warning (final rerun 32.30s; JUnit `/tmp/opencode/v3-integrated.xml`), including new `tests/test_v3_reconciliation_read_api.py` (21 tests). Whole-backend `ruff check app tests scripts` passed. Migration manifest parity: 113 migrations in lexical order; staging comparison skipped. `git diff --check` passed. No live database, provider, payment or staging call.
- Still blocked/unauthorized: durable case/review persistence, transactional idempotency/concurrency/RLS/audit replay, allocation/refund/statement/accrual/close engines, provider writeback, independent acceptance (Kevin retains it) and production readiness. Existing D1/D5/D7/D9 holds remain open. Test double is synthetic and does not prove hosted RLS/race safety.

## Recovery checkpoint — 2026-12-24, 19:53 CET

Recovered existing work without reset. Actual status enumerates 21 dirty files (the earlier 29-file reference is not the current Git inventory); pre-edit hashes are /home/developer/.hermes/cache/scratch/v3-recovery-before-20261224.json. HEAD remains be57016018faab8b47f8b088525e8de148a4311e on feat/v3-supplier-reconciliation. Prior writer explicitly released at 19:46:04 CET; no other backend-worktree process was observed. Focused recovered suite: 79 passed, one inherited warning. No failing inherited node remains in this cohort.

Both authority PDFs are now present in the private handoff pack github-b55b2c42763cc9cd4027620480d779484feb594d; sha256sum matched the exact supplied hashes. Read functional reconciliation pp101–122 and ownership/journeys/gates pp173–175, shared handoff sequence 79 and protocol. Historical missing-authority entries below are superseded, not erased. The pack requires read-only human-reviewed MVP first, not accounting effects.

Next executable slice: ID-only authoritative reads of existing source rows, strict tenant/supplier/PO verification, immutable content binding and mandatory expected_version on current-source review validation. Existing client preview remains explicitly unverified and may omit expected_version only to obtain a digest. No case review will acquire financial authority, create bookkeeping entries, or use VendorCreditService.list_for_vendor (which can expire credits on read).

## Initialization milestone — 2026-12-24

- Isolated worktree created at /home/developer/invoiai-v3-backend on feat/v3-supplier-reconciliation from verified published backend be57016018faab8b47f8b088525e8de148a4311e. Initial status clean. Original dirty checkout preserved.
- Git fetch of release, published preview-fix and frontend successor refs succeeded. Git fsck --connectivity-only --no-dangling succeeded before and after cleanup.
- VPS initial available space 361 MB (df), later 191 MB during concurrent frontend builds. Safe removal: eight unused node_modules directories, with lockfiles retained, no tracked content and no process cwd/exe/fd/maps references. Effective free space after removal: 3,402,153,984 bytes (3.2 GiB shown by df); nominal sizes overstate reclaimed bytes because shared/hardlinked files remain. Ten GB free NOT achieved; databases and active dependencies are preserved. Receipt: /home/developer/invoiai-v3-handoff/evidence/hermes-v3-initialization-cleanup-20261224.md. Concurrent frontend work subsequently reduced free space to 2,052,366,336 bytes; this is not cleanup regression or authority to delete databases.
- Frontend new1/new2/new3 agents notified; their disposal reports read against actual process inventory. Several proposed disposable paths were actually active and excluded. No DB cleanup or service changes.
- Shared ChatGPT page returned a browser challenge, Drive connector requires connection. Both authority PDF hashes remain unverified; no content fabricated. Continue written-spec foundations.

## Package state

V3-01 PARTIAL: immutable contracts, deterministic fixtures, bounded unverified preview and membership guards verified; authoritative ID-only source validation and read-only canonical case projections now verified with synthetic doubles. Durable source snapshots/case persistence, transactional idempotency/concurrency/RLS/audit remain unfinished.
V3-02 through V3-05 PARTIAL: read-only human-reviewed views of advances/pro forma, booked credits/expected-refund unavailability, delivery-vs-invoice estimates and open commitments, statements unavailable, and close checklist/evidence export are implemented and locally tested. No durable financial mutation, allocation/refund/statement/accrual/close engine, or accounting writeback exists; those remain blocked pending qualified source semantics and disposable PostgreSQL verification.
V3-06 PARTIAL: bounded, scoped read-only QuickBooks evidence adapter verified with synthetic transport; no live provider call or case-source integration.
V3-07 PARTIAL: deterministic evidence-citation/version gate verified; no AI request, persisted intelligence or factual-accuracy acceptance.
V3-08 PARTIAL: focused integration, lint, parity and performance checks below; full campaign and hosted gates remain open.

## V3-01 milestone A — immutable contract verified

Added backend/app/schemas/reconciliation.py and tests/test_v3_reconciliation_contract.py. Immutable typed source snapshots and case evidence tuples; exact Decimal JSON strings; missing remains null; malformed money/currency/time, foreign org/supplier/PO and duplicate source identities rejected. Evidence version binds case scope/revision/workflow and sorted material snapshots; equivalent Decimal forms canonicalize identically without ambient Decimal-context rounding. This is a typed evidence overlay, NOT durable persistence, current authority verification, allocation concurrency, settlement confirmation or an alternate ledger.

RED: missing contract (1 failed), validation gaps (10 failed), missing version (2 failed), ambient Decimal normalization (1 failed). GREEN: isolated synthetic runner `pytest tests/test_v3_reconciliation_contract.py tests/test_money_parsing.py -q --tb=short` — 31 passed, one inherited Starlette deprecation warning. Changed-file Ruff passed. Baseline money cohort: 13 passed / 11 explicitly opt-in skipped; skips are not product acceptance.

Next: expose bounded read-only evidence review using existing membership permission/verified-user guards; publish the exact schema and route limitations to frontend agents. No SQL or runtime/provider writes.

## Milestones B–D — mounted preview, provider adapter, AI candidate gate

- Mounted POST /api/v2/ap/reconciliation/preview, existing verified-user and finance:view guards, safe foreign-scope 404 and submitted-version 409, unknown amount/currency preserved, currency/kind totals separated, no financial action. Initial read-only preview can obtain its digest without browser-side hashing. All four workflow tokens share the same foundation; this does NOT complete the four business workflows.
- QuickBooksEvidenceReader reuses QuickBooksClient GET /query only for Bill, PurchaseOrder and Vendor; scoped bounded pagination, immutable sanitized observations, missing-not-zero, duplicate/malformed source refusal. RED for missing adapter, malformed metadata, falsey metadata and malformed realm; GREEN in provider regression cohort (72 passed before final additions). No live integration or new provider API claimed.
- Internal AI candidate contract and validate_suggestion enforce case/org/supplier/version and citation ID/hash binding; auto_writeback=false and arbitrary financial fields refused. RED 11 missing-contract failures; GREEN 38 passed in suggestion/API/contract cohort. A citation match is not proof the prose is true.
- Existing contract-documentation test caught the new route missing from generated inventory (1 failed/12 passed). Regenerated candidate inventory/OpenAPI with the existing generator; 175 paths / 207 operations / 128 schemas, source fingerprint b86d6bebadd181c564502372a54576ae6526f937702c089a07c73c23ace2dd1d. Pending migration digest UNCHANGED: 35:c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9. Historical release records not relabelled.
- Integrated cohort: 191 passed, one inherited Starlette deprecation warning, no failures/skips (prior to the final added bound test). Final rerun/receipt follows in V3_TEST_REGISTER.md. Whole backend Ruff passed. Local manifest parity: 113 migrations, staging comparison explicitly skipped (unauthorized/unconfigured).
- Local pure preview benchmark: 500 synthetic snapshots, 20 sequential samples, median 8.448 ms/max 36.016 ms; 16 concurrent thread calls returned identical output. Not HTTP/hosted latency, durable idempotency or database concurrency evidence.

## Current dependency boundary

Final focused integration supersedes earlier cohort totals: 196 passed / 0 failed / 0 skipped, one existing warning; whole-backend Ruff and local 113-migration manifest parity passed. Final protected financial/migration baseline diff is empty. Source/evidence frozen in the shared candidate manifest after documentation finalization; no V3 commit or release claimed.

Shared PDF authorities remain unavailable/unverified (browser challenge, Drive connection required). Full historical Final Closure/Rotating Backend Execution Protocol is not recovered. Written scope authorizes independent foundations, not invented source-to-advance/balance authority, credit/refund confirmation rules, allocation/netting accounting effects, close transitions or their acceptance criteria. No durable financial implementation is claimed. Resume with authority restoration and exact mapping to existing AP/credit/matching/audit code; preserve current verified files.


## Batch V3-2 closure — 2026-12-25 (Freebuff successor session)

Recovered OpenCode's interrupted session: local HEAD `e94c802` with uncommitted work in
`backend/app/services/reconciliation/{store,workflows}.py` (tenant-scoped `payment_allocations`
evidence read, credit event evidence, delivery review findings), 358 new test lines and three
untracked documents. All of it is preserved.

Completed in this session:

* **Priority 1 — scoped financial totals (Kevin's defect).** Scope is now applied during case
  generation, so a supplier/PO-scoped response cannot report organization-wide money. RED
  against the prior implementation, GREEN after. `tests/test_v3_scoped_financial_totals.py`.
* **Priority 2 — invitation authority.** Confirmed the database RPC already enforces the
  verified invited-email binding; no migration was needed. The acceptance response now
  returns `org_id`, `user_id` and `role`. Added a two-session concurrent-acceptance proof on
  disposable PostgreSQL 16.
* **Priority 3 — onboarding recovery.** Confirmed and proved: the completion transaction
  writes the organization, membership and the draft's `completed`/`workspace_id` together; an
  in-flight read sees nothing; a late draft save cannot clear completion; replay is safe under
  the draft row lock.
* **Priorities 4–5 — PO and MFA.** Disposition recorded; OpenCode's closure checks pass and no
  contract was invented (no PO idempotency field, no recovery-codes acknowledgement).
* **Priority 6 — isolated runtime.** The current source runs on `127.0.0.1:8897` with the
  existing staging environment; all 13 reconciliation paths are mounted (401 unauth) where the
  preview build on `:8812` returns 404.
* **Priority 8 — contracts published** incrementally for FreePi 1–3.

Still unverified: authenticated mounted acceptance on `:8897` (no authorized synthetic staging
credential in this session — FreePi 1 holds a working session), the five-scenario matching
campaign, durable case/review persistence, provider calls, deployment, independent acceptance
(Kevin) and production readiness. D1/D5/D7/D9 remain open.
