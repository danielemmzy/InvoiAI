# Ticket 4 — definitive continuous closure plan

Scope reconciliation: 2026-12-03, branch feat/backend-implementation-cloud,
HEAD a9caf89. Inherited tree: 195 status entries, preserved with scratch hashes.
Ticket 4 remains OPEN; this plan is an execution ledger, not acceptance evidence.
The canonical authority remains the eight bullets in AP_MVP_TICKET_PROPOSAL.md.

## Execution checkpoint

Local batches 1–6 below are implemented/reviewed with evidence in
`continuous-closure-evidence-20261203.md`: 98 new boundary cases, 114 final
focused passes, an overlapping 330-case related regression, and a final full
1837-passed/one-live-skip final run. Three additional HTTP cases prove approval
submission fails closed before any partial persistence/dispatch context is
entered. Ruff/whitespace and the 69-entry manifest pass.
The ordered review package includes 37 tagged Ticket 4 files and no deployment
claim. Staging preflight returns exit 2 because its private file is absent.
Unresolved state/dispatch/reset/provider contracts and hosted/CI gates below
are still blocked; this is not universal implementation or ticket closure.

Latest local slice: `sql-mfa-ac7-continuation-20261203.md` (2026-12-03),
with the contract detail in `human-decision-guard-20261203.md`. Automatic
financial approve/reject is refused in rule validation, routing, bridge,
payment approval, engine, worker, and the SQL RPCs; only `block` holds remain
automatic. Fresh-MFA step-up is permission-based for every financial approver
role, and a forward-only trigger rejects prohibited rule actions on direct
table writes. Final local run with disposable PostgreSQL: 1875 passed / one
opt-in live-staging skip; 56 SQL guard passes. Without PostgreSQL binaries,
756 passed / 1,120 environment skips (not counted as passes). Ruff, manifest
and whitespace are clean. The new migration is undeployed; this is not a
closure claim.

Latest closure-delta batch (2026-12-03): `ac8-deployment-delta-20261203.md`
measures the exact staging gap — 14 ledger rows vs 71 repository files, 34
unapplied files, 43 of 46 delta functions and all `ticket4%` triggers absent.
`legacy-function-grant-hardening-20261203.md` closes the complete observed
legacy SECURITY DEFINER grant surface (six functions) with an additive,
idempotent migration and 8 disposable-PostgreSQL cases.
`staging-runtime-matrix-20261203.md` turns the remaining AC2/AC3/AC4/AC6/AC7
runtime gates into exact prepared cells. Final local evidence: 1883 passed /
one opt-in live skip; 1499 focused passes; Ruff/whitespace clean; 71-entry
manifest and 39 tagged package files ordered with no errors. No hosted
execution. Ticket 4 remains OPEN.


## Scope and stopping rule

Complete independently closable AP/access security boundaries, not all AP product
features. Preserve completed slices. A denied/disabled path is not a delivered
workflow and cannot be promoted on that basis. No production/hosted writes,
deployment, commit/push/merge or unresolved approval/reset/provider semantics.
Continue local tasks while external gates are blocked; consolidate verification
once after integration. Do not substitute local fixtures for live acceptance.

## Local batches

1. Starter-chart seed: caller-bound bulk insert and audit in one transaction;
   exact existing starter catalog; preserve existing/renamed/inactive accounts;
   share the manual-writer serialization key; fresh authority/MFA on retries;
   rollback, repeat and concurrent seed/manual-writer tests.
2. AP selection: additive enrollment flag only, no extraction/dispatch/reset;
   audited tenant-bound transaction, idempotent repeats, deny unsupported
   protected/referenced initial selections; reuse existing parent/finance-child
   lock contracts. Preserve every existing financial/approval value.
3. Forwarding-address create/rotation: inspect existing transactional helper;
   enforce current admin identity/MFA/tenant and transactional redacted audit;
   preserve API response while preventing unaudited legacy execution.
   Additionally, gate unsupported approval submission before the legacy
   workflow/state composition can start; this does not implement its contract.
4. Review-package defect: current filename filter includes only December 1/2,
   omitting newer Ticket 4 migrations; fix and test complete ordered coverage.
5. Reconcile current inventory and AC1–AC8, prepare the exact current hashed
   deployment review delta and runtime prerequisites without hosted execution.
6. Targeted real-PostgreSQL/HTTP regressions per batch, then integrated backend
   suite, Ruff, whitespace, manifest ordering, cleanup and preservation checks.

## Explicit non-independent gates

- Capture corrections in advanced/referenced state and coding approval require
  approval/revocation/reset contracts. They remain denied; do not invent them.
- AP prepare/run, exception resolve/waive and reference-upload processing combine
  extraction/workflow state with in-process dispatch; successful audited
  persistence alone does not close durable dispatch or financial reset semantics.
- AP submit-for-approval composes workflow creation, AP transition and progress
  updates. A full transaction/routing contract is needed, not another partial RPC.
- Provider COA sync and other accounting effects require provider/runtime
  provenance and sandbox verification; do not activate providers as a shortcut.
- Rule/capture/vendor/receipt dimensions lack authoritative tenant/type contracts;
  keep explicit restrictions. W-9/banking remains deferred/disabled.
- Billing/integration/general product CRUD is not silently folded into this AP
  mutation tranche. Existing caller-mode table-write denial remains authoritative;
  no service-role fallback or new product endpoint is permitted.

## Canonical acceptance ledger at entry

AC1 RLS enablement: historical PASS, no fresh hosted readback claimed.
AC2 active membership/worker-only privilege: local caller/worker isolation exists;
    actual deployed JWT/session/profile revocation and runtime boundary pending.
AC3 symmetric API/storage/jobs: local matrices exist; hosted matrix incomplete.
AC4 persisted-record worker tenant derivation: local tests exist; real isolated
    queue/worker/sink coverage and runtime provenance still required.
AC5 audit indexes: historical PASS; no fresh deployed parity/performance claim.
AC6 safe foreign/missing denials: local proof, incomplete hosted HTTP/storage.
AC7 atomic required audits: completed slices retained, local batches above remain;
    unsupported contracts and hosted behavior prevent universal certification.
AC8 same-org authority references: historical deployed slices retained; expanded
    migration delta requires approval, compatibility, exact readback and runtime.

## External approval/access gates (not authorized by this plan)

Staging project must be exactly woobcttpojvnegwnheds. Deployment approval is
separate from runtime-fixture approval. Dedicated staging configuration, real
synthetic Auth/MFA sessions, isolated API/worker/scheduler/queue, controlled sinks,
synthetic fixture namespace and independently verified cleanup are required.
Run the secret-safe preflight only against backend/.env.staging.local; never
source/default .env. Do not use prior CI results for the changed worktree.
No external dependency alone excuses leaving an independent local batch undone.
