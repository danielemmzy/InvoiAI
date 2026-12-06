# Ticket 4 — acceptance audit and closure checklist

## Final checkpoint — December 4, 2026: scoped acceptance passed

See [the consolidated AC1–AC8 decision](ticket-04-hosted-acceptance-decision-20261204.md)
for the approved staging AC4/AC7 runs, outage/BFF checks, and independently
verified cleanup. The checkpoints below are historical. The worktree was not
deployed or published, and this result is not a fresh CI certification.

## Historical checkpoint — December 4, 2026: temporary runtime prepared, not launched

See [temporary launch kit and approval scope](temporary-runtime-launch-20261204.md).
The standalone release build, private Redis binaries, non-delivering SMTP sink
and credential-split preflight are prepared. The sink and configuration checks
passed offline, without opening sockets. The real preflight is blocked on the
private staging credential mount; explicit launch approval remains pending.

A targeted check observed zero queued or processing AP requests on the staging
project. That snapshot is not proof of exclusive fixture access. No consumer
may start until the project-wide claim is isolated to the test run. No services,
hosted identities or fixtures were created. AC2/AC3/AC4/AC6/AC7 remain BLOCKED.

## Runtime discovery checkpoint — December 4, 2026: hosted runtime unavailable

See [hosted runtime readiness and launch handoff](hosted-runtime-readiness-20261204.md).
No staging application endpoint, private ingress, or worker/queue/sink was
verified. Supabase Auth and Storage responded on the staging project, but no
genuine test login, MFA success, application object download, or worker delivery
ran. An offline HTTP rehearsal verified FastAPI, private ingress, and Next.js
BFF connectivity only. No hosted fixtures were created and no service was deployed.

AC2/AC3/AC4/AC6/AC7 remain BLOCKED. The next approval is for a private staging-only
VPS launch with separate caller and worker configs, test identities with fresh
TOTP, and an exclusive worker window with isolated Redis and a non-delivering sink;
or provide an existing staging URL and equivalent runtime access. Do not start a
project-wide worker on shared staging or re-run the database rollout for this gate.

## Database checkpoint — December 4, 2026: corrected AC7 migrations applied

See [corrected AC7 staging rollout](ac7-staging-rollout-20261204.md). Coding
approval uses the canonical `documents.ap_processed_by`; submission preserves
the processor and records its own initiator. The staging-schema rehearsal,
71 focused tests, and 2,097 backend tests passed (one hosted skip).

All three exact migrations applied and passed database readback and rollback-only
smoke checks. Ledger: 52 entries, original 49 unchanged, latest
`20261204064928 / ticket4_ac7_20_exception_workflows`. Hosted SQL verified
submission, resolution, durable reset/enqueue, and AAL1 denial for coding and
waiver. Positive fresh MFA and post-commit worker claiming were exercised only
in the disposable rehearsal. No fixture rows survived the staging checks.

Ticket 4 remains OPEN: AC1/AC5/AC8 historical PASS; AC2/AC3/AC4/AC6/AC7 BLOCKED.
AC7 schema compatibility is resolved, but the verified staging config does
not identify an application endpoint or provide genuine MFA caller sessions or
an isolated worker/queue/sink. None of the four hosted application workflows
can be marked PASS. Nothing was deployed, committed, pushed or merged.

## Historical checkpoint — December 4, 2026: AC7 staging preflight stopped

See [AC7 verification and staging preflight](ac7-staging-preflight-20261204.md).
The final backend suite passed 2,097 tests (one hosted skip), the focused rerun
passed 70, and all 22 frontend tests and TypeScript passed. A live-shaped
disposable reproduction then failed both coding approval and submission with
PostgreSQL 42703: `documents.processed_by` does not exist on staging. No AC7
SQL was submitted. The original 49 ledger entries and catalog were verified
unchanged; no migration entry, service deployment, or Git publication occurred.

Ticket 4 remains OPEN: AC1/AC5/AC8 historical PASS for the completed package;
AC2/AC3/AC4/AC6 BLOCKED; AC7 FAIL. Rechecked staged SQL tenant isolation,
revocation and AAL1 denial with zero surviving fixture rows. Real HTTP, Auth/MFA,
physical Storage and worker/queue verification remain unavailable with the
database-only staging configuration. The next gate is a reviewed, live-shaped
rehearsal of the corrected AC7 payload, followed by authorization for those
revised bytes and the hosted runtime matrix. The previous checkpoint is retained
below as historical evidence.

## Current verified checkpoint — approved database rollout complete

See `approved-remediation-rollout-20261203.md` and its full proof. The explicitly
approved remediation committed as `20261203231308`; hosted role-switch behavior
passed before proceeding. Migrations 14–31 then applied sequentially with effects
and exact ledger payload readback. Final ledger: 49 rows, latest
`20261203231655 / ticket4_select_invoice`; original 30 rows unchanged. All 31
package entries plus remediation reconcile; no historical replay or package edit.
Ticket 4 remains OPEN: AC1/AC5/AC8 PASS, AC2/AC3/AC4/AC6 BLOCKED, AC7 FAIL.
Hosted SQL RLS/Storage metadata, AAL1 guard denial, membership/group/invitation,
delegation, authority and same-org audit/reference suites pass with cleanup.
Full backend 2033 passed/1 live skip; focused remediation 25 passed; frontend
17 passed, typecheck/lint blocked by missing tools. Genuine HTTP/Auth/MFA,
physical Storage and hosted worker/queue/sink configuration remains unavailable;
AC7 successful atomic contracts are still missing. No deployment/commit/push.
Everything below is historical where superseded by this checkpoint.

## Latest verified checkpoint — rollout halted at migration 13

Local remediation proposal only: `remediation-proposal/README.md` now contains
an independently executable draft and exact-SQL-shape local RED/GREEN evidence
(25 focused and 39 related passing cases). Nothing has been applied to staging;
this local proof does not change the acceptance statuses or authorize resuming
migration 14. Explicit owner approval of the separate remediation is required.

See [Hermes rollout halt](hermes-rollout-halt-20261203.md) and its proof inventory.
On December 3, 2026 at 22:35:43 UTC, the exact approved corrected package's
migration 13 committed. Its ledger payload matched, but effect verification
FAILED: the SQL-language SECURITY DEFINER `claim_onboarding_workspace(uuid)`
received authenticated EXECUTE without the intended caller identity guard.
A disposable actual-SQL-shape reproduction fails with
`FOREIGN_SQL_BOOTSTRAP_ACCEPTED`. The rollout stopped; 14–31 were not attempted.
The final independently read ledger has 30 rows, latest
`20261203223543 / ticket4_z_caller_permissions`; all original 29 rows are intact.
The package and canonical migrations are unchanged. No deployment or ledger
repair occurred. Ticket 4 remains OPEN: AC1/AC5 PASS; AC2/AC6/AC7 FAIL;
AC3/AC4/AC8 BLOCKED. Resolve the failed staging security gate through an
approved minimal remediation before resuming at migration 14. Older counts and
approval limitations below are historical where superseded by this checkpoint.

Initial audit: 2026-12-01. Execution update: 2026-12-02. HEAD: `a9caf89`. Ticket 4 remains OPEN.

Current takeover status, commands and evidence: [takeover verification](takeover-verification-20261203.md).
The December 3 closure sprint below is the inherited checkpoint, not a claim
that the runtime matrix or database rollout has since been authorized or run.

## Current execution checkpoint — closure sprint 2026-12-03

Full evidence: `closure-sprint-20261203.md`. Authoritative decision list for the
remaining AP contracts: `decision-contracts-20261203.md`.

