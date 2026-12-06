# Ticket 4 AC7 — reachable mutation inventory and closure slice

## Definitive current scope reconciliation (2026-12-03 continuous run)

Authority: the eight canonical Ticket 4 bullets, not the historical unmigrated
table below. Execution/limits: [consolidated evidence](continuous-closure-evidence-20261203.md)
and [closure plan](closure-plan-20261203.md). Older checkpoints are preserved as
history and are superseded by this current classification.

| Surface | Current local boundary | Outstanding gate |
|---|---|---|
| Members/invitations/groups/roles/settings/authority/delegation/approval/AP rules/SOD/expiry/bootstrap | Existing audited RPC/event boundaries retained; not reimplemented | Actual deployed/runtime/session coverage and changed-delta verification |
| Vendor CRUD/preferred/lifecycle/credits, PO create/update, receipt record/void | Existing audited RPC adapters and late caller guards retained | Hosted definitions/ACLs/HTTP/MFA/reference/runtime evidence |
| Capture, GL override, AP line save and reference conversion | Completed caller-bound atomic boundaries retained | Unsupported advanced/referenced correction/reset contracts and hosted verification |
| Manual COA create/update/deactivate, coding-rule create | Completed prior local slices retained | Hosted rollout/readback; unverified rule dimensions remain denied |
| Starter COA seed | NEW authenticated-only atomic bulk+audit RPC; fixed catalog, exact inserted snapshots, existing accounts preserved, shared manual lock and safe retries | Undeployed; target schema/default/trigger compatibility |
| AP document select | NEW additive atomic flag/state+audit RPC; protected initial enrollment denied; already-selected advanced state is read-only | Does not implement financial resets, workflow dispatch or approval submission |
| Forwarding address create/get/rotate | NEW current-admin/MFA caller wrapper + redacted transactional audit; legacy helper owner-only | Undeployed; actual inbound-domain/provider/runtime verification |
| Legacy privileged helpers | NEW forward-only grant hardening for the six SECURITY DEFINER functions reachable by `anon`/`authenticated`; membership helpers keep `authenticated` for RLS | Undeployed; broader caller-permission migration still required |
| Intake accept/decline/archive | Existing audited early-intake contract only | Analyze/retry dispatch and advanced void/reset contracts remain unavailable |
| AP prepare/run, reference upload processing, exception resolve/waive | Direct writes denied in caller mode; in-process dispatch/state composition is not certified | Approved complete durable state/dispatch/reset contract; not merely credentials |
| AP submit-for-approval / coding approval | Both explicitly fail closed; submit now has a pre-persistence contract gate, not a partially started workflow | Approved routing/workflow/AP-state transaction contract; no partial audit-only shortcut |
| Provider chart/accounting synchronization, billing/provider effects | No new provider activation or certification | Applicable product contract, approved sandbox/runtime provenance and external-effect verification |
| W-9/banking, undefined vendor/receipt/capture/rule dimensions | Deferred/disabled or explicitly restricted | Product/evidence/reference contract; not delivered functionality |
| Workers and other exposed API/storage paths | Existing caller/worker isolation/local matrices retained | Full actual symmetric runtime/queue/sink/storage/session matrix; no universal local claim |

Observed current results: **98 passing new boundary cases; 114 final focused
passes; 1837 passed / one live skip** in the final full backend run; Ruff/whitespace
and **69-entry** local manifest pass. A prior overlapping related run passed
330 cases. The review package now includes all dates in deterministic order:
**37 tagged files**, manifest hash, deployment NOT PERFORMED and no text-scan
atomicity claim. Private staging preflight is BLOCKED (file absent). No hosted
access, commit/push/deploy or new canonical PASS. Three additional HTTP tests
verify the submission contract gate before database/worker effects. Ticket 4 stays OPEN.

