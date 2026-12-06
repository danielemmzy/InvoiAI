# Ticket 4 — staging rollout: verified remediation plan

2026-12-03. Staging `woobcttpojvnegwnheds`, PostgreSQL 17.12. **Nothing here has
been applied to staging.** This document replaces the earlier "prerequisite plan
needs owner approval" blocker with a measured conclusion.

## 1. What the blocker actually was

The earlier rehearsal failed at position 19 with:

```
20261202_ticket4_zzz_document_capture_audit.sql:32:
relation "public.document_match_allocations" does not exist
```

The first reading was "staging is missing historical migrations
`20261110_purchase_order_lines_and_atomic_receipts.sql` and
`20261111_document_match_allocations.sql`, so they must be replayed first".
Replaying `20261111_…` on the restored snapshot then failed at its own line 418
(`column pol.line_number does not exist`). **That remediation was wrong.**

Read-only inspection of the deployed target and of `PRODUCTION_REPAIR_20261117.sql`
(decision D4, §5.1) shows the deployed product intentionally runs a *different*
purchase-order/allocation design:

| Repo (Ticket 21/22 package, never applied) | Deployed target (staging and production) |
|---|---|
| `public.document_match_allocations` | `public.document_po_line_allocations`, `public.document_receipt_line_allocations`, `public.document_purchase_order_allocations` |
| `record_goods_receipt(...)`, `void_goods_receipt(...)` | `create_goods_receipt_atomic(...)`, `void_goods_receipt_atomic(...)` |
| `purchase_order_line_balances(...)` as a function | `purchase_order_line_balances` as a **view** |
| `purchase_order_lines.line_number` | `purchase_order_lines` has `description, sku, quantity_ordered, …`, no `line_number` |

Applying the Ticket 21/22 files would have overwritten live function bodies and
added a same-named function beside the view. **That was correctly rejected.**

The defect was therefore in *our own* Ticket 4 delta, not in the baseline: three
new migrations hard-referenced a table that exists in neither design.

## 2. The fix (in the migration set, not by replaying history)