- Staging identity re-verified read-only: exact endpoint, `verify-full` TLS
  against the pinned Supabase Root 2021 CA, PostgreSQL 17.12, 17-row ledger,
  fingerprint match. No write.
- The pending set was re-verified independently by
  `scripts/ticket4_migration_audit.py`: 31 files, order + per-file SHA-256 +
  ordered digest recomputed, **0 blocking** destructive/lock/ACL findings.
  A runtime defect was found and fixed: `ticket4_update_document_capture`
  still hard-referenced the repo-only allocation table, so the RPC would have
  raised `42P01` on first call. New digest
  `b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522`.
  Rehearsal re-run after the fix: **31/31 applied in order, no prerequisite**.
- AC2 defect found and fixed: a headerless request (`no X-Org-Id`) rebuilt a full
  organization context for a **deactivated** membership. Inactive and absent
  memberships now deny identically.
- Local coverage added: AC2 revocation (6), AC4 eight-family worker provenance
  (16), AC6 storage/export/AP-run denial pairs (4 new), AC7 deferred-contract
  gates (4), migration audit (7), hosted-matrix guards (7).
- Full backend suite with disposable PostgreSQL: **1980 passed, 1 opt-in live
  skip**. Ruff and `git diff --check` clean. AC8 package: 73 migrations ordered,
  40 Ticket 4-tagged, 0 errors.
- Hosted verification is **prepared only**: `scripts/ticket4_hosted_matrix.py`
  defaults to plan mode and refuses any non-staging target; it has never been
  executed.

AC status: **AC1 PASS (historical), AC2 partial (local revocation complete,
hosted session matrix pending), AC3 partial (local symmetric matrix + denial
pairs, hosted pending), AC4 partial (eight local families, hosted queue/sink
pending), AC5 PASS (metadata re-verified on staging, no performance claim),
AC6 partial (HTTP/storage denial pairs local, hosted pending), AC7 partial (all
deferred contracts fail closed and are documented as decisions), AC8 partial
(delta verified, unapplied)**. Ticket 4 remains OPEN.

### Historical checkpoint (superseded counts)

Recovery rehearsal completed 2026-12-03: `isolated-recovery-rehearsal-20261203.md`.
Canary receipt re-verified; encrypted staging backup written and hash-verified;
restored into an isolated PostgreSQL 17.12 target with `pgvector 0.8.2` (91/91
tables, 193/193 functions, function bodies byte-identical, ledger 17/17); all
**31 pending migrations applied in exact order with no prerequisite** after
fixing two real defects (`btrim(prosrc)` left a trailing CR/LF in a rebuilt SQL
body; three migrations hard-referenced the repo-only
`document_match_allocations` table, which exists in neither the repo Ticket 21/22
design nor the deployed design). Post-delta: 91 tables, 237 functions, 17
`ticket4%` triggers, ledger unchanged. Full backend suite with live PostgreSQL:
**1930 passed / 1 opt-in live skip**. The earlier schema-drift blocker is gone:
`staging-rollout-remediation-20261203.md` is the verified ordered plan and the
remaining gate is owner approval to apply. No staging write or deployment.

Authoritative current review: `continuous-closure-evidence-20261203.md` and
`closure-plan-20261203.md` (continuous execution, 2026-12-03). Historical E1–E12
details below remain evidence only where unchanged; stale source-gap/count
statements are superseded by this review and the current mutation matrix.

Completed additional local batches: caller-bound atomic starter-chart seed,
additive AP selection and current-admin/MFA forwarding-address create/rotation
with redacted required audit. Fixed the AC8 package's December-1/2-only filter
and filesystem order; all newer tagged files are included, with no text-scan
atomicity/deployed-delta claim. No approval/reset/provider scope was invented.

Verification: **98 new boundary passes; 114 focused passes; 1837 passed /
one opt-in live skip** in the full backend suite. Earlier overlapping related
regression: 330 passed. Ruff, whitespace and the **69-entry** local manifest
pass. Hashed review package: **37 tagged files**, deployment NOT PERFORMED.
Staging preflight: exit 2, dedicated private configuration absent. No hosted
access, deployment, commit/push, CI-success claim or new canonical PASS.

Approval submission also now has an explicit nonretryable 409 contract gate
before any persistence/dispatch context. Three new HTTP cases and a 19-pass
overlapping gate/adapter regression verify it; the final integrated suite above
includes the gate. This prevents a partially started workflow, not delivery of
the unresolved approval submission contract.

Latest local continuation: `human-decision-guard-20261203.md` (2026-12-03).
Automatic financial approval/rejection is now refused in Python rule
validation, routing, the AP bridge, payment approval, the approval engine, the
approval worker, and the SQL workflow/auto-decision/rule RPCs. Only a
nonterminal `block` review hold may be applied automatically. The human
decision route retains permission and tenant checks and now requires a fresh
MFA step-up for every financial-approver permission, not only owner/admin.
A forward-only trigger blocks direct `service_role` table writes from storing
prohibited rule actions.

Final local evidence with disposable PostgreSQL: **1875 passed / 1 skipped**
(full suite), **56 SQL guard passes** across approval transactions, rule RPCs
and the direct-table trigger, and **42 focused human/MFA/block-path passes**.
The one skip is the opt-in live staging test. Without `INVOIA_TEST_PG_BIN`,
1,119 tests skip solely for missing PostgreSQL binaries plus the live test, so
those are not counted as passes. Ruff, manifest (**70 entries**) and whitespace
are clean. Hosted migration history was inspected read-only: the modified
2026-12-02 RPCs and the new guard are absent on the available staging and
production targets. No hosted write, deployment, commit/push, or CI claim.
Ticket 4 remains OPEN; see `sql-mfa-ac7-continuation-20261203.md`.

Latest continuation (2026-12-03, AC8 delta + legacy grants):
`ac8-deployment-delta-20261203.md`, `legacy-function-grant-hardening-20261203.md`
and `staging-runtime-matrix-20261203.md`. The exact staging ledger is **14**
rows against a **71-entry** repository manifest; **34 files** are unapplied
(`20261130_atomic_member_removal_audit.sql` plus all 33 `20261202`/`20261203`
files). A catalog query for the 46 functions those files create returned only
three pre-existing names on staging; **43 are absent** and no `ticket4%`
trigger exists. A second read-only query found exactly **six** public
SECURITY DEFINER functions executable by `anon`/`authenticated`
(`get_org_context`, `handle_new_user`, both `claim_notification_deliveries`
overloads, `recover_stale_notification_deliveries`,
`is_active_org_member`, `is_org_admin`). The new additive
`20261203_ticket4_legacy_function_grants.sql` pins their `search_path` and
removes the anonymous/API execute grants (membership helpers keep
`authenticated` for RLS), with 8 disposable-PostgreSQL cases. Final local
evidence: **1883 passed / 1 opt-in live skip** (full suite), **1499 focused
Ticket 4/audit/MFA passes**, Ruff and `git diff --check` clean, and the
**71-entry** manifest ordered with **39 tagged** files and zero package errors.
No hosted write, migration apply, deployment, runtime call, commit/push or CI
claim. AC8 remains PARTIAL with the delta now measured rather than estimated.