Superseding run (2026-12-03, AC8 delta + legacy grants): **1883 passed / one
opt-in live skip** full suite, **1499 focused** Ticket 4/audit/MFA passes,
Ruff/whitespace clean, **71-entry** manifest and **39 tagged files** ordered
with zero package errors. The exact staging delta is 34 unapplied files, 43 of
46 delta functions absent, zero `ticket4%` triggers. Six legacy SECURITY
DEFINER functions were found executable by `anon`/`authenticated` and are now
locally hardened. See `ac8-deployment-delta-20261203.md`,
`legacy-function-grant-hardening-20261203.md` and
`staging-runtime-matrix-20261203.md`.

## Direct-write inventory continuation — 2026-12-03

The human-decision slice closed the automatic approve/reject paths. This
continuation adds one more AC7 boundary:

- `public.ap_approval_rules` direct INSERT/UPDATE now has a
  `BEFORE INSERT OR UPDATE OF actions` trigger
  (`ticket4_approval_rule_actions_are_human_safe`) that rejects
  `auto_approve` / `auto_reject` with `HUMAN_DECISION_REQUIRED`, including when
  the write is performed as `service_role`. `block`, `[]` and `NULL` remain
  valid, so legitimate review rules are unchanged.
- The migration is additive (`20261203_ticket4_approval_rule_action_guard.sql`)
  and undeployed. Existing rows are not rewritten; routing already fails closed
  on historical prohibited actions.

The direct Python methods on `ApprovalRuleRepository` (`create`, `update`,
`set_active`) remain reachable, but the database trigger is now the final
boundary for the financial action field. `set_active` only changes the
activation flag. No new audited rule RPC was added, so a direct write is still
not an audited AC7 success path; it is only prevented from storing a prohibited
action.

Remaining reachable direct-write surfaces identified in the current code:

| Surface | Current state | AC7 risk |
|---|---|---|
| `approval_bridge.sync_after_decision` document status update | Post-human-decision AP side effect; workflow decision/audit already committed | Not atomic with the bridge update; dispatch is post-commit by design |
| `exception_service` resolve/waive | Direct `invoice_exceptions` and `documents` updates | Still needs a durable state + dispatch contract |
| `recovery_service`, `invoice_state_machine`, `bill_sync_service` document updates | Existing compatibility/worker paths | Caller-mode grants are narrowed; hosted/runtime proof remains |
| `approval_workflow_service.create_workflow` legacy flags | Can construct a pending workflow with `auto_approved`/`auto_rejected` flags | Flags do not execute a decision, but the dormant API should not be exposed as an approval path |
| Capture corrections / coding approval / provider sync | Explicitly denied or uncertified | Not delivered workflows; see contract defaults |

This is an inventory update, not a claim that AC7 is closed. The trigger is
locally executed in disposable PostgreSQL; it is not deployed or hosted-tested.


## Current save-as-coding-rule checkpoint (2026-12-03)

See [coding-rule creation evidence](coding-rule-creation-20261203.md).
POST `/ap/coding-rules` now uses `ticket4_create_coding_rule`: caller/current
permission/fresh-MFA checks, share-locked same-org vendor/active postable GL
references, SQL field validation and mandatory full-snapshot audit in the same
transaction. Persistence/audit suppression and invalid RPC responses fail
closed. No invoice coding/approval/reset state is rewritten. Non-null unverified
department/cost-center/project/tax IDs are explicitly denied, not silently lost.
POST retains new-row-per-call behavior, with an audit for each successful retry.

Observed verification: **152 targeted/regression passes**, full backend
**1734 passed / one opt-in live skip**, including **61 new passing cases**;
Ruff/whitespace and the **66-entry** local manifest pass. Eight stale direct-write
tests across two modules now assert the RPC seam/denials; actual security,
rollback and independent-session races are covered in disposable PostgreSQL.
No hosted access/deployment/CI claim. The RPC is undeployed; Ticket 4 is OPEN.

The completed manual COA slice below is preserved, not reopened. Next safe
candidate: starter-chart seeding. Exception resolve/waive combines state changes
with non-durable dispatch; do not partially migrate it or invent approval/reset
semantics. Provider sync, billing and other surfaces remain uncertified here.

## Current manual chart-of-accounts checkpoint (2026-12-03)

