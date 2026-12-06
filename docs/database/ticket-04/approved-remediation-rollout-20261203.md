# Ticket 4 — approved remediation and staging rollout completed

Recorded December 3, 2026. **Database rollout COMPLETE; Ticket 4 remains OPEN.**
This is the current staging checkpoint. Earlier failed migration-13 verification
and proposal evidence remain historical and are not rewritten as successes.

## Authorized execution and target

- Target: staging project `woobcttpojvnegwnheds`, native direct PostgreSQL with
  hostname-verified TLS, database/session/current role postgres. Credentials came
  only from `backend/.env.staging.local:STAGING_DATABASE_URL`; no source `.env`,
  `.env.vps`, production, connector substitution or unapproved credentials used.
- User explicitly approved remediation SHA-256
  `36652d982c30d8cda7c57092c880ec2b1aaa5ca181096fa9132a9b8e720ec0ca`
  and continuation of original corrected package SHA-256
  `62a3f13fcdfea5a841498c17eccf198e2f756aced33364b92d74801bf18ff9c5`.
  Both were checked before execution; approved source/package bytes unchanged.
- Fresh pre-apply readback matched the exact 30-row halted ledger and the
  intended predecessor function. No already-completed backup/decryption work was
  repeated. No migrations 1–13 were replayed and no historical ledger row edited.
- Existing native convention: each DDL operation and its NEW ledger entry share
  one transaction, followed by independent readback before the next operation.
  Statement and lock timeouts, full prefix fingerprint, exact target and package
  hashes are checked. No reset or destructive customer-data cleanup occurred.
- The original file's DRAFT comment remains unchanged because changing it would
  change the approved hash; the later explicit user authorization superseded it.

## Remediation applied and behavior verified

`ticket4_claim_onboarding_workspace_guard / 20261203231308` committed at
`2026-12-03T23:13:09.099277+00:00`. Exact approved file/hash is retained in its
single-element ledger statements array. For atomic ledger recording the runner
managed the outer BEGIN/COMMIT and executed every approved inner SQL statement;
no function statement or historical source was edited.

Readback verified:

- OID **30375**, owner postgres, SECURITY DEFINER and exact pre-existing ACL
  `{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}` retained.
- LANGUAGE plpgsql, pinned `search_path=pg_catalog, pg_temp`, exact approved body;
  unchanged VOLATILE, CALLED ON NULL INPUT, PARALLEL UNSAFE and comment metadata.
- All unrelated function metadata, table grants and policies unchanged by this
  remediation; anon/PUBLIC still cannot execute the target.

Hosted native SQL behavior tests then passed before migration 14 was submitted:

- Authenticated foreign existing/missing/completed user calls: same 42501 denial,
  no foreign workspace ID in diagnostics, entire fixture draft rows unchanged.
- Own-user UUID reservation and retry work.
- Actual SET ROLE service_role with role claim and **no subject** works;
  completed/missing/NULL target preserves its previous no-op contract.
- Anonymous execution is denied by grants.
- All fixtures rolled back; independent readback found zero fixture users/drafts.

These are database-role/claim-context tests, NOT genuine Auth JWT or HTTP tests.
No AAL2 token, factor or successful MFA session was fabricated.

## Sequential migrations 14–31

Each exact package checksum, stored payload, object effects, owner/path/security
mode, explicit grants/revokes and ledger entry passed before proceeding. Dynamic
trigger sets were compared against all seven applicable deployed finance-child
relations; late function transformations were checked against expected source.

| # | Migration | Ledger version | Apply/effects/ledger |
| --- | --- | --- | --- |
| 14 | `ticket4_zz_goods_receipt_audit` | `20261203231610` | PASS |
| 15 | `ticket4_zz_payment_event_audit` | `20261203231623` | PASS |
| 16 | `ticket4_zz_purchase_order_audit` | `20261203231625` | PASS |
| 17 | `ticket4_zz_vendor_credit_audit` | `20261203231627` | PASS |
| 18 | `ticket4_zz_vendor_crud_audit` | `20261203231629` | PASS |
| 19 | `ticket4_zzz_document_capture_audit` | `20261203231631` | PASS |
| 20 | `ticket4_zzz_gl_coding_boundary` | `20261203231633` | PASS |
| 21 | `ticket4_zzz_late_caller_guards` | `20261203231635` | PASS |
| 22 | `ticket4_zzz_vendor_verification_boundary` | `20261203231637` | PASS |
| 23 | `ticket4_zzzz_ap_line_coding` | `20261203231639` | PASS |
| 24 | `ticket4_zzzz_ap_reference_conversion` | `20261203231641` | PASS |
| 25 | `ticket4_zzzz_document_actions` | `20261203231643` | PASS |
| 26 | `ticket4_approval_rule_action_guard` | `20261203231645` | PASS |
| 27 | `ticket4_manual_chart_of_accounts` | `20261203231647` | PASS |
| 28 | `ticket4_save_coding_rule` | `20261203231649` | PASS |
| 29 | `ticket4_secure_email_address` | `20261203231651` | PASS |
| 30 | `ticket4_seed_chart` | `20261203231653` | PASS |
| 31 | `ticket4_select_invoice` | `20261203231655` | PASS |