| AC | Current acceptance state | Remaining closure condition |
|---|---|---|
| AC1 | Historical PASS retained | No new public table added; inspect actual target delta when authorized |
| AC2 | PARTIAL (local complete) | Headerless revoked-membership hole fixed and tested; profile revocation and legacy SECURITY DEFINER hardening pass locally. Remaining: hosted session/profile revocation with real JWTs |
| AC3 | PARTIAL/BLOCKED | Local symmetric two-tenant row/storage matrix complete both directions (8 families + storage), and staging catalog shows 66/66 org_id tables with RLS enabled (36 org-scoped, 3 user-scoped, 27 deny-all). Remaining: hosted API/storage/export/download/jobs matrix |
| AC4 | PARTIAL (local complete) | Eight-family provenance matrix now passes locally with fake sinks; hosted isolated queue/sink run still required |
| AC5 | Historical PASS retained | No fresh index parity/performance assertion invented |
| AC6 | PARTIAL (local complete) | Foreign/missing pairs now cover documents, intelligence (incl. signed path), workflow, csv/xlsx export, AP status/run, exceptions, codings, vendors; hosted runtime pairs still required |
| AC7 | PARTIAL, contracts gated | All deferred flows deny identically before lookup/state/dispatch and are locked by tests; bill-sync adopts an ambiguous provider result. Submission/waiver/dispatch/provider decisions are listed in `decision-contracts-20261203.md` |
| AC8 | PARTIAL/BLOCKED | Delta now measured and rehearsal-proven (**31 of 73 files unapplied**, applied 31/31 in order on the isolated restore with no prerequisite; 43/46 delta functions absent on staging); owner-approved deployment, readback, runtime/reference checks and cleanup remain |

The unresolved AP prepare/run/exception/submit and downstream effects are
genuine engineering/contract gates, not relabeled as missing credentials.
Disabled/direct-denied workflows are not delivered product paths. Current CI
must test the exact worktree through an authorized mechanism; historical CI
cannot certify it. Ticket 4 remains OPEN with no blanket local-completion claim.

### Prior local checkpoints (preserved)

Latest local continuation: `coding-rule-creation-20261203.md` (2026-12-03).
Save-as-coding-rule creation now uses an authenticated-only caller/permission/
fresh-MFA guarded atomic rule+audit RPC, with locked same-org GL/vendor
references, explicit dimension restrictions, fail-closed persistence/audit
suppression and validated response identity. Existing invoice/approval state and
the completed manual COA boundary are unchanged. Independent-session tests prove
reference changes and MFA expiry during lock waits cannot bypass the guards.
Final evidence: **152 targeted/regression passes; 1734 passed / one live skip**
in the full suite, including **61 new cases**; Ruff, whitespace and the
**66-entry** local migration manifest pass. Eight legacy direct-write tests were
retargeted to RPC success/denial contracts, not used as database security proof.
No hosted access, deployment or CI claim. The additive RPC is undeployed.

Canonical acceptance is unchanged: **AC1/AC5 historically evidenced; six other
criteria partial/blocked; Ticket 4 OPEN**. Non-null rule dimensions remain
unsupported pending verified tenant/type relationships. Seed/provider sync,
billing and other reachable mutation boundaries remain separate work; exception
resolve/waive needs a complete state/dispatch contract. All required hosted
compatibility/readback and actual API/storage/MFA/worker/runtime gates remain.

Previous local continuation: `manual-chart-of-accounts-20261203.md` (2026-12-03).
Manual chart-of-accounts create/update/deactivate now use a caller-bound,
permission/fresh-MFA guarded atomic account+audit RPC. Historical coding rows
are preserved; silent trigger suppression and malformed/foreign RPC responses
cannot report success. Independent-session duplicate-code and snapshot-chain
races plus MFA expiry during a lock wait are verified. Final local evidence:
**165 targeted/regression passes; 1673 passed / one live skip** in the full
backend suite, including **79 new passing cases**; Ruff, whitespace and the
**65-entry** local migration manifest pass. No hosted access, deployment or CI
claim. New RPC undeployed; seed/sync and other routes are outside this slice.

Canonical acceptance remains **2 of 8 historically evidenced (AC1, AC5)**;
AC2/AC3/AC4/AC6/AC7/AC8 remain partial/blocked. No fresh hosted revalidation is
claimed. Earlier statements that vendor CRUD/preferred, purchase orders and
goods receipts are wholly unmigrated contradict the current audited adapters;
they are superseded, not instructions to reimplement those boundaries. Deferred
W-9/banking, unsupported approval/reset and dispatch contracts and all required
hosted API/storage/MFA/worker gates remain open. Ticket 4 stays OPEN.

Previous local continuation (historical counts and gaps where superseded):
`ap-line-coding-continuation-20261202.md`. Verified **1594 passed**, one opt-in
live skip, 64 manifest entries; Ruff and whitespace clean. AP line coding, AP
reference conversion and document intake/review now persist only through
caller-bound audited RPCs, and coding approval fails closed before any
persistence. Repaired in that continuation: a missing `AppError` import that made
the fail-closed boundary return 500, and manifest drift for three migration
files. Nine legacy tests asserting the removed direct-write contract were
retargeted to the RPC seam. Canonical acceptance is unchanged: **2 of 8** fully
evidenced (AC1, AC5); AC7 remains PARTIAL/FAIL for the remaining direct-write
vendor/purchase-order/receipt/billing routes. No hosted access, deployment or CI
claim; Ticket 4 is OPEN.

Previous local continuation:
`ac7-security-continuation-20261202.md` supersedes the older local counts and
the specific capture/vendor-control/late-RPC gaps below. Verified 1439 passed,
one opt-in live skip, 321 new cases, 468 related regressions plus an overlapping
243-case GL regression; Ruff/whitespace pass; 61 manifest entries. Capture has a caller-bound atomic header/lines/audit
RPC with protected-state/child-lock guards. Nine late RPCs recheck canonical
permission/fresh MFA; receipt references are tenant-checked. Deferred vendor
W-9/banking and ordinary verification/hold bypass fields are explicitly denied,
not delivered as new workflows. Existing payment-event indexes were executed
and replay-tested locally. GL override now audits initial/non-revoking changes
and checks account tenancy/postability and line-parent ownership. No hosted access/deployment or CI acceptance was
performed. Full canonical acceptance remains 2 of 8 historically evidenced,
6 partial/blocked; Ticket 4 is OPEN. See the linked evidence for unsupported
contracts and staging-only gates. Older checkpoint details below are preserved
as historical evidence, not current local implementation claims.

See `execution-evidence-20261202-final.md` (E10 and continuation E11) for the
implementation, actual runs, PostgreSQL rollback/concurrency/cleanup, the AC8
review package and a fresh read-only staging catalog. The current run is
1022-passed/one-live-skip with a 53-migration manifest and 21-file AC8 package
(E12); the earlier 1003-passed/52-migration/20-file counts are historical. E7–E9
remain historical evidence for unchanged boundaries; E11 records the final
AC2/AC3/AC4/AC6 local continuation and AC7 payment/vendor slice.

