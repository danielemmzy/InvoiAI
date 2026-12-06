# Final approval package — index (session 22, 2026-12-06, final gate)

One page that says where each thing an approver needs lives, with the exact hashes. The procedure
itself is `docs/database/ticket-03/staging-readiness-package-20261206.md`; this file is the index, not
a second copy.

**Verdict: NO-GO until independent review and explicit owner approval naming the digest below.**
Nothing has been applied to a hosted database, no ledger row has been written to staging, no backup
taken, no worker drained, nothing deployed, committed or pushed.

## 1. Identity

| Item | Value |
|---|---|
| Package | `invoiai-rc-package-20261206` |
| Files | **35** |
| **Package digest** | `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9` |
| Digest recipe | `<filename> <lowercase sha256>\n` per file, deployment order, LF |
| Recorded staging boundary | `20261204102949` (`ticket4_embedding_caller_read`) |
| Authoritative baseline | `20261205T220147Z` schema-only export, `f7dfda4fb6810453b6bdf621a45a7591405bf593cdacbabcd41594a9fa1a04ab` |
| Source fingerprint (`backend/app`) | `302cc67b3eb885cba4308928ce09b26f32541ca40b1f2eb79105e41d15574769` (534 files) |
| Source fingerprint (`backend/scripts`) | `d02e43ef459974036a8e9f8bf256b86b1f45ece80604bf838758cd5c9d9db1ff` (12 files) |
| Source fingerprint (`backend/tests`) | `b2965136b710d31812b74b876595064473985079a8358e4c8353be9baa8590af` (292 files) |
| Client-visible surface | `f64c90016a5c970f57c20489b059698aba289d3232689fd6fdecb954fdc0c060` — 174 paths / 206 operations / 123 schemas (the preview route is new) |
| Regression | **3415 passed, 10 skipped, 0 failed** (1261.56 s), `ruff check app tests scripts` clean |
| Dependency scan | **`pip-audit`: no known vulnerabilities**; **`npm audit`: 0** (`DEPENDENCY_SCAN_STATUS.md`) |

## 1b. Final-gate verification (session 22)

Four targeted questions from independent review, reproduced before anything was changed
(`backend/tests/test_authoritative_release_gate_fences.py`, 8):

| Question | Result |
|---|---|
| Can a resolved over-receipt authorize a later, larger one? | **was a defect** — a 10-unit resolution authorized a 110-unit excess. Fixed: the decision is stamped with the excess it reviewed (`over_receipt_scope`) and stops covering once the excess outgrows it (INV-F114) |
| Does materially changed receipt or PO evidence invalidate a waiver? | **was a defect** — receipts and order lines were not in the waiver digest. Fixed: the digest now covers PO lines and confirmed received quantities (INV-F115) |
| Are a credit and an instruction release protected by the same lock? | **already correct** — the release blocks on the document row the credit holds (`wait_event_type='Lock'` observed) and then refuses, because the money check re-reads after the lock. No change needed |
| Can a stalled-recovery requeue let an obsolete worker overwrite newer results? | **was a defect** — the presumed-dead worker's capture was still accepted. Fixed: a requeue bumps `capture_version`, so the obsolete run is refused with `superseded_capture` (INV-F116) |

Dependency scan (authorised this session): 124 Python advisories across 17 packages and 20 Node
vulnerabilities before, **0 and 0** after; 17 pins raised, `next` 16.2.7 → 16.5.0
(INV-F117, `DEPENDENCY_SCAN_STATUS.md`). A floor test keeps the installed set from drifting back.

## 2. Artefacts, by role

