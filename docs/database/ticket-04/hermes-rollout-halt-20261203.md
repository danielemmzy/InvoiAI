# Ticket 4 — Hermes staging rollout halted at migration 13

Later authorized execution: `approved-remediation-rollout-20261203.md` records
the separately approved remediation, successful hosted SQL behavior checks and
sequential completion of migrations 14–31. Final ledger is 49 rows, latest
`20261203231655 / ticket4_select_invoice`. Do not replay any migration. This
document preserves the earlier genuine failure and halt; the prior proposal-only
and prohibition statements below describe that historical checkpoint, not a
current authorization restriction. Ticket 4 is still OPEN for runtime/AC7 work.

Subsequent investigation/local proposal: see
`remediation-proposal/README.md` for the exact standalone SQL and actual-SQL-shape
RED/GREEN evidence (25 focused + 39 related cases passed locally). The proposal
is NOT applied or approved. Staging and its ledger remain unchanged by that
investigation; migration 14 is still prohibited. The historical failed effect
verification and acceptance statuses below remain in force.

Recorded December 3, 2026. Ticket 4 remains OPEN. This evidence supersedes older
12/31 checkpoints only as to the rollout state described below. Historical
results and the approved package are unchanged.

## Result and authorization boundary

The approved corrected package was applied only through migration 13. Migration
13 committed successfully, but independent effect verification found a real
caller-identity guard failure. The rollout stopped immediately. Migrations 14–31
were not attempted. No rollback, ledger repair, package alteration, production
connection, application deployment, Git commit/push/merge, credential rotation,
or unrelated application change occurred.

The current staging function is unsafe for caller access. Do not enable a
staging application rollout or treat the SQL installation as accepted. A narrowly
reviewed staging remediation requires approval; the next migration must not run
until this failed gate is resolved. No unapproved emergency revoke was executed.

## Verified checkpoint and connection

- Repository `/home/developer/InvoiAI`; branch
  `feat/backend-implementation-cloud`; HEAD `a9caf89`. The inherited dirty tree
  was retained. A pre-change file-hash inventory was saved outside Git.
- The only database credential source was
  `backend/.env.staging.local`, variable `STAGING_DATABASE_URL`. Neither
  `.env.vps` nor source/production credentials were used.
- Exact staging endpoint: `db.woobcttpojvnegwnheds.supabase.co`, database and role
  `postgres`, PostgreSQL 17.12. Connection used hostname-verified TLS with the
  pinned CA and an anonymous tmpfs libpq passfile. No credentials were printed.
- The preflight observed 29 ledger rows, the original 17-row fingerprint
  `5bba0e2ca12ddefcf45786b99ad6ea42`, and the exact ordered names/payload SHA-256s
  for the already-applied migrations 1–12. Migrations 13–31 were absent. There
  were no other active client transactions at the cutover check.
- Reused the current-state recovery point
  `staging-20261203T194531Z-073a743009`: intact ciphertext, archive checked,
  strict compatible restore verified, and bound custodian decryption attestation
  all true. Its 29-row version-only ledger fingerprint
  `87f67666d6e99d708628fe9c824e83ba` matched. No backup was deleted or recreated.

## Approved package and migration result

Directory: `docs/database/ticket-04/corrected-package/`.

Ordered package SHA-256, independently recomputed before execution:

`62a3f13fcdfea5a841498c17eccf198e2f756aced33364b92d74801bf18ff9c5`

All 31 local files matched their recorded hashes and order. The original source
chain and corrected package bytes remain unchanged. The stale candidate-status
text inside the manifest was preserved; execution authority came from the user's
explicit approval for the exact digest.

| Package positions | Observed result |
| --- | --- |
| 1–12 | Previously applied; names, order and stored SQL payload checksums reverified; no replay |
| 13 | `20261202_ticket4_z_caller_permissions.sql`: DDL and a new ledger entry committed atomically; payload verified; effect verification FAILED |
| 14–31 | Not attempted because migration 13 failed the acceptance gate |

Only a new ledger record was appended, atomically with the authorized DDL, using
the native PostgreSQL connection. All 29 pre-existing version/name/statement
fingerprints remained identical. No existing ledger record was updated or
rewritten.

Final ledger readback at `2026-12-03T22:37:30.192746+00:00`:

- Count: **30**, not 48.
- Latest version: `20261203223543`.
- Latest name: `ticket4_z_caller_permissions`.
- Exact stored payload SHA-256:
  `380e04fc349b97023538fd16372c68ae20845f993b997c3fa36fa45cb663718f`.
- SQL execution exit: 0, no server ERROR/FATAL. Policy-replacement NOTICEs were
  emitted; these do not conceal the failed security-effect assertion.