All 18 committed once. No SQL ERROR/FATAL and no migration verification failure.
The 15 expected DROP TRIGGER IF EXISTS notices did not interrupt execution.
Migration 21 uses the established wrapper-normalized payload: file SHA
`51b9312866b3f1a08a5c304ff1c43627abfc261517e46a96cbda3ecdd0b3bb09`, stored
payload SHA `829bebec649022dea3326d698cbe06242d3e7b757c38c17eecb4336dba9bb987`.
The proof enumerates both hashes for every package migration; original SQL files
were not modified.

## Final independent reconciliation and catalog validation

Final readback: `2026-12-03T23:27:41.511348+00:00`.

- **49 ledger rows** = original 17 + all 31 package entries + one separate
  remediation. Original 30 rows identical to the halted checkpoint. Versions are
  distinct/ordered; all 31 names and exact stored payload hashes match the
  approved plan, with the remediation explicitly accounted for, not ignored.
- Latest: `20261203231655 / ticket4_select_invoice`.
- 91 public tables; **0 without RLS**; Storage RLS retained; document/invoice
  buckets private. All 139 public policies and table ACLs match the pre-rollout
  checkpoint (which already included migration 13's caller policies).
- 237 public functions. Every final body reconciled to baseline plus exact
  approved replacements and dynamic guard transformations. Unrelated function
  metadata unchanged. Legacy forwarding-address helper's caller/service EXECUTE
  was revoked exactly as approved in migration 29; no unaudited alternative added.
- No PUBLIC/anon execute on public SECURITY DEFINER functions or newly changed
  application functions. Existing invoker extension routines retain their
  unchanged baseline grants; no claim that every extension function is private.
- Authenticated direct INSERT/UPDATE remains limited to onboarding_drafts;
  no authenticated DELETE/TRUNCATE, no anon public-table privileges and no API
  sequence privileges. No RLS, ownership or unrelated grant weakening.
- All **164 public FKs validated**, definitions/owners unchanged. All **446
  public indexes valid/ready**; only the approved two payment-event indexes were
  added. Audit index definitions are unchanged and cover required dimensions.
- All **52 noninternal triggers enabled**, including **17 Ticket-4 triggers**.
  Parent-lock, archive and human-decision guard definitions/coverage verified.
- All 11 protected finance counts remain zero after the probes. No fixture rows
  remain from any hosted test. No physical Storage bodies were created.

The initial final-audit implementation had two overbroad expectations: it omitted
migration 29's authorized legacy-helper ACL-only delta, and it incorrectly treated
unchanged invoker extension grants as forbidden. Both were diagnosed against the
approved SQL and baseline and corrected in the scratch verifier. No database or
package repair was made, and no product security failure was bypassed. These
verifier diagnostics are preserved in the proof.

## Hosted checks completed / unsupported runtime checks

Additional rollback-only hosted SQL verification passed:

- Symmetric A/B own/foreign/missing document SELECT and filename search.
- Symmetric Storage metadata visibility; same caller context loses document and
  Storage metadata visibility after membership deactivation.
- Active admin has finance:manage, but the canonical fresh-financial caller
  guard rejects AAL1. This is SQL claim-context denial evidence, not a real MFA
  enrollment/verification/session-success claim.
- Existing staging SQL suites `ticket4_new_rpcs_staging.sql`,
  `ticket4_delegation_staging.sql`, and `ticket4_authority_staging.sql`: passed
  same-org membership/profile/group/invitation, delegation, authority and audit
  checks, foreign/missing reference non-disclosure, revocation/retry and actor
  validity. Trusted service-role claim context was set for these worker-side RPC
  checks; no fake MFA was needed. Original test files unchanged.
- Fixtures were rolled back in every suite and cleanup independently checked.
  No hosted audit fault-injection trigger or external provider call was used.

The permitted staging file contains **only STAGING_DATABASE_URL**. Therefore the
remaining genuine Auth/API, export/download, physical Storage/signed-URL and
worker/queue/controlled-sink matrix cannot execute with the supplied configuration.
Missing runtime names include SUPABASE_URL, SUPABASE_ANON_KEY,
SUPABASE_SERVICE_KEY, SECRET_KEY; worker checks additionally need REDIS_URL,
TRUSTED_WORKER_URL and TRUSTED_WORKER_KEY, plus controlled identities and a real
MFA session. No credentials were fabricated, obtained from another file or
printed. The older hosted runner's strict readback also expects the pre-remediation
ledger layout; before future use it must explicitly verify the approved extra
record rather than bypass or relax ledger checks. The native readback here
already verified that exact 49-row layout.

## Local verification

- Full backend suite with isolated dummy runtime configuration and disposable
  PostgreSQL: **2033 passed, 1 skipped**, no failures, 181.33 s. Skip is the opt-in
  hosted API test, not an executed hosted pass. One existing Starlette/httpx
  deprecation warning. The local suite ran while the staged rollout proceeded;
  it uses no staging connection.
- Separate final remediation suite outside backend/tests: **25 passed**, 2.36 s.
- Frontend `npm test`: **17 passed**, 0 failed/skipped. Nonfatal Node module-type
  warnings remain. No frontend implementation was changed.
- Frontend `npm run type-check -- --incremental false` and `npm run lint` both
  exited 127: tsc/eslint are not installed. These checks are BLOCKED, not passed;
  no dependencies or manifests were changed. docs/design/README.md is absent.
- Ruff and `git diff --check`: PASS. Canonical local manifest: 73 files PASS.
  Its optional generic remote comparison skipped; native independent staging
  reconciliation above is the actual live-ledger evidence. The standalone
  remediation stays in its approved path; no canonical historical file/package
  was silently rewritten to make a generic comparison pass.
- No GitHub Actions, deployment or CI-publication claim is made.

## Acceptance matrix — Ticket 4 OPEN

| Criterion | Status | Actual evidence / remaining action |
| --- | --- | --- |
| AC1 | PASS | Fresh hosted catalog: all 91 public tables RLS enabled; Storage RLS retained |
| AC2 | BLOCKED | Remediation role-switch behavior and active-member RLS revocation pass; genuine Auth/session/MFA and runtime credential separation not verified |
| AC3 | BLOCKED | Symmetric hosted SQL document/search/Storage-metadata isolation passes; HTTP export/download, physical Storage objects and hosted jobs matrix unavailable |
| AC4 | BLOCKED | Local worker provenance tests in full backend suite pass; isolated hosted queue/worker/controlled-sink credentials not configured |
| AC5 | PASS | Audit index definitions retained; all 446 public indexes valid/ready; payment actor/status indexes installed |
| AC6 | BLOCKED | Bootstrap foreign/missing/completed denial diagnostics and document RLS non-disclosure pass; genuine HTTP/Storage signed/download denial equivalence outstanding |
| AC7 | FAIL | Submission, coding approval, exception resolve/waive and durable reset/dispatch remain fail-closed; migrations do not deliver missing successful atomic workflows |
| AC8 | PASS | Three hosted rollback-only membership/group/invitation, delegation and authority SQL suites passed with same-org audit/reference and foreign/missing checks; 164 FKs validated; local failure/rollback tests pass |

AC7 application gaps remain concrete after the schema rollout:
`backend/app/routers/ap.py:554` retains CODING_APPROVAL_ROUTING_UNAVAILABLE;
`:1389` retains AP_SUBMISSION_CONTRACT_UNAVAILABLE;
`backend/app/services/ap/exception_service.py:28` retains
AP_EXCEPTION_WORKFLOW_UNAVAILABLE. The package supplies authorization and audited
mutation prerequisites, not the combined submission/readiness/AP-state/replay
transaction, coding-approval routing lifecycle, version-bound exception recheck
or complete durable reset/dispatch contract. Their fail-closed gates were not
removed to manufacture acceptance. No extra SQL/application fix was improvised.

## Exact next step and boundaries

Provision the isolated runtime settings and controlled real-MFA identities through
the approved private staging configuration, make the hosted runner recognize and
verify the separate remediation entry, then execute the prepared genuine HTTP,
Storage and isolated worker matrix. Separately resolve/implement the remaining
AC7 contracts within approved product scope and test their audited successful
paths. Do not equate this completed database rollout with Ticket 4 closure.

Do NOT replay the remediation or package migrations: all 31 plus remediation are
now present. The remediation rejects repeat application by design. No production
access, source env use, backup/decryption repeat, reset, dependency installation,
commit, push, merge, or deployment occurred. Unrelated dirty work was preserved.

Final SHA-256 worktree comparison against the pre-execution snapshot found only
the nine intended documentation/inventory/proof paths changed, with no deleted
files. All application/frontend source, canonical migration bytes, approved
package bytes and exact approved remediation SQL remain unchanged.

Machine-readable full evidence:
`proofs/approved-remediation-rollout-20261203.json`.
Aggregate catalog:
`proofs/completed-rollout-catalog-20261203.json`.
