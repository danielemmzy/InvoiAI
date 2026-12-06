# Ticket 4 AC8 — exact deployment delta and readback plan (2026-12-03)

**Status: NOT DEPLOYED. NOTHING IN THIS DOCUMENT WAS APPLIED.**

Target (read-only inspection only): Supabase staging
`woobcttpojvnegwnheds` (`https://woobcttpojvnegwnheds.supabase.co`).
Production `lyjvctomtlqqqivjjrzc` was not written to and is out of scope for this
plan. Repository: `backend/migrations/`, branch
`feat/backend-implementation-cloud`, HEAD `a9caf89` plus the uncommitted
worktree.

## 1. Observed staging state

`list_migrations` returns **14** ledger rows:

| Version | Name |
|---|---|
| 20261129063805 | invoiai_source_schema_baseline_20261129 |
| 20261129063908 | invoiai_staging_storage_bucket_config |
| 20261129064330 | org_member_rls_recursion_fix_20261129 |
| 20261129085516 | same_org_tenant_foreign_keys_20261129 |
| 20261129170147 | onboarding_workspace_atomic_completion |
| 20261201162950 | atomic_approval_delegation_audit |
| 20261201165822 | atomic_approval_authority_audit |
| 20261201205527 | ticket4_api_table_privileges |
| 20261201210122 | ticket4_role_definition_audit |
| 20261202021754 | ticket4_00_org_role_compatibility |
| 20261202021852 | ticket4_group_role_audit |
| 20261202021939 | ticket4_membership_audit |
| 20261202022040 | ticket4_invitation_audit |
| 20261202023319 | ticket4_settings_audit |

The repository now contains **71** migration files. The single
`invoiai_source_schema_baseline_20261129` row accounts for repository files
1–26 (all migrations up to and including `20261125_*`); staging then applied
files 27, 28, 29, 31, 32, 33, 34, 35, 36, 37 and 38 individually.

## 2. Exact delta — 34 files are not represented in the staging ledger

Ledger-absent, in required apply order:

1. `20261130_atomic_member_removal_audit.sql`
2. `20261202_ticket4_ac7_approval_transactions.sql`
3. `20261202_ticket4_ac7_atomic_workspace.sql`
4. `20261202_ticket4_ac7_financial_audit.sql`
5. `20261202_ticket4_ac7_gl_coding_audit.sql`
6. `20261202_ticket4_ac7_payment_instruction.sql`
7. `20261202_ticket4_ac7_vendor_lifecycle.sql`
8. `20261202_ticket4_approval_rule_audit.sql`
9. `20261202_ticket4_audit_envelope.sql`
10. `20261202_ticket4_request_actor_guard.sql`
11. `20261202_ticket4_security_events.sql`
12. `20261202_ticket4_settings_audit.sql`
13. `20261202_ticket4_workspace_bootstrap_audit.sql`
14. `20261202_ticket4_y_document_caller.sql`
15. `20261202_ticket4_z_caller_permissions.sql`
16. `20261202_ticket4_zz_goods_receipt_audit.sql`
17. `20261202_ticket4_zz_payment_event_audit.sql`
18. `20261202_ticket4_zz_purchase_order_audit.sql`
19. `20261202_ticket4_zz_vendor_credit_audit.sql`
20. `20261202_ticket4_zz_vendor_crud_audit.sql`
21. `20261202_ticket4_zzz_document_capture_audit.sql`
22. `20261202_ticket4_zzz_gl_coding_boundary.sql`
23. `20261202_ticket4_zzz_late_caller_guards.sql`
24. `20261202_ticket4_zzz_vendor_verification_boundary.sql`
25. `20261202_ticket4_zzzz_ap_line_coding.sql`
26. `20261202_ticket4_zzzz_ap_reference_conversion.sql`
27. `20261202_ticket4_zzzz_document_actions.sql`
28. `20261203_ticket4_approval_rule_action_guard.sql`
29. `20261203_ticket4_legacy_function_grants.sql`
30. `20261203_ticket4_manual_chart_of_accounts.sql`
31. `20261203_ticket4_save_coding_rule.sql`
32. `20261203_ticket4_secure_email_address.sql`
33. `20261203_ticket4_seed_chart.sql`
34. `20261203_ticket4_select_invoice.sql`

Ordering is lexical, matching `backend/schema.sql`. `20261203_z*` files must
remain after `20261202_z_caller_permissions.sql`, because the caller-permission
migration revokes all function execution and the later files re-grant only
reviewed entrypoints.

### 2.1 Object-level confirmation

A catalog query for the 46 functions created or replaced by the
`20261130`–`20261203` files returned only three names on staging:

- `remove_org_member_with_audit` (created earlier, present)
- `ticket4_policy_merge` (created earlier, present)
- `update_organization_settings_with_audit` (created earlier, present)

The remaining **43** functions are absent, including `ticket4_assert_caller`,
`ticket4_has_permission`, `ticket4_intake_document`,
`ticket4_save_ap_line_coding`, `ticket4_price…`-family capture/GL/coding RPCs,
every `*_with_audit` AC7 wrapper, and
`ticket4_approval_rule_actions_are_human_safe`. No `ticket4%` trigger exists on
staging (`ticket4_triggers = 0`), so the direct-rule-table guard is not
deployed either.

Catalog summary at inspection time: 91 public tables, 91 with RLS enabled, 46
with at least one policy, 64 policies total, 0 write grants to `anon`/
`authenticated` on public tables.

## 3. Why the delta is not merely cosmetic

- `20261202_z_caller_permissions.sql` revokes all public-schema function
  execution and re-grants a reviewed allow-list. Applying any later file before
  this one would leave its RPCs unusable, and applying an earlier subset without
  it would leave legacy helpers executable.
- `20261203_ticket4_legacy_function_grants.sql` is the independent, forward-only
  close for legacy SECURITY DEFINER helpers that are reachable by `anon`/
  `authenticated` on the baseline (`get_org_context`, `handle_new_user`,
  `claim_notification_deliveries`, `recover_stale_notification_deliveries`) and
  removes `anon` from `is_active_org_member`/`is_org_admin`.
- `20261203_ticket4_approval_rule_action_guard.sql` is the defence-in-depth
  trigger that refuses prohibited automatic approve/reject actions written
  directly by `service_role`. Without it, only Python paths enforce the
  prohibition.
- The `20261202` AC7 wrappers are the atomic mutation surfaces the backend now
  calls. If the API is deployed against an un-migrated database, the affected
  routes fail closed with RPC-not-found rather than silently writing unaudited
  rows — that is the intended failure mode, but it is not a working deployment.

## 4. Prerequisites before any apply

1. Founder approval for hosted writes on staging only, with project identity
   re-confirmed immediately before execution.
2. A clean, committed snapshot of the worktree (currently 218 dirty entries) so
   the applied bytes match a reviewable commit; the hashes in
   `proofs/` must be regenerated from that commit.
3. Confirm `20261130_atomic_member_removal_audit.sql` is `create or replace` /
   idempotent before replaying it, because its function already exists on
   staging without a ledger row. Do not delete the existing ledger history.
4. Local green evidence from the exact tree: full backend suite, focused
   Ticket 4 suite, Ruff, `git diff --check`, and manifest parity. No CI run can
   certify the dirty tree.

## 5. Readback after apply (required, not yet run)

For every applied file, read back the exact definition, security attributes and
ACL:

```sql
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef,
       p.proconfig,
       coalesce(array_to_string(p.proacl, ' | '), '(default)') as acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('ticket4_assert_caller','ticket4_has_permission',
                    'ticket4_intake_document','ticket4_save_ap_line_coding',
                    'mutate_approval_rule_with_audit',
                    'apply_approval_auto_decision_with_audit',
                    'ticket4_approval_rule_actions_are_human_safe')
order by 1, 2;
```

- `has_function_privilege('anon', …, 'execute')` must be false for every guarded
  RPC, and `authenticated` must be false for backend-only helpers.
- `select tgname from pg_trigger where tgname like 'ticket4%'` must return the
  rule-action guard.
- `list_migrations` must show the 34 new ledger rows exactly once, in order.
- A synthetic same-org success and a foreign/missing denial must both be
  exercised through the real API with a fresh-MFA financial approver session;
  catalog presence alone is not acceptance.

## 6. Recovery plan

- Apply inside a transaction per file where the SQL is transactional; on error,
  roll back that file and stop. Do not auto-continue past a failed file.
- Never edit or delete applied ledger rows. Correct forward with a new
  migration.
- Before apply, capture `pg_proc`/`pg_trigger`/`pg_policies` definitions for the
  three pre-existing delta functions so a manual `create or replace` restore is
  possible if a later file regresses them.
- Restore path is definition-level (re-apply the previous body), not a database
  restore; staging has no production data dependency.
- Re-run `list_migrations`, the ACL readback and the synthetic denial checks
  after any restore.

## 7. Explicit non-claims

- No hosted write, migration apply, deployment, CI run or production access was
  performed for this document.
- AC8 remains PARTIAL: the delta is measured and planned, not verified on a
  deployed target.
- Presence of a migration file is not proof of atomicity, hosted compatibility
  or correct ACL; only the section 5 readback plus runtime checks can support
  that claim.