- AC1 and AC5 remain PASS: freshly observed 91/91 public tables with RLS and required audit-index coverage.
- AC2 remains PARTIAL/NOT PASS. A caller-isolated proxy, client, executor, middleware and SQL actor guard are implemented/tested; production HTTP caller-role activation is ON in `main.py`. Caller mode now denies direct table writes at the application layer (except caller-owned onboarding drafts), maps database denials to a non-retryable 403, and is proven in real PostgreSQL that caller-role direct writes/service RPCs are revoked and cross-tenant rows are isolated. Vendor-credit create/apply/cancel now use caller-executable audited RPCs. Not every ordinary mutation route is migrated; unmigrated finance routes fail closed rather than silently using service privilege.
- AC7 now includes locally verified payment-instruction creation (instruction + first event + audit atomically), vendor deactivate/block/unblock audit, vendor-credit create/apply/cancel (credit + applications/events + audit with credit/bill row locks), plus the earlier creator-owner grant, transactional expiry, scheduled observer, SOD-denial, envelope, approval, GL, rule, settings and workspace slices. Remaining direct-write routes are inventoried in `ac7-mutation-inventory.md`. New definitions are undeployed.
- AC3/AC4/AC6 remain BLOCKED/PARTIAL. Local proofs were added: a real-PostgreSQL two-tenant row-family matrix, an HTTP foreign/missing equal-denial matrix, and scheduled-payment record-derived tenant scope. The dedicated staging runtime file is still absent; full symmetric hosted API/storage/MFA/worker/queue coverage is not executed.
- AC8 remains PARTIAL/BLOCKED for undeployed deltas. The local review package now contains 20 Ticket 4 migrations with hashes and no destructive markers. Earlier hosted passes remain valid for unchanged definitions. No staging deployment approval was bypassed; hosted actions this continuation were catalog SELECTs only.
- Complete backend suite: 1003 passed, one opt-in live skip, one upstream warning, zero exclusions/deselections. Ruff, whitespace and 52-migration manifest passed. Local teardown independently found zero disposable test clusters/postmasters. No CI-success claim.
- One subagent was used. No commits/pushes/merges/deployments; production untouched; inherited work preserved. Ticket 4 is OPEN and Ticket 5 was not started.

The detailed original review below is retained as a historical baseline where explicitly superseded by this checkpoint/E7/E8; do not repeat already completed deployment or tests based on those historical blocker descriptions.

## Scope, counting and evidence rules

The initial audit followed a documentation-only correction. Subsequent implementation and staging execution are recorded separately in E7. Prior uncommitted approval-group, membership and invitation work is preserved.

The numbered local issue directory `.scratch/invoiai-backend-api/issues/` is absent. The durable authoritative Ticket 4 definition is `docs/AP_MVP_TICKET_PROPOSAL.md:133–146`: eight acceptance bullets. The two Ticket 4 additions in `REVIEW_DRAFT.md:389–392` repeat the last two bullets, not two extra criteria. Supporting organization-access rules and continuation gates are mapped under those eight criteria rather than double-counted. Ticket 3 is a dependency, not a ninth Ticket 4 criterion. This audit does not start Ticket 11, an approval/product ticket, or deferred provider work.

PASS means the criterion as written has supporting evidence. FAIL means inspected implementation or documented architecture does not satisfy the requirement; it does not mean a new failing runtime test was executed. BLOCKED means partial implementation/evidence exists but an identified verification or deployment prerequisite prevents closure. Historical passes are not relabeled as fresh execution. An aggregate green local suite is not staging, live-worker, CI, or deployment evidence.

### Totals

- Acceptance criteria: 8.
- Passed: 2 — AC1 and AC5. Earlier deployed AC8 boundaries retain their PASS evidence.
- Outstanding: 6 — AC2, AC3, AC4, AC6, AC7 and the new AC8 delta.
- Outstanding breakdown: 3 FAIL/PARTIAL — AC2, AC7 and AC8; 3 BLOCKED/PARTIAL — AC3, AC4 and AC6.
- Actual execution results and remaining limitations are in E7/E8; the initial documentation-only audit produced no execution results.

## Source and evidence inventory

R1. `docs/AP_MVP_TICKET_PROPOSAL.md:133–146`: complete Ticket 4 definition, dependency and eight acceptance criteria.

R2. `docs/engineering/tickets/REVIEW_DRAFT.md:389–398`: Ticket 4 audit/reference requirements and their relationship to Ticket 11; no separate Ticket 4 completion is inferred from adjacent ticket requirements.

R3. `docs/engineering/IMPLEMENTATION_CONTINUATION.md:12,59–63`: Ticket 4 remains in progress; local undeployed RPCs, outstanding role/policy audit paths and live workers.

R4. `docs/engineering/AGENT_CONTINUATION_GUIDE.md:3–10,17–30,43–58`: scope, staging identity, isolated configuration, synthetic-only fixtures, cleanup and evidence discipline. Its standing permission to test staging does not override the current documentation-only restriction.

R5. `docs/engineering/specs/11-organization-access.md:17–21,25–40,66–81`: current effective membership/authority, history preservation, same-org checks and audit envelope. Its route-table descriptions of swallowed delegation audits and float member-limit writes are historical and superseded by E2–E5 for those implemented slices. Its remaining desired behavior is not automatically implemented.

E1. `docs/database/ticket-04/staging-verification.md:3–22`: historical schema/RLS/FK/storage verification; 2026-11-30 live API test; member-removal RPC audit; worker checks explicitly unit-level. The earlier credential blocker does not invalidate the historical live pass, and the historical pass does not establish credentials are currently available.

E2. `docs/database/ticket-04/delegation-audit-verification.md:46–101,112–136`: 10 disposable PostgreSQL cases; hosted create/revoke, same-org/current-actor/retry assertions and zero-fixture cleanup; historical CI; no live-worker proof.

E3. `docs/database/ticket-04/authority-audit-verification.md:46–94,96–116`: 14 disposable PostgreSQL cases; hosted authority create/update, before/after, identity override, current actor and safe foreign-ID checks with zero-fixture cleanup; not complete legacy or live-worker coverage by itself.

E4. `docs/database/ticket-04/membership-invitation-audit-verification.md:9–34,52–72`: local transactional membership/access-profile/limit/invitation implementation, 41 membership and 59 invitation PostgreSQL cases, rollback and concurrency; historical group failure subsequently resolved; local-only/uncommitted status.

E5. `docs/database/ticket-04/group-audit-verification.md:13–26,28–85`: group create/delete/member add/remove complete locally, including cascade rollback and contention; 95 group cases; complete backend run 674 passed, one opt-in live test skipped, no exclusions; Ruff/35-migration manifest passed. No staged deployment or live-worker claim. Preserve this completed work, not reimplement it.

E6. Existing pre-correction, read-only staging catalog observation from this conversation, not newly executed for this audit: the connector identified `woobcttpojvnegwnheds`, PostgreSQL 17.12; 91/91 public tables had RLS enabled. The three new `mutate_*_with_audit` RPCs were absent. Four previously deployed removal/delegation/authority RPCs were present with SECURITY DEFINER, pinned search paths and service-role ACLs. The observed legacy `org_role` labels were owner/admin/member/viewer/approver, not ap_member/ap_manager. The audit index definitions listed below were returned. This observation is supplemental metadata evidence only, not behavioral staging verification or a deployment approval. No customer rows were read. No SQL was executed after the documentation-only correction.

E7. `docs/database/ticket-04/staging-execution-progress.md`: authorized 2026-12-01/02 implementation and actual hosted SQL execution. Seven migration readbacks, exact RPC bodies/ACLs, role-label compatibility, seven validated tenant FKs, independent synthetic cleanup and 713 passed/one live skip. Supersedes historical role-creation/settings gaps, missing RPC deployment and enum-compatibility blockers below; does not supersede live API/worker gaps or the service-role architecture conflict.

E8. `docs/database/ticket-04/ap-rule-audit-verification.md`: local AP-rule transactional audit and tenant-reference implementation; 56 real SQL, 23 HTTP seam and three repository cases; full 795-passed/one-live-skip run, separate caller-bound proof, current reachability/envelope inventory and minimum live fixture/runtime plan. Current read-only staging catalog reconfirms 91/91 RLS, audit indexes and compatible rule fields/enums/CHECKs; new rule RPC is absent. No hosted writes, deployment, production access or CI claim. Supersedes only the AP-rule/source-reachability gaps actually resolved; bootstrap/event/envelope obligations remain.