See [manual COA evidence](manual-chart-of-accounts-20261203.md). Manual account
create/update/deactivate now use `ticket4_mutate_chart_of_account` through the
existing AP mutation adapter, with caller/current-permission/fresh-MFA guards,
locked tenant scope, transactional full-snapshot audit and no direct-write
fallback. Soft deactivation preserves historical coding references. Suppressed
persistence/audit rows and invalid RPC responses fail closed; authenticated
no-op retries do not duplicate audits. Independent-session contention is tested.

Current observed verification: **165 targeted/regression passes**, full backend
**1673 passed / one opt-in live skip**, including **79 passing new cases**;
Ruff/whitespace and the **65-entry** local manifest pass. No hosted access,
deployment or CI acceptance. This additive RPC is undeployed; Ticket 4 is OPEN.
Seed/sync, coding rules and billing are not certified by this slice.

Reconciliation: earlier blanket claims that vendor CRUD/preferred, PO mutations
and goods receipts are still unmigrated are stale. Their actor-bound audited
RPC adapters already exist and are preserved. Deferred W-9/banking is disabled.
Document intake supports only the implemented early accept/decline/archive
contract; analyze/retry and coding approval remain fail-closed. Older sections
below are historical where superseded, not a current universal closure ledger.

## Latest legacy AP line-coding / reference / document-action checkpoint (2026-12-02)

See [AP line-coding continuation](ap-line-coding-continuation-20261202.md).
Three reachable legacy AP direct-write paths left open by the earlier capture
slice are now migrated to caller-bound audited RPCs: AP line coding save
(`ticket4_save_ap_line_coding`), AP reference conversion
(`ticket4_convert_ap_reference`) and document intake/review
(`ticket4_document_action`). `approve_codings` is an explicit fail-closed
boundary, not a delivered approval workflow. Parent-observed local run:
**1594 passed, one opt-in live skip**; 64-migration manifest parity, Ruff and
whitespace clean. Two defects were repaired first: a missing `AppError` import in
`app/routers/ap.py` (the route raised `NameError` → 500 instead of the intended
409 fail-closed) and manifest drift for these three files. Nine legacy tests in
`test_ap_manual_gl_coding_api.py` that asserted the removed direct-write
contract were retargeted to the RPC seam without weakening any security check.
No hosted access, deployment or CI acceptance; the three RPCs are undeployed and
AC7 remains PARTIAL/FAIL for the remaining direct-write routes below.

## Release-capture / late-RPC security checkpoint (2026-12-02)

See [current security continuation](ac7-security-continuation-20261202.md).
Capture header/lines/state/audit now share one caller-bound transaction;
advanced/coded/allocated/payment-linked corrections stay blocked. Nine late
RPCs have canonical current-permission/fresh-MFA guards, including rechecks after
authority locks. Receipt vendor/receiver references are tenant-checked;
unverified location assignment is denied. Deferred W-9/banking paths and ordinary
vendor verification/payment-hold bypass fields explicitly fail closed. The
actual payment-event index migration has execution/replay/planner coverage.

An additional GL override follow-up now audits initial/non-revoking coding and
checks tenant account and line-parent references. Parent-observed final local
run: 1439 passed, one opt-in live skip; 321 new cases, 468 related regressions
and a separate overlapping 243-case GL regression passed; Ruff/whitespace and
the 61-migration manifest pass. Four additive follow-ups were registered after demonstrated
manifest drift; prior migrations and evidence remain preserved. No hosted
access/deployment or CI acceptance. Universal AC7 and staging acceptance remain
open; detailed blockers and the exact changed-file list are in the linked note.

## Current vendor CRUD continuation (2026-12-02)

Vendor create/update/preferred are no longer unmigrated: caller-executable
audited RPCs and actor-bound router/service/repository adapters now have local
SQL and HTTP-seam coverage. This continuation also fixes shared current-permission
and fresh-MFA enforcement. Non-null financial-default reference assignments
remain fail-closed until their tenant relationships are verified.
See [vendor CRUD continuation evidence](vendor-crud-continuation-20261202.md):
72 focused passes, 149 related regression passes, full local suite 1118 passed /
one live skip. No hosted execution/deployment or CI pass is claimed; Ticket 4
remains OPEN.