- The failed effect check is not recorded as applied-and-verified.

The machine-readable proof enumerates every one of the 31 files, file and
payload hashes, exact ledger matches for 1–13, and absence for 14–31:
`proofs/hermes-rollout-halt-20261203.json`.

## Failed gate: SQL-language bootstrap function remained unguarded

`claim_onboarding_workspace(uuid)` is a SQL-language SECURITY DEFINER function,
owned by `postgres`, with `search_path=public, pg_temp`. Its deployed body updates
`onboarding_drafts` for the supplied `p_user_id` and returns that user's workspace
ID. It does not check `auth.uid()` or the caller's role.

The corrected migration's bootstrap loop at
`corrected-package/20261202_ticket4_z_caller_permissions.sql:360–383` uses a
BEGIN-matching regexp to inject the caller check. A SQL-language UPDATE body has
no BEGIN token. `regexp_replace` silently leaves it unchanged, and the same loop
then grants EXECUTE to `authenticated`. The guard is present on
`create_workspace_with_audit` and `complete_onboarding_workspace`, but not on
`claim_onboarding_workspace`.

Independent live catalog readback confirmed:

- language SQL, SECURITY DEFINER true;
- authenticated EXECUTE true; anon EXECUTE false;
- absent `auth.uid()` identity check and absent bootstrap guard marker.

This is not a verifier-only discrepancy. A disposable PostgreSQL reproduction
loaded the exact captured staging function definition, restored its predecessor
service-only grant, then applied the exact corrected migration 13. With actual
`SET ROLE authenticated` and actor A claims, calling the function with synthetic
user B succeeded instead of denying. The regression failed with
`FOREIGN_SQL_BOOTSTRAP_ACCEPTED: expected caller identity denial`.

No foreign-user invocation or synthetic fixture write was made on hosted
staging. All reproduction fixtures were confined to the identity-verified,
socket-only disposable cluster and removed by its normal teardown.

The existing caller-permissions suite did not model this deployed shape:
`backend/tests/test_ticket4_caller_permissions_postgres.py:52` creates a
PL/pgSQL dummy with BEGIN, which masks the SQL-language injection failure.
The durable RED proof is `proofs/reproduce_sql_bootstrap_guard.py`; it deliberately
remains separate from the existing suite and is not reported as passing.

## Catalog validation completed at the halted state

39 checked conditions passed; one failed (the bootstrap identity guard).
This is not completion of the full 31-migration validation.

- 91 public tables; all RLS enabled. Storage RLS retained; Storage ownership
  unchanged (`supabase_storage_admin`); both document buckets remain private.
- Five caller Storage policies installed, including the restrictive SELECT
  ceiling. Three safe API projections exist; roster capability redaction checked.
- All four directly defined migration-13 function bodies matched exactly;
  owners, pinned search paths and anonymous/PUBLIC execute exclusions checked.
- No anon table privileges for SELECT/INSERT/UPDATE/DELETE/TRUNCATE. No API
  sequence privileges. Authenticated direct INSERT/UPDATE is limited to
  `onboarding_drafts`; DELETE/TRUNCATE are absent. Membership column SELECT is
  limited to `is_active`, `org_id`, `role`, `user_id`.
- No PUBLIC-executable public SECURITY DEFINER function remained.
- All public indexes were ready/valid; all noninternal triggers enabled.
  Audit-index definitions were unchanged. There are 214 public functions and
  two Ticket-4-named triggers at this partial checkpoint, not the final expected
  inventory after migration 31.
- All 164 public foreign keys were validated and their definitions unchanged.
  Public table owners and all 11 protected finance row counts were unchanged
  (all 11 counts zero). These aggregate checks do not claim row-by-row backup
  freshness for unrelated data.

Before/after aggregate-only catalogs are retained in
`proofs/hermes-preapply-catalog-20261203.json` and
`proofs/hermes-halted-catalog-20261203.json`. No application records or secrets
are included. Full post-migration-31 object/reference/runtime validation is
BLOCKED by the halted rollout.

## Tests and independent acceptance review

- Corrected-package verification passed: 31 files and the authorized digest.
- Local canonical manifest parity passed: 73 files. The generic script's optional
  environment-based remote comparison skipped; native staging readbacks above
  independently verified the actual ledger.
- Ruff (`ruff check backend scripts`) and `git diff --check` passed.
- Disposable SQL bootstrap regression: **1 failed**, expected substantive RED,
  not a setup/collection failure; repeat from the permanent proof also failed.
- First full backend invocation: 29 collection errors because the isolated test
  environment omitted a dummy OpenAI key. This attempt is preserved as failed
  setup, not a product regression or a passing test.