| Role | File | SHA-256 |
|---|---|---|
| Ordered inventory, ledger identity, per-file original + payload hashes | `docs/database/ticket-03/migration-package-20261206.json` | `3673297d5082ee6bf43cd5b66dfe1059e3697b456926366daf42394a699685f3` |
| Preflight (runs against the predecessor schema) | `docs/database/ticket-03/runbook-preflight-20261206.sql` | `0486249be78a841755481977ab0acc20719986fff5468eb32d3caf008ead4576` |
| Postflight (exact membership + behaviour markers) | `docs/database/ticket-03/runbook-postflight-20261206.sql` | `61c4ea109b54a4a1b7ee171b85172553304790133cc3b6388d7471e2028a702d` |
| Payload builder / verifier | `backend/scripts/migration_package.py` | `1a8713b81d8e8da31ac12d5fe0bfedf06803f091a6b35738ff8a145365ffcf04` |
| Procedure rehearsal | `backend/tests/test_staging_migration_procedure.py` | see `backend/tests` fingerprint |
| Fresh-install check (INV-F39 path) | `backend/tests/support/fresh_install_check.sh` | `66e9b0e1c565be8c457662593195414da871961c0e441a553a758b44ea8bc0e4` |
| Disposable CI cluster for the fresh-install job | `backend/tests/support/ci_disposable_cluster.sh` | `de6fa8edd14dcbb7c12943fee8bbf25c544df3682bfe76bfdf1eab821fd7606d` |
| Release fingerprint printer | `backend/scripts/release_fingerprint.py` | `1bfdfc00c4dd61b6d9394a366fd19bb02a78d457343e2f9870df95f43cbff31e` |
| Release secret scanner | `backend/scripts/release_secret_scan.py` | `d9188b83811bcd5a359a649ace31744a67afc6f0420fdae5213e9400afbd8e5b` |
| CI workflow (6 jobs) | `.github/workflows/backend-ci.yml` | `934159051e537c3940c99d834c584e65eb7bc90393faf2d5fbf9d48fb62cb3ce` |
| Authoritative template builder | `backend/tests/support/authoritative_template.sh` | `51abfb692fe68e46bd75f4e95c9ad02dd3073c3749dcd592d56fea2af0d54e9a` |
| Credit/payment interaction evidence | `backend/tests/test_authoritative_credit_payment_interaction.py` | see `backend/tests` fingerprint |
| Workstream reconciliation | `docs/engineering/WORKSTREAM_STATUS.md` | — |
| Owner decisions | `docs/engineering/OWNER_DECISIONS_20261206.md` | — |
| Release source and CI plan | `docs/engineering/RELEASE_SOURCE_PLAN.md` | — |
| Dependency scan status | `docs/engineering/DEPENDENCY_SCAN_STATUS.md` | — |
| Runtime configuration matrix | `docs/engineering/RUNTIME_CONFIGURATION.md` | — |
| Frontend contract bundle | `/tmp/invoiai-contracts-20261206.tar.gz` (10 files, 57,108 bytes) | `a168d5f1f0e79368970faa9c37362079d6c0d2b2fa37af9c288830cd6661bf49` |
| Financial contract (preview, over-receipt, waivers, net payable, dispatch) | `docs/engineering/contracts/ap-financial-contract.md` | — |

Verify the package before doing anything else:

```bash
cd backend && python scripts/migration_package.py verify \
  --out /tmp/invoiai-package \
  --manifest ../docs/database/ticket-03/migration-package-20261206.json
```

## 3. What a reviewer is asked to check

