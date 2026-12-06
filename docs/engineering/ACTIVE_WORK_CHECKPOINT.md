# Active work checkpoint

## Implementation session 22 — 2026-12-06 (final release gate) (CURRENT)

Hosted migration verdict: **NO-GO** (unchanged). Nothing applied to a hosted database; the staging
ledger still ends at `20261204102949`; nothing committed, tagged, pushed or deployed.

**Pending chain: 35 files**, digest
`c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9` — the same 35 files as session 21,
with three of them corrected in place. No file was added or removed.

### 1. The four independent-review questions, reproduced first

`backend/tests/test_authoritative_release_gate_fences.py` (8) reproduces each question against the
migrated schema before anything was changed. Three were genuine release-blocking defects; one was
already protected.

| Question | Verdict | Fix |
|---|---|---|
| A resolved over-receipt authorizing a later, larger one? | **defect** — a 10-unit resolution granted a 110-unit excess (`resolved: true`) | INV-F114: `invoice_exceptions.over_receipt_scope`, stamped by trigger, compared per line and in total |
| Changed receipt / PO evidence invalidating a waiver? | **defect** — the waiver digest covered only the bill | INV-F115: the digest now covers PO lines and confirmed received quantities |
| Credit and instruction release under one lock? | **already correct** — the release blocks (`wait_event_type='Lock'` observed) and the money check re-reads after the lock, so it refuses | none; the two-session test now proves it |
| Stalled recovery letting an obsolete worker overwrite newer results? | **defect** — the presumed-dead worker's `persist_capture` returned `stored: true` after the requeue | INV-F116: a requeue bumps `capture_version`, so the obsolete run is refused `superseded_capture` |

### 2. Dependency security (authorised)

`pip-audit` (isolated `/tmp/audit-venv`, system Python untouched) and `npm audit`:

| Ecosystem | Before | After |
|---|---|---|
| Python | 124 advisories / 17 packages | **no known vulnerabilities** |
| Node | 20 (2 critical, 10 high, 8 moderate) | **0** |

17 pins raised — including `pyjwt` 2.15.0 (JWT verification), `starlette` 1.3.1, `pillow` 13.0.0
(untrusted upload decoding), `cryptography` 50.0.0, `urllib3` 2.8.0 — and `next` 16.2.7 → 16.5.0.
The first pass moved each package to the "fix version" the advisory named; the rescan showed six of
those had already been superseded, so the pins are the versions that made the scanner report zero.
`tests/test_dependency_floor.py` (19) fails if the installed set or the pins drop below the scanned
floors. Details: `docs/engineering/DEPENDENCY_SCAN_STATUS.md` (INV-F117).

### 3. Cleaned approval documents

`FINAL_APPROVAL_PACKAGE.md`, `WORKSTREAM_STATUS.md`, the runbook and the manifest now agree on: 35
files, digest `c362bfcf…`, `97` tables / `1722` columns / `299` functions / `420` constraints / `477`
indexes / `64` triggers, no pending owner decisions, and `analyze`/`retry` enabled under the durable
contract. `scripts/release_fingerprint.py` prints the release fingerprints the publication procedure
compares.

### 4. Numbers

* Source fingerprints — app `302cc67b…` (534), tests `b2965136…` (292), migrations `24137edb…` (113),
  scripts `e11bb003…` (11).
* Client-visible surface `f64c9001…` — 174 paths / 206 operations / 123 schemas.
* Frontend bundle `/tmp/invoiai-contracts-20261206.tar.gz`, 10 files, 57,108 bytes, SHA-256
  `a168d5f1f0e79368970faa9c37362079d6c0d2b2fa37af9c288830cd6661bf49`.
* Fresh install from the baseline artefact + 35 payloads → `97/1722/299`, 35 ledger rows.
* Regression: see §5 below.

### 5. Regression

**3415 passed, 10 skipped, 0 failed (1261.56 s)** — `/tmp/session22-final.log`, with the upgraded
dependency set installed. `ruff check app tests scripts` clean. Skips are the same ten, all requiring
a service this environment does not have (4 opt-in performance budgets, 5 ClamAV-daemon cases, 1
hosted-matrix helper); none hides a failure.

New evidence this session: `test_authoritative_release_gate_fences.py` (8),
`test_dependency_floor.py` (19).

---

## Implementation session 21 — 2026-12-06 (four owner decisions implemented; dispatch closed) (CURRENT)

Hosted migration verdict: **NO-GO** (unchanged). Nothing applied to a hosted database; the staging
ledger still ends at `20261204102949`; nothing committed, pushed or deployed.

**Pending chain: 35 files**, digest
`c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9` (supersedes the 31-file
`32700e64…`). The owner answered all four pending decisions, and this session implemented them at
the database boundary plus closed the last deliberately-open workstream (A9, durable dispatch).

### The four decisions, and where they live

| Decision | Implementation | Evidence |
|---|---|---|
| 1. Over-receipt: record actual, flag excess, require an authorized resolution | #32 `20270101_ticket51_over_receipt.sql`: generated `goods_receipt_lines.over_receipt_quantity`, `ticket51_over_receipt_open` (aggregated per order line across receipts), refusal in `ticket25_grant_payment_ready`, `over_receipt` exception raised by matching | `tests/test_authoritative_over_receipt.py` (17) |
| 2. Waiver bound to the evidence and generation reviewed | #33 `20270102_ticket52_waiver_evidence.sql`: `waiver_financial_version`/`waiver_processing_generation`/`waiver_stamped_at`, stamping trigger, `ticket52_stale_waivers`, refusal in the grant, `checks.waivers_current` in authorization | `tests/test_authoritative_waiver_evidence.py` (11) |
| 3. Preview renewal with nullable `file_url` | `POST /api/v2/documents/{id}/preview`: fresh 300 s URL, six distinguishable refusals, no pipeline side effect | `tests/test_authoritative_preview_renewal.py` (12) |
| 4. Net payable, stale instruction refused, cancel-and-replace | #34 `20270103_ticket53_net_payable.sql`: `ticket53_remaining_payable`, amount identity on insert **and** release, refusal when the balance is gone or the amount moved, `create_payment_instruction_with_event` writes the payable | `tests/test_authoritative_credit_payment_interaction.py` (12) |

### Workstream A9 — durable dispatch (the last deliberately-open item)

Instead of inventing a queue, the contract is the one the workers already implement: extraction
polls `status='pending'`, analysis polls `status='ocr_complete'`. A dispatch is therefore a
committed state transition — #35 `20270104_ticket54_document_dispatch.sql` allows `analyze`/`retry`
into exactly those states (never from AP, never while running, never from quarantine, never from an
archived or uncaptured document) and adds `ticket54_requeue_stalled_processing` to requeue a run
that died mid-flight, on a five-minute cron. `tests/test_authoritative_document_dispatch.py` (18).

### Two defects this session found and corrected

| Finding | What it was |
|---|---|
| **INV-F112 (High)** | the published chain digest came from a `2026*.sql` glob, so the four session-21 migrations were silently excluded from the number an approver compares. Now the boundary — not the calendar year — defines the chain, and both independent digest computations agree. |
| **INV-F113 (Medium, corrected in-flight)** | the waiver's evidence digest was first bound to the **whole** approval digest, which includes codings and allocations; the end-to-end waiver journey then refused a legitimately-waived invoice, because coding an invoice after the review is normal. The waiver is now bound to a purpose-built digest over the header and line items (`ticket52_waiver_evidence_digest`), so a variance waiver survives coding and still breaks on a changed amount. |

### Current numbers

* Source fingerprints — `backend/app` `4a627b3b…` (534 files), `backend/tests` `7b72b6dc…` (290),
  `backend/migrations` `b2e379ef…` (113), `backend/scripts` `cbe21791…` (10).
* Client-visible surface `38f30e5b…` — 174 paths / 206 operations / 123 schemas (+1 route).
* Frontend bundle `/tmp/invoiai-contracts-20261206.tar.gz`, 10 files, 57,108 bytes, SHA-256
  `a168d5f1f0e79368970faa9c37362079d6c0d2b2fa37af9c288830cd6661bf49`.
* Post-chain shape `97` tables / `1721` columns / `299` functions / `420` constraints / `477`
  indexes / `63` triggers, reproduced from the baseline artefact by
  `tests/support/fresh_install_check.sh` (35 ledger rows).
* **Regression: 3388 passed, 10 skipped, 0 failed (1075.87 s)** — `/tmp/session21-final3.log`,
  `ruff check app tests scripts` clean. Skipped: 4 opt-in performance budgets, 5 ClamAV-daemon cases,
  1 hosted-matrix helper; none hides a failure.
* New evidence this session: `test_authoritative_over_receipt.py` (17),
  `test_authoritative_waiver_evidence.py` (11), `test_authoritative_preview_renewal.py` (12),
  `test_authoritative_credit_payment_interaction.py` (12),
  `test_authoritative_document_dispatch.py` (18), plus the updated procedure rehearsal (17).

---

## Implementation session 20 — 2026-12-06 (executable staging procedure; workstreams reconciled)

Hosted migration verdict: **NO-GO** (unchanged). Nothing applied to a hosted database; the staging
ledger still ends at `20261204102949`. **Pending chain: 31 files**, digest
`32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6` — **unchanged this session**: no
migration SQL moved, only the procedure that executes it.

This session was closure, not another audit. Three deliverables:

1. **Every workstream reconciled individually** — `docs/engineering/WORKSTREAM_STATUS.md` lists ~90
   acceptance criteria, each with a status (verified / partial / not implemented / owner decision /
   hosted acceptance / blocked) and the test that decides it. The grouped unchecked items are gone.
2. **The staging runbook is now executable and rehearsed.** Nine execution defects corrected
   (INV-F109), a payload builder that makes the schema change and its ledger row atomic, a preflight
   that runs against the real predecessor schema, a postflight built from the measured schema delta,
   a failure/recovery table, and a 17-case rehearsal covering duplicate application, failing
   statement, failed ledger insert, interrupted connection and resume.
3. **The residual money risk is measured and handed over, not silently changed** (INV-F110): an
   existing gross instruction can be released after its bill is fully credited. Nine interaction
   cases pin the behaviour; the exact patch and its consequences are in
   `docs/engineering/OWNER_DECISIONS_20261206.md` §4.

**Full suite with the authoritative environment set: 3322 passed, 10 skipped, 0 failed (991 s; see
`/tmp/session20-full.log`).** Skipped: 4 opt-in performance budgets (`INVOIA_REHEARSAL_PERF=1`), 5
ClamAV-daemon cases (`INVOIA_TEST_CLAMD_SOCKET`), 1 hosted-matrix helper — all requiring a service
this environment does not have; none is a silently ignored failure.

### Product and engineering changes

| Item | Change | Evidence |
|---|---|---|
| **INV-F109 (High)** | the runbook could not apply the package correctly: no ledger row, non-unique versions, inner `COMMIT` breaking atomicity, preflight querying objects that do not exist yet, wrong enum query, non-membership postflight, a trigger that does not exist, stale counts | `test_staging_migration_procedure.py` (17) |
| **INV-F110 (High, service data)** | an existing payment instruction is never adjusted when the bill is later credited; measured and pinned, not implemented | `test_authoritative_credit_payment_interaction.py` (9) |
| **INV-F111 (Medium)** | a fresh install cannot be built from the repository because the base schema predates the migration directory; a runnable check now exists | `backend/tests/support/fresh_install_check.sh` |
| Workstream T | `ruff check app tests scripts` is clean | CI step |

### New artefacts

| Path | Purpose |
|---|---|
| `backend/scripts/migration_package.py` | builds/verifies the 31 execution payloads, ledger versions, idempotency keys, transformation record |
| `docs/database/ticket-03/migration-package-20261206.json` | the machine-readable package manifest (per-file source hash, payload hash, ledger identity) |
| `docs/database/ticket-03/runbook-preflight-20261206.sql` | existence-safe preflight for the predecessor schema |
| `docs/database/ticket-03/runbook-postflight-20261206.sql` | exact membership, columns, triggers, function markers, structure, data invariants |
| `backend/tests/support/fresh_install_check.sh` | baseline artefact + payloads → verified schema (INV-F39 path) |
| `backend/scripts/bundle_frontend_contracts.py` | sanitised 9-file handoff bundle with a leak check |
| `docs/engineering/contracts/HANDOFF.md` | what the bundle is, how to transfer and verify it |
| `docs/engineering/WORKSTREAM_STATUS.md` | per-criterion reconciliation of A–Z |
| `docs/engineering/OWNER_DECISIONS_20261206.md` | the four decisions, consequences and prepared patches |
| `docs/engineering/RELEASE_SOURCE_PLAN.md` | what ships, the base-schema gap, the exact CI job, the publication approval |
| `docs/engineering/DEPENDENCY_SCAN_STATUS.md` | the scan has not run; exact command and authorisation request |
| `docs/engineering/RUNTIME_CONFIGURATION.md` | settings by level: start / feature / provider acceptance |

### Measured this session

* The payload path reproduces the plain-apply schema **exactly**: 97 tables, 1717 columns, 292
  functions, 417 constraints, 475 indexes, 62 triggers — identical to the authoritative template.
* A fresh install from the schema-only baseline artefact plus the 31 payloads reaches the same
  numbers, with exactly 31 ledger rows.
* The five files that open their own transaction are exactly the five the builder transforms; no
  other file in the chain carries transaction control, `VACUUM`, `CREATE INDEX CONCURRENTLY` or
  `CREATE DATABASE`, and #28/#30 only add enum values without using them.
* The staging ledger's real shape: `version` (text, primary key), `statements` (text[]), `name`,
  `created_by`, `idempotency_key` (unique), `rollback` (text[]) — no `created_at`.

### Continuation

1. Hand this checkpoint, `staging-readiness-package-20261206.md`, `migration-package-20261206.json`
   and the digest `32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6` to ChatGPT for
   independent review.
2. Obtain the four owner decisions (`OWNER_DECISIONS_20261206.md`); decision 4 is the only one with
   a live money risk.
3. Authorise the dependency scan command in `DEPENDENCY_SCAN_STATUS.md`.
4. Authorise publication of the release candidate (`RELEASE_SOURCE_PLAN.md` §4) if the baseline
   artefact and CI job are to be added.
5. Do not apply, commit, push or deploy. Keep NO-GO.

## Implementation session 19 — 2026-12-06 (Workstreams A–Z: money boundary, credited bills, extraction ambiguity)

Hosted migration verdict: **NO-GO** (unchanged). Nothing applied to a hosted database; the staging
ledger still ends at `20261204102949`. **Pending chain: 31 files**, digest
`32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6` (was 30 / `f4b1febc…`).

Session 19 went back through the workstream list at the *real* boundaries rather than the mock
ones. Three findings were money-boundary defects that no test double could have shown: the read
path trusted an unguarded JSON decode (F104), a fully credited bill could still be paid (F105,
**critical**), and two extraction ambiguities were resolved without telling anyone (F106/F107).

**Full suite with the authoritative environment set: 3296 passed, 10 skipped, 0 failed
(874 s).** The ten skips are the same opt-in/perf/provider skips as session 18
and are listed in `TEST_QUALITY_REPORT.md`.

After the full run the contract package was regenerated (source fingerprint
`34ed176a307351761f7afd8258a27561408328dd2efbf5b821732d0ddb8b6726`, 173 paths / 205 operations /
123 schemas — **unchanged counts**, so no client-visible route or schema moved; migration digest
`31:32700e64…`) and the release-candidate inventory refreshed (`backend/app` 533 files /
`a730e2b4…`, `backend/tests` 284 / `5e3e4077…`, migrations 109 / `3a8b35d6…`).

### Product changes