E9. `execution-evidence-20261202.md`: current caller-context foundation, event/envelope/bootstrap/SOD changes, exact test and cleanup evidence, remaining internal engineering and external staging gates. Supersedes only resolved portions of E8; does not certify AC2/AC7 completion or a full live matrix.

E10. `execution-evidence-20261202-final.md`: concurrent-run evidence. Records the caller write-denial guard, 403 mapping, real-PostgreSQL two-tenant row-family matrix, HTTP foreign/missing equal-denial matrix, scheduled-payment record-derived tenant scope, AC7 payment-instruction/vendor-lifecycle atomic audit slice, the then-current 1003-passed/one-live-skip suite, 52-migration manifest and 20-file AC8 package. That run's counts are superseded by E12; its conclusions remain. Does not close AC2/AC3/AC4/AC6/AC7/AC8.

E11. `ac7-mutation-inventory.md` and `proofs/ac8-package-20261202.json`: reachable AC7 mutation inventory with residual direct-write routes, and the deterministic hashed AC8 review package (deployment explicitly not performed).

E12. Continuation vendor-credit slice: `backend/migrations/20261202_ticket4_zz_vendor_credit_audit.sql` adds caller-executable `create_vendor_credit_with_audit`, `apply_vendor_credit_with_audit` and `cancel_vendor_credit_with_audit` (identity + `vendors:manage` + active membership, credit/bill row locks, transactional audit). `test_ticket4_ac7_vendor_credit.py` proves success, identity mismatch, foreign/missing, inactive actor, audit rollback, applied-cancellation denial and ACL. Actual run: 1022 passed/one-live-skip; manifest 53; AC8 package 21 Ticket 4 files; no deployment. AC2/AC7 remain PARTIAL because other direct-write routes and hosted verification remain open.

## Criterion-by-criterion acceptance audit

### AC1 — RLS enabled on tenant-owned AP tables

1. Requirement/expected behavior: every tenant-owned table used by the AP workflow has RLS enabled, including child relationships where relevant. [R1:139]
2. Implementation: RLS migration enables direct-org tables and authorizes goods-receipt child lines through their parent; recursion-fix migration adds caller-bound membership predicates. The migration guards absent tables, so merely possessing its file is not proof every table was covered. [backend/migrations/20261012_tenant_isolation_rls_and_audit_indexes.sql:19–144; backend/migrations/20261129_org_member_rls_recursion.sql]
3. Evidence: E1 records RLS on all 91 public tables and real authenticated RLS checks; E6 independently records 91/91 enabled. No local rerun is necessary to repeat that evidence.
4. Live staging required: already satisfied for the documented catalog state. A read-only delta check is needed only if schema/table inventory changes; behavior of policies belongs to AC2/AC3.
5. Exact procedure if a delta requires it: enumerate all tenant-owned public tables and applicable child tables from the deployed AP schema; read `pg_class.relrowsecurity`; compare missing/disabled tables against the prior inventory. Do not equate enabled RLS with a safe policy. Save the table inventory and exceptions, if any.
6. Status: PASS — enabled-state evidence exists. No current claim about every policy's semantics or future schema drift is folded into this pass.

### AC2 — Policies require active membership; service-role access limited to workers

1. Requirement/expected behavior: inactive or removed membership denies access; ordinary request paths do not obtain the worker-only RLS bypass specified by the acceptance text. [R1:140]
2. Implementation: active-membership predicates and request-context membership checks exist. However, the literal service-role restriction is not met: `get_supabase()` explicitly supplies a service-role client to backend services, webhooks and organization context, not only workers. Repositories and organization-access HTTP handlers use that client. [backend/app/core/supabase.py:9–19,72–96; backend/app/repositories/base.py:46–48; backend/app/routers/organization_access.py:57–69,176–199] E1:9 explicitly documents this backend-service-role architecture. This conflict must be resolved, not silently reinterpreted as a pass.
3. Evidence: E1 records the recursion fix and real authenticated RLS test; `test_workspace_membership_session_scope.py:35–107` locally verifies removal denies the removed workspace while retaining another workspace. `_get_member` rejects inactive membership. The former general-request inactive-profile gap is fixed in E7: request permission loading now filters organization_roles.is_active=True, with explicit/wildcard grant and revocation tests. New mutation RPCs also recheck active profiles. Actual live session/profile revocation still needs the AC3/AC6 runtime checks. [backend/app/services/organization_service.py:753–792; backend/tests/test_ticket4_active_profile_permissions.py]
4. Live staging required: yes, after the architectural requirement is resolved, for active/inactive/removed users, profile revocation, actual JWT roles and direct authenticated/anon access. Local DI tests cannot establish the deployed credential boundary.
5. Exact procedure: implement the requested literal worker-only boundary using a caller-scoped request persistence path with narrowly reviewed RLS/grants/RPCs; do not silently amend the criterion or blanket-grant finance-table access. Then test with two synthetic identities; revoke membership/profile while retaining their sessions; verify subsequent reads and privileged actions fail, other-workspace access remains, direct anon/authenticated privileged RPC execution is denied, and ordinary request clients use the approved privilege level. Test API checks without temporarily weakening production-like grants; isolate policy-only temporary grants within a rolled-back transaction.
6. Status: FAIL/PARTIAL — the caller-bound request path now fails closed at the application layer (no service fallback, direct writes denied except caller-owned onboarding drafts, `42501` mapped to 403) and real PostgreSQL proves caller-role ACL denial plus cross-tenant RLS isolation. The inactive-profile implementation and dangerous direct table grants are fixed in E7. Vendor-credit create/apply/cancel are now migrated to caller-executable audited RPCs (E12). Remaining: purchase orders/goods receipts, vendor create/update/preferred, W-9/bank-change verification, document capture edits and billing routes are not yet migrated to audited RPCs, and live permission/session verification of the deployed credential boundary is still outstanding.

### AC3 — Two-user/two-organization isolation across API, storage and jobs

1. Requirement/expected behavior: list, detail, search, export, download, document storage and background processing do not expose or process the other tenant's data. [R1:135,141]
2. Implementation: organization-scoped request paths and some worker record-derived lookups exist; the newly audited mutation paths are complete locally. Full live coverage is not established.
3. Evidence: E1:19 records a genuine live API pass for own-document list/search/detail, signed private-file download, CSV/export metadata and foreign detail denial. Inspection of `backend/tests/test_live_staging_ticket4_api.py:75–229` narrows that proof: owner/reader belong to the first organization, another organization's document is seeded, but there is no symmetric second-tenant user exercise and no live negative export/download assertion. Local `test_tenant_isolation.py` supplies additional mocked negative cases; E5 records the whole local suite green. The live test was skipped in that latest run.
4. Live staging required: yes for missing cells, particularly real workers and negative export/download/storage, not gratuitous repetition of all historical positive cases.
5. Exact procedure: use the existing opt-in API module as the starting procedure, only with separately authorized staging credentials/fixtures. Fill missing matrix cells with actual A-only/B-only users and records: A→A and B→B succeed; A→B and B→A cannot list/find/detail/export/download/sign or retrieve foreign storage objects; an inactive member fails; legitimate multi-workspace access remains membership-derived. Inspect committed export metadata and storage path ownership. Run actual worker/queue entrypoints against synthetic staging rows as described below. Independently verify cleanup in every affected table/bucket/auth namespace. The existing module alone does not close the matrix.
6. Status: BLOCKED — missing full live coverage and privately configured runtime credentials; worker/live-negative extensions do not yet exist as a documented runnable test module. The local disposable-PostgreSQL two-tenant matrix now also covers vendor-credit applications/events, but no hosted claim is made. Do not label the current skip as a test failure or a pass.