The inventory and evidence below are retained as the earlier checkpoint, not a
current closure certificate. In particular its vendor CRUD/preferred entries
are superseded by this continuation. Later inherited PO/receipt implementations
and tests are also present and passed the local regression run; their complete
path review and hosted acceptance are not certified by this vendor slice.

## Earlier checkpoint (preserved)

Date: 2026-12-02. Branch `feat/backend-implementation-cloud`, HEAD
`a9caf8958ba6dc68a615fbd93df3321ca09249ee`, uncommitted work preserved.

This continuation adds service-only payment/vendor-lifecycle audited RPCs and
caller-executable vendor-credit audited RPCs, then records the remaining
direct-write mutation surfaces. It does **not** claim hosted/staging deployment
or verification, and it does not re-implement the already-completed
member/invitation/group/role/settings/delegation/authority/approval/rule/GL/tax
mapping/expiry/SOD slices.

## Inventory

| Surface | Route / service | Boundary now | Audit status | Remaining |
|---|---|---|---|---|
| Payment instruction creation | `POST /api/v2/ap/payments/{document_id}/instructions` → `PaymentApprovalService.initiate` → `PaymentInstructionService.get_or_create` | `create_payment_instruction_with_event` inserts instruction + initial `payment_instruction_events` row + `audit_logs` in one transaction | **Transactional audit (new, local)**; actor/membership/permission and same-org document/vendor checked; idempotency key serialized and re-used without duplicate event/audit | RPC undeployed; hosted readback/HTTP not run |
| Payment status transitions, cancel, execute, webhook, reconcile | `/api/v2/ap/payments/instructions/...`, scheduled payment worker | `transition_payment_instruction_with_event` updates status and appends `payment_instruction_events` atomically | Atomic event-table write (existing); permission guard added by caller-permission migration | Payments event table is the immutable trail; no separate `audit_logs` row is written for ordinary transitions |
| Payment override / accounting tax mapping / GL coding | AP workflow routes | Dedicated audited RPCs | Already covered (existing verified slice) | Not reimplemented |
| Vendor deactivate | `DELETE /vendors/{vendor_id}` → `VendorService.delete_vendor` | `mutate_vendor_with_audit('deactivate')` updates vendor and writes `vendor.deactivated` audit | **Transactional audit (new, local)**; previous/new JSON and actor recorded | RPC undeployed |
| Vendor block / unblock | `POST /vendors/{vendor_id}/block`, `DELETE /vendors/{vendor_id}/block` | `mutate_vendor_with_audit('block'/'unblock')` | **Transactional audit (new, local)**; block requires a reason; no-op repeats do not duplicate audit | RPC undeployed |
| Vendor create / update | `POST /vendors`, `PATCH /vendors/{vendor_id}` | `create_vendor_with_audit` / `update_vendor_with_audit` via `VendorService._audited_mutation`; failures are not retried through an unaudited table write | **Transactional audit** (local) | RPC undeployed; hosted HTTP/MFA check |
| Vendor preferred flag | `POST/DELETE /vendors/{vendor_id}/preferred` | `set_preferred_with_audit` | **Transactional audit** (local) | RPC undeployed |
| Vendor credits create / apply / cancel | `POST /vendors/{vendor_id}/credits`, `POST /vendors/credits/{credit_id}/apply`, `POST /vendors/credits/{credit_id}/cancel` → `VendorCreditService` | `create_vendor_credit_with_audit`, `apply_vendor_credit_with_audit`, `cancel_vendor_credit_with_audit` commit credit/applications/events/audit and lock the credit + bill in one transaction | **Transactional audit (new, local)**; caller identity, active membership and current `vendors:manage` rechecked; credits cannot be cancelled after application; bill/credit vendor and currency must match | RPC undeployed; hosted readback/HTTP not run. Remaining vendor routes (create/update/preferred, W-9, bank change) are still direct |
| Vendor W-9 / bank-change verification | `POST /ap/vendors/{vendor_id}/document-requests`, `POST /ap/vendors/document-requests/{request_id}/verify-bank-change`, token portal submit paths → `VendorControlsService` | Every entry point raises a non-retryable 403 `VENDOR_CONTROLS_DISABLED`; no persistence is initialized | **Closed as disabled** — deferred product decision | Re-enabling needs a separate product decision plus audited RPCs |
| Purchase orders create / update | `POST /purchase-orders`, `PATCH /purchase-orders/{id}` → `PurchaseOrderService` | `create_purchase_order_with_audit` / `update_purchase_order_with_audit` | **Transactional audit** (local) | RPC undeployed; hosted check |
| Goods receipts create | `POST /goods-receipts` | `record_goods_receipt_with_audit` / `void_goods_receipt_with_audit` | **Transactional audit** (local) | RPC undeployed; hosted check |
| Document financial-field edits | `PATCH /documents/{document_id}/capture` → `DocumentCaptureService.update_capture` | `ticket4_update_document_capture` commits header, lines, AP state and attributed audit together | **Transactional audit** (local) | RPC undeployed; hosted HTTP/MFA check |
| Workspace creation / onboarding completion | `POST /workspaces`, `POST /onboarding/complete` → `create_workspace_with_audit` / `complete_onboarding_workspace` | Organization, owner membership, settings, usage and initial-owner audit share one transaction; trigger `ticket4_workspace_initial_owner_audit` supplies the audit | **Transactional audit verified (existing tests)** | No new work needed for this slice; trigger already covers both bootstrap paths |
| Member removal/role/limits, invitations, groups, role definitions, settings, delegation, authority, AP rules, approval workflow, SOD, expiry | Existing services/routes | Dedicated audited RPCs/event tables | **Already covered**, retained per prior evidence | Do not reimplement; hosted matrix belongs to AC3/AC6 |
| Other product CRUD (comments, integrations, insights, copilot, billing) | Various routers | Direct writes / provider effects | Out of this AC7 AP-authority inventory | Not claimed as audited by this document |