| File | Change |
|---|---|
| `20261202_ticket4_zzz_document_capture_audit.sql` | trigger loop skips relations absent via `to_regclass`; adds `public.ticket4_document_has_allocations(uuid,uuid)` which checks the repo table *and* the three deployed allocation tables; trigger loop now also locks the deployed allocation children |
| `20261202_ticket4_zzzz_document_actions.sql` | same `to_regclass` guard; blocked-state check calls the helper instead of selecting the missing table |
| `20261203_ticket4_select_invoice.sql` | blocked-state check calls the helper |
| `20261202_ticket4_zzz_document_capture_audit.sql` (second pass) | `ticket4_update_document_capture` had one remaining **runtime** reference to the repo-only table inside its capture-conflict guard. The file applied, but the RPC would raise `42P01` on first call. It now calls the helper. Found by the relation probe in `scripts/ticket4_migration_audit.py` |
| `scripts/ticket4_migration_audit.py` | read-only audit: order, per-file hash, recomputed digest, destructive/locking/ACL scan, optional relation-existence probe (`--psql` + caller's `PG*` env) |
| `backend/tests/test_ticket4_allocation_design_compat.py` | disposable-PostgreSQL regression: migration applies with no repo table, helper reads each deployed table, helper reads the repo table when present, orphan allocation rows denied, helper is owner-only, RPC body has no static reference to the missing table |

No historical migration was rewritten. No Ticket 21/22 file was applied. No
staging object was created or dropped.

## 3. Rehearsal result after the fix

`scripts/ticket4_db_recovery.py rehearse --clone-from invoiai_t4 --database invoiai_t4_rehearsal`
against the isolated restore of the staging snapshot, with **no `--prerequisite`**:

| Measure | Before delta | After 31 files |
|---|---|---|
| public tables | 91 | 91 |
| public functions | 193 | 237 |
| non-internal triggers | 35 | 52 |
| `ticket4%` triggers | 0 | 17 |
| ledger rows | 17 | 17 (not fabricated) |

31/31 files applied in exact inventory order, `ON_ERROR_STOP=1`, no skipped or
forced statement. Ordered digest verified against the worktree before the run.
After the capture-RPC fix the digest is
`b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522` and the
rehearsal was re-run to the same result (91 tables, 237 functions, 17 `ticket4%`
triggers, ledger 17). Catalog readback on the rehearsed database: the capture
RPC body contains the helper call and no `from public.document_match_allocations`;
**0** SECURITY DEFINER functions lack a pinned `search_path`.

Static audit (`scripts/ticket4_migration_audit.py --psql …` against the
pre-delta restore): 31 files, 0 blocking findings, 35 referenced relations.
19 review items: 2 org-scoped row deletes inside audited RPC bodies
(`mutate_approval_rule_with_audit`, `ticket4_update_document_capture`), 14
idempotent `drop policy`, 5 `drop trigger`, 2 index builds, 1 capture-trigger
rebuild. No `drop table`, `drop column`, `truncate`, column type change, RLS
disable or grant to `anon`/`public`.

## 4. Preconditions for the real staging apply

1. Re-verify project identity `woobcttpojvnegwnheds` and PostgreSQL 17.12
   immediately before applying; abort on any other ref.
2. Re-verify the ordered digest of the 31 files still matches the inventory
   (`ordered_pending_digest_sha256`) by running
   `python scripts/ticket4_migration_audit.py`; it must print `0 blocking`.
   Any local edit invalidates the digest.
3. Take a fresh verified backup; the encrypted `staging-20261203T120212Z-b915e40d4b`
   archive is the current restore point but predates any further staging change.
4. Confirm the ledger is still 17 rows with fingerprint
   `3391fd558278e502e676f0b98adb4946`. A different count means someone else
   applied something and the delta must be recomputed.
5. Confirm the four excluded files stay excluded — `20261202_ticket4_settings_audit.sql`,
   `20261203_email_otp_hardening.sql`, `20261203_ticket4_legacy_function_grants.sql`
   and `20261203_ticket4_public_truncate_guard.sql` are already installed on
   staging; do not replay them.
6. Apply as one reviewed, timestamped migration-owner session; no
   failure-injection triggers on staging.

## 5. Expected schema changes

Additive only. The delta adds no public table. It adds 44 public functions
(including 21 `ticket4%` helpers/RPCs), 17 `ticket4%` triggers on existing
finance tables (including the three deployed allocation tables), RLS policies
plus explicit grants for caller-mode reads, and pinned `search_path` /
`SECURITY DEFINER` hardening on existing functions.

Known `create or replace` targets — these **replace** existing bodies and are the
only non-additive effect:
`update_organization_settings_with_audit`, `remove_org_member_with_audit`,
`ticket4_policy_merge`, and the legacy AP helpers rewritten by
`20261202_ticket4_z_caller_permissions.sql`. Their previous bodies are inside
the encrypted backup.

## 6. Data-preservation checks

Run before and after; every count must be unchanged except `audit_logs`, which
may grow only from the migration session itself (it should not):

```sql
select 'documents', count(*) from public.documents
union all select 'purchase_orders', count(*) from public.purchase_orders
union all select 'purchase_order_lines', count(*) from public.purchase_order_lines
union all select 'goods_receipts', count(*) from public.goods_receipts
union all select 'document_po_line_allocations', count(*) from public.document_po_line_allocations
union all select 'document_receipt_line_allocations', count(*) from public.document_receipt_line_allocations
union all select 'invoice_codings', count(*) from public.invoice_codings
union all select 'approval_workflows', count(*) from public.approval_workflows
union all select 'payment_instructions', count(*) from public.payment_instructions
order by 1;
```

The delta contains no `truncate`, no `delete from public.`, no `drop table` and
no column type change. `TRUNCATE` privileges on 42/43 public tables are revoked
by the already-applied guard file; the delta does not re-grant them.

## 7. Rollback limitations

- The delta is not cleanly reversible by a single script. Restoring the previous
  function bodies requires the encrypted backup (private key held externally).
- Reverting the caller-mode RLS policies/grants by hand would re-open the
  privileged direct-write surface; **do not** "roll back" by restoring the old
  ACLs.
- New triggers can be dropped individually; new functions can be dropped, but
  any application code already calling them would fail closed (403/409), not
  silently fall back.
- Because the apply is additive and transactional per file, a failure at file
  *n* leaves files 1…*n*−1 applied. Resume from the failure point only after
  diagnosing it; never re-run a partially applied file blindly.

## 8. Post-migration verification (catalog only)

```sql
-- ledger must be 17 + 31 = 48 after the rollout
select count(*) from supabase_migrations.schema_migrations;

-- every expected helper exists exactly once with a pinned search_path
select p.oid::regprocedure, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'ticket4%'
 order by 1;

-- 17 ticket4 triggers, none on a table that does not exist
select tgrelid::regclass, tgname from pg_trigger
 where not tgisinternal and tgname like 'ticket4%' order by 1,2;

-- no anonymous/PUBLIC execute on the new SECURITY DEFINER surface
select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef
   and (has_function_privilege('anon', p.oid, 'EXECUTE')
        or has_function_privilege('public', p.oid, 'EXECUTE'))
 order by 1;

-- the deployed allocation tables carry the capture lock
select tgrelid::regclass from pg_trigger
 where not tgisinternal and tgname = 'ticket4_capture_document_lock' order by 1;
```

Then re-run the data-preservation counts from §6.

## 8b. Independent audit command (read-only)

```bash
# worktree only: order + hashes + digest + statement scan
python scripts/ticket4_migration_audit.py

# add a relation-existence probe against any read-only target
PGHOST=… PGPORT=5432 PGUSER=… PGDATABASE=postgres \
  python scripts/ticket4_migration_audit.py --psql "$(command -v psql)"
```

Exit status is 0 only when there is no blocking finding. It writes nothing and
prints no credential.

## 9. Honest limitations of this plan

- The rehearsal restored with `pg_restore --no-owner --no-privileges`, so it
  proves DDL ordering and catalog compatibility, **not** the final ACL/ownership
  state. The post-migration checks in §8 are what close that gap on the real
  target.
- `supabase_vault 0.3.2` remains unreproducible on stock PostgreSQL. The delta
  and the application contain no `vault` dependency
  (`backend/tests/test_ticket4_db_recovery_vault.py`), so this cannot block
  Ticket 4; it is not claimed as tested.
- A local rehearsal is not hosted evidence. Applying this delta still requires
  explicit owner approval.