### AC4 — Workers derive organization from persisted records, not untrusted job payloads

1. Requirement/expected behavior: document/connection jobs derive their organization from that stored record; forged tenant metadata cannot redirect processing. Org-wide scheduled jobs require trusted enumeration/provenance and tenant-scoped downstream rows. [R1:142; R4:49]
2. Implementation: bill-sync and AP matching/coding contain record-derived tenant filters. Other entrypoints include trusted scheduler enumeration and explicit org parameters; a parameter named org_id is not by itself proof of a vulnerability or of a trusted queue boundary. AuditWorker accepts org/resource data directly, so producer/envelope ownership needs proof.
3. Evidence: `test_tenant_isolation.py:138–232` verifies bill-sync organization derivation and foreign matching children with a fake database/provider. `test_ticket4_worker_isolation.py` has five local payload checks. E1–E5 explicitly leave live two-tenant worker integration open; no earlier live-worker pass was found.
4. Live staging required: yes for record persistence/queue integration. Real external production providers, OCR billing, payment execution and customer deliveries are not required or authorized by this audit.
5. Exact procedure: inventory active entrypoints/producers, then for each worker family seed synthetic A/B records and a safe sink. Submit a job identifying A's record with hostile B tenant/resource/connection metadata wherever the real envelope permits it. Observe A-derived tenant selection or safe rejection, no B reads/outputs, correctly scoped child/reference queries, state transitions and persisted audit/side-effect ownership. Repeat B→A and missing/inactive membership where applicable. A fake external provider can make a database-backed integration test safe, but must be labeled as a fake sink, not a live-provider success. Do not call a fake database a staging-worker test. Verify retries, scheduled batches and cleanup; isolate scheduler scans to synthetic records rather than processing every staging tenant.
6. Status: BLOCKED — no staging runtime credentials or approved live-worker runner/fixture-and-sink procedure is present. `ScheduledPaymentWorker` is now locally proven to derive org/document from the stored row, block unauthorized releases and fail closed on foreign document scope. Existing local behavior passes must be preserved, not reimplemented.

### AC5 — Audit index coverage for organization, actor, resource, event and time

1. Requirement/expected behavior: audit queries have index coverage for all five dimensions. The acceptance text does not specify latency, an EXPLAIN benchmark or exact index names. [R1:143]
2. Implementation: the local RLS/audit migration defines organization/time, organization/actor/time, organization/resource/time and organization/event/time composites. [backend/migrations/20261012_tenant_isolation_rls_and_audit_indexes.sql:146–161]
3. Evidence: E6 returned existing staging definitions: `idx_audit_org(org_id,created_at DESC)`, `idx_audit_user(user_id,created_at DESC)`, `idx_audit_resource(org_id,resource_type,resource_id)` and `idx_audit_action(org_id,action,created_at DESC)`, plus primary/request indexes. These cover the specified dimensions. Exact equality to the four newer repository composite definitions is NOT established; resource/time and tenant/actor/time planner quality is not certified by index existence.
4. Live staging required: deployed index metadata is already available in E6; no data-writing test is needed for this criterion. Any performance or exact migration-parity gate would need separate evidence and is not invented here as a ninth acceptance criterion.
5. Exact procedure if indexes change: read `pg_indexes` and validity from catalog; map each required query dimension to its index columns; use EXPLAIN on synthetic/scoped queries only if a stated performance requirement is added. Do not create indexes or rewrite hosted migration history merely to match names during verification.
6. Status: PASS — index-coverage requirement as written has supporting metadata. Exact migration/index parity and performance are explicitly not claimed.

### AC6 — Safe cross-tenant denials without resource-existence disclosure

1. Requirement/expected behavior: foreign-tenant and nonexistent resource requests produce the same safe denial shape and no foreign IDs/data, including export/download, search and mutation paths. [R1:144; R5:66]
2. Implementation: many routes use org filtering and safe missing results; audited mutation RPCs return indistinguishable foreign/missing targets where appropriate. Complete deployed endpoint coverage has not been demonstrated.
3. Evidence: E1 records live foreign document detail 404. E2/E3 prove foreign/missing equivalence at hosted RPC level. E4/E5 and `test_tenant_isolation.py:97–135,235–325` prove additional local route/payload cases. Hosted SQL is not proof of HTTP response equivalence, and local mocked denials are not proof for every deployed route.
4. Live staging required: yes for currently unverified HTTP/storage/mutation response pairs. Do not repeat already recorded hosted delegation/authority tests unless their bodies or dependencies changed.
5. Exact procedure: for each route/method in the AC3 matrix and access/authority mutation inventory, make one known foreign-ID request and one random missing-ID request as the same authenticated actor. Compare status and public response schema/message; assert no foreign IDs, paths, metadata, signed URL or downstream operation. Include foreign org selection, inactive/revoked access and storage key paths. Record known endpoint differences; fix only through separately authorized implementation, not by weakening the expected denial.
6. Status: BLOCKED — incomplete actual HTTP/storage negative-response matrix and absent runtime credentials. New local HTTP tests prove foreign-existing and random-missing document status/detail/export responses are indistinguishable and that disallowed exports never reach the exporter; hosted HTTP/storage equivalence remains unverified. The new RPC deployment and hosted SQL foreign/missing checks are now verified in E7, not pending.

### AC7 — Durable access-control/financial-authority audit; no success on lost audit

1. Requirement/expected behavior: every in-scope access/control/financial-authority mutation and its required event commit together or use an actually durable outbox; failed audit cannot produce a successful mutation response. Keep actor, target, scope, real before/after, timestamp and outcome; reconcile reason/source/correlation obligations from the access spec. [R1:145; R2:391,397; R5:75–81]
2. Implementation: completed boundaries cover removal, member role/profile/limits, invitations, groups, dedicated authority upsert, delegation create/revoke, and now role-definition creation plus atomic organization/settings/policy updates (E7). E8 adds locally verified AP-rule CRUD/activation and action-reference audits. Static reachability excludes dormant lifecycle/ownership/department/cost-center wrappers from the current routed/job surface. Reachable workspace bootstrap and durable expiry/SOD/workspace-access events plus complete reason/source/correlation propagation remain open; the new rule RPC is not deployed.
3. Evidence: E1–E3 contain hosted removal/delegation/authority checks; E2–E5 contain disposable rollback/concurrency proofs. E7 adds actual hosted role-definition/settings/member/invitation/group assertions and complete 713-passed/one-live-skip local verification. E8 supersedes the AP-rule plain-write counter-evidence with 82 passing local cases and a complete 795-passed/one-live-skip run. Legacy plain repository methods have no routed mutation caller; they are not certified for future exposure. The previously direct role insert and swallowed best-effort settings audit have been replaced, not left as blockers. AuditWorker's name is not proof of a durable transactional outbox.
4. Live staging required: eventually for deployed remaining mutation persistence, actual authenticated actor/permission behavior, history preservation and cleanup. Deliberate audit-failure triggers/rollback stress remain disposable-PostgreSQL-only; never install them on hosted staging to claim this gate.
5. Exact procedure: complete the mutation inventory below, determine reachability and required envelope, then separately authorize test-first implementation only for genuinely missing boundaries. Reuse existing completed rollback evidence. For changed boundaries, prove local atomic rollback/concurrency first, approve additive staging deployment, read back exact function bodies/ACL/search paths, and run synthetic hosted success/denial/retry audit checks followed by independent cleanup. Exercise real HTTP with MFA where required; an AAL1 denial followed by direct RPC is only DB evidence, not an MFA-successful HTTP mutation. Preserve pending approval/decision history and ensure audit-disabled settings cannot suppress mandatory security events.
6. Status: PARTIAL/FAIL — source-visible bootstrap/event/envelope obligations and hosted verification of the new RPCs remain open. The final continuation added atomic payment-instruction creation (instruction + first event + audit), vendor deactivate/block/unblock audit, and vendor-credit create/apply/cancel (credit + applications/events + audit with credit/bill row locks). All are locally rollback-proven; the payment/vendor-lifecycle RPCs are service-only, while the credit RPCs are caller-executable with identity, active-membership and `vendors:manage` checks. A reachable-mutation inventory records the rest. Local and hosted passes for completed slices do not close this universal requirement.

