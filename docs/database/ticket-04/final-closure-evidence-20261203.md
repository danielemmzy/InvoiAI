# Ticket 4 — final continuous-run evidence (2026-12-03, AC8 delta + legacy grants)

Branch `feat/backend-implementation-cloud`, HEAD `a9caf89`, uncommitted worktree
preserved (218 status entries before this slice). No commit, push, merge,
deployment, hosted write, migration apply or production access. Ticket 4
remains OPEN.

## 1. GitHub (read-only MCP)

- Authenticated as `danielemmzy`; repository `danielemmzy/InvoiAI`.
- PR **#9** is open, head `feat/backend-implementation-cloud` @ `a9caf895`, base
  `main` @ `7e0c717e`.
- Check runs on `a9caf895`: Backend, Frontend, both Docker builds, Vercel and
  GitGuardian all succeeded (2026-12-01). This certifies only the committed
  tree, not the dirty worktree.
- `.github/workflows/backend-ci.yml` runs `ruff check .` and `pytest --cov=app`
  with placeholder Supabase credentials and **no** `INVOIA_TEST_PG_BIN`. The
  disposable-PostgreSQL tests therefore skip in CI; a green Backend job is not
  SQL-boundary evidence. The workflow triggers on `main`, `feature/**` and PRs
  to `main`; this branch is `feat/**`, so only its PR triggers it.
- The GitHub MCP exposes no workflow-run/job/log tools, so an exact-worktree CI
  run cannot be produced through it.

## 2. Supabase (read-only MCP, staging `woobcttpojvnegwnheds`)

Calls made: `get_project_url`, `list_migrations`, `list_tables`,
`get_advisors` (security/performance), and catalog `execute_sql` SELECTs only.

- Ledger: **14** rows (baseline + 13 incremental). Repository: **71** files.
- Delta: **34** unapplied files — `20261130_atomic_member_removal_audit.sql`
  and all **33** `20261202_ticket4_*` / `20261203_ticket4_*` files. The exact
  list, ordering, impacts and readback plan are in
  `ac8-deployment-delta-20261203.md`.
- Of the **46** functions created/replaced by those files, only three
  pre-existing names exist on staging (`remove_org_member_with_audit`,
  `ticket4_policy_merge`, `update_organization_settings_with_audit`); **43 are
  absent**. `ticket4%` triggers: **0**.
- Catalog: 91 public tables, 91 with RLS, 46 with policies, 64 policies, 0
  write grants to `anon`/`authenticated`.
- Exactly **six** public SECURITY DEFINER functions were executable by
  `anon`/`authenticated`: `get_org_context`, `handle_new_user`, both
  `claim_notification_deliveries` overloads,
  `recover_stale_notification_deliveries`, `is_active_org_member`,
  `is_org_admin`. See `legacy-function-grant-hardening-20261203.md`.

Production was not modified; it remains out of scope for this plan.

## 3. Implementation delta (local, uncommitted)

1. `backend/migrations/20261203_ticket4_legacy_function_grants.sql` — new,
   forward-only, idempotent: pins `search_path` on the six legacy helpers and
   removes the API-role execute grants (membership helpers keep
   `authenticated` for RLS).
2. `backend/tests/test_ticket4_legacy_function_grants.py` — 8 disposable-
   PostgreSQL cases: per-role execute matrix, search-path pinning, idempotent
   re-apply.
3. `backend/schema.sql` — manifest entry added, keeping lexical order.

No existing behaviour was rewritten and no data migration was added.

## 4. Verification (executed)

| Check | Command | Result |
|---|---|---|
| New grant-hardening tests | `pytest tests/test_ticket4_legacy_function_grants.py -q` | **8 passed** |
| Focused Ticket 4/audit/MFA | `pytest tests/test_ticket4_*.py tests/test_delegation_audit.py tests/test_delegation_audit_postgres.py tests/test_mfa_security.py -q` | **1499 passed** |
| Full backend suite (disposable PG) | `pytest -q` | **1883 passed, 1 skipped** (opt-in live staging), 0 failed |
| Lint | `ruff check app tests` | clean |
| Whitespace | `git diff --check` | clean |
| Manifest/package | `scripts/ticket4_ac8_package.py` | 71 migrations, 39 tagged, ordered, `errors: []`, deployment NOT PERFORMED |

Environment: Python 3.13 virtualenv, disposable PostgreSQL 16 from the
documented cache, inline test secrets, `-p no:randomly`.

## 5. AC ledger after this slice

| AC | State | Basis |
|---|---|---|
| AC1 | PASS (historical) | 91/91 RLS re-observed; no schema change |
| AC2 | PARTIAL/BLOCKED | caller-bound request path and complete legacy grant surface hardened locally; live session/profile/role revocation not run |
| AC3 | PARTIAL/BLOCKED | local matrices only; hosted matrix prepared, not executed |
| AC4 | PARTIAL/BLOCKED | local worker tests only; live queue/worker/sink matrix prepared, not executed |
| AC5 | PASS (historical) | index metadata unchanged |
| AC6 | PARTIAL/BLOCKED | local denial pairs only; hosted HTTP/storage equivalence not run |
| AC7 | PARTIAL | automatic approve/reject closed in all paths; direct rule-table trigger and legacy grant hardening local; 34-file RPC slice undeployed |
| AC8 | PARTIAL | delta now measured exactly; deployment/readback/runtime pending |

## 6. Explicit non-claims

- No hosted write, apply, deployment, runtime API/worker/storage call or CI run
  for this worktree.
- No skips counted as passes; the single skip is the opt-in live staging module.
- No automatic approve/reject path was added or enabled.
- No commit/push/PR change was made.