- Corrected full-backend invocation (isolated dummy config and disposable
  PostgreSQL 17.12): **2033 passed, 1 skipped, 0 failed** in 145.16 s. The skip
  is the opt-in hosted API test `test_live_staging_ticket4_api.py`. One existing
  Starlette/httpx deprecation warning. This suite passes because the deployed
  SQL-language shape is not modeled in it; the separate RED proof above is the
  authoritative regression evidence and fails by design until a fix exists.
- Frontend verification (no source changed): `npm test` from `frontend/` exited
  0 with **17 passed, 0 failed, 0 skipped** (Node v22.23.5). Coverage includes
  OAuth state, MFA routing, MFA guard redirects, OTP validation. No dedicated
  Ticket-4 session-revocation, workspace-cache isolation, logout-cache or
  tenant-isolation frontend tests exist.
- **Frontend typecheck/lint BLOCKED, not passed:** `npm run type-check -- --incremental false` and
  `npm run lint` exited 127 because `tsc`/`eslint` are absent from
  `node_modules/.bin` in this environment. Dependencies were deliberately not
  installed (no package change authorized). Report as a genuine tooling blocker.
- Hosted Auth/API/Storage/MFA and isolated hosted worker/queue/sink verification
  were not executed. The authorized database-only connection is not a runtime
  credential or proof of a genuine user MFA session.
- No local result is presented as exact-tree GitHub Actions evidence. No commit,
  push, deployment or CI publication was authorized.

Worktree integrity: a pre-change SHA-256 inventory of every tracked/untracked
non-secret file was compared after the task. Exactly eight intended paths differ
(the rollout evidence document, three durable proof artifacts, the standalone RED
proof, and the three continuation/checklist status documents). No file was
deleted, no migration source or approved-package byte changed, and no unrelated
dirty file was modified.

## Acceptance matrix at the halted checkpoint

| AC | Status | Evidence and remaining action |
| --- | --- | --- |
| 1: AP table RLS | PASS | Fresh catalog: 91/91 tables enabled; Storage RLS retained. This does not certify every policy's behavior. |
| 2: active membership / worker-only privilege | FAIL | Migration 13 exposes an unguarded SQL definer bootstrap RPC. Fix/contain through a reviewed staging remediation, then execute real-session/profile/credential-boundary checks. |
| 3: symmetric API/storage/job isolation | BLOCKED | Existing local coverage is not the required hosted matrix; rollout failed and hosted runtime prerequisites are unavailable under the DB-only scope. |
| 4: record-derived worker tenant | BLOCKED | Local family checks do not establish hosted producer/queue/sink behavior. Execute isolated runtime matrix after database gates. |
| 5: audit query indexes | PASS | Fresh catalog retains required audit index dimensions; all indexes valid/ready. No performance claim. |
| 6: safe denial / non-disclosure | FAIL | The actual-SQL-shape disposable regression accepts a foreign-user bootstrap call instead of denying, exposing the other user's reserved workspace ID. Hosted HTTP/Storage/export equivalence remains untested as well. Fix the demonstrated guard failure, then run the runtime matrix. |
| 7: durable audit of in-scope mutations | FAIL | Independent source review of all 31 package files: migrations provide security/atomic-mutation prerequisites but do not implement approval submission, coding approval, exception resolve/waive, or a complete AP reset/dispatch transaction (`test_ticket4_submission_contract_gate.py:13–38`, `test_ticket4_ac7_deferred_contract_gates.py:56–98`, `routers/ap.py:1397`). The safe 409 refusals remain; no gate was removed and none is claimed closed. Hosted audited-success evidence also pending. |
| 8: same-org references / database integration | BLOCKED | 164 FKs validated and unchanged; local references retain evidence. Only 13/31 exact ledger payloads are installed; remaining 18 migrations and hosted reference/runtime checks cannot be accepted. |

## Exact next step

Obtain approval for a separate, minimal staging remediation of
`claim_onboarding_workspace(uuid)`: contain caller EXECUTE and/or replace the
function with an explicit identity-checked implementation preserving legitimate
worker and own-user behavior. Do not edit the approved corrected package or
rewrite migration 13's ledger record. Add a real SQL-language fixture and make
the foreign-user RED proof pass, including safe own-user/worker behavior, before
reviewed application. Then independently verify the new function/ACL and decide
whether the halted package can safely resume at migration 14 without replaying
1–13. A new approved delta is required; the current package authorization does
not justify silently amending the package or bypassing the failed gate.

After that gate, finish sequential 14–31 readbacks, full reconciliation,
remaining AC7 contracts within authorized scope, hosted integration/MFA/worker
verification, and exact-tree CI through an approved mechanism. Ticket 4 cannot
be closed from this checkpoint.