### AC8 — Same-organization membership/group/delegation/authority/audit references

1. Requirement/expected behavior: database and service boundaries reject cross-org references in memberships/supervisors, groups, delegations, authorities and audit actors; foreign IDs do not disclose existence. [R1:146; R2:392]
2. Implementation: tenant-paired foreign keys and approval-group tenant-population trigger exist. New RPCs lock/check relevant references; profile assignments and supervisors receive additional local checks. Do not confuse raw FK error rejection with a safe public API error.
3. Evidence: E1:11–12 records real hosted rejection of all five reference categories and rollback cleanup. E2/E3 extend hosted actor/reference/foreign-ID checks. E4/E5 provide local rollback/concurrency proofs. E7 now records exact deployed RPC bodies/ACLs, all nine application role labels, seven validated tenant-paired FKs and successful hosted synthetic reference/lifecycle/foreign-missing checks with independent zero-fixture cleanup.
4. Live staging required: E7 completed the earlier database compatibility/reference portion. E8 adds an undeployed AP-rule RPC: catalog fields/enums/CHECKs were inspected read-only, but deployment approval and hosted behavior/readback are pending. Complete actual HTTP equivalence remains under AC6.
5. Exact procedure: preserve E7's deployed-body/schema/reference evidence and recheck only changed definitions or dependencies. For those deltas, inspect the target, verify same-org valid/foreign/missing/inactive references and audit scope, then verify cleanup. Complete the separate AC6 HTTP matrix when runtime credentials exist; do not redeploy unchanged definitions or coerce role labels.
6. Status: PARTIAL for the expanded worktree — E7 retains PASS evidence for unchanged deployed definitions, role vocabulary and tenant FKs. E8 confirms the new AP-rule RPC is absent on staging; local tests and catalog compatibility do not close hosted verification of this delta. The final continuation's 20-file review package (`proofs/ac8-package-20261202.json`) is hashed and ordered but undeployed. Full live HTTP non-disclosure remains open under AC6.

## Outstanding audit and access-control inventory (subchecks, not extra canonical criteria)

| Surface | Implementation/local evidence | Remaining closure condition |
|---|---|---|
| Member removal | Transactional RPC; local session-scope regression; historical hosted audit pass | MFA-successful HTTP audit is not proved by the AAL1/direct-RPC fallback; verify only this missing cell |
| Member role/access-profile changes | E7: local tests plus hosted assignment/owner/reference/actor checks passed | Live inactive-profile/stale-session denial and retained approval-history checks not already evidenced |
| Member invoice/payment limits and supervisor | E7: local rollback/cycle cases plus hosted synchronization, clears and foreign supervisor denial passed | Remaining actual HTTP checks; do not reopen Ticket 11 end-to-end Decimal behavior here |
| Invitation create/resend/cancel/accept and initial authority | E7: local transactional tests and hosted lifecycle/token/recipient/initial-authority/redaction checks passed | Remaining real HTTP/Auth cases and any uncovered expiry/capacity/session matrix cells; keep local evidence distinct |
| Group create/delete/member add/remove | E7: local 95-case slice plus exact hosted RPC/synthetic lifecycle/reference/cascade checks passed | Remaining actual HTTP/session matrix only; do not reimplement or conflate filename group_role with role-definition coverage |
| Dedicated authority create/update; delegation create/revoke | Local rollback + historical hosted scripts and cleanup passed | Reuse unchanged evidence; live HTTP/current-session integration where not recorded; expiry/denial event obligations need explicit mapping |
| Role-profile creation/permission escalation | E7: audited RPC, delegate/owner guards, real rollback/concurrency and hosted SQL passed | Actual authenticated HTTP/profile revocation checks remain; do not reimplement this boundary |
| Organization security/approval/SOD-related policy settings | E7: atomic organization/settings/policy RPC, secret-redacted audit, real rollback/concurrency and hosted SQL passed | Actual MFA/current-session HTTP checks remain; mandatory audit cannot be disabled by policy |
| AP routing/approval rule create/update/delete/activation | E8: 82 local cases; transactional actual snapshots, current authority, JSON-action references, rollback and concurrency | Approve/deploy/read back the additive RPC and verify hosted behavior; full audit envelope remains open |
| General request permission loading | E7: membership and active-profile checks exist; revocation/foreign-profile regressions pass locally | Verify current effective permissions with real sessions, outside only guarded RPCs |
| Payment-instruction creation | E10: atomic instruction + initial event + audit RPC; idempotent replay, same-org document/vendor checks, audit-failure rollback, inactive-actor denial, service-only ACL | Deploy/read back and hosted HTTP/MFA creation check |
| Vendor deactivate/block/unblock | E10: atomic vendor + audit RPC with real before/after; block reason required; no-op repeat and rollback cases; service-only ACL | Deploy/read back and hosted HTTP/MFA check; vendor create/update/preferred and bank-change remain unmigrated |
| Vendor credits create/apply/cancel | E12: caller-executable audited RPCs with identity + `vendors:manage`, credit/bill row locks, transactional credit/applications/events/audit, audit-failure rollback and ACL proof | Deploy/read back and hosted HTTP/MFA check; remaining vendor routes unmigrated |
| Activation/deactivation and ownership transfer helpers | E8 static application scan: no external callers; only dormant service-to-repository wrappers | Excluded from current routed/job surface, not certified for future exposure; preserve code and audit before any new caller |
| Department/cost-center changes | E8 static application scan: calls only inside dormant service wrappers | No currently routed/job mutation; preserve code, require an audited boundary before exposure |
| Workspace access, delegation expiry and SOD denials | E8 maps reachable unaudited workspace bootstrap, read-time expiry filtering and unaudited policy denials; SOD lifecycle list is read-only | Focused bootstrap/event durability and reason/source/correlation implementation still required; not merely a missing-credential blocker |

No new role update/deactivate endpoints, direct step reassignment or payment execution are authorized merely because this checklist records a coverage question.

## Live-worker isolation inventory

Read-only inspection covered 22 named worker modules: 20 nonempty modules plus empty cleanup/webhook-retry files. This is a coverage inventory, not 20 passing worker tests. All unrecorded live cases remain BLOCKED. Source line references identify entrypoints, not complete downstream correctness.

