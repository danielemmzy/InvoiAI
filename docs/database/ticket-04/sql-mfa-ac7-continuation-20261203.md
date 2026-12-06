# Ticket 4 — SQL guard, financial MFA and AC7 continuation (2026-12-03)

Scope: local backend only. No hosted write, deployment, commit, push, merge or
production/staging mutation. The inherited dirty worktree was preserved; no
reset, clean, stash or revert was used. Ticket 4 remains **OPEN**; this is an
execution record, not an acceptance certificate.

Contract detail and the bypass table are in
[human-decision-guard-20261203.md](human-decision-guard-20261203.md). Safe
defaults for unresolved AP contracts are in
[ap-contract-defaults-20261203.md](ap-contract-defaults-20261203.md).

## What this slice adds

1. **Permission-based financial MFA.** `require_fresh_financial_mfa`
   (`backend/app/core/mfa.py`) checks the effective permission set, not a role
   name. It covers `approvals:approve`, `ap:approve`/`ap:reject`,
   `payments:approve`, `payments:authorize` and `payments:override`. It is
   attached to the human decision route and the payment evaluation, initiate,
   instruction create, cancel, reconcile and override routes. Ordinary
   `finance:view` / `finance:manage` does not trigger it.
   The bank-change verification route is a deferred/disabled surface today; when
   it is enabled it must use the same step-up (see the contract defaults).
2. **Forward-only direct-write guard.**
   `backend/migrations/20261203_ticket4_approval_rule_action_guard.sql` adds a
   `BEFORE INSERT OR UPDATE OF actions` trigger on `ap_approval_rules`. It
   rejects `auto_approve`/`auto_reject` with SQLSTATE `23514` and
   `HUMAN_DECISION_REQUIRED`; `block`, `[]` and `NULL` remain valid. It does not
   rewrite existing rows, and the function is revoked from
   `public`/`anon`/`authenticated`.
3. **Block-path end-to-end tests.**
   `backend/tests/test_ticket4_block_path_e2e.py` proves that a rule `block`
   through `APApprovalBridge` persists only the review hold (no document update,
   no sync) and that `PaymentApprovalService.initiate` transitions to `BLOCKED`
   without evaluating authorization or executing a provider instruction.
4. **Direct-table trigger tests.**
   `backend/tests/test_ticket4_approval_rule_action_guard.py` exercises insert,
   update, a legitimate `block`/`[]`/`NULL` row, and a `service_role` insert in
   disposable PostgreSQL.
5. **Manifest.** `backend/schema.sql` lists the new migration; the local
   manifest check reports 70 entries.

## Verification (local, 2026-12-03)

`backend/.env.test` is absent, so values were supplied inline. Disposable
PostgreSQL 16 binaries were taken from the approved portable cache.

### Full suite with disposable PostgreSQL

```bash
cd backend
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

Result: **1875 passed, 1 skipped, 1 upstream Starlette warning, 120.82s**.
The one skip is `tests/test_live_staging_ticket4_api.py`, which requires an
explicit `INVOIA_STAGING_LIVE_TESTS=1` opt-in. Skipped is not passed.

### Focused human/MFA/block/guard suite

```bash
cd backend
LD_LIBRARY_PATH=... INVOIA_TEST_PG_BIN=... <same inline env> \
../.venv/bin/python -m pytest -q \
  tests/test_ticket4_human_decisions.py \
  tests/test_mfa_security.py \
  tests/test_ticket4_block_path_e2e.py \
  tests/test_ticket4_approval_rule_action_guard.py \
  -p no:cacheprovider
```

Result: **42 passed**.

### Executed SQL modules (no skips)

```bash
cd backend
LD_LIBRARY_PATH=... INVOIA_TEST_PG_BIN=... <same inline env> \
../.venv/bin/python -m pytest -q \
  tests/test_ticket4_ac7_approval_transactions.py \
  tests/test_ticket4_approval_rule_postgres.py \
  tests/test_ticket4_approval_rule_action_guard.py \
  -p no:cacheprovider
```

Result: **56 passed** — 32 approval-transaction cases, 20 rule-RPC cases and 4
direct-table trigger cases. These modules actually connect to the disposable
PostgreSQL server; they are not skipped and not mocked.

### Wider approval/payment/routing regression

```bash
cd backend
LD_LIBRARY_PATH=... INVOIA_TEST_PG_BIN=... <same inline env> \
../.venv/bin/python -m pytest -q \
  tests/test_ticket4_human_decisions.py \
  tests/test_ap_routing_engine_rules.py \
  tests/test_ticket4_ac7_approval_plumbing.py \
  tests/test_approval_queue_pagination.py \
  tests/test_approval_rules_configuration.py \
  tests/test_ticket4_approval_rule_http.py \
  tests/test_ticket4_approval_rule_postgres.py \
  tests/test_ticket4_ac7_approval_transactions.py \
  tests/test_ticket4_block_path_e2e.py \
  tests/test_ticket4_approval_rule_action_guard.py \
  tests/test_ticket4_ac8_package.py \
  -p no:cacheprovider
```

Result: **124 passed**.

### Without PostgreSQL binaries (skip accounting)

```bash
cd backend
SECRET_KEY=... <same inline env, no INVOIA_TEST_PG_BIN> \
../.venv/bin/python -m pytest -q -rs -p no:cacheprovider
```

Result: **756 passed, 1,120 skipped**. Of the skips, 1,119 report
“Disposable PostgreSQL binaries are not installed” and 1 is the live-staging
opt-in. These are environment skips, not passes. The collected total (1,876)
matches the PostgreSQL run, so the earlier 1,837-passed baseline differs by
environment availability, not by lost tests.

### Static checks

```bash
cd backend
../.venv/bin/ruff check \
  app/core/mfa.py app/routers/approvals.py app/routers/ap_workflow.py \
  tests/test_mfa_security.py tests/test_ticket4_block_path_e2e.py \
  tests/test_ticket4_approval_rule_action_guard.py
```

Result: **All checks passed**.

```bash
cd /home/developer/InvoiAI
python3 scripts/check_migration_parity.py
git diff --check
```

Result: manifest OK (**70 migrations**, lexical order); staging comparison
skipped because `$STAGING_DATABASE_URL` is not configured; `git diff --check`
clean.

## Hosted migration status (read-only)

The available Supabase MCP targets were queried read-only. On both staging
(`woobcttpojvnegwnheds`) and the production target:

- `to_regprocedure('public.ticket4_approval_rule_actions_are_human_safe()')`
  returned `NULL`;
- `to_regclass('public.ap_approval_rules')` exists, but the new trigger is
  absent;
- the migration ledger has **0** `20261203` entries.

Earlier inspection also found that the modified `20261202` approval RPCs are
absent on both targets (staging ledger has 5 older `20261202` entries but not
those RPCs; production has 0 `20261202` entries). Conclusion: no applied
migration history was rewritten. The new guard is a separate forward-only
migration for environments that later apply the 2026-12-02 chain.

## Remaining limits

- The new migration and trigger are **undeployed**. Hosted definitions, ACLs and
  runtime behavior are not certified.
- MFA step-up was verified at the dependency and HTTP-seam level, not against a
  live Supabase session with a real AAL2 factor.
- AC2/AC3/AC4/AC6/AC8 remain partial/blocked as recorded in the acceptance
  checklist; unresolved state/dispatch/reset/provider contracts remain.
- No commit, push, merge, deployment or hosted write was performed.