The caller-permission migration (`20261202_ticket4_z_caller_permissions.sql`)
removes direct authenticated write grants for the listed finance tables, so the
unmigrated ordinary routes are intended to fail closed in caller-bound mode.
They still need audited RPCs before they can be called successful AC7 paths.

## Changed and added files

Added:

- `backend/migrations/20261202_ticket4_ac7_payment_instruction.sql`
- `backend/migrations/20261202_ticket4_ac7_vendor_lifecycle.sql`
- `backend/migrations/20261202_ticket4_zz_vendor_credit_audit.sql`
- `backend/tests/test_ticket4_ac7_payment_instruction.py`
- `backend/tests/test_ticket4_ac7_vendor_lifecycle.py`
- `backend/tests/test_ticket4_ac7_vendor_credit.py`
- `backend/tests/test_ticket4_ac7_mutation_inventory.py`
- `docs/database/ticket-04/ac7-mutation-inventory.md`

Changed:

- `backend/schema.sql` (registered the new migrations in lexical order; 53 total)
- `backend/app/repositories/ap/payment_instruction_repository.py` (atomic RPC adapter)
- `backend/app/services/payment/payment_instruction_service.py` (prefer atomic RPC, keep DI fallback)
- `backend/app/repositories/document/vendor_repository.py` (vendor audit RPC adapter)
- `backend/app/services/vendor/vendor_service.py` (actor-bound deactivate/block/unblock, fallback preserved)
- `backend/app/services/vendor/vendor_credit_service.py` (prefer the three audited credit RPCs, keep DI fallback)
- `backend/app/routers/vendors.py` (pass verified actor; removed duplicate best-effort deactivate audit)

The new RPCs are `SECURITY DEFINER` and pin
`search_path=pg_catalog, public`. The payment and vendor-lifecycle RPCs recheck
active actor membership and current role/profile permission, revoke execution
from `public`, `anon` and `authenticated`, and grant `service_role` only. The
vendor-credit RPCs additionally enforce `auth.uid() = p_actor_id` for ordinary
callers and grant execute to `authenticated, service_role`; their migration
sorts after the caller-permission lockdown so the explicit grants survive.
Audit insertion failure aborts the whole transaction. No existing migration was
modified.