| Item | Change | Evidence |
|---|---|---|
| **INV-F104 (High)** | money read back from the database was accepted unguarded; a value the JSON decoder could not carry became a slightly different payable | `test_money_boundary.py` (10) |
| **INV-F105 (Critical)** | a fully credited bill still produced a positive payment instruction for the gross total; nothing compared `amount_due` with `total_amount`. Fenced by migration #31 and a readable refusal | `test_ticket50_payment_requires_balance.py` (6) |
| **INV-F106 (Medium)** | an amount written `1,234` was resolved silently; the reconciler now lists every ambiguous written form in one review warning | corpus case `ambiguous-grouping` |
| **INV-F107 (Medium)** | a document naming EUR and USD produced one currency and no warning; two currency indicators now require review. A reconciliation warning also states the size of the gap, not only the missing component | corpus cases `conflicting-currency-indicators`, `shipping-and-service-fee` |
| **INV-F108 (Critical)** | every provider bill/invoice/payment import raised `ValidationError` before any write: the mappers omitted `created_at`/`updated_at`, `file_name`/`file_type`, `source`, `document_type`, `industry` and `pipeline_stage`, and wrote Xero's own status vocabulary into `document_status`. `Payment.amount` was a `float` | `test_provider_import_mapping.py` (17) |
| **Workstream T** | the ten inherited `F401` findings are gone; `ruff check app tests` is clean | `ruff check app tests` |
| **Corpus (Workstream B)** | 22 cases / 86 fields → **28 / 106**, adding ambiguous grouping, an unextracted freight+service fee, missing currency, conflicting currencies, a repeated invoice number and a delivery note | `test_extraction_quality.py` (58) |

### What was measured, not assumed

* The decoder really does produce a `float` for a JSON `numeric` — asserted, not observed.
* `numeric(15,2)` tops out at fifteen significant digits, which is exactly the double's
  round-trip budget, so every storable amount is recoverable. The guard therefore only ever fires
  on a value the column could not contain anyway.
* `document_line_items.quantity` is `numeric(15,4)` and `unit_price` is `numeric(15,2)`; the read
  returns exactly what the column holds, and the earlier assumption that a unit price could carry
  six places was wrong — the schema, not the parser, decides.
* A retried document (`status = 'failed'`) has no consumer: `list_pending_ocr` selects
  `status = 'pending'`, and the recovery sweep I added in session 18 selects
  `capture_status = 'pending'`. The exposed retry action is **deliberately** fail-closed
  (`ticket4_document_action` raises `55000` for `analyze`/`retry` until a durable worker-dispatch
  contract exists), so no dead end is reachable today; `DocumentService.retry_processing` is the
  unexposed path that would create one and must not be wired up without that contract.
* Every pipeline stage has a scheduled sweep: `ocr-processing`, `ocr-recovery` (`*/10`),
  `analysis` (`*/10`), `embedding` (`*/15`), `ap-recovery`, `ap-dispatch`, `erp-sync-recovery`.

### Still blocked (unchanged, and honestly named)

* **INV-F39** fresh-install baseline export — owner-gated.
* Hosted provider acceptance (QuickBooks/Xero), hosted Auth/SMTP/Stripe/object-store gates, and
  dependency-vulnerability scanning — no authorised access, scanner, or install.
* Frontend contract comparison — `feat/stitch-frontend-integration` still absent from this clone.
* Four owner decisions remain open: over-receipt policy; waiver scope by processing generation;
  nullable `file_url`; and the fully-credited/partly-credited payment amount question — the last
  one is now **narrowed**: the "nothing is owed" half is fenced (F105), only gross-vs-net for a
  partial credit is still the owner's call.

### Continuation

1. Hand Addendum 12 + `staging-readiness-package-20261206.md` + the **31-file digest
   `32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6`** to ChatGPT for
   independent review; require explicit owner approval naming that digest before any hosted
   execution.
2. Do not modify hosted state, commit, push or deploy.
3. Next locally-implementable work when authorised: the durable worker-dispatch contract that would
   make `retry`/`analyze` reachable (a retry that lands in `status = 'failed'` would be a new dead
   end today).

## Implementation session 18 — 2026-12-05 (frontend contracts, and the defects they exposed)

Hosted migration verdict: **NO-GO** (unchanged). Nothing applied to a hosted database; the staging
ledger still ends at `20261204102949`. **Pending chain: 30 files**, digest
`f4b1febc30a2128db9dd7cb9f9fa9be3e3ac3e4dd05993f3ffedc166e3c37932` (was 26 / `ff26d909…`).

This session delivered the frontend contract package the PC agent was blocked on, and then used
the same end-to-end harnesses to finish the ingestion, credit and billing workstreams. Driving the
real routes and the real processor against the authentic schema found **fourteen** defects, six of
them blocking a whole feature: supplier credits could never be applied, a quarantined document
could never be stored, and no billing webhook could be recorded at all.

**Full suite with the authoritative environment set: 3251 passed, 10 skipped, 0 failed
(752 s).** The ten skips are accounted for individually below.

After that run, the contract package was regenerated (source fingerprint
`bbbe939606e41b033f01a9399b14fbc6cf0873b5d697c849271e914b38c94efb`, 173 paths / 205 operations /
123 schemas, migration digest `30:f4b1febc…`) and the release-candidate inventory refreshed
(`backend/app` 533 files / `80af58eb…`, `backend/tests` 281 / `81999ee2…`, migrations 108 /
`6deedeaf…`). Those edits are documentation plus one test assertion, and the affected suites were
re-run: `test_contract_documentation.py` 13 passed, and the four contract-critical suites 104
passed. No product code changed after the full run.

### Product changes

| Item | Change | Evidence |
|---|---|---|
| **INV-F88 (High)** | a valid replay that lost a concurrent race was reported as `IDEMPOTENCY_KEY_REUSED` — the honest retry looked like a client bug. Both requests now answer `202` with the same document | `test_authoritative_upload_contract.py` |
| **INV-F89 (Critical)** | `apply_vendor_credit_with_audit` aborted on **every** call: `coalesce(ap_status, '')` cast the empty literal to the enum, and it wrote `credited`/`partially_paid`, which are not members. Fixed by pending **#27** | `test_authoritative_vendor_credits.py` (13) |
| **INV-F90 (Critical)** | `document_status` had no `quarantined` member, so an infected or unauthenticated attachment could never be recorded — the whole intake rolled back and the provider retried forever. Pending **#28** | `test_authoritative_email_webhook_recovery.py` |
| **INV-F91 (High)** | two concurrent deliveries of one email collided on `(event_id, attachment_index)` and one failed with a 500. The insert is now an idempotent upsert | same |
| **INV-F92 (High)** | a permanent duplicate attachment propagated as a 500 (endless provider retry). It is now recorded and reported as `rejected`, and the rest of the message still ingests | same, `test_ap_email_intake.py` |
| **INV-F93 (Critical)** | localised amounts were misread: `1.469,12` → **1.47** and `234,56` → **23456**. One shared parser now handles both separators, in the extraction engine and the OCR reconciler | `test_number_parsing.py` (36), corpus case `decimal-comma-amounts` |
| **INV-F94 (Critical)** | `stripe_events` lacked `attempts`/`processing_started_at`/`last_error`/`failed_at`, so **no billing webhook could be recorded** — no upgrade, downgrade, cancellation or payment failure. Pending **#29** | `test_authoritative_billing_lifecycle.py` (9) |
| **INV-F95 (High)** | `StripeEvent` (extra="forbid") omitted the row's `error_message`, so reading any event raised | same |
| **INV-F96 (Critical)** | `update_plan` wrote only `plan`, never `organizations.document_limit` — the cap the upload path enforces never followed the plan (the enforcement half of INV-F87) | same |
| **INV-F97 (Critical)** | the processor wrote Stripe's `canceled` into `sub_status`, whose member is `cancelled`: every cancellation raised. `from_provider` normalises; pending **#30** adds the provider spelling | same |
| **INV-F98 (High)** | `SubscriptionStatus.CANCELLED` did not exist although `billing_service` compares against it in four places (cancel/resume paths raised `AttributeError`) | same |
| **INV-F99 (Medium)** | `incomplete`/`incomplete_expired`, both modelled, could not be stored. Pending **#30** | same |
| **INV-F100 (High)** | the fence RPC takes `jsonb`, and the state dict carries a `UUID`: `json.dumps` raised in the transport, so a fenced billing write never applied. `_wire_safe` encodes at that boundary only | same |
| **INV-F101 (High)** | `ticket44_persist_capture` checked the capture version but never advanced it, so one extraction run could overwrite another. #21 grown in place | `test_authoritative_ap_journeys.py` (concurrent) |
| **INV-F102 (High)** | `reset-password` — the endpoint a recovery link feeds — accepted any live session, so a long-lived (or stolen) access token could rotate the password without knowing the current one. A credential change now needs a session issued within 15 minutes; an absent `iat` is refused rather than assumed fresh | `test_auth_password_recovery_contract.py` (17) |
| **INV-F103 (High)** | a document whose OCR task was lost sat at `capture_status='pending'` forever — the one pipeline stage with no recovery sweep. Added `OCRRecoveryService` and a scheduled `ocr-recovery` job (bounded, oldest-first, never a quarantined/archived/outbox-owned document) | `test_authoritative_worker_recovery.py` (15) |
| **ERP retry contract** | refusals are now machine-readable (`NOT_APPROVED`, `ALREADY_SYNCHRONIZED`, `RECONCILIATION_REQUIRED`, `SYNC_IN_PROGRESS`, `BACKOFF_ACTIVE`, `RETRY_NOT_ALLOWED`), and every worker failure code has a safe description | `test_authoritative_erp_history_api.py` (24) |
| **Upload contract** | an exact replay returns the document with `Idempotent-Replay: true`; a different file or options under the same key returns `IDEMPOTENCY_KEY_REUSED`; a batch replay marks `"replayed": true` | `test_authoritative_upload_contract.py` (21) |

### Verification added

| Suite | Count | What it proves |
|---|---|---|
| `test_authoritative_upload_contract.py` | 21 | the whole upload matrix on the authentic schema: initial, replay, key reuse, changed options, other org/user, batch replay, reordered replay, subset retry, partial success, duplicates, concurrency, released reservations |
| `test_authoritative_erp_history_api.py` | 24 | history truthfulness, exact counts, stable paging, and the retry eligibility matrix |
| `test_contract_documentation.py` | 13 | the contract package matches the served API (codes, routes, states, inventory) |
| `test_authoritative_migration_idempotency.py` | 7 | the 30-file chain applied twice over seeded data |
| `test_authoritative_vendor_credits.py` | 13 | credit allocation, cancellation and two concurrency races |
| `test_authoritative_email_webhook_recovery.py` | 11 | signed webhook, replay, concurrency, claim takeover, quarantine, settlement |
| `test_authoritative_billing_lifecycle.py` | 9 | upgrade, downgrade, cancel, reactivate, rollover, ordering, duplicates |
| `test_extraction_quality.py` | 46 | 22 cases / 86 fields: accuracy 1.0, incorrect 0.0, missing-field 1.0, false acceptance 0, false review 0, type accuracy 1.0, review rate 0.364 |
| `test_number_parsing.py` | 36 | localised amount shapes, absent vs zero, non-finite refusal |
| `test_authoritative_worker_recovery.py` | 15 | allowance, AP outbox, ERP lease recovery plus the new stranded-OCR sweep |

### Delivered to the frontend

`docs/engineering/contracts/`: `openapi.json`, `backend-contract-inventory.json`,
`contract-manifest.json` (source fingerprint `14ec7843…` at generation, migration digest),
`upload-contract.md`, `erp-sync-contract.md`, `error-codes.md`, `financial-amounts.md`,
`frontend-handoff.md`. The upload verdict is explicit: **failed-file subset retries are safe**;
automatic retries are safe only with the same key, the same selection and a transient error code.

Also written: `docs/database/ticket-03/release-candidate-source-inventory.md` (fingerprints for
`backend/app`, `backend/tests`, migrations; what must ship and what must not) and
`docs/database/ticket-03/staging-readiness-package-20261206.md` (preflight, execution, replay
rules, postflight, deployment compatibility, acceptance plan).

### The ten skips, individually

| Skip | Count | Why it is legitimate |
|---|---|---|
| `test_authoritative_performance.py` | 4 | opt-in (`INVOIA_REHEARSAL_PERF=1`); run for the record this session — supplier statement 43.6 ms median, invoice history page 13.7 ms, exception queue 15.8 ms, AP status distribution 14.1 ms, each with the plan time separated from the wall time |
| `test_ticket5_clamd_daemon.py` | 5 | needs a real clamd daemon socket (`INVOIA_TEST_CLAMD_SOCKET`); the scanner boundary is otherwise covered by 5 upload-quarantine assertions in `test_storage_intake_security.py` |
| `test_live_staging_ticket4_api.py` | 1 | needs a live staging project, which this session is forbidden to write to |

None of them hides a failure: each refuses to run rather than pretending to pass.

### Still open

* **Owner decisions, not activated**: over-receipt policy; waiver scope; nullable `file_url`;
  whether a fully credited bill gets its own status (the enum has none) and whether a payment
  instruction should carry the net `amount_due` rather than the gross `total_amount`.
* **Hosted-only acceptance**: password reset/recovery and MFA enrolment inside the auth provider,
  provider sandbox acceptance, and every step of §9 of the staging readiness package.
* **Named blockers unchanged**: INV-F39 baseline CI (owner-gated), dependency vulnerability scan
  (no approved scanner), frontend branch absent from this clone.
* Nothing committed, pushed, merged, deployed or applied.

## Implementation session 17 — 2026-12-05 (product-requirement closure, replay rehearsal, extraction measurement)

Hosted migration verdict: **NO-GO** (unchanged). Nothing was applied to a hosted database; the
staging ledger still ends at `20261204102949`. **Pending chain: 26 files, digest
`ff26d909f31505a5f72f59c52c39fd60635084b04cebd556e9fda6b7b9502b43`** — unchanged this session,
because no schema fact needed a new migration.

**Full suite with the authoritative environment set: 3092 passed, 10 skipped, 0 failed
(625 s).** The 10 skips are the pre-existing ClamAV-daemon, live-staging and opt-in performance
skips; the 82 rehearsal-gated suites now run in the main pass.

This session closed the locally implementable product requirements (Phases A–J) and produced two
pieces of evidence that were missing rather than more features: a measurement of the
deterministic extraction stage, and a **replay rehearsal** of the whole migration chain over
data, which also produced the deploy rule the owner needs (§7.2 of the package addendum).

### Product changes

| Item | Change | Evidence |
|---|---|---|
| **Phase G1** | `succeeded` was in `TERMINAL_STATES` for ERP sync attempts, so a successful sync reported `terminally_failed: true`. Split into terminal / failed-terminal / reconciliation / retry-blocking sets | `test_authoritative_erp_history_api.py` |
| **Phase G2** | `attempt_count` was `len()` over a 50-row page, so it was wrong the moment an invoice had more than 50 attempts. Now an exact `count` alongside the latest attempt | same, 80-attempt case |
| **Phase G3** | the history cursor was `created_at` alone, so attempts sharing a timestamp were skipped or replayed. Now `(created_at, id)` encoded together, with a stable two-key ordering; legacy cursors accepted with the tie-skip caveat documented | same, 60-attempt / identical-timestamp case |
| **Phase I** | batch upload identity was `user:index`, so a subset retry or a reordered batch re-identified files and stored duplicates. Identity now derives from the file's own SHA-256 plus an occurrence counter | `test_storage_intake_security.py` (50), `test_authoritative_ingestion_recovery.py` (14) |
| **Phase J** | `_capture_rpc_missing` treated permission, timeout, connection and serialization errors as "the function is absent", which degraded a failed fenced write into two unguarded writes. Only genuine absence falls back now; everything else fails closed | `test_v2_ocr_pipeline.py` (15) |
| **INV-F84 (High)** | every upstream `4xx` became `503 UPSTREAM_UNAVAILABLE`, so an expired password-reset link told the user an external service was down. `4xx` → `400` (non-retryable), `429` → `429`, timeout → `504`, `5xx` → `503` | `test_auth_password_recovery_contract.py` |
| **INV-F85 (Medium)** | an invoice whose total could not be read at all was stored `capture_status = complete` with no warning. An absent total now requires review | `test_extraction_quality.py` |
| **INV-F86 (Medium, harness)** | the bridge sent a list argument as `text[]`, so `ticket44_persist_capture(jsonb, jsonb)` was uncallable and every capture test silently used the fallback. Parameters are now rendered by declared type, as PostgREST does | `test_postgrest_bridge_semantics.py` (24) |
| **INV-F87 (High)** | a plan change never changed the document allowance: an upgrade kept the old cap and a downgrade kept the larger one, because the webhook preserved the stored limit unconditionally. A limit equal to the previous plan's default now follows the plan; a customised limit is preserved | `test_v2_stripe_webhook.py` (17) |

