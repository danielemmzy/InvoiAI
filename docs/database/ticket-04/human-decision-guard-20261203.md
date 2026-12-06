# Ticket 4 — human financial-decision guard (2026-12-03)

Scope: local backend only. No hosted write, deployment, commit, push, or
production/staging mutation. Inherited dirty worktree preserved; no
reset/clean/stash.

## Contract enforced

Financial approval and rejection are human decisions. Automation may only place
a nonterminal review hold (`block`). The canonical error is
`HUMAN_DECISION_REQUIRED`, and it is raised before any workflow, step, document,
payment instruction, history, audit, dispatch, or provider mutation.

### Bypasses found and closed

| Path | Before | After |
|---|---|---|
| AP rule create/update (`ApprovalRuleService._validate_actions`) | Accepted `auto_approve` / `auto_reject` | Rejected before persistence; `block` remains the only terminal rule action |
| Routing engine legacy rules | Returned an auto `approve` / `reject` decision | Raises `HUMAN_DECISION_REQUIRED`; `block` still returns a hold |
| Approval bridge `_apply_auto_decision` | Could persist a human decision substitute | Refuses non-`block`; persists only the review hold through the audited RPC |
| Payment approval `_apply_auto_decision` | Could approve, authorize, and execute a payment | Refuses non-`block`; only transitions to `BLOCKED` |
| `ApprovalEngine.auto_approve` / `auto_reject` | Mutated the workflow to a terminal state | Always raise `HUMAN_DECISION_REQUIRED`; no workflow read or mutation |
| Approval worker (`ApprovalWorker`) | Contained an automatic decision branch | Removed; workers never approve or reject |
| SQL `mutate_approval_workflow_with_audit` | `auto_approve` / `auto_reject` changed workflow status | Raises `HUMAN_DECISION_REQUIRED` before history/audit |
| SQL `apply_approval_auto_decision_with_audit` | `approve` / `reject` changed document AP state | Only `block` is accepted; sets `ap_status='on_hold'` |
| SQL `mutate_approval_rule_with_audit` | Stored prohibited actions | Raises `HUMAN_DECISION_REQUIRED` on create and update |
| Direct table/service-role write to `ap_approval_rules` | Could persist `auto_approve` / `auto_reject` outside the RPC | New forward-only trigger rejects those actions; `block`, `[]` and `NULL` remain valid |
| Human decision HTTP route | Permission + tenant only | Fresh step-up required by permission, not by an owner/admin name allow-list |

### MFA policy — every authorised financial approver

`require_fresh_financial_mfa` checks the effective permission set, not the role
name. It applies to:

- `approvals:approve` — owner, admin, approver, finance_manager, ap_manager and
  any custom role granted that permission;
- `ap:approve` / `ap:reject` — finance_manager, ap_manager and custom roles;
- `payments:approve` / `payments:authorize` — payment_approver, finance_manager
  and custom roles;
- `payments:override` — owner and custom roles.

The dependency is attached to the human approval decision and to the payment
authorization evaluation, instruction create, cancel, reconcile and override
routes. Ordinary `finance:view` / `finance:manage` permissions do not trigger
it. A recent AAL2 TOTP timestamp or a valid session-bound recovery step-up is
accepted; otherwise the response is `403 MFA_STEP_UP_REQUIRED`.

### Database defence in depth

`20261203_ticket4_approval_rule_action_guard.sql` adds a `BEFORE INSERT OR
UPDATE OF actions` trigger on `ap_approval_rules`. It rejects
`auto_approve`/`auto_reject` with SQLSTATE `23514` and keeps legitimate review
rules (`block`) working. It does not rewrite existing rows; routing already
fails closed on historical prohibited actions. The migration is additive and
has not been deployed.

### Preserved human behavior

- `POST /api/v2/approvals/{step_id}/decide` still accepts `approved` / `rejected`
  for an authorised approver with `APPROVE_DOCUMENTS`, a matching organisation,
  and a fresh MFA step-up.
- The canonical engine decision and SQL RPC still recheck workflow state, actor,
  SOD rules, current authority, document amount/vendor/currency, and write the
  step, workflow, document AP state, history, and audit in one transaction.
- A rule `block` action still produces a review hold rather than a dead end.
- ERP/dispatch sync still runs only after the committed workflow status is
  `approved`; a refused or blocked automatic decision never reaches it.

## Migration-status inspection (read-only)

The available Supabase MCP targets expose staging and production histories.
Both were queried read-only:

- staging migration ledger: **5** entries with a `20261202` version prefix, but
  none of the modified Ticket 4 approval RPCs exist:
  `to_regprocedure(...)` returned `NULL` for
  `mutate_approval_rule_with_audit`,
  `mutate_approval_workflow_with_audit` and
  `apply_approval_auto_decision_with_audit`;
- production migration ledger: **0** `20261202` entries and the same RPCs are
  absent;
- the new `20261203_ticket4_approval_rule_action_guard.sql` is absent on both.

Conclusion: the modified `20261202` migrations have **not** been applied on the
hosted targets available here, so no in-place migration history was rewritten.
The new guard is a separate forward-only migration for any environment that may
later have the 2026-12-02 chain applied. No source-project MCP target was
available; no source write or deployment is claimed.

## Verification (local, 2026-12-03)

Environment used inline because `backend/.env.test` is absent. Disposable
PostgreSQL 16.15 was supplied by the approved portable binaries:

```bash
LD_LIBRARY_PATH=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/x86_64-linux-gnu \
INVOIA_TEST_PG_BIN=/home/developer/.hermes/cache/scratch/invoiai-pg/usr/lib/postgresql/16/bin \
SECRET_KEY=test-secret \
SUPABASE_URL=http://127.0.0.1:1 \
SUPABASE_ANON_KEY=test-anon \
SUPABASE_SERVICE_KEY=test-service \
STRIPE_SECRET_KEY=sk_test_dummy \
STRIPE_WEBHOOK_SECRET=whsec_dummy \
OPENAI_API_KEY=sk-test-dummy \
../.venv/bin/python -m pytest -q -p no:cacheprovider
```

Results:

- Full backend suite with disposable PostgreSQL: **1875 passed, 1 skipped,
  1 upstream warning**; the one skip is the opt-in live staging module.
  Exact command/results are in `sql-mfa-ac7-continuation-20261203.md`.
- Human decision + MFA + block path + rule guard: **42 passed**.
- SQL approval/workflow/rule guard modules: **56 passed** (32 approval
  transaction, 20 rule RPC, 4 direct-table guard), no skips.
- Without `INVOIA_TEST_PG_BIN`: **756 passed, 1,120 skipped** (1,119 report
  “Disposable PostgreSQL binaries are not installed”; one live-staging test
  skips). Those are environment skips, not passes.
- `ruff check` on every changed Python file: **All checks passed**.
- `git diff --check`: **clean**.

## Remaining limits

- SQL function and trigger changes are undeployed. If an environment already
  applied the 2026-12-02 migrations, the guarded bodies must be redeployed
  through the approved migration path.
- Hosted/staging human-decision, MFA step-up, worker, and dispatch behavior is
  not certified here.
- Other Ticket 4 criteria (AC2/AC3/AC4/AC6/AC8) remain partial/blocked as
  recorded in the acceptance checklist; this slice closes the automatic
  financial decision bypasses and strengthens the human decision path.