## Verification actually run

Focused new tests, from `backend/` with inert local settings and disposable
PostgreSQL 16.15 (private Unix socket, TCP disabled):

```bash
INVOIA_ENV_FILE=/dev/null SECRET_KEY=local-test-secret \
SUPABASE_URL=http://127.0.0.1:1 SUPABASE_ANON_KEY=local-anon \
SUPABASE_SERVICE_KEY=local-service STRIPE_SECRET_KEY=sk_test_local \
STRIPE_WEBHOOK_SECRET=whsec_local OPENAI_API_KEY=sk-local-test-placeholder \
INVOIA_TEST_PG_BIN=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/postgresql/16/bin \
LD_LIBRARY_PATH=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/x86_64-linux-gnu \
../.venv/bin/python -m pytest -q \
  tests/test_ticket4_ac7_payment_instruction.py \
  tests/test_ticket4_ac7_vendor_lifecycle.py \
  tests/test_ticket4_ac7_mutation_inventory.py
```

Result: **22 passed** (10 payment, 9 vendor lifecycle, 3 inventory), one
unrelated Starlette/httpx deprecation warning.

Regression slice including existing workspace bootstrap and financial plumbing:

```bash
../.venv/bin/python -m pytest -q \
  tests/test_ticket4_ac7_payment_instruction.py \
  tests/test_ticket4_ac7_vendor_lifecycle.py \
  tests/test_ticket4_ac7_mutation_inventory.py \
  tests/test_ticket4_ac7_atomic_workspace.py \
  tests/test_ticket4_workspace_bootstrap_postgres.py \
  tests/test_vendor_import_contract.py \
  tests/test_ticket4_ac7_financial_plumbing.py
```

Result: **41 passed**, one upstream deprecation warning.

Migration manifest:

```bash
env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py
```

Result: `[OK] manifest OK: 52 migrations listed in lexical order`; remote
comparison skipped because no staging URL was configured.

The payment PostgreSQL cases cover success audit content, idempotent replay,
same-key/different-document rejection, audit-failure rollback of instruction and
event, foreign/missing document equivalence, foreign vendor rejection, inactive
actor denial, and service-only ACL/search-path/security-definer state. Vendor
cases cover deactivate/block/unblock before-after audit, required block reason,
duplicate no-op behaviour, audit rollback, foreign/missing equivalence, inactive
actor denial, ACL state, and service RPC wiring.

## Residual AC7 gaps

Re-verified against the worktree on 2026-12-03. Several rows above are stale:
those boundaries now call audited RPCs, not direct writes.

- Both new RPCs are **undeployed**; no staging/hosted readback or HTTP/MFA
  exercise was performed in this slice.
- **No longer direct writes** (verified in `backend/app/services/`): vendor
  create/update (`create_vendor_with_audit`, `update_vendor_with_audit`), vendor
  preferred (`set_preferred_with_audit`), vendor credits (three RPCs),
  purchase orders (`create_purchase_order_with_audit`,
  `update_purchase_order_with_audit`), goods receipts
  (`record_goods_receipt_with_audit`, `void_goods_receipt_with_audit`) and
  document capture edits (`ticket4_update_document_capture`).
- **Vendor W-9 / bank-change is not an unmigrated gap:**
  `VendorControlsService` is unconditionally fail-closed with a non-retryable
  403 and initializes no persistence. That is the approved deferred-product
  decision, not an audited mutation waiting to be written.
- The payment transition path writes the immutable
  `payment_instruction_events` trail but not a parallel `audit_logs` row for
  ordinary status changes. Whether the events table alone satisfies "durable
  audit event" is a product/audit-architecture decision, not implemented here.
- Reason/source/correlation envelope propagation remains open as recorded in
  `ap-rule-audit-verification.md`; this document does not claim it is closed.
- The inventory test proves direct-write denial/failure is not swallowed at the
  service boundary; it does not substitute for an audited RPC or a deployed
  caller-mode HTTP matrix.