### Verification added

| Suite | Count | What it proves |
|---|---|---|
| `test_extraction_quality.py` | 25 | 12 ground-truthed provider payloads through the real normaliser, validation and reconciliation: 31/31 fields reproduced, 0% incorrect, review exactly on the 4 documents that need it, 1 of 8 high-confidence documents still reviewed |
| `test_authoritative_migration_idempotency.py` | 7 | the 26-file chain applied **twice** over seeded data: rows preserved, `updated_at` backfill not reset, generated column still generated, capture and billing fences still refuse, digest still builds; the two predecessor files still refuse to replay |
| `test_authoritative_mfa.py` | 13 | single-use recovery codes under real concurrency, regeneration, per-user binding, `service_role`-only, session-bound step-up with skew tolerance, no secrets in the audit trail |
| `test_authoritative_erp_history_api.py` | 12 | G1–G3 plus tenant scoping, permission split, 404 for foreign ids |

### Measured, not asserted

* **Deterministic extraction stage**: `EXTRACTION {"cases": 12, "field_accuracy": 1.0,
  "incorrect_extraction_rate": 0.0, "required_review_rate": 0.3333,
  "high_confidence_cases_reviewed": 1, "high_confidence_cases": 8}`. This is the downstream
  only — the OCR provider and extraction model are paid services and were not called, so it is
  not an OCR-engine accuracy number.
* **Chain replay**: every file re-applies cleanly except the two deliberate predecessor guards,
  which refuse (INV-F57). Deploy rule recorded: *retry a file, never replay a predecessor.*

### The ten skips, individually

| Skip | Count | Why it is legitimate |
|---|---|---|
| `test_authoritative_performance.py` | 4 | opt-in (`INVOIA_REHEARSAL_PERF=1`); run for the record this session — supplier statement 43.6 ms median, invoice history page 13.7 ms, exception queue 15.8 ms, AP status distribution 14.1 ms, each with the plan time separated from the wall time |
| `test_ticket5_clamd_daemon.py` | 5 | needs a real clamd daemon socket (`INVOIA_TEST_CLAMD_SOCKET`); the scanner boundary is otherwise covered by 5 upload-quarantine assertions in `test_storage_intake_security.py` |
| `test_live_staging_ticket4_api.py` | 1 | needs a live staging project, which this session is forbidden to write to |

None of them hides a failure: each refuses to run rather than pretending to pass.

### Still open

* **Owner decisions, not activated**: over-receipt policy, waiver scope (processing generation),
  nullable `file_url` acknowledgement.
* **Hosted-only acceptance**: password reset/recovery inside the Auth provider, MFA
  factor/challenge/verify enrolment journeys, provider sandbox acceptance.
* **Named blockers unchanged**: INV-F39 baseline CI (owner-gated), dependency vulnerability scan
  (no approved scanner), frontend contract comparison (branch absent from this clone).
* Nothing committed, pushed, merged, deployed or applied.
* **Next session, in order**: (1) hand Addendum 7 and the unchanged digest
  `ff26d909f31505a5f72f59c52c39fd60635084b04cebd556e9fda6b7b9502b43` to the independent reviewer;
  (2) carry §7.2 of the addendum (retry a file, never replay a predecessor) into the runbook
  before any owner approval; (3) the three owner decisions; (4) the remaining local backlog —
  hosted-independent observability assertions and the frontend contract comparison when the
  branch exists.

## Implementation session 16 — authoritative integration, nine defects, populated rehearsal

**Full suite: 2939 passed, 92 skipped, 0 failed (461 s).** The 92 skips are 82
rehearsal-gated tests plus the 10 pre-existing ClamAV/live-staging/perf skips. Run with
`INVOIA_REHEARSAL_*` set, the 82 pass (`82 passed`), and the four opt-in performance
measurements run separately with `INVOIA_REHEARSAL_PERF=1`.

Hosted migration verdict: **NO-GO** (unchanged). Nothing was applied to a hosted database.
**Pending chain: 26 files**, digest
`ff26d909f31505a5f72f59c52c39fd60635084b04cebd556e9fda6b7b9502b43` (was 22 /
`fa902ec5…`).

Session 16 stopped describing what the application does and started *running it* against the
schema it will actually meet. A per-test clone of the migrated staging schema
(`tests/support/authoritative_db.py`, built by `authoritative_template.sh`) made that cheap
enough to do 82 times.

### Product changes

| Item | Change | Evidence |
|---|---|---|
| **INV-F75 (Critical)** | both audited vendor RPCs wrote `vendors.normalized_name`, a GENERATED ALWAYS column: **every vendor create and update failed** (428C9). RPCs, repository and service now let the database derive it | pending #23; `test_authoritative_*`; `test_vendor_import_contract.py` |
| **INV-F76 (Critical)** | the approval RPC and every step write set `approval_steps.updated_at`, which did not exist: **every approval decision failed** | pending #24 |
| **INV-F79 (Critical)** | `InvoiceException.metadata` was declared against a column that does not exist, so **every exception write failed** and matching could not record a finding | model; compat self-check |
| **INV-F78 (Critical)** | `invoice_codings` had no FK to `documents`, so the ERP payload embed had no relationship to join on: **every ERP sync of a coded invoice failed** | pending #25 |
| **INV-F77 (High)** | the bill-sync worker selected `documents.approved_at`, which does not exist (42P01) | `test_authoritative_ap_journeys.py` |
| **INV-F80 (High)** | matching read the PO quantity from `quantity`/`qty`; the column is `quantity_ordered`, so the over-quantity control silently never fired | `test_authoritative_ap_journeys.py` |
| **INV-F82 (High)** | the capture header and its lines were two statements; a failure between them left new amounts with old lines. `ticket44_persist_capture` makes it one fenced statement, with a fallback when the function is absent | pending #21; 4 authoritative tests |
| **INV-F83 (High)** | billing was ordered by a Redis lease plus a pre-write timestamp comparison; `ticket45_apply_subscription_state` makes the write conditional on a row watermark | pending #26; 6 authoritative tests |
| **Supplier statement (G)** | the ten most recent invoices now come from the same statement as the totals and buckets, so the summary cannot disagree with its own list | `test_vendor_statement_aggregate_postgres.py` (16) |
| **INV-F81 (bridge)** | the test bridge rendered lists as jsonb, so every write to a `text[]` column failed; it now converts through the column type exactly as PostgREST does | `test_postgrest_bridge_semantics.py` (23) |

### Verification added

| Suite | Count | What it proves |
|---|---|---|
| `test_authoritative_ap_journeys.py` | 16 | the twelve continuous AP journeys plus the atomic capture, on the authentic schema and two tenants |
| `test_authoritative_ingestion_recovery.py` | 9 | duplicate delivery, crash-after-storage, stale claim takeover, superseded-settler refusal, allowance refund, batch replay and changed-payload conflict |
| `test_authoritative_worker_recovery.py` | 7 | allowance reconciliation, AP stuck-record recovery (and its fences), ERP lease reclaim |
| `test_authoritative_billing_fence.py` | 6 | stale event refused at the row, monotonic watermark, same-second ordering, expired-lock safety, tenant isolation |
| `test_authoritative_schema_compatibility.py` | 39 | every live column declared, every live row valid as domain and response, and now every **write payload** naming only writable columns |
| `test_authoritative_application_acceptance.py` | 5 | supplier statement, digest, readiness guard, exception queue, document read |
| `test_authoritative_performance.py` | 4 | opt-in measurements on the real indexes (`INVOIA_REHEARSAL_PERF=1`) |
| `docs/engineering/contracts/backend-contract-inventory.json` | 205 ops | the served API, generated from `app.openapi()` for independent comparison |

### Rehearsal

26/26 migrations apply in order to the authoritative baseline. The populated upgrade now
seeds two tenants, four invoices in four financial states, a legacy approval with no
financial version, a formatted-text variance, a cancelled instruction and an inactive
member; all rows survive, nothing is invented, and the derived/backfilled columns take their
documented values. Details: `controlled-staging-package-20261205.md` Addendum 6.

### Measurements (local, authoritative schema, 10,000 invoices)

| Statement | Median wall | PostgreSQL execution |
|---|---|---|
| supplier statement aggregate | 86 ms | 66 ms |
| invoice history page (50) | 13 ms | 0.3 ms |
| exception queue page (50) | 16 ms | 6.5 ms |
| AP status distribution | 19 ms | 4.7 ms |

These are disposable-cluster numbers, not hosted capacity.

### Owner decisions still required

1. **Over-receipt policy** (unchanged since session 13).
2. **Waiver scope** — confirm a waiver is bound to the processing generation it was decided on.
3. **API contract change** — `DocumentResponse.file_url` may be `null` (INV-F67).

### Remaining locally implementable backlog

* MFA enrolment and recovery-code journeys (local portion; hosted Auth acceptance separate).
* OCR extraction *quality* metric on synthetic documents (no provider spend).
* Frontend contract comparison once the frontend branch is available.

### Blocked (unchanged)

Dependency vulnerability scan (no approved scanner/install); hosted provider acceptance;
INV-F39 baseline export (owner-gated); password reset/recovery authorization (hosted Auth).

## Implementation session 15 — 2026-12-05 (authoritative baseline, chain rehearsal, model drift)

**Full suite: 2938 passed, 43 skipped, 0 failed (490 s).** The 43 skips are 37 rehearsal-gated tests (they need a restored baseline database) plus the 6 pre-existing ClamAV-daemon and live-staging skips; with `INVOIA_REHEARSAL_*` set the same suite runs all 37 (verified: 37 passed).

Session baseline: 2930 passed / 6 skipped (s14) → **2938 passed / 43 skipped** (s15, +8 executable tests, +37 gated).

Hosted migration verdict: **NO-GO** (unchanged, and now better evidenced). Nothing was
applied to a hosted database. **Pending chain: 22 files**, digest
`fa902ec5121c193e90afcfbc6defb713766e6fc33a5dd58dd7e80b12f04d8647` (was 21 files /
`c745a148…`).

The blocking assumption of sessions 9–14 — "no authoritative staging baseline is available" —
is resolved. A read-only schema export of `woobcttpojvnegwnheds` was captured over verified
TLS and restored into a disposable PostgreSQL **17.12** cluster that matches staging object
for object (93 tables / 1651 columns / 167 FKs / 453 indexes / 254 functions / 144 policies /
43 triggers). See `docs/database/ticket-03/authoritative-baseline-20261205.md`.

### Product changes

