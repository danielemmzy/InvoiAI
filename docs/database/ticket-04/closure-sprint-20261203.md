# Ticket 4 — closure sprint evidence

2026-12-03. Branch `feat/backend-implementation-cloud`, HEAD `a9caf89`, dirty
worktree preserved. Staging `woobcttpojvnegwnheds` only; production untouched.
No write, apply, deploy, commit or push was performed.

## 1. Staging identity and ledger — verified read-only

`scripts/ticket4_staging_preflight.py` now passes against the dedicated
`backend/.env.staging.local`:

```
PASS: exact staging endpoint, hostname-verified TLS, PostgreSQL 17.12, read-only snapshot export
and checked 17-row ledger fingerprint. No backup or restore was attempted.
```

TLS is `verify-full` against the Supabase Root 2021 CA (SHA-256
`80:70:25:AD:…:E6:CA:FA`), mounted outside the repository at
`~/.local/share/invoiai/ticket4-recovery/ca/supabase-root-2021.crt`. Supplying
`--tls-ca-file` is what the earlier failing run was missing; no credential was
changed, printed or stored in the repo.

## 2. Pending migration set — independently re-verified, one defect found

New `scripts/ticket4_migration_audit.py` (read-only) recomputes order, per-file
SHA-256 and the ordered digest from the inventory, strips comments/literals,
and scans for destructive, locking and privilege-widening statements. Run with
`--psql` it also asks the target whether each referenced `public` relation
exists.

Result: **31 files, 0 blocking findings, 35 referenced relations**, with 19
review-class items (2 row deletes inside audited RPC bodies, 14 `drop policy`
idempotent rebuilds, 5 `drop trigger`, 2 index builds, 1 capture-trigger
rebuild). No `drop table`, `drop column`, `truncate`, column type change, RLS
disable, or grant to `anon`/`public` anywhere in the set.

**Defect found and fixed.** `ticket4_update_document_capture` still contained a
static `exists(select 1 from public.document_match_allocations …)` in its
capture-conflict guard. The migration applied fine, but plpgsql resolves
relations at execution time, so the RPC would have raised `42P01` on the first
call against the deployed allocation design. It now calls
`ticket4_document_has_allocations(p_org_id, p_document_id)`, which is the same
conservative "allocation exists" block across the repo table and the three
deployed allocation tables.

New ordered pending digest:
`b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522`
(supersedes `7f254ac0…589b`; the previous value is retained in the inventory).
Rehearsal was re-run after the fix: **31/31 applied in order, no prerequisite**,
91 tables, 237 public functions, 17 `ticket4%` triggers, ledger 17. Post-run
catalog: `ticket4_update_document_capture` body contains the helper call and no
missing-table reference; **0** SECURITY DEFINER functions lack a pinned
`search_path`.

Regression: `test_ticket4_allocation_design_compat.py` (7 cases),
`test_ticket4_migration_audit.py` (7 cases).

## 3. Staging audit metadata and reference integrity — verified read-only

Catalog-only queries against staging returned:

- `audit_logs` indexes: `idx_audit_org(org_id, created_at DESC)`,
  `idx_audit_user(user_id, created_at DESC)`,
  `idx_audit_resource(org_id, resource_type, resource_id)`,
  `idx_audit_action(org_id, action, created_at DESC)`,
  `idx_audit_request(request_id) WHERE request_id IS NOT NULL`.
- `audit_logs` metadata columns: `diff`, `metadata`, `request_id`, `session_id`,
  `ip_address`, `user_agent`, `browser`, `device_type`, `os`, `country`, `city`,
  `ai_triggered`, `ai_model_used`, `ai_prompt_version`, `ai_job_id`.
- **164 validated public foreign keys, 0 unvalidated**, ledger **17**.