1. **Digest.** `c362bfcf…` (full: `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`)
   over the 35 files in deployment order. Session 21 added the four files (#32–#35); session 22 changed
   three of them in place — the over-receipt scope (#32), the waiver evidence digest (#33) and the
   requeue version bump (#35) — because all three were found to grant a decision broader than the
   evidence it reviewed. The file *count* is unchanged; the digest is not.
2. **Ledger atomicity.** Every payload is `begin; …ledger insert…; commit;`. Duplicate version or
   duplicate idempotency key aborts the transaction. Rehearsed: `test_staging_migration_procedure.py`.
3. **Transformation record.** Five files open their own transaction; the builder strips exactly those
   statements, keeps their comments, and records original + payload hashes. The payload path produces
   a schema **identical** to the plain-apply path (97 tables / 1722 columns / 299 functions / 420
   constraints / 475 indexes / 62 triggers).
4. **Preflight against the real baseline.** It runs on the predecessor schema, where
   `erp_sync_attempts` and `documents.approved_financial_version` do not exist yet.
5. **Postflight membership.** 31 versions by version *and* name; no range arithmetic.
6. **Recovery.** Per-situation table; the first rule is "read the ledger for that version before
   re-running anything". No automatic rerun after an uncertain commit; no automatic restore.
7. **Deployment order.** chain → API → workers; the per-change compatibility table is §9.1 of the
   runbook.
8. **Acceptance.** Eight authenticated steps in §9.2, including the #31 guard exercised on real data,
   plus the session-21 checks: a preview renewal, an over-receipt refusal, a stale-waiver refusal and
   a net-payable instruction.
9. **Four decisions.** `OWNER_DECISIONS_20261206.md` records each decision and its implementation;
   the one remainder is ERP credit representation, which needs provider work.

## 4. Open items that are *not* blockers for the schema migration

| Item | Where |
|---|---|
| ~~Credited-bill payment amount~~ — **decided and implemented** (#34) | `OWNER_DECISIONS_20261206.md` |
| ~~Over-receipt, waiver scope, nullable `file_url`~~ — **decided and implemented** (#32, #33, route) | `OWNER_DECISIONS_20261206.md` |
| **ERP credit representation — explicitly gated.** Credits are never sent to the ERP, and no path represents a credit as a cash payment. Until the provider work is implemented and accepted in a sandbox, the platform must not settle a credited bill a second time at the provider: locally the payable and release rules prevent it, and the ERP side has no credit document | `WORKSTREAM_STATUS.md`, `ap-financial-contract.md` §6 |
| ~~Dependency vulnerability scan~~ — **executed: 0 Python advisories, 0 Node vulnerabilities** | `DEPENDENCY_SCAN_STATUS.md` |
| Container image scan (`trivy`/`grype`) — not available here, not authorised | `DEPENDENCY_SCAN_STATUS.md` |
| Baseline artefact publication + fresh-install CI job | `RELEASE_SOURCE_PLAN.md` §2–§3 |
| Release-source publication approval | `RELEASE_SOURCE_PLAN.md` §4 |
| Hosted provider acceptance (QuickBooks, Xero, Stripe, SMTP, storage, ClamAV, OCR, hosted performance, hosted worker runtime) | `WORKSTREAM_STATUS.md` §"finite list" |

## 3a. What CI proves for this release (`.github/workflows/backend-ci.yml`, 6 jobs)

| Job | Proves |
|---|---|
| `backend` | clean install from `requirements.txt`, migration manifest parity, Ruff, the full pytest suite |
| `release-integrity` | the source fingerprints are the recorded ones, the migration package rebuilds to `c362bfcf…` with all 35 source and payload hashes, and `pip-audit` finds no known vulnerability |
| `fresh-install` | the sanitised baseline artefact restores, all 35 payloads apply in order, the ledger ends with exactly 35 rows, and the schema is `97` tables / `1722` columns / `299` functions |
| `frontend` | `npm ci`, ESLint, type-check and production build against the audited lockfile |
| `docker-backend` / `docker-frontend` | the images build |

`fresh-install` needs the sanitised baseline artefact. It is **not** in the repository (it is a
schema-only export of a hosted database and is published out-of-band); the job reads
`secrets.INVOIA_BASELINE_DUMP_URL`, verifies its SHA-256, and reports a `::notice::` instead of a
false green when the secret is absent.

## 4a. Release-source publication approval (separate, and first)

Publication and migration execution are two different approvals. Nothing is committed, tagged or
pushed until this sentence exists in writing:

> Approve publishing tag `rc-20261206` from `feat/backend-implementation-cloud`, containing only
> `RELEASE_SOURCE_PLAN.md` §4.1, with `backend/app` fingerprint
> `302cc67b3eb885cba4308928ce09b26f32541ca40b1f2eb79105e41d15574769`,
> `backend/tests` fingerprint `b2965136b710d31812b74b876595064473985079a8358e4c8353be9baa8590af`,
> and migration package digest
> `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`.

The procedure, the exact path list and the fingerprint check are `RELEASE_SOURCE_PLAN.md` §4.2;
`backend/scripts/release_fingerprint.py` prints the three values.

## 5. The approval being requested

> Approve applying package `invoiai-rc-package-20261206` — 35 files, digest
> `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`, manifest
> `3673297d5082ee6bf43cd5b66dfe1059e3697b456926366daf42394a699685f3`, preflight
> `0486249be78a841755481977ab0acc20719986fff5468eb32d3caf008ead4576`, postflight
> `61c4ea109b54a4a1b7ee171b85172553304790133cc3b6388d7471e2028a702d` — to staging
> `woobcttpojvnegwnheds`, using `docs/database/ticket-03/staging-readiness-package-20261206.md` §5–§9,
> in the maintenance window of its §6, by one operator, with the tested recovery point of §6.3
> available.

Production `lyjvctomtlqqqivjjrzc` is not part of this approval and remains forbidden. This approval
does not authorise a backup, a worker drain or a deployment; those are the window's own steps, each
performed by the operator under this approval.