| Item | Change | Evidence |
|---|---|---|
| **INV-F69 (Critical)** | the standing document-intake 500: `DocumentResponse` required `capture_progress`/`capture_overrides` while a fresh `Document` carried `None`. The model now mirrors the table's NOT NULL defaults | `tests/test_storage_intake_security.py` (47), new serialization case |
| **INV-F70 (Critical)** | pending #8 declared `v_part text` but concatenated it as `text[]`; **every** financial digest raised on the real schema. Corrected | `tests/test_authoritative_application_acceptance.py` |
| **INV-F61 extension (Critical)** | `Document` was missing 25 more real columns (`ap_status`, `amount_paid`, `match_status`, `erp_bill_id`, `processing_*`, `priority`, …) | compat suite below |
| **INV-F66 (High)** | `GoodsReceipt` forbade `idempotency_key` | compat suite |
| **INV-F67 (High)** | nullable `documents.file_url`, `external_source_data`, `integration_connections.access_token` were declared required; `DocumentResponse.file_url` is now `str | None` (API change) | compat suite |
| **INV-F68 (High)** | `Vendor` used non-existent column names (`synced_at`, `last_modified_external`), missed `credit_limit`, took nullable statistics as non-null and typed `monthly_spend_trend` as an object while the default is `[]` | compat suite |
| **INV-F65 (High)** | five embedding tables still granted `TRUNCATE`/`REFERENCES`/`TRIGGER` to `anon`/`authenticated`; new pending file #22 re-asserts the guard | rehearsal postflight |
| **INV-F71 (Medium)** | retention migration could not be retried (`create function` without guards) | re-application rehearsal |
| **Trigger-function grants** | #2 and #21 now revoke `EXECUTE` from `public, anon, authenticated, service_role`, like every other guard function | rehearsal postflight |
| **INV-F73 (High)** | extracted **line items** were still replaced unconditionally after the fenced header write, so a correction during a run kept its header and lost its lines. New `ticket44_replace_capture_lines` replaces them under the same lock and fence (file #21) | `tests/test_capture_fence_postgres.py` (10) |
| **INV-F72 (High)** | billing ordering was guarded against time but not against concurrency: two webhook handlers could both pass the timestamp check and commit out of order. Each subscription mutation now takes a per-organization distributed lock and fails the event rather than writing unordered | `tests/test_v2_stripe_webhook.py` (13) |
| **INV-F74 (boundary)** | a signed preview URL cannot be withdrawn once issued (stateless storage capability). Revocation is enforced when a URL is *requested*; lifetime is capped at 300 s and never cached. Recorded, not fixed | `tests/test_storage_intake_security.py` (+3 → 50) |

### Verification changes

* `tests/test_authoritative_schema_compatibility.py` (32) — every live column of every
  mapped table must be declared by its strict model, every live row must validate into the
  domain model **and** the published response model. Skipped unless a rehearsal database is
  configured, so the default suite is unaffected.
* `tests/test_authoritative_application_acceptance.py` (5) — the supplier statement, the
  financial digest/canonical payload, the readiness guard, the exception queue and a real
  `select("*")` document read, all against the migrated database.
* `tests/test_storage_intake_security.py` (+3 → 50) — a foreign tenant's document id is a 404
  and never signed, a revoked membership cannot request a new preview, and a storage outage
  degrades the preview (document still returned) without scheduling processing.
* `backend/tests/support/authoritative_rehearsal.sh` — reproducible restore → seed → apply →
  verify procedure with its own assertions (rows preserved, no untrusted privileges, approval
  RPC body correct, final signatures listed).

### Rehearsal results

* 22/22 migrations apply in recorded order (≈0.35 s of DDL, empty-data schema).
* Populated upgrade: 12 seeded objects across two tenants, all row counts identical, no
  invented values, legacy approvals stay without a financial version.
* Re-apply: 20/22 no-ops; #3 and #4 refuse by design (INV-F57 anti-replay).
* Rollback: wrapping each replayable file in `BEGIN … ROLLBACK` leaves the catalog unchanged.
* Guards verified on the real schema: retention refuses document deletion, the child fence
  refuses material children on an approved bill, payment readiness refuses a bill without an
  approval version.

### Owner decisions still required

1. **Over-receipt policy** (unchanged from session 13).
2. **Waiver scope** — confirm that a waiver is bound to the processing generation it was
   decided on (current behaviour).
3. **API contract change** — `DocumentResponse.file_url` can now be `null`; the frontend
   matrix should record it.

### Awaiting the separate execution approval

The complete 22-file package, per-file hashes, rehearsal evidence and the post-migration
verification plan are in `controlled-staging-package-20261205.md` Addendum 5. Execution
requires independent review plus explicit owner approval of digest
`fa902ec5121c193e90afcfbc6defb713766e6fc33a5dd58dd7e80b12f04d8647`.

## Implementation session 14 — 2026-12-05 (OAuth write fencing, capture race, model drift, billing ordering)

**Full suite: 2930 passed, 6 skipped, 1 failed, 491 s** (+37 vs 2893). The single failure is
`tests/test_storage_intake_security.py::test_manual_upload_quarantine_never_dispatches_ocr`
for `/api/v2/documents`, in `app/routers/documents.py` — a file another agent is rewriting in
this working tree (247 insertions / 359 deletions, uncommitted). It fails **at HEAD too**:
reverting my `Document` model change to `git show HEAD:…` makes *both* parameters fail, so
the change improves the state rather than causing it, and it is not this session's regression.
Ruff clean on every file this session touched.

Hosted migration verdict remains **NO-GO**; nothing applied, committed, pushed, deployed
or migrated. **Pending chain: 21 files** (two new migrations this session), digest
`c745a1486d1655e4f6bbf11a23231ee6dc78fc29e6070e6c2b83e83b4dc4d49f`
(was 19 files / `89066fbc…`).

### Product changes

| Item | Change | Evidence |
|---|---|---|
| **INV-F61 (Critical, new)** | `Document` forbade **14** columns the pending chain and the baseline add (`capture_status/progress/error/overrides`, `intelligence_status`, `human_review_status`, `ap_processed_by`, `approved_financial_version`, `ap_processing_generation`, `erp_sync_key/started_at/error/attempts`, `classification_*`, `workflow_route`, `classified_at`, plus this session's `capture_version`). Every document read is `select("*")` through a mapper that validates with `extra="forbid"`, so **applying the chain would have failed every document read** — the upload→payment path included. Columns declared | `tests/test_model_schema_compatibility.py`, existing document/OCR/AP suites |
| **INV-F62 (High, new)** | `ChartOfAccount` lacked `tax_type` (`20261206_ticket20_coa_tax_reference.sql`) and `ApprovalGroupMember` lacked `org_id` (`20261129_same_org_foreign_keys.sql`). Both are read with `select("*")`, so chart-of-accounts reads and approval-routing membership reads would raise once those migrations are applied. Declared | same scan |
| **Ticket 44 — capture write fence** | `documents.capture_version` + a trigger on the audit trail increments it for every audited human correction; the OCR write is now **one conditional UPDATE** (`expected_version` + `not ap_status in (settled states)`). A correction or an approval that commits between the read and the write makes the statement match zero rows instead of overwriting review work or approved amounts. The write is also fail-closed: if the fence cannot be evaluated, nothing is written | `tests/test_capture_fence_postgres.py` (8), `tests/test_v2_ocr_pipeline.py` (14) |
| **Ticket 43 — persistence fencing** | `20261220_ticket43_oauth_persistence_fence.sql`: `ticket43_renew_refresh_lease` (owner keeps the lease alive through a slow provider call, so expiry means *dead*, not *slow*), `ticket43_store_refreshed_tokens` (stores **only** for the current lease owner **and** only over the credential it replaced; clears a stale `reconnect_required` on success), `ticket43_mark_reconnect_required` (writes the failure state only while the rejected credential is still the stored one). `TokenService` runs a keep-alive during the provider call and adopts the winner when its own write is refused | `tests/test_oauth_cross_process_postgres.py` (18) |
| **Billing ordering** | `StripeEventProcessor` compares `event["created"]` against the stored `metadata.last_event_created` before applying an update, a deletion or a payment failure. A retried older event can no longer revoke a re-subscription or grant a cancelled plan | `tests/test_v2_stripe_webhook.py` (11) |
| **APPROVED_FINANCIAL_STATES corrected** | Session 13 introduced three labels (`scheduled`, `synced`, `exported`) that are not in `InvoiceAPStatus`; the fence is a SQL filter on an enum column, so the write failed instead of protecting it. Set corrected to `approved, syncing_to_erp, payment_ready, paid, reconciled` and pinned against the enum, at runtime and against a real enum column | `tests/test_capture_fence_postgres.py` |
| **INV-F64 (test infra, corrected)** | The PostgREST bridge recorded `.not_()` and never applied it, so `not_().in_(…)` — the exact shape of the new capture fence — silently became a *positive* filter. Every predicate now goes through a negating push; two bridge-semantics tests pin it | `tests/test_postgrest_bridge_semantics.py` (23) |

### Verification changes

* `tests/test_model_schema_compatibility.py` (3) — a static scan of every migration column
  against every strict model reached from a repository, following inheritance, with a
  self-check that it detects the three known defects (INV-F52/F59/F60). This replaces
  "discover the next drift at runtime".
* `tests/test_vendor_statement_aggregate_postgres.py` (+6) — tenant isolation of the
  aggregate RPC, member access, refusal to hide an authorization error behind the fallback,
  NULL-currency convention, `FXRateUnavailable` instead of a par conversion, and the pinned
  two-snapshot boundary between totals and recent rows.
* `tests/test_ap_journey_postgres.py` (+2) — a waiver unblocks the same invoice through
  re-match, approval and ERP sync (one bill), and a changed processing generation
  invalidates that waiver.
* `tests/test_seat_capacity_concurrency_postgres.py` (4) was added at the end of session 13.

### Mutation probes (each one run, then reverted)

| Probe | Result |
|---|---|
| drop `.eq("capture_version", expected_version)` from the capture write | `test_a_correction_between_the_read_and_the_write_keeps_the_correction` fails |
| make `ticket43_store_refreshed_tokens` ignore lease ownership | `test_a_lease_owner_that_loses_the_lease_reports_reconnection_not_a_silent_write` and the superseded-owner test fail |
| make `_is_stale` always return `False` | three ordering tests fail |

### Not done in this session (recorded, not silently skipped)

* **Workstream F (auth/session)** — password reset and recovery run inside the hosted Auth
  provider; there is no local authorization path to test, so this is a hosted-acceptance
  item, not a local one. MFA enrolment and recovery-code journeys were not extended.
* **Workstream J (signed URLs)** — not extended this session.
* **Workstream H (email/batch ingestion crash matrix)** — single-upload boundaries are
  covered (`test_upload_to_payment_journey_postgres.py`); email attachment and batch
  identity paths were not exercised under injected crashes.
* **Workstream L (performance)** — not re-measured for the operations added since session 12.

### Owner decisions required

1. **Over-receipt policy** (carried from session 13): the receipt RPC accepts quantities
   above the ordered quantity and matching compares the invoice to what was *received*.
   Options: record-and-flag (recommended, no new approval gate), block the receipt, or
   require a PO revision. Nothing is enforced yet.
2. **Waiver scope**: a waiver is honoured only for the processing generation it was decided
   on. Confirming that intent keeps the current behaviour; the alternative (waivers keyed by
   exception identity alone) would let a correction inherit a waiver.

## Implementation session 13 — 2026-12-05 (ingestion crash recovery, OCR supersede, receipt integrity)

**Full suite: 2893 passed, 6 skipped, 1 warning, 451 s** (+31 vs 2862). Ruff clean on
every file touched (the 10 pre-existing `F401`s in other agents' files are untouched).

Hosted migration verdict remains **NO-GO**; nothing applied, committed, pushed, deployed
or migrated. **Pending chain: 19 files**, digest
`89066fbc0e7fa9faf2db0c5b9068c5885483d61331b02283c690bb676f991e8d` — recomputed this
session from the recorded inventory and reproduced byte for byte, so the package is
unchanged.

This session changed product code (OCR supersede rules, receipt model contract) and added
three real-PostgreSQL suites.

| Item | Change | Evidence |
|---|---|---|
| **Workstream A — upload → payment** | one persisted document carried from upload through allowance reservation, storage, document row, OCR, extraction, supplier/AP preparation, coding, matching, atomic approval, ERP sync (`payment_ready`) to payment authorization and instruction preparation, using real routes, services and PL/pgSQL | `tests/test_upload_to_payment_journey_postgres.py` (9) |
| **Workstream B — crash boundaries** | failure injected before storage, after storage, after document creation and at the provider; the reconciliation sweep refunds only provable non-documents, settles real ones, quarantine keeps the slot, replayed uploads are idempotent, duplicate files are refused unless explicitly allowed | same suite |
| **Workstream C — stale worker** | a background extraction may not overwrite a human correction (`human_capture_edit_since` on the audit trail) | `tests/test_v2_ocr_pipeline.py` |
| **Workstream C — approved record (new)** | an extraction re-run on a financially authoritative document (`approved` … `exported`) is discarded, so a re-OCR cannot silently change what an approval digest, ERP bill or payment already reference. New `DocumentRepository.ap_financial_state` + `APPROVED_FINANCIAL_STATES` | `tests/test_v2_ocr_pipeline.py` (12) |
| **INV-F60 (High, new)** | `GoodsReceipt` (`extra="forbid"`) lacked `voided_at`/`voided_by`/`void_reason`, which `20261110_purchase_order_lines_and_atomic_receipts.sql` adds and the receipt RPC returns — every receipt read through the mapper raised, so receipt creation and listing were dead on any schema that had the migration. Fields added | `tests/test_ap_journey_postgres.py` |
| **Workstream F — receipt integrity** | real `record_goods_receipt` / `void_goods_receipt`: idempotent on external reference, impossible quantities refused, void needs a reason and happens once (audited), a voided receipt reopens a mandatory three-way match | `tests/test_ap_journey_postgres.py` (17) |
| **Workstream E — journeys** | partial receipt then top-up clears the quantity exception; a financial change after approval blocks ERP sync before any attempt; rejection → correction → re-approval → one bill; coding exception corrected by hand before approval | same suite |
| **Workstream D — seats** | two OS-level concurrent invitations at one free seat produce exactly one invitation; the same email cannot be invited twice in parallel; a lowered limit is enforced at acceptance; an expired invitation holds no seat | `tests/test_seat_capacity_concurrency_postgres.py` (4) |

**Recorded gap (no policy invented):** `record_goods_receipt` does not compare the running
total against `purchase_order_lines.quantity`, and matching compares the invoice to what was
*received*, not to what was *ordered*. Receiving 15 against an order of 10 is accepted; an
invoice for 15 is refused only by the `amount_exceeds_po` ceiling (a price-free overage would
pass). That is a product decision for the owner; the current behaviour is pinned in
`test_over_receipt_is_accepted_and_the_gap_is_visible` so a future guard fails the test and
must be recorded.

**Harness divergences found (generated DDL vs production):** the model-generated
`org_members` typed `role` as the enum (the invitation RPC takes `text`) and had no `id`
default; `audit_logs` lacked `diff`/`metadata`/`ai_triggered`; `documents` lacked the
`classification_*`/`capture_*`/`workflow_route` columns the OCR writer sets and defaulted
`ap_status` to `approved`. Each is corrected locally in the fixture; Hermes should confirm
the production column types (`org_members.role`, `id` default) are the permissive ones the
RPCs assume.

## Implementation session 12 — 2026-12-05 (product implementation: reporting, contracts, OAuth ownership)

**Full suite: 2862 passed, 6 skipped, 1 warning, 459 s** (+22 vs 2840; one existing
`InvalidGrant` test was initially broken by the new reconnect handling and the product
code was corrected — the provider error is re-raised, not replaced).

Hosted migration verdict remains **NO-GO**; nothing applied, committed, pushed, deployed
or migrated. **Pending chain: 19 files**, digest
`89066fbc0e7fa9faf2db0c5b9068c5885483d61331b02283c690bb676f991e8d` (was 16 files /
`fa9ce4e7…`).

This session changed product code, not only tests.

| Item | Change | Evidence |
|---|---|---|
| **Ticket 41 — supplier statement** | new bucket RPC `ticket41_vendor_statement_aggregate` + two indexes; service uses it with a capability fallback. 10,000 invoices: **63 → 7 statements, 2,862 → 442 ms**, output byte-identical to the reference | `tests/test_vendor_statement_aggregate_postgres.py` (9), `tests/test_performance_benchmarks.py` |
| **Ticket 42 / INV-F58** | forward-only, idempotent migration: `invoice_exceptions.variance` widened to `text` when numeric (lossless), `details` added when missing, other types refused with a message | `tests/test_exception_variance_contract.py` (3) |
| **INV-F59** | `InvoiceException` forbade the `metadata` column, so every exception read raised (INV-F52 pattern). Field added | same suite |
| **Ticket 43 — OAuth ownership** | `integration_refresh_leases` + fenced acquire/release RPCs; `TokenService` holds a bounded lease around a provider refresh and records `reconnect_required` when the provider rejects a credential nothing renewed | `tests/test_oauth_cross_process_postgres.py` (8) |
| **INV-F57 guard** | static registry: every redefined function has a named winner (must be the lexically last definition) plus required/forbidden markers, so a migration cannot quietly restore an obsolete body | `tests/test_migration_function_definition_order.py` (5) |
| **Bridge fidelity fix** | a Python list rendered as `jsonb` cannot bind to a `text[]` RPC argument, so the aggregate call silently fell back. Column values are now `jsonb`, RPC arguments array literals | `tests/test_postgrest_bridge_semantics.py` |

Honest notes recorded in the findings register: at 100 invoices the aggregate path is
slower than the page walk (256 ms vs 178 ms) because it costs two extra FX round trips;
the crossover is between 100 and 1,000. Performance numbers are local
`psql`-per-statement measurements; only statement counts transfer to hosted PostgREST.

## Implementation session 11 — 2026-12-05 (AP journey, PostgREST bridge, performance)

**Full suite: 2840 passed, 6 skipped, 1 warning, 372 s** (+45 vs 2795: bridge
semantics 21, continuous AP journey 8, performance 10, ERP failure modes 6). Ruff clean
on every file touched; the 10 remaining `F401`s are pre-existing in other agents' files.

Hosted migration verdict remains **NO-GO**; nothing applied, committed, pushed,
deployed or migrated. **Pending chain: 16 files**, digest
`fa9ce4e7b975659aa9bdc141581a11146439c4515f2b1a82ecd909074fb06f84` (unchanged — no new
migration this session).

Session 11 built the infrastructure and the continuous journey that earlier sessions
kept deferring, and measured performance for the first time.

| Workstream | Result | Evidence |
|---|---|---|
| **A — PostgREST bridge** | a modelled PostgREST client (filters incl. `or_`/`in_`/`is_`, casts, FK-resolved embeds, ordering/nulls, limit/offset/range, single/maybe_single, `count=exact`, insert/upsert with conflict targets, update, delete, void/setof RPC, SQLSTATE→`PostgrestError`); five documented differences from a live PostgREST; shapes PostgREST rejects raise instead of passing | `tests/support/postgrest_bridge.py`, `tests/test_postgrest_bridge_semantics.py` (21) |
| **B — continuous AP journey** | 8 journeys on one cluster: non-PO invoice from coding → atomic approval → real ERP sync → real payment policy → readiness → instruction create/cancel/replace; PO three-way match; partial receipt; price variance; vendor/currency mismatch; duplicate payment attempts; non-member approval refused; cross-tenant read/write/digest | `tests/test_ap_journey_postgres.py` (8) |
| **INV-F57** | applying `20261202` after `20261208` silently reverts the atomic approval RPC to the retired-column version; the journey applies the package in lexical order and asserts it | findings register |
| **INV-F58** | `invoice_exceptions.variance` must be `text`; a `numeric` column rejects every matcher exception | findings register |
| **J — performance** | 100/1k/10k invoices: dashboard page 2 statements / ~70 ms flat; supplier statement 5→6→23 statements, 170→216→1,009 ms; concurrent ingestion 0.5 s for 8×50; `EXPLAIN ANALYZE` shows a sequential scan at 10k (no indexes in the harness) | `tests/test_performance_benchmarks.py` (10), findings register §session 11 |
| **Model-driven harness schema** | harness tables for vendors / goods receipts / invoice exceptions / payments are generated from the domain models, so a harness table cannot drift from the read model (the INV-F52 failure mode) | `tests/support/schema_from_models.py` |

Measurement honesty: the supplier statement's statement count grows with the supplier's
invoice count **by design** (it must read every row to report an exact balance). A
server-side aggregate is the recommended fix and was deliberately *not* implemented in a
late session slot — it must reproduce per-row FX conversion exactly.

Rejected as unjustified: overlapping the two independent statement reads with
`asyncio.gather` — measured at 1.07 s vs 1.01 s locally, i.e. inside noise; reverted.

**Still open (unchanged):** INV-F39 export (owner-gated); hosted provider acceptance;
dependency scan; frontend contract matrix (branch absent); supplier-statement aggregate
RPC; journeys 6–12 of the assigned list (waiver, rejection/resubmission, coding
exception, concurrent approval change, lost provider response inside the journey, worker
crash inside the journey, capture correction) which remain covered by their own suites
rather than by one continuous run.

## Implementation session 10 — 2026-12-05 (evidence integrity: production-path concurrency, real OS processes)

**Full suite: 2795 passed, 6 skipped, 1 warning, 300 s** (+14 vs 2781: 19 new
production-path tests, 5 synthetic ones withdrawn). Ruff clean on every changed file.

Hosted migration verdict remains **NO-GO**; nothing applied, committed, pushed,
deployed or migrated. **Pending chain: 16 files**, digest
`fa9ce4e7b975659aa9bdc141581a11146439c4515f2b1a82ecd909074fb06f84` (unchanged —
session 10 added no migration).

Session 10 replaced four session-9 claims that a reviewer could not reproduce. Each
replacement is a test that fails if the production code is wrong, and each was
verified by a mutation probe or by observing PostgreSQL's own lock state rather than
a sleep.

| Work | Result | Evidence |
|---|---|---|
| **Approval vs material children** | real `mutate_approval_workflow_with_audit` + real `ticket23_guard_financial_child`; INSERT in both directions, plus UPDATE and DELETE refusals, plus proof that a child writer takes the parent lock first (no cycle) | `tests/test_approval_concurrency_postgres.py` (5) |
| **ERP claim vs connection lifecycle** | real `ticket25_claim_erp_sync` / `settle` / `recover_stale` and `ticket24_deactivate_connection`: disconnect refused while a claim is live, allowed after settlement, superseded lease cannot settle, submission evidence survives a takeover | `tests/test_erp_claim_concurrency_postgres.py` (5) |
| **Cross-process OAuth rotation** | four real OS processes behind a start barrier against a real HTTP endpoint: **single-use** mode gives exactly one rotation and every process ends with the live token; **non-rotating** mode gives four successful refreshes and proves the CAS stops a lost update | `tests/test_oauth_cross_process_postgres.py` (3) |
| **CAS is the duplicate-rotation guard** | repository-level test: a stale `expected_refresh_token` matches no row | `tests/test_ticket43_token_lifecycle.py` (13) |
| **INV-F54 (test infrastructure, corrected)** | the local PostgREST bridge could not execute any repository UPDATE/DELETE (`missing FROM-clause entry for table "t"`), which is *why* the CAS path had only fake coverage | `tests/test_erp_integration_postgres.py` bridge |
| **Money at the provider boundary** | `0.10` line amount reaches the provider exactly (no binary noise), `12345678901.23` keeps every significant digit, stored totals still reconcile | `tests/test_erp_integration_postgres.py` (21) |
| **INV-F56 (Low, corrected)** | `DistributedLock.release()` left `acquired = True` when no Redis handle existed (lock disabled); the flag is cleared on every path. Production fail-closed behaviour on an unreachable Redis is now asserted | `tests/test_scheduler_distributed_lock.py` (4) |
| **INV-F55 (accepted boundary)** | the QuickBooks create body has no `TotalAmt`; the provider derives it from lines, and `validate_financial_payload` refuses a mismatch before any provider call | findings register §session 10 |

Mutation probe for the CAS claim: with `.eq("refresh_token", …)` removed from
`update_tokens_if_current`, the non-rotating-provider test fails — the four processes
report four different tokens and three lose their credential. Restored immediately;
the probe is not part of the suite.

**Still open (unchanged):** INV-F39 export (owner-gated); hosted provider acceptance;
dependency scan; representative performance measurement; frontend contract matrix
(branch absent); the continuous capture → coding → matching → goods-receipt journey
(the bridge now supports `insert`/`upsert`/`update`/`delete`/`in_` write shapes but
not `or_`).

## Implementation session 9 — 2026-12-05 (whole-system acceptance, Xero parity, locks)

**Full suite: 2781 passed, 6 skipped, 1 warning, 291 s** (+23 vs 2758).
Ruff clean on every changed file except the pre-existing `F401` in another
agent's `backend/app/routers/ap.py`.

Read `docs/engineering/audit/AUDIT_PROGRESS.md` §“Session 9”. Hosted migration
verdict remains **NO-GO**; nothing applied, committed, pushed, deployed or migrated.

| Work | Result | Evidence |
|---|---|---|
| **Xero parity** | real adapter + client + tenant header + Idempotency-Key + reconciliation under the same failure matrix as QuickBooks | `tests/test_erp_integration_postgres.py` (19) |
| **Whole-system journey** | synthetic auth boundary only; real routes, permission and MFA dependencies, services, RPCs and PostgreSQL (two tenants, roles, duplicate keys, cross-tenant, cancel/replace, stale record) | `tests/test_whole_system_journey.py` (7) |
| **INV-F52 (High)** | payment domain models rejected `financial_version` → every payment response would have been 422 after migration #15 | domain models + journey |
| **INV-F53 (Medium)** | duplicate obligation / stale record surfaced as 500 instead of 4xx | service translation + 2 journey cases |
| **Money precision review** | currency exponents, zero vs missing, non-money fields, 15-digit wire boundary, decimal-aware decoding, rounding consistency | `tests/test_money_parsing.py` (13) |
| **Lock order / deadlock / cross-process OAuth** | no cycles in four financial pairings, bounded lock timeout with rollback, one persisted rotation across two independent token services | `tests/test_concurrency_locks_postgres.py` (5) |

**Pending chain: 16 files**, digest
`fa9ce4e7b975659aa9bdc141581a11146439c4515f2b1a82ecd909074fb06f84`. No new
migration was added in session 9; only application code and tests changed.

**Deployment checklist item added by INV-F52:** before applying any migration that
adds a column, check every pydantic model mapped from that table — a new column
fails an `extra="forbid"` model at read time, which is how a correct migration can
still break an endpoint.

**Still open:** INV-F39 export (owner-gated); hosted provider acceptance; dependency
scan; representative performance measurement; frontend contract matrix (branch
absent); the capture/coding/matching journey slice.

## Implementation session 8 — 2026-12-05 (real ERP harness, adversarial verification)

Read `docs/engineering/audit/AUDIT_PROGRESS.md` §“Session 8”. Hosted migration
verdict remains **NO-GO**; nothing applied, committed, pushed, deployed or migrated.

| Work | Result | Evidence |
|---|---|---|
| **Real ERP harness** | real `BillSyncWorker` + real `ErpSyncService` + real PL/pgSQL RPCs on disposable PostgreSQL + real `QuickBooksClient` against a stateful `httpx` provider ledger (approval→sync, concurrent claims, acceptance-with-lost-response, ambiguity, crash+recovery, version change, disconnect, readiness gate, retry exhaustion) | `tests/test_erp_integration_postgres.py` (11) |
| **INV-F50 (Critical)** | the claim RPC never returned `submitted_at`, so `SyncClaim.submission_may_exist` was always false and a crash after provider acceptance re-posted the bill; fixed by `20261216_ticket25_claim_returns_submission_evidence.sql` | same file + static signature guard; mutant killed |
| **INV-F49 (Critical)** | three money guards rejected every float, and PostgREST/JSON turns `numeric` into a float — so no real invoice could ever synchronize; fixed with `app/services/ap/money.py` | `tests/test_money_parsing.py` (6) + harness posting a real bill |
| **INV-F51** | OAuth refresh calls are now serialized per connection (provider called once for two waiters) | `tests/test_ticket43_token_lifecycle.py` (+2) |
| **Priority-2 review** | F45 references, F44 direct-write coverage, reservation atomicity, F32 trigger coverage, F46 replacement/partial boundary, F47 serialization, 401 replay safety, F48 pagination/status/FX dates | see the findings register table |

**Full suite: 2758 passed, 6 skipped, 1 warning, 283 s.** Ruff clean on every
changed file (one pre-existing `F401` in another agent's `routers/ap.py`).

**Pending chain is now 16 files** (add `20261216`). Digest
`fa9ce4e7b975659aa9bdc141581a11146439c4515f2b1a82ecd909074fb06f84`. Digest must be recomputed by
Hermes before approval; #16 requires #3 (`erp_sync_attempts`).

**Open:** INV-F39 export (owner-gated); hosted provider acceptance; dependency
scan; performance measurement; a true deadlock-scenario test for the financial
locks; frontend contract matrix absent from this clone.

## Implementation session 7 — 2026-12-05 (migration order, payment binding, tokens, statement)

Read `docs/engineering/audit/AUDIT_PROGRESS.md` §“Session 7” for the durable
checkpoint. Hosted migration verdict remains **NO-GO**: nothing was applied,
committed, pushed, deployed or migrated; no hosted or production access; frontend
untouched. Hermes keeps the authoritative schema export and final migration
execution.

| Work | Result | Evidence |
|---|---|---|
| **INV-F45** | `20261205_ticket24_connection_binding.sql` renamed to `20261205_ticket25_z_connection_binding.sql` so lexical order equals dependency order; `schema.sql` re-synchronised (93/93, sorted); new static dependency/signature guard | `tests/test_migration_dependency_order.py` (10), old-name mutation reproduces the failure |
| **INV-F44-d/e** | document INSERT consumes the reservation under the same row lock; settlement requires the operation identity; late/refunded workers are refused | `tests/test_ingestion_readiness_blockers_postgres.py` (10, no xfail) |
| **INV-F32 child INSERT** | every material child writer locks and re-checks the approving parent | `test_ingestion_readiness_blockers_postgres.py` + `20261214_ticket23_financial_child_fence.sql` |
| **INV-F46** | payment authorization, instruction creation, release and readiness are bound to the approved digest; one live instruction per bill regardless of idempotency key | `20261215_ticket31_payment_version_binding.sql`, `tests/test_ticket31_payment_version_binding_postgres.py` (17) |
| **INV-F47** | unknown/NULL token expiry refreshes once; one bounded refresh-on-401 retry; no infinite loop | `tests/test_ticket43_token_lifecycle.py` (10) |
| **INV-F48** | vendor statement was dead (`TypeError`) and unscoped; now query-scoped per supplier, paginated, allow-listed statuses, oldest-first reconciling trend, remaining-balance outstanding, evidence-based priority, currency-aware precision | `tests/test_vendor_statement_service.py` (10) |

**Full suite: 2725 passed, 6 skipped, 1 warning, 232 s** (six known skips: five
real-daemon ClamAV + the live-staging test). Focused combined run: **186 passed**,
no `xfail`, no skip. Mutation probes: 10 applied, 8 killed, 2 benign survivors that
are duplicate enforcement of the same invariant.

**Deployment order (lexical, now dependency-correct):** `20261204_ticket5_…` →
`20261204_ticket6_…` → `20261205_ticket25_erp_sync_intent` →
`20261205_ticket25_z_connection_binding` → `20261206_ticket12_document_allowance` →
`20261206_ticket20_coa_tax_reference` → `20261207` → `20261208` → `20261209` →
`20261210` → `20261211` → `20261212` → `20261213` → `20261214` → `20261215`, then
the API build. #15 requires #8 (canonical digest) and fails closed without it.
Before #15, confirm the hosted `payment_authorizations` column set and that no bill
already holds two live `payment_instructions` rows (the partial unique index would
refuse to build, which is itself a finding).

**Still open:** INV-F39 export (owner-gated) and the fresh-install CI test; real
provider+PostgreSQL harness; dependency scanning; performance measurement; hosted
staging gates; frontend contract matrix (not present locally — dependency recorded).

Keep this file current before ending any implementation session.

## Current Hermes critical-review checkpoint — 2026-12-05

Read `docs/database/ticket-03/controlled-staging-package-20261205.md` before
continuing. Hosted migration verdict NO-GO. This supersedes historical next-task
and deployment lists below. Ticket 10 is already locally verified: do not repeat.
No hosted access, production access, deployment, commit/push or existing app/
frontend/migration source edits in this takeover. New tests demonstrate OPEN
INV-F45 migration-order/replay and INV-F44-d/e refund/identity defects. Focused
verification: 126 passed, 1 skipped, 4 strict xfailed; local PG16.15. Four desired
safety assertions fail with --runxfail. Baseline export remains approval-gated.
Next: authorization/baseline reconciliation, explicit order correction, durable
intake fencing, then financial-version/payment and child-insert race acceptance.
No broad re-audit or Ticket 10 reimplementation. Cheaper reporting tasks are in
the package, not in this senior architectural lane.

Keep this file current before ending any implementation session. It exists so a
second engineering agent on the same VPS does not edit conflicting files. This is
a coordination note, not ticket acceptance evidence.

Last updated: 2026-12-05, audit session 6 (backend/API phase only; frontend deferred).

## Audit session 6 — durable ingestion completed

**Full suite: 2656 passed, 7 skipped, 1 warning, 258 s.** Ruff clean except the
pre-existing `F401` in another agent's `backend/app/routers/ap.py`. Nothing applied,
committed, pushed, deployed or migrated; no hosted access; frontend untouched.

| Work | Result | Evidence |
|---|---|---|
| **Allowance integration** | single/batch/AP-reference/email paths reserve by operation identity, settle after creation, release via the attempt-fenced API; `Idempotency-Key` makes a retry one operation | `test_ticket12_allowance_call_sites.py` (14) |
| **INV-F44-a/b** | settle validates that the document exists in the org; reservations carry `attempt_id` + lease; stale attempts cannot settle or refund; takeover does not recharge | `20261212_ticket12_allowance_ownership.sql`, `test_ticket12_allowance_ownership_postgres.py` |
| **INV-F44-c** | `documents.ingestion_identity` + bounded, idempotent reconciliation RPC and a worker-only 5-minute job; refunds only expired-lease rows with no document, never deletes a document | same file + `test_ticket12_allowance_reconciliation_job.py` |
| **INV-F38** | partial unique index on `(org_id, ingestion_identity)`; retry/lost-race adoption with storage cleanup; intake RPC accepts a bounded identity | `test_document_ingestion_identity.py`, `test_ticket12_intake_identity_postgres.py` |
| Mutation probes | 5 effective mutants, all killed (one survived first and gained a new test) | `TEST_QUALITY_REPORT.md` §“Session 6” |

Deployment order if approved: `20261207` → `20261208` → `20261209` → `20261210` →
`20261211` → `20261212`, then the API build. #12 requires #11. The worker-role
`allowance-reconciliation` job must run or crashed reservations stay `reserved`;
alerting on `allowance_reconciliation_total` is Ticket 6's decision.

**Open, with plans:** INV-F32 child-INSERT window; INV-F43 NULL-expiry/refresh-on-401;
INV-F39 export (owner-gated) and the fresh-install CI test; real provider+PG harness;
dependency scan; performance measurement; hosted staging gates.

## Audit session 5 — claim identity, allowance reservation ledger

**Full suite: 2620 passed, 7 skipped, 1 warning, 209 s.** Ruff clean on every
changed file. Nothing applied, committed, pushed, deployed or migrated; no hosted
access; frontend untouched. Ticket 6 remains ChatGPT's lane.

| Work | Result | Evidence |
|---|---|---|
| **INV-F38** | `ap_email_intake_attachments.claim_id` is the ownership token (takeover CAS, fencing); `created_at` is only claim age; a duplicate raised after another delivery completed the row adopts the winner's `document_id` and releases the losing reservation | `20261210_ticket38_email_attachment_claim_id.sql`, `test_ap_email_intake.py` (18), `test_ticket38_email_claim_migration_postgres.py` |
| **INV-F44** | `document_allowance_reservations` ledger unique on `(org_id, identity)` + idempotent reserve/settle/release RPCs; the inbound-email path reserves before upload, settles after creation, releases on failure/adoption | `20261211_ticket12_allowance_reservation_identity.sql`, `test_ticket12_allowance_reservation_postgres.py` (7 real PG) |
| Mutation probes | 3 effective mutants, all killed, in a disposable copy (removed) | `TEST_QUALITY_REPORT.md` session-5 addendum |

**Open, with plans:** ledger reconciliation sweep and identity-based reservations for
the interactive/AP-reference upload call sites; upload-level idempotency key enforced
by a constraint; INV-F32 child-INSERT window; INV-F43 NULL-expiry/refresh-on-401;
INV-F39 export (owner-gated); dependency scan; performance measurement; real
adapter+PG harness; hosted staging gates.

Deployment order if approved: `20261207` → `20261208` → `20261209` → `20261210` →
`20261211`, then the API build; reauthorize (do not backfill) approvals with a NULL
version. A pre-migration attachment claim (NULL `claim_id`) is still reclaimable.

## Audit session 4 — atomic approval, version-bound sync, docs exposure

**Full suite: 2609 passed, 7 skipped, 1 warning, 208 s.** Ruff clean on every
changed file. Nothing applied, committed, pushed, deployed or migrated; no hosted
access; frontend untouched. Ticket 6 remains ChatGPT's lane.

Read `docs/engineering/audit/AUDIT_PROGRESS.md` first; it is the durable checkpoint.

| Work | Result | Evidence |
|---|---|---|
| **INV-F32** | terminal approval is one transaction (document `for update`, material children `for share`, digest recomputed in-transaction, stale/forged version refused, AP state + version in one UPDATE) | `20261208_ticket23_atomic_approval.sql`, `test_ticket23_atomic_approval_postgres.py` (12) |
| **INV-F36** | enqueue requires the stored approval version and re-derives the digest under the document lock; legacy NULL fails closed | `20261209_ticket36_sync_binds_approved_version.sql`, `test_ticket36_sync_version_binding_postgres.py` (5) |
| **INV-F34** | `/docs`, `/redoc`, `/openapi.json` disabled in production only, via `create_app(environment)` | `test_ticket34_docs_exposure.py` (7) |
| **INV-F40/F41/F42** | premature intermediate approval, no-op rejection and evidence-manufacturing repair sweep all corrected | same PG suite + bridge suite |
| **INV-F43** | `invalid_grant` after a lost rotation adopts the winner's stored credential | +3 tests |
| **INV-F39** | read-only schema-export procedure prepared (command, sensitive-value inspection, boundary queries, two verification paths) — **not executed, owner-gated** | `docs/database/ticket-03/schema-snapshot-procedure-20261205.md` |
| Mutation probes | 3 effective mutants, all killed, in `/tmp/mut-backend` (removed) | `TEST_QUALITY_REPORT.md` session-4 addendum |

**Open, with plans (not silently dropped):** INV-F38 exactly-once upload (`claim_id`
+ upload idempotency key), INV-F44 allowance reservation identity, the INV-F32
child-INSERT window, INV-F43 NULL-expiry/refresh-on-401, dependency scan (no
approved scanner, no package installation), performance measurement, real
adapter+PG end-to-end harness (needs the schema snapshot), hosted staging gates.

Deployment order if approved: `20261207` → `20261208` → `20261209`, then the API
build; reauthorize (do not backfill) existing approvals with a NULL version.

## Audit session — architectural review, adversarial verification, readiness

**Full suite: 2537 passed, 6 skipped, 1 warning, ~203 s** (2527 + 10 new tests).
Ruff clean on every changed file. Nothing committed, pushed, deployed or migrated;
no hosted access; no paid API. Ticket 6 (ChatGPT) and the frontend untouched.

Read `docs/engineering/audit/AUDIT_PROGRESS.md` first; it is the durable checkpoint
for this lane.

| Area | Result |
|---|---|
| Requirements reconciliation | `docs/engineering/audit/ACCEPTANCE_VERIFICATION_MATRIX.md` — 337 criteria from `docs/AP_MVP_TICKET_PROPOSAL.md` extracted verbatim, each with a status from the 13-value vocabulary. Tickets 18/19/22 are no longer described as accepted; 13/14 are NOT_APPLICABLE; 1/28/29 deferred. |
| **INV-F29 (Critical)** | `xero_provider.build_bill` sent the whole line total as `UnitAmount` while also sending `Quantity`, so Xero's `LineAmount = Quantity * UnitAmount` multiplied the approved amount (3 × 100.00 → 300.00). The reconciliation compared the wrong field and passed. Fixed: `Quantity = "1"`, `UnitAmount = approved line amount`. `tests/test_ticket26_provider_payload_exactness.py`. |
| **INV-F30 (High)** | `bill_sync_service._build_payload` used `float(amount)`, which `validate_financial_payload` rejects, so **every** QuickBooks bill build failed closed — QuickBooks write-back was non-functional while the 38-test matrix stayed green. Fixed with exact `Decimal` + JSON-safe two-decimal conversion at the HTTP boundary. Same test file. |
| **INV-F31 (Medium)** | `financial_version()` digested line amounts as an ordered list from an unordered query and depended on the Python numeric type, so an unchanged invoice could stop being syncable after an unrelated row rewrite. Fixed with decimal canonicalisation + sorted multiset. `tests/test_ticket23_financial_version_canonicalisation.py`. |
| **INV-F33 (High)** | `POST /api/v2/billing/checkout` had no permission dependency (any member could start a paid plan). Fixed with `billing:manage`. `tests/test_billing_checkout_permission.py`. |
| **INV-F32 (High, open)** | A failure in `APApprovalBridge.sync_after_decision` is swallowed, leaving `approval_workflows.status='approved'` with `documents.ap_status` unapproved and returning 200. Needs decision A2 (atomic approval RPC). |
| **INV-F35 (Medium, open)** | Legacy `approved` invoices have `approved_financial_version IS NULL`, and the worker skips the version check entirely (`if authorized:`). Needs decision A1 before migration #7. |
| Test quality | `TEST_QUALITY_REPORT.md`. 5 targeted mutants: 3 killed, 2 survived. **M5: deleting the allowance reservation from both upload routes leaves 246 tests green** — the call sites are untested. |
| Migrations | `MIGRATION_VERIFICATION_REPORT.md`: manifest parity 84/84, seven pending, #3 before #4, `20261204_ticket5_retention_boundaries.sql` not idempotent, **no reproducible schema in the repo** (fresh install impossible), read-only staging preflight + post-migration assertions written. |
| Handoff | `HERMES_FINAL_REVIEW_PACKET.md` (compact reviewer packet, migration approval packet, 8 review questions) and `CHATGPT_INDEPENDENT_VERIFICATION_QUEUE.md` (12 falsifiable items). `PRODUCT_DECISION_BLOCKERS.md` adds A1–A5 to D1–D12. `PRODUCTION_READINESS_REPORT.md`: **NOT READY**. |

### Exact next task

1. Owner decision **A1** and **A2** (`docs/engineering/audit/PRODUCT_DECISION_BLOCKERS.md`).
2. Close the **M5** gap: one route-level allowance test per ingestion path.
3. INV-F34: gate `/docs`, `/redoc`, `/openapi.json` on `settings.environment`.
4. Commit a staging schema-only snapshot so `DATABASE_VERIFIED` stops meaning
   "synthetic approximation".

## Session 7 progress — allowance boundaries, version-bound approval, matching policy

**Full suite at last boundary: 2527 passed, 6 skipped.**

| Area | Result |
|---|---|
| Ticket 12 boundary | **INV-F25 corrected** — `UsageService.current_month()` returned `"YYYY-MM"` while every consumer calls `month.isoformat()`, so all usage reads/writes raised `AttributeError`. Now returns the first day of the UTC month as a `date`. **INV-F26** — email intake and AP reference uploads spent no allowance; both now reserve/release atomically. New PG tests: per-month scoping, release of a missing month row. |
| Ticket 16 boundary | **INV-F26** — a claim older than 15 minutes is reclaimed instead of deferring for ever; failed uploads release the reservation. `tests/test_ap_email_intake.py` now 13 tests. |
| Tickets 17/18/23 | **INV-F27 corrected** — approval evidence is now bound to a financial version: new migration `20261207_ticket23_approval_financial_version.sql`, `financial_version()` digest, the bridge refuses a version that changed between validation and the authoritative write, and `BillSyncWorker` refuses to submit when the stored version no longer matches. 22 gate tests + 2 worker tests. |
| Ticket 19 | Verified existing CRUD/search/duplicate detection/lifecycle/audit/cross-tenant behaviour. **Gap: no bank-change request/verify workflow** — the ordinary edit RPC excludes banking fields and the payment gate refuses unverified or pending banks, so the sensitive path fails closed. Implementing the request/verify dual-control flow needs the canonical `vendors` bank columns verified against the hosted schema plus an approved verification policy (blocker). |
| Ticket 20 | Xero import complete (Session 6). QuickBooks import already existed. Provider tax reference stored in `chart_of_accounts.tax_type`. |
| Ticket 21 | Verified existing implementation: 33 tests across PO/goods-receipt/payment-instruction suites (idempotent external id, void lifecycle, audit rollback, tenant isolation). No change needed. |
| Ticket 22 | **INV-F28 corrected** — matching invented 5%/2%/50 defaults; an unconfigured organization now gets exact matching only and variances become reviewable exceptions. `tests/test_ticket22_matching_tolerances.py`. |
| Ticket 31 | Verified existing implementation (no transfers, deterministic groupings, SoD/MFA on release). INV-F08/F19 preserved. |
| Ticket 32 | Verified reporting: FX conversion with `FXRateUnavailable` failing closed, per-source-currency breakdown retained, no silent currency mixing. |
| Ticket 34 | **Locally verified** — `tests/test_ticket34_allocation_runtime_postgres.py` (6 PG tests: schema shape, one active allocation per line combination, void frees the key, negative allocation refused, currency inherited from the PO, RLS cross-tenant denial). Evidence: `docs/database/ticket-34/verification-20261205.md`. |
| Ticket 33 | Staging acceptance plan written: `docs/database/ticket-33/staging-acceptance-plan-20261205.md` (migration order, security preflight, sandbox/auth/billing/storage/E2E/monitoring/CI/deployment/recovery, product blockers). **Prepared, not executed; launch readiness not claimed.** |

### Exact next task

Read `docs/engineering/SESSION7_CONTINUATION.md`. Highest-value remaining local work:
the vendor bank-change request/verify workflow (Ticket 19) once the hosted `vendors`
bank columns are confirmed; otherwise pick up the Ticket 10/16 acceptance-criteria
audit listed there.


## Session 6 progress — Tickets 10, 11, 12, 16 (in order)

**Full suite at last boundary: 2502 passed, 6 skipped** (Tickets 10, 11, 12, 16,
17, 18, 20, 23 work; 19/21/22/31/32/33 not started).

| Ticket | State | Evidence |
|---|---|---|
| 10 Onboarding | **locally verified + 6 new PG tests** | `tests/test_ticket10_onboarding_completion_postgres.py`: two racing completions produce exactly one workspace; mid-completion failure leaves nothing; idempotent retry keeps original values; selection + invite intent persisted; foreign actor cannot take a workspace. Invitation/approver *sending* stays Ticket 11's flow. |
| 11 Roles/invitations/seats | **verified by inspection, no code change needed** | Last-owner and owner-only-owner guards are atomic inside `mutate_membership_with_audit`; accept path binds `auth.users` email, re-checks expiry after locks, enforces seats; covered by `test_ticket4_invitation_postgres.py` (19 tests incl. concurrent seat overbooking). |
| 12 Billing | **INV-F22 corrected** | New migration `20261206_ticket12_document_allowance.sql`; repository + `UsageService.consume/release_document_allowance`; single and batch upload routes reserve atomically; `tests/test_ticket12_document_allowance_postgres.py` (5 tests, 8-way concurrency vs limit 3). Webhook authenticity/idempotency and trial state were already implemented (`StripeEventProcessor` + unique `stripe_event_id`). |
| 16 Email intake | **INV-F23 corrected** | Concurrent duplicate delivery now reuses the winning event instead of raising; an attachment claimed by another delivery is deferred and the event stays open. `tests/test_ap_email_intake.py` now 11 tests. |

| 17 Extraction/validation | **INV-F24 corrected (approval gate)** | `app/services/ap/financial_record.py`; 12 new tests. Extraction pipeline, math/verification services and OCR/image cross-checks were already implemented and were not rebuilt. |
| 18 Invoice review | **partially verified; one product blocker** | Retrieval, pre-approval correction (`PATCH /documents/{id}/capture` → `ticket4_update_document_capture`), review history (`invoice_status_log` + audit) and concurrent-edit protection (row lock + state guard) already exist. Post-approval correction is **refused outright** by the RPC; allowing it needs an approved reapproval policy (blocker D-post-approval-corrections). Stale sync authorization is closed by the digest version + refusal. |
| 23 Human approvals | **gate added (INV-F24)** | Approval now refuses incomplete/unreconciling records before the decision is recorded; authority limits, SoD, MFA, delegation were already implemented and covered by existing tests. |
| 20 COA/coding | **Xero import gap closed** | New `app/integrations/xero/sync/chart_of_accounts_sync.py` + `XeroClient.accounts(page=…)` + provider delegation; additive `20261206_ticket20_coa_tax_reference.sql` adds `chart_of_accounts.tax_type`. `tests/test_ticket20_xero_chart_of_accounts.py` (7 tests: mapping/types/status/tax reference, archived + system accounts not postable, pagination, rerun update + deactivate, empty org, missing id, provider delegation). QuickBooks import already existed. Tax mapping beyond the provider reference is a product decision. |

### Remaining in Session 6

19 supplier master, 20 COA (+ Xero import gap), 21 POs/receipts, 22 matching,
31 payment instructions, 32 reporting, 33 launch-readiness matrix.

### Exact next task

Ticket 19 (supplier master) → 21 (POs/receipts verification) → 22 (matching) →
31 (payment instructions) → 32 (reporting) → 33 (launch-readiness matrix). Read
`docs/engineering/SESSION6_CONTINUATION.md` for the preserved instructions and the
blocker list before continuing.

## Session 5 close-out — historical state

## Session 5 close-out — authoritative state

**Verified baseline at hand-off:** full backend suite **2470 passed, 6 skipped**
(5 real-daemon scanner cases + 1 pre-existing live API test), one dependency
warning, ~196 s; Ruff clean on every changed file. Disposable PostgreSQL 17 is used
for every atomicity/concurrency/privilege claim.

### Completed locally this session

| Work unit | Evidence |
|---|---|
| **Ticket 24** intent-to-connection binding (INV-F21, Critical) | `20261205_ticket24_connection_binding.sql`; 8 PG17 tests; `docs/database/ticket-24/connection-lifecycle-20261204.md` |
| **Ticket 30** shared Xero/QuickBooks matrix | `tests/test_ticket30_cross_provider_matrix.py` (38 = 19×2); `docs/database/ticket-30/cross-provider-matrix-20261204.md` |
| Invariant review of 25/39 (11 items) | 3 defects found+fixed (INV-F18/F19/F20) in Session 4, INV-F21 in Session 5 |

### Migrations added (additive, unordered-safe, manifest updated, none applied anywhere)

1. `20261205_ticket24_connection_binding.sql` — `erp_sync_attempts.connection_id`,
   enqueue/settle bound to the connection, audited `ticket24_deactivate_connection`.
2. `20261205_ticket25_erp_sync_intent.sql` — sync intent store, enqueue/claim/settle/
   recover RPCs, `submitted_at` + `ticket25_mark_submission`,
   `ticket25_grant_payment_ready` (authorization-backed).

### Findings corrected locally (not fully closed — hosted/provider evidence outstanding)

INV-F01, F02, F02a, F03, F05, F06, F07, F08, F09, F13, F14, F15, F16, F17, F18,
F19, F20, F21. **Open:** F04 (Xero — write-back done, sandbox pending), F10
(partly withdrawn), F11 (hosted operational gate), F12 (per-ticket regression
requirements now largely met).

### Remaining local implementation tasks, in order

1. **Ticket 10** — onboarding: resumable drafts, atomic completion, concurrent
   completion, provider selection, invitations/approver assignment, rollback.
2. **Ticket 11** — invitations/seats: lifecycle, tenant binding, privilege
   escalation, seat caps, concurrent acceptance, audit.
3. **Ticket 12** — billing: entitlements, trial, allowances, seats, webhook
   authenticity/idempotency, concurrent quota.
4. **Ticket 16** — forwarding email intake remainder.
5. **Ticket 17** — extraction/validation/duplicate review.
6. **Ticket 18** — invoice review (must invalidate lock-step with sync identity).
7. **Tickets 19–23** — supplier master, COA import (incl. Xero import gap),
   PO/receipts, matching (no D1/D2 invention), human approvals.
8. **Tickets 31/32** — payment instructions (preserve INV-F08/F19) and reporting.

### Outstanding hosted / external gates (no claim made)

- Xero Demo Company + QuickBooks sandbox execution of the consolidated checklist in
  `docs/database/ticket-30/cross-provider-matrix-20261204.md`.
- Hosted migration approval for both 20261205 migrations.
- Real revoked-credential, reconnect and concurrent-refresh behaviour (Ticket 24).
- Ticket 5's hosted object-store restore; Ticket 7/8 hosted Auth/SMTP; Ticket 6 is
  ChatGPT's lane (threshold firing, collector topology, proxy runbook).

### Ownership and safety at hand-off

- **ChatGPT owns Ticket 6** — do not edit its worker/metrics/logging lane.
- Ticket 4 acceptance is complete; Ticket 5 local engineering is complete.
- No production access, no hosted writes, no deployment, no commit/push/merge.
- `backend/app/routers/ap.py` is another agent's in-flight work (80/1294 diff) —
  untouched; it carries one pre-existing Ruff `F401`.
- Do not reset, clean, stash or overwrite the ~350 modified/untracked paths.
- Session 5's remaining instructions are preserved verbatim in
  `docs/engineering/SESSION5_CONTINUATION.md`.

### Exact next implementation task

**Ticket 10 — onboarding.** Start by reading
`docs/engineering/SESSION5_CONTINUATION.md` §4 and the existing
`backend/app/routers/onboarding.py` + atomic completion RPC; then close: concurrent
completion idempotency, provider-selection persistence, invitation/approver
assignment, and rollback on failure — with disposable-PostgreSQL tests for the
completion RPC concurrency and a focused route test for the manual/`not_sure` path.

## Findings recorded — 2026-12-04

The twelve assessment findings are permanently recorded as `INV-F01`–`INV-F12` in
[FINDINGS_REGISTER_20261204.md](FINDINGS_REGISTER_20261204.md): severity,
verification status, owning ticket and dependencies, source references, required
correction, mandatory regression tests and release-blocking status. Per-ticket
detail: [ticket-25](../database/ticket-25/findings-20261204.md),
[ticket-39](../database/ticket-39/findings-20261204.md).

Mapping (complete, no finding unassigned):

| Finding | Ticket(s) | Release-blocking |
|---|---|---|
| INV-F01 caller-mode write-back conflict | 25 (dep 04, 24) | yes |
| INV-F02 duplicate bills / non-idempotent retries | 25, 39, 27 | yes |
| INV-F03 unrecoverable sync claim, no lease/retry accounting | 39, 25 | yes |
| INV-F04 missing Xero write-back, ambiguous selection | 26, 24, 25 | yes (26) |
| INV-F05 payload vs approved-total reconciliation | 25, 26, 27 | yes |
| INV-F06 literal "now()" timestamps | 15, 16, 25, 32 | corrected locally |
| INV-F07 QuickBooks sandbox/production config | 27, 24, 02 | yes (27) |
| INV-F08 inconsistent mock-payment guards | 31 (dep 23) | yes |
| INV-F09 malformed organization ID → 500 | 04 (narrow defect) | corrected locally |
| INV-F10 OTP defence-in-depth | 07 | hosted gate |
| INV-F11 trusted-worker/proxy-dependent limiting | 06, 04, 07 | hosted gate |
| INV-F12 missing realistic regressions | per ticket | yes |

Two narrow defects were corrected in this session with regressions and adjacent
suites green (46 passed): INV-F06 (real ISO-8601 timestamps instead of a SQL
clock literal in `bill_sync_worker.py`, `bill_sync_service.py`,
`document_repository.py`, `email_intake_service.py`;
`backend/tests/test_ticket5_timestamp_serialization.py`) and INV-F09 (malformed
`X-Org-Id` now 400 before any tenant read;
`backend/tests/test_org_context_error_contract.py`). Caller mode, RLS, MFA,
authorization and Ticket 4 acceptance are unchanged.

One correction to the assessment as written: `quickbooks_environment` **does**
exist in `backend/app/core/config.py`; the defect is that nothing reads it while
`QuickBooksClient.base_url` hardcodes the production host.

Local-only note: `backend/.env.test` was absent, so the suite could not import
settings. It was recreated with synthetic values (gitignored; no hosted service).

## Session 5 — 2026-12-04 (connection binding + cross-provider matrix)

### Ticket 24 — synchronization is now bound to its accounting connection

**INV-F21 (Critical, corrected):** intents recorded the provider and external
organization but not the connection, so a disconnect or re-point could settle a
bill into a different ledger. New migration
`20261205_ticket24_connection_binding.sql` adds `erp_sync_attempts.connection_id`
(restrictive FK) and extends the enqueue/settlement RPCs; adds the audited
`ticket24_deactivate_connection`, which refuses while a claim is live. Verified with
8 disposable-PG17 tests (binding, unnamed connection, foreign tenant, external-org
mismatch, inactive connection, live-claim disconnect, audited disconnect,
settlement after disconnect).

Explicit provider selection policy was **not** invented: the approved contract is
"one active accounting connection; connecting another requires an explicit switch",
and the factory fails closed with `AmbiguousAccountingProviderError`. Recorded as a
product-decision boundary, not a defect.

### Ticket 30 — cross-provider matrix

`backend/tests/test_ticket30_cross_provider_matrix.py`: **38 tests** (19 scenarios ×
Xero and QuickBooks) through the shared worker. Includes crash-after-submission
(must not re-post), crash-before-submission (retryable), submission evidence,
timeout adoption, delayed visibility, multiple/mismatched matches, stale version,
revoked credentials, blocked authorization, retry history and exhaustion. Evidence
and the consolidated hosted checklist for Tickets 24–27/30/39:
`docs/database/ticket-30/cross-provider-matrix-20261204.md`.

### Tests

Disposable PG17: `test_ticket25_erp_sync_postgres.py` **25**. Cross-provider matrix
**38**. Full backend suite: **2468 passed, 6 skipped** after fixing manifest
ordering for the new migration. Ruff clean on changed files.

Next: Tickets 10/11/12 (organization foundations), then 16–23.

## Session 4 — 2026-12-04 (financial invariants + Xero adapter)

### Invariant review (section 2) — three more confirmed defects, all corrected

| Finding | Defect | Correction |
|---|---|---|
| INV-F18 | A dispatched create left no evidence after a crash/lease expiry, so the next attempt could not tell "never sent" from "sent, response lost" | `erp_sync_attempts.submitted_at` via `ticket25_mark_submission` before the POST, preserved by recovery; a claimed attempt with submission evidence may never create — it reconciles or settles `ambiguous` |
| INV-F19 | `ticket25_grant_payment_ready(attempt, authorized)` trusted a caller-supplied boolean | The grant takes no assertion: it re-reads `payment_authorizations` in its own transaction and refuses unless the stored status is `authorized`; the boolean overload was dropped |
| INV-F20 | A settled sync whose readiness evaluation was interrupted stayed `approved` forever (`run_pending` only picks invoices without a bill) | `grant_pending_readiness()` + `erp-sync-readiness` cron every 2 minutes re-evaluates and grants; never creates |

Verified as already correct: enqueue binds to `ap_status='approved'` (authoritative
approval evidence, not a digest); a stale identity is refused; every retry keeps its
audit rows.

### Ticket 26 — Xero write-back (INV-F04's write-back half closed locally)

`backend/app/services/ap/provider/xero_provider.py` (new) implements the provider-
neutral contract: ACCPAY payload, `Xero-tenant-id` binding from the organization's
connection, GUID `Idempotency-Key`, exact-decimal reconciliation, fail-closed
supplier/account/tax mapping. Factory registers Xero; Sage still raises. Client
gains `create_bill`/`update_bill`/`get_bill`/`find_bills_by_reference` with
`where`-filter quoting; `BaseAPIClient.request_json` supports per-call headers.

Tests: `test_ticket26_xero_adapter.py` — 15 stateful fake-transport tests
(creation, tenant header, idempotent replay, failure-after-create with adoption,
delayed visibility, 429, mapping failures, GUID/quoting). Hosted procedure recorded
in `docs/database/ticket-26/xero-adapter-20261204.md`.

### Ticket 27 / INV-F02a — mutation safety matrix

`docs/database/ticket-27/mutation-safety-and-sandbox-matrix.md` classifies every
`BaseAPIClient` call site. Notable outcome: OAuth token exchange/refresh is
**never** retried automatically (a replay of a rotated refresh token can revoke the
grant), so removing default POST retries is also an auth-correctness improvement.
QuickBooks 13-scenario sandbox matrix + cleanup recorded.

### Tests

Full backend suite: **2424 passed, 6 skipped**, one dependency warning, ~207 s.
Ruff clean on changed files (one pre-existing `F401` remains in another agent's
`backend/app/routers/ap.py`, untouched).

Next: Ticket 24 lifecycle, Ticket 30 cross-provider matrix, then Tickets 10/11/12.

## Session 3 — 2026-12-04 (write-back hardening + Ticket 39 API)

### Phase 1 hardening — five confirmed defects corrected

| Finding | Defect | Correction |
|---|---|---|
| INV-F13 | `approved_version()` read a `documents.approved_at` column that does not exist, so every invoice shared one identity and a materially edited invoice kept stale sync authorization | Identity is the canonical digest of the outbound financial payload; a stale key is refused by the enqueue |
| INV-F14 | A submitted create that failed with no lookup result was settled retryable, so a retry after the provider's idempotency window could duplicate the bill | Post-submit unreconciled outcomes are `ambiguous` and terminal; only pre-submit failures retry |
| INV-F15 | Adoption matched `DocNumber`+vendor only and never read the bill | Adoption verifies total, currency and vendor; an unprovable identity fails closed |
| INV-F16 | Settlement granted `payment_ready` before payment authorization was re-evaluated | Settlement never grants readiness; new audited `ticket25_grant_payment_ready` applies it after authorization |
| INV-F17 | Retryable failures rescheduled forever | `MAX_ATTEMPTS` (5) with an `_exhausted` terminal code |

Also verified: attempt rows are undeletable by both roles and carry no DELETE
policy; legacy invoices with an existing bill keep their identity and are refused
by the enqueue; one audit row per settlement; an active claim still blocks a second
worker. Approval/intent separation is safe because `bill-sync-queue` (60 s) syncs
any approved invoice without a bill and without a live claim.

### Ticket 39 API

`backend/app/routers/erp_sync.py`, mounted at `/api/v2/ap/erp-sync`:
history list (filters + cursor + limit), current status, attempt detail, and an
authorized retry. `finance:view` for reads, `finance:manage` for retry. Foreign and
missing attempts both 404. Retry refuses non-approved invoices, existing bills,
active claims, terminal success and ambiguous outcomes. Evidence:
`docs/database/ticket-39/implementation-20261204.md`.

### Tests

- `test_ticket25_erp_sync_postgres.py` — 16 disposable-PG17 tests (added ambiguity
  terminality, payment-ready grant, audit-per-attempt, no-DELETE privilege,
  grant-without-bill refusal, legacy identity).
- `test_ticket39_erp_sync_api.py` — 11 route tests.
- `test_ticket6_bill_sync_metrics.py` — 7, updated to the ambiguity/grant contract.
- Full backend suite after this phase: **2408 passed, 6 skipped**, one dependency
  warning, ~200 s; Ruff clean on changed files.

**Note:** `backend/app/routers/ap.py` was briefly lint-fixed and then restored
byte-for-byte; it is another agent's in-flight work (80/1294 diff) and is untouched
by this session.

## Session 2 — 2026-12-04 (Phase A + critical write-back)

### Ticket 25 + 39 — durable ERP write-back (landed locally)

`backend/migrations/20261205_ticket25_erp_sync_intent.sql` (additive, manifest
updated) adds `erp_sync_attempts`, `documents.erp_sync_key` and four audited RPCs;
`backend/app/services/ap/erp_sync_service.py` owns the lifecycle and exact-decimal
payload reconciliation; `backend/app/workers/bill_sync_worker.py` is rewritten to
build → enqueue → claim → reconcile → submit once → settle with no direct table
write. `bill-sync-queue` and `erp-sync-recovery` crons run in the worker role only.

Closes locally INV-F01, INV-F02, INV-F02a (new), INV-F03, INV-F05, INV-F07
(client side). Evidence: `docs/database/ticket-25/implementation-20261204.md`.

Tests: `test_ticket25_erp_sync_postgres.py` (10, disposable PG17: idempotency,
payload conflict, permission denial, concurrent claim winner, lease fencing,
lease recovery, RPC privilege, tenant-scoped history, migration re-run),
`test_ticket25_payload_reconciliation.py` (20), `test_ticket6_bill_sync_metrics.py`
(rewritten, 6), `test_provider_contract.py` (42).

Behaviour changes: automatic POST retries are removed unless `idempotent=True`;
`payment_ready` is granted only inside the settlement RPC; ambiguity is terminal
and human-reconciled.

### Ticket 31 / INV-F08 — one fail-closed mock-payment guard

`mock_payments_allowed()` in `app/services/payment/provider/mock_provider.py` is
shared by the service and the scheduled worker; `DEBUG` is no longer consulted and
the release-time authorization check runs before any provider branch. Tests:
`test_ticket31_mock_payment_guard.py` (13) plus the updated Ticket 4 worker matrix.

### Ticket 8 — cookie contract

`test_ticket8_cookie_contract.py` (8): HttpOnly/SameSite=lax/Secure-in-production,
bounded Max-Age, access shorter than refresh, dev exception without Secure,
cleared cookies on logout, and 503-with-cookies-intact when revocation fails.

### Ticket 7 — reconciled, no code change

INV-F10 item 1 was withdrawn: `verify_otp` never returns `verified: true` without a
valid code, and `already_verified` is byte-identical to an unknown email. The
per-email hourly send budget already exists in `reserve_auth_email_otp`. Detail in
the findings register.

### Test accounting

Full backend suite after these changes: **2370 passed, 6 skipped** (5 real-daemon
+ 1 pre-existing live test), one dependency warning, ~208 s; targeted Ruff clean.
`test_payment_instruction_atomic_transition.py`, `test_tenant_isolation.py`,
`test_ticket4_ac4_worker_provenance_matrix.py` and
`test_ticket4_ac7_deferred_contract_gates.py` were updated to the new worker
contract without weakening their assertions.

## Session close-out — 2026-12-04 (documentation, narrow fixes, Ticket 5)

**Ticket 5 is locally complete; the hosted object-store restore remains open.**

- Real ClamAV verification: `clamd 1.5.4` extracted without root into a private
  prefix, synthetic signature database (EICAR + a marker the built-in scanner
  cannot see), private Unix socket. Daemon line
  `instream(local): Ticket5-Synthetic-Marker.UNOFFICIAL FOUND` proved a genuine
  engine verdict. Clean, infected, unavailable, malformed, partial-reply and
  stalled-daemon cases all behave fail-closed; the stalled case is bounded by the
  scanner deadline. Repro: `docs/database/ticket-05/verify_clamd_daemon.sh`.
- New and changed tests: `backend/tests/test_ticket5_clamd_daemon.py` (16),
  `backend/tests/test_ticket5_batch_and_tenant_isolation.py` (8),
  `backend/tests/test_ticket5_timestamp_serialization.py` (7),
  `backend/tests/test_org_context_error_contract.py` (9).
- Retention/legal-hold rerun on disposable PostgreSQL 17: 26 passed.
- Ticket 5 focused combined run: 129 passed, 5 skipped (real-daemon only).
- **Full backend suite: 2334 passed, 6 skipped, one deprecation warning, 208 s.**
  The 6 skips are the 5 real-daemon cases plus the pre-existing live API test.
  Targeted Ruff clean.
- Highest-risk confirmed defects remain open by design and are recorded, not
  implemented: INV-F01/F02/F05 (Ticket 25), INV-F03 (Ticket 39), INV-F04 (Ticket
  26), INV-F07 (Ticket 27), INV-F08 (Ticket 31), INV-F10 (Ticket 07), INV-F11
  (Ticket 06). These require the RPC/worker-dispatch mechanism, the
  `erp_sync_key` migration and provider adapters — none of which may be invented
  under this session's boundaries.

**Ticket 6 (ChatGPT's lane):** reviewed read-only, no source edit.
[docs/database/ticket-06/remaining-gaps-20261204.md](../database/ticket-06/remaining-gaps-20261204.md)
records that delivery, collector, queue-age and billing gauges are verified, while
threshold evaluation, collector topology, a log-sink redaction audit and the
proxy/isolation runbook are outstanding, plus four hosted gates.

**Files added this session (docs only, no source beyond the two narrow fixes):**
`docs/engineering/FINDINGS_REGISTER_20261204.md`,
`docs/database/ticket-25/findings-20261204.md`,
`docs/database/ticket-39/findings-20261204.md`,
`docs/database/ticket-05/scanner-and-quarantine-evidence-20261204.md`,
`docs/database/ticket-05/verify_clamd_daemon.sh`,
`docs/database/ticket-06/remaining-gaps-20261204.md`.

Nothing was committed, pushed, merged, deployed or migrated. Ticket 4 acceptance
was not reopened; its caller-mode, RLS, MFA and authorization behaviour is intact.

## Latest independent verification — bill sync metrics

ChatGPT corrected premature success counting in `backend/app/workers/bill_sync_worker.py`. New `tests/test_ticket6_bill_sync_metrics.py` reproduced two double-counted failure paths; after correction the focused and adjacent provider/observability suite passed 79 tests (one dependency warning), and targeted Ruff passed. Existing reconciliation/adoption behavior is unchanged; hosted provider verification remains outstanding.

## Active tickets

| Ticket | State | Owner activity |
|---|---|---|
| 4 — Tenant isolation/RLS/audit | Staged acceptance PASS (AC1–AC8) per `docs/database/ticket-04/ticket-04-hosted-acceptance-decision-20261204.md`; worktree uncommitted and undeployed | D1–D7 remediation and hosted evidence complete. Do not re-implement. No deployment/commit authorized. |
| 6 — Observability/alerts/runbooks | In progress (local) | Operator gate, loopback alert/receiver failure, shared collector, webhook lag and HTTP logging verified; queue-age and billing/quota lanes pending integration. Hosted monitoring and receiver delivery remain open. |
| 7 — Registration/email OTP | Locally verified; release gates open | `docs/database/ticket-07/closure-evidence-20261203.md`. Remaining: exact-tree CI, approved staging migration (20261203_email_otp_hardening.sql), hosted Auth/SMTP smoke. |
| 8 — Google/session/password recovery | Local exchange and refresh hardened; hosted gates open | Bounded PKCE inputs, no-store responses, sanitized provider failure and credential-vs-outage cookie lifecycle verified. Hosted Google/linking and Auth/session smoke remain open. |
| 10 — Onboarding/workspace | Local accounting choices verified; invitations/release gates open | Verified-only capability endpoint, manual `none`/`not_sure` completion inputs; Sage remains deferred. |
| 5 — Storage/quarantine/restore | Locally complete; hosted restore gate open | Real clamd 1.5.4 verified (clean/infected/unavailable/malformed/timeout), quarantine + tenant scoping across direct/batch/email seams, retention & legal holds re-verified on disposable PG17 (26), combined 129 passed/5 skipped. Hosted object-store backup/restore and a maintained production signature DB remain. See `docs/database/ticket-05/scanner-and-quarantine-evidence-20261204.md`. |

## Active ownership — Hermes continuation

- Ticket 6: Hermes owns collector, billing scheduler binding and associated tests. A separate lane owns analysis queue timestamp and worker log hardening; parent owns shared migration inventory. Preserve Ticket 4 worker/RPC behavior.
- Ticket 5: intake, retention/legal-hold and recovery changes returned for integration. Separate scanner lane owns daemon adapter/config only. Hermes owns evidence/status integration.
- Ticket 7: no edits. Exact-tree CI, approved migration/deployment and signup-hook activation, hosted Auth/SMTP delivery/cleanup remain external. Preserve the private ingress prerequisite.
- Ticket 8: Hermes owns only the Google OAuth exchange and refresh hunks (shared `auth_v2.py`); do not change Ticket 7 OTP routes or frontend callbacks.
- Ticket 10: Hermes owns onboarding schema/router and accounting-choice tests; no edits to the existing atomic workspace RPC or invitation authority.
- Preflight: `/home/developer/InvoiAI`, HEAD `a9caf89`, 353 status entries (412 individually enumerated paths; content inventory captured outside Git). GitHub CLI authenticated; run `46699082124` green for committed HEAD only. GitHub and staging Supabase MCP tools discovered; the staging MCP URL matches the authorized project. No hosted writes. Python 3.13.9, pytest and Ruff available; 40 Hermes skills installed.

## Completed local work unit — Ticket 6 operator gate and alert failure

- `backend/app/routers/ops.py`: reject duplicate/combined, blank, non-ASCII and malformed keys without a 500; keep constant-time comparison for well-formed keys.
- `backend/app/services/observability/alerts.py`: return safe delivery failure metadata; do not log exception URLs or expose receiver responses. `backend/tests/test_ticket6_operations.py` exercises both actual routes and a failing loopback receiver.
- RED: 9 failures (malformed auth and alert failure). GREEN: `pytest -q tests/test_ticket6_operations.py tests/test_observability.py --tb=short` — 31 passed with one existing deprecation warning; targeted Ruff passed. Synthetic local settings only.
- Local operator and alert-delivery failure path verified; hosted receiver/configuration and actual deployment remain separate gates. Next: multi-process collection and request-path logging. Ownership remains as above.

## Completed local work unit — Ticket 6 collector and execution logging

- Shared host-local metrics aggregation: `backend/app/core/{observability,shared_metrics}.py`, `backend/app/routers/ops.py`, `backend/tests/test_ticket6_metrics_collection.py`, and `docs/OPERATOR_RUNBOOKS.md`. Independent subprocesses and the real API share counters, correctly weighted timings and timestamped gauges. A corrupt store leaves customer traffic available but returns no-store 503 to the authenticated scraper.
- Verified webhook timestamp lag and safe request/error events: `backend/app/routers/integration_webhooks.py`, `backend/app/{main,trusted_worker}.py`, `backend/app/core/{logging,error_handler}.py`, `backend/app/middleware/request_logging.py`, `backend/Dockerfile`, `backend/tests/test_ticket6_execution_logging.py`. Logs use route templates, not raw paths; malformed/unverified/future webhook events do not supply timing observations.
- RED reproduced absent aggregation and fake-green scrape, raw paths and unsafe trusted-worker exception propagation. Collector concurrency rerun three times (2/2 each); combined Ticket 6 + inherited error contract: 50 passed, one deprecation warning; targeted Ruff passed. Synthetic local settings only.
- Local collector/webhook/request-logging criteria advanced. Hosted volume, scrape, thresholds, named production responder and receiver delivery remain external. Next: integrate queue/billing lanes and continue independent dependencies; Ticket 5 lanes remain isolated. Do not reapply Ticket 4.

## Completed local work unit — Ticket 8 OAuth exchange and refresh

- `backend/app/routers/auth_v2.py`: only Google exchange and refresh hunks. Bound authorization codes and reject invalid PKCE verifiers before provider calls; don't log provider diagnostics; mark credential responses no-store. Terminal refresh failures now expire both cookies on the actual 401 response, while a provider outage leaves them intact.
- `backend/tests/test_ticket8_google_exchange.py` and `backend/tests/test_ticket8_refresh_cookies.py`: real public/privileged ingress with synthetic loopback token endpoint, verified/unverified identity seam, and refresh rotation/denial/outage cases. RED: four expected failures per module. GREEN: 33 passed with one existing deprecation warning across Google, recovery, membership revocation and auth suites; targeted Ruff passed.
- Ticket 7 OTP and frontend untouched. Actual Google consent/nonce/linking and hosted Auth refresh/revocation were not run. Existing BFF handles cancelled consent without exchange; keep that separate from backend proof. Next: independent onboarding checks, then integration of Ticket 5/6 lanes.

## Completed local work unit — Ticket 10 onboarding accounting choices

- `backend/app/routers/onboarding.py`, `backend/app/schemas/onboarding.py`: verified-only, no-store accounting options API. Lists Xero and QuickBooks from provider contract metadata; no active connection or edition claim, Sage remains deferred, and manual AP is available for both `none` and `not_sure`.
- `backend/tests/test_ticket10_accounting_options.py`, `backend/tests/test_onboarding_schema.py`: RED two missing-route failures; GREEN 26 passed across T10 and current T8 modules, one existing deprecation warning; targeted Ruff passed. Completion passes either manual choice to the existing transaction seam and retains invite/approver preview without sending invitations.
- Existing atomic completion, tenant guards, provider activation and front end unchanged. Actual invites/approver assignment remain subject to the approved membership contract; no hosted verification. Next: integrate and verify Ticket 5/6 lanes.
- Combined parent-owned T6/T8/T10 and adjacent inherited regressions: **100 passed**, one existing deprecation warning; targeted Ruff passed. This includes a real loopback Uvicorn process proving that its runtime logs omit raw paths, query OTPs and Authorization values.

## Completed local work unit — Ticket 6 queue, billing and worker logging

- ChatGPT integrated the analysis queue database-owned timestamp migration and worker observation; disposable PostgreSQL tests verify entry, preservation, clearing and reentry.
- Verified inherited billing scheduler, shared collector and queue instrumentation across AP outbox, OCR, analysis and notifications.
- Added a failing synthetic diagnostic regression and removed raw exception trace logging at the base worker and analysis worker boundaries, preserving retry and failure-state behavior.
- Independent isolated VPS run: 67 passed, one existing deprecation warning; targeted Ruff passed. No hosted migration or deployment. Wider log audit and hosted monitoring/receiver gates remain open.

## Subsequent independent verification

- Ticket 6: sanitized OCR/AP dispatch/bill sync exception logging and notification/bill sync persisted error messages. Added notification failure regression; 44 focused tests passed, targeted Ruff passed. Wider service logging audit remains open.
- Ticket 5: independently ran existing retention/legal-hold migration tests against disposable PostgreSQL: 26 passed. This does not establish populated recovery or malware scanning acceptance.
- No hosted changes, commits or deployment.

## Ticket 5 scanner integration

- Added local Unix socket ClamAV INSTREAM adapter configured by ATTACHMENT_CLAMD_SOCKET; bounded total deadline, chunked bytes only, strict response handling and fail-closed outage behavior. Development signature policy remains enforced.
- 88 focused scanner, intake, email and disposable PostgreSQL retention tests passed; targeted Ruff passed. Socket protocol stub only, actual clamd engine and populated recovery remain unverified. No hosted changes.

## Ticket 5 storage integrity

- Upload verification previously accepted any nonempty readback. Added RED regression and exact-byte comparison; mismatched readback triggers existing best-effort cleanup. Combined 93 focused tests passed.
- Reviewed existing populated PG17 synthetic recovery evidence in docs/database/ticket-05/populated-recovery-20261204.md; not independently rerun. Object bytes, hosted schema parity and real scanner remain separate gates.

## Synthetic storage byte recovery contract

- Added tests/test_ticket5_storage_recovery.py using separate temporary filesystem-backed storage doubles and real StorageService calls. Three synthetic objects across two tenants retain SHA-256 digests and exact keys; quarantined object cannot be signed. Combined 79 tests passed. This is not a hosted object backup/restore or full recovery utility.

## Files from the previous work unit (do not overwrite without checking)

- `backend/app/core/config.py` — added `ops_api_key`.
- `backend/app/routers/ops.py` — operator-key gate, no-store metrics, alert runbook.
- `backend/app/services/observability/alerts.py` — added `ALERT_RUNBOOKS["alert_delivery"]`.
- `docs/OPERATOR_RUNBOOKS.md` — operator-key docs and `#alert-delivery` section.
- `docs/database/ticket-06/closure-evidence-20261204.md` — evidence record.
- `backend/tests/test_ticket6_operations.py` — recovered untracked test; now passing.

## Working-tree warnings

- ~348 modified/untracked paths are Ticket 4 recovery work. Preserve all of them;
  do not clean, reset, or stage wholesale.
- Shared files also modified by inherited work: `backend/app/main.py`,
  `backend/schema.sql`, `backend/app/core/auth.py`, `.github/workflows/backend-ci.yml`.
  Make surgical hunks only.
- Do not commit environment files, dumps, synthetic data, logs, or `.scratch/`
  artifacts. Source database and source `.env` stay read-only.
- Staging project is `woobcttpojvnegwnheds`; source `lyjvctomtlqqqivjjrzc` is
  read-only. No deployment, migration, or hosted run is authorized by this note.

## Audit session 3 — financial version, token lifecycle, attachment lease (2026-12-05)

Deep verification pass, no commit/deploy/migration. Full suite **2579 passed, 6
skipped**; Ruff clean. Three confirmed defects corrected with 17 new tests and eight
killed mutants:

- **INV-F36** approval digest now binds GL coding, tax treatment, quantity, unit
  price and matching allocations; `BillSyncWorker` re-derives it after the payload
  build. **Deployment caveat:** any stored `approved_financial_version` from the old
  digest must be recomputed before bill sync is enabled (migration #7 is unapplied
  here).
- **INV-F37** expired OAuth tokens are refreshed proactively (120 s skew) with a
  compare-and-swap on the rotating refresh token; the hourly sweep uses the same CAS.
- **INV-F38** email attachment claims now carry a lease token: CAS takeover,
  pre-upload ownership check, fenced completion.
- **INV-F39** executed fresh-install probe: 0 of 84 migrations apply to an empty
  database because the base schema is not in the repository. Fresh-install
  compatibility is NOT VERIFIED; a schema-only snapshot is required.

Still open by decision: atomic approval transaction (INV-F32), `/docs` gating
(INV-F34), and the entire hosted acceptance surface. Ticket 6 remains ChatGPT's;
the frontend was not touched.