Data-preservation baseline (repeatable-read, read-only, aggregate counts only):
`documents`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`,
`document_po_line_allocations`, `document_receipt_line_allocations`,
`invoice_codings`, `approval_workflows`, `payment_instructions` are **all 0**
on staging today. The post-apply check therefore requires all nine to stay 0
(and `audit_logs` to stay unchanged by the migration session). This also means
hosted synthetic testing cannot collide with customer data.

This is metadata presence, not a performance measurement. No index-tuning or
latency claim is made. The two payment-event indexes are part of the pending
delta and are proven only on the disposable cluster
(`test_ticket4_payment_event_indexes.py`).

## 4. Locally implemented and tested this sprint

| Area | Change | Cases |
|---|---|---|
| AC2 | `build_context` filtered a revoked membership out of the headerless path. Before the fix, omitting `X-Org-Id` returned a full context for a deactivated membership; only the explicit-org path checked `is_active`. Inactive and absent now deny identically. | new `test_ticket4_ac2_session_revocation.py` (6) |
| AC4 | Eight-family worker provenance matrix: document processing (six entrypoints + bill-sync org derivation), approval, vendor/memory, accounting, org-wide schedules, scheduled payment, notification, audit. Every case proves the org comes from the stored row and that the job signature has no tenant field to forge. | new `test_ticket4_ac4_worker_provenance_matrix.py` (16) |
| AC6 | Added storage/intelligence, xlsx export and AP-run denial pairs; an owned intelligence request signs only the stored object path and ignores a caller-supplied `path` parameter. | `test_ticket4_ac6_non_disclosure_matrix.py` (8 total) |
| AC7 | Locked the four deferred-contract denials (no lookup, no state, no dispatch, foreign == missing) and proved the bill-sync adopt-on-ambiguous-failure handoff. | new `test_ticket4_ac7_deferred_contract_gates.py` (4) |
| AC8 | `scripts/ticket4_migration_audit.py`; AC8 package re-run: 73 migrations, ordered, 40 Ticket 4-tagged, 0 errors. | `test_ticket4_migration_audit.py` (7) |
| Hosted prep | `scripts/ticket4_hosted_matrix.py`: 14-row two-tenant plan, plan-mode default, staging-only guard, single run prefix, `finally` cleanup. Execution path is **unexecuted**. | new `test_ticket4_hosted_matrix.py` (7) |

## 5. Verification actually run

- Full backend suite with disposable PostgreSQL 17.12:
  **1980 passed, 1 skipped** — the skip is the opt-in
  `test_live_staging_ticket4_api.py`.
- `ruff check backend scripts`: clean.
- `git diff --check`: clean.
- Isolated rehearsal: **31/31 PASS**, no prerequisite.
- Staging preflight: PASS (read-only snapshot, ledger 17).
- AC8 package: 73 migrations ordered, 0 errors.

## 6. Still not verified

- Any hosted API/storage/worker/Auth call: the matrix runner has never been
  executed, and no staging session, bucket object or worker sink was touched.
- Final ACL/ownership state after apply: the rehearsal used
  `pg_restore --no-owner --no-privileges`, so §8 catalog readback on the real
  target is still required.
- AC7 submission/waiver/dispatch/provider contracts: blocked on the decisions in
  `decision-contracts-20261203.md`.

## 7. Second pass — 2026-12-03 (continuation)

Re-verified after the continuation, no migration was applied and no staging write
was made.

**Credential gap (the only blocker for hosted execution).**
`backend/.env.staging.local` currently holds a single bare PostgreSQL URI
(owner-only `0600`) and no dotenv keys. The hosted matrix therefore cannot run.
The exact private names required are `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_KEY`, `SECRET_KEY`, `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`; the first three are validated by
`scripts/ticket4_hosted_matrix.py`, and the last three are required fields of
`app.core.config.Settings`, so the API cannot even import without them. The
staging file must be replaced in place (keeping the database URI line that the
preflight consumes) — not duplicated elsewhere. Validation is name-only:
`awk -F= '/^[A-Za-z_][A-Za-z0-9_]*=/{print $1}' backend/.env.staging.local`.

**AC3 symmetric matrix finalized locally.** The real-PostgreSQL two-tenant test
now proves both directions for all eight row families (documents, line items,
approval workflows, vendors, purchase orders, vendor credits, credit
applications, credit events) plus storage objects, instead of asserting the full
matrix only for tenant A. Focused run: 20 passed
(`ac3` + `ac2_session_revocation` + `ac6_non_disclosure` + `ac7_deferred_gates`).

**AC3 staging catalog invariant (read-only).** Using the same hostname-verified
TLS endpoint and a read-only transaction:

- 66 `public` base tables carry `org_id`.
- **0** of them have RLS disabled.
- 36 have an org-scoped policy (`org_id` in `qual`/`with_check`).
- 3 are user-scoped by design: `chat_sessions`, `chat_messages`, `tool_calls`
  (`user_id = auth.uid()`).
- 27 have RLS enabled and **no** policy, i.e. deny-all to `authenticated`
  (service/API-only tables such as `invoice_exceptions`,
  `payment_authorizations`, `ap_approval_groups`, `chart_of_accounts`,
  `matching_tolerances`, `sod_rules`).

That is a catalog-level completeness check, not a behavioural proof; the
behavioural proof is the local row-level matrix above, and hosting it remains an
AC3 gate.

**Re-verification (all independent of credentials).**

- `scripts/ticket4_migration_audit.py`: **31 pending files, 0 blocking**, 35
  public relations referenced, 23 review-class items (14 `drop policy`, 5
  `drop trigger`, 2 index builds, 2 row deletes inside audited RPC bodies; the
  rest guarded optional relations).
- Isolated rehearsal re-run: **31/31 applied in order**, 91 tables, 237 public
  functions, 17 `ticket4%` triggers, ledger 17.
- Staging preflight with `--probe-database` and `--tls-ca-file`: **PASS**
  (PostgreSQL 17.12, repeatable-read read-only snapshot, 17-row ledger
  fingerprint).
- Full backend suite: **1980 passed, 1 skipped** (opt-in live staging test).
- `ruff check backend scripts`: clean. `git diff --check`: clean.

**AC7.** Not advanced by this pass. The documented contract is implementable,
but `start_approval_workflow_with_audit` does not move `documents.ap_status`,
re-check coding/exception state, or implement replay, and adding an unproven
finance transaction to the pending delta would put the approved-ordering rollout
at risk. Decision 1 in `decision-contracts-20261203.md` is unchanged and remains
the gate.