| Family / modules | Actual entrypoint/provenance to prove | Required missing integration observation |
|---|---|---|
| Document processing: ocr_worker, analysis_worker, embedding_worker, ap_coding_worker, ap_matching_worker, bill_sync_worker | document_id entrypoints; org must come from persisted document and every child/reference | A/B records, forged tenant data, poisoned children/references, storage/embedding/accounting destinations and state/audit writes stay tenant-owned; local bill/matching/payload evidence is retained |
| Approval: approval_worker | workflow_id entrypoint (line 67) | Stored workflow, steps, approvers and notification recipients are same-org; forged workflow/child references do not bridge tenants |
| Vendor: vendor_worker, memory_worker | vendor_id entrypoints (lines 47 and 38) | Derive org from vendor; related documents/memory/embeddings cannot consume another tenant's rows |
| Accounting: quickbooks_worker, xero_worker, chart_of_accounts_sync_worker, token_refresh_worker | run_pending enumerates stored connections; direct run accepts org/realm in some cases | Job producer binds org/realm/connection, and results/token updates/COA rows are same-org; sandbox or fake external sink only, never production integrations |
| Org-wide schedules: reminder_worker, escalation_worker, insight_worker, finance_worker | Trusted organization/record enumeration rather than arbitrary client payload | No cross-org step, notification, ledger or insight aggregation; test only isolated synthetic scan targets |
| Scheduled handoff: scheduled_payment_worker | Stored instruction org/document/status and current authorization | A/B reference denial and state scope; do not execute or simulate a real payment transfer to close Ticket 4 |
| Notification: notification_worker | Queue delivery entrypoint; ownership in persisted notification/delivery | Org, actor/resource and recipient binding; fake delivery sink or controlled test inbox only |
| Audit: audit_worker | Explicit org/resource fields (lines 22–46) | Trusted producer or persisted event/outbox binding, actor/resource same-org, replay/failure durability; no queue payload alone establishes ownership |
| cleanup_worker, webhook_retry_worker | Empty source files | Confirm not registered/executable; no passing behavior is inferred and no new product implementation is requested |

There is no approved live-worker test command in the inspected repository. Writing a name such as test_live_staging_ticket4_workers.py would invent a runnable artifact. A reviewed runner/fixture/sink/cleanup procedure is a prerequisite, not an action performed by this audit.

## Exact closure checklist in execution order (future work, not executed)

1. Preserve the checkpoint and evidence. Keep HEAD a9caf89 and every existing uncommitted file. Retain E1–E5 and the 674/one-skip local result; do not rerun complete green tests simply to reconstruct evidence.
2. Resolve AC2's literal service-role contradiction with an explicit architecture/acceptance decision. Confirm active-membership and active-profile semantics and classify ordinary requests versus trusted workers. A documentation audit cannot approve a weaker requirement.
3. Finish the AC7 mutation/reachability inventory above. Identify each required audit envelope and distinguish exposed gaps from dormant helpers and read-only routes. Record sources/callers; do not create missing lifecycle endpoints as an audit shortcut.
4. Separately authorize the genuinely missing AC2/AC7 implementation. Use strict RED→GREEN tests and additive transactional/outbox patterns. Keep deliberate rollback failure injection and contention tests disposable-only; reuse completed group/member/invitation/authority/delegation proofs.
5. Authorize a narrowly scoped staging verification plan. Privately supply only staging credentials; isolate configuration from all source/production settings. Reconfirm project identity woobcttpojvnegwnheds immediately before any later hosted action. Reconcile hosted enum/schema/function/body/ACL drift and supported role labels; do not infer missing migrations from filenames alone or rewrite historical ledgers.
6. If needed, separately approve and apply the existing local additive migrations and necessary reviewed prerequisites to staging only. Read back the exact function bodies, SECURITY DEFINER/search_path/ACL and version handles. A successful apply call alone is not verification. Newly missing audit implementations must pass local tests before this step.
7. Complete only missing hosted RPC/reference cases for member role/profile/limits, invitations and groups, using synthetic-only rolled-back transactions and independent post-rollback counts. Reuse unchanged E1–E3 tests; the existing ticket4_authority_staging.sql and ticket4_delegation_staging.sql are approved patterns, not scripts to rerun unnecessarily. No hosted failure-injection trigger.
8. Prepare missing live-worker coverage: review the inventory, real producer/queue boundary, restricted synthetic scans, fake/sandbox external sinks, outcomes and cleanup. Then execute the actual A/B database-backed worker cases, including retries and forged metadata. Record exact commands and observed artifacts; source inspection is not the result.
9. Complete the missing live API/storage/mutation matrix and stale-session/profile revocation checks. The existing approved opt-in command, after approved isolated environment setup, is: from backend/, `INVOIA_ENV_FILE=.env.staging.local INVOIA_STAGING_LIVE_TESTS=1 ../.venv/bin/python -m pytest -q tests/test_live_staging_ticket4_api.py`. This existing module does not include every missing case listed under AC3/AC6. Do not fabricate an AAL2 token or weaken MFA; use an actual approved test factor/session or leave those HTTP-success cells blocked.
10. Independently read back cleanup counts for all generated auth users, organizations, memberships, invitations, groups, authorities/delegations, audit/workflow/document rows, queues and storage paths actually touched. Transaction rollback does not clean HTTP/auth/storage/external effects by itself. Retain unique synthetic IDs/prefixes and compare before/after counts without exposing customer data.
11. Run only the focused/new regressions after changes, then the required integrated suite/Ruff/local manifest checks once at final integration. Record raw actual results and opt-in statuses. Do not use the historical authority/delegation CI runs as CI evidence for this uncommitted worktree. Commit/push remains prohibited until the user's remaining gates are verified and further authorization permits it.
12. Re-evaluate each of AC1–AC8 individually. Close only when all required implementation and live evidence exist; retain explicit blockers and any acceptance amendment. No other ticket is started by this checklist.

## Is staging strictly necessary? Minimum safe permissions

- For this documentation audit: NO. No credentials, SQL access or test execution are needed; it uses repository/evidence inspection and the already available pre-correction metadata observation.
- For full Ticket 4 closure under the documented live-worker/API gates: YES, an identity-verified isolated staging environment or an explicitly approved equivalent is necessary. A disposable minimal PostgreSQL fixture cannot establish deployed auth/storage/queue/worker behavior. Production access is never necessary.
- Catalog review needs only read-only schema/policy/index/function/grant/migration metadata access. It does not need customer table SELECT, auth secret/key retrieval, DDL, service-role credentials or production permissions.
- Hosted SQL fixture checks need explicitly scoped INSERT/UPDATE/DELETE/SELECT on the relevant synthetic-fixture tables, EXECUTE on approved RPCs, rollback capability, and safe post-rollback inspection. The existing scripts insert synthetic auth.users and therefore need staging auth-schema fixture privileges; generic catalog-reader permission is insufficient. Policy-only checks may need authorized SET ROLE/claim simulation and temporary grants inside rollback. Do not grant global superuser just for convenience.
- Current application integration requires a privately held staging service credential because that is how this code constructs its backend client; that credential inherently has broad staging privileges and is NOT a fine-grained least-privilege token. Restrict its availability to the isolated test runner and project. The existing live test additionally needs staging Auth Admin user create/delete, anonymous/password sign-in, synthetic user JWTs, private-bucket upload/sign/download/delete and fixture CRUD. Use real test MFA for step-up success; never extract signing secrets or forge user tokens.
- Worker verification also needs only an isolated staging queue/worker runner and narrowly controlled test sinks/sandbox connections. No production provider token, customer email target, payment execution permission or unrestricted all-tenant scheduler run is required. Tests with fake external sinks must disclose that limitation.
- Schema deployment requires a separately approved staging migration-owner capability; runtime test credentials should not acquire DDL privileges. Read back deployments afterward. None is requested or used by the documentation-only task.

## Conclusion

The current continuous checkpoint preserves historical AC1/AC5 evidence and six
partial/blocked criteria. The final local suite is 1837 passed with one opt-in
live skip; the 69-entry manifest and 37-file tagged review package are current.
Remaining state/dispatch/reset/provider engineering requires explicit contract
resolution; actual staging/runtime/CI gates require separate authorization and
private access. Credentials or deployment approval alone do not close those
engineering gaps. Ticket 4 is OPEN; no commit/push/deploy is authorized by local
verification or this checklist.
