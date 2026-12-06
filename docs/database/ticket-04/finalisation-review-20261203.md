# Ticket 4 — local release review and staging approval package

December 3, 2026. **OPEN. Do not deploy this review tree.** Ticket 7 is not part of this package.

Later staging checkpoint: [two grant-only migrations applied and verified](staging-grant-deployment-20261203.md). The [reconciled migration inventory](../staging-migration-inventory-20261203.json) supersedes this review's historical pending counts; do not replay the settings migration or the two recorded grant corrections. The remaining Ticket 4 cutover is not deployed.

## Finding and local changes

Staging `woobcttpojvnegwnheds`, PostgreSQL 17.12: 91/91 public tables with RLS, 64 permissive policies (44 applying to PUBLIC; none literally unconditional), four legacy `invoices` storage policies, no `ticket4%` triggers. The older zero-write-ACL claim is incorrect. Effective ACLs: anon INSERT/UPDATE/DELETE/TRUNCATE on 42 tables each; authenticated INSERT/UPDATE/DELETE on 45 tables each and TRUNCATE on 43. The direct TRUNCATE grantees correspond to these counts; owners/service-role retain legitimate access. Row security does not limit TRUNCATE.[2] This is a catalog observation, not a claim that a public REST client can execute the command.

`20261203_ticket4_public_truncate_guard.sql` removes only TRUNCATE for PUBLIC/anon/authenticated on existing public ordinary and partitioned tables. It checks effective privileges after revoking, aborts on residual inherited access, and does not change owner/service grants, RLS or non-TRUNCATE ACLs. The table-wide disposable test failed on the first catalog assertion before the migration and passed after two applies. The broader caller migration is still required; no policy relaxation or staged grant change occurred.

`ExceptionService.resolve` no longer enters the split write/audit/recovery/dispatch path. Manage-finance routes keep their authorization, but both mutations return the same safe 409 before a resource lookup. State, audit, and queue stay unchanged. The exception queue and its reads remain functional. This removes a path that could persist an unaudited result; it is **not** functional resolution or waiver.

## AC evidence

| AC | Assessment | Fresh evidence and boundary |
|---|---|---|
| 1 — RLS | PARTIAL | 91/91 enabled. Public policies and ACLs inventoried; validated local TRUNCATE correction, not applied. The remaining write ACL and effective policy composition are not certified. |
| 2 — membership/worker privileges | PARTIAL | Six legacy API-executable SECURITY DEFINER signatures remain on staging. Disposable grant/caller/revocation tests passed. Real hosted sessions, membership/profile revocation and worker-role RPC checks remain open. |
| 3 — two tenants | PARTIAL | Existing symmetric isolated API/reference/SQL tests pass on the Ticket 4 snapshot; real storage, API, worker and synthetic-tenant matrix not executed. |
| 4 — worker tenant provenance | PARTIAL | Local worker isolation/process/scheduler regressions pass; actual isolated queues, retries and sinks still require the hosted run. |
| 5 — audit indexes | PASS (metadata) | Staging `audit_logs` has `idx_audit_org(org_id,created_at DESC)`, `idx_audit_user(user_id,created_at DESC)`, `idx_audit_resource(org_id,resource_type,resource_id)`, `idx_audit_action(org_id,action,created_at DESC)` and the non-null request index. No performance claim. |
| 6 — denial equivalence | PARTIAL | Local HTTP/storage/database-addressed denial tests and new resolve/waive equivalence pass; runtime API/storage/export and workers remain unverified. |
| 7 — atomic audited mutations | PARTIAL | Existing audited mutations passed disposable cases; legacy exception writes are now denied instead of split. Submission, durable recheck/dispatch, coding approval, advanced correction/reset and provider handoff remain open. |
| 8 — same-organisation references | PARTIAL | Staging has 19 validated public composite FKs; the authority, delegation, group/member and audit relations are included in the observed catalog. This does not prove every reference. Manifest and disposable reference tests pass; the new package is unapplied. |

## AP contract boundaries

HMRC's procure-to-pay guidance supports approval controls on manual overrides, documented changes, and separation of duties; it is guidance for observable controls, not InvoiAI tax advice or a mandate to adopt public-sector thresholds.[1]

- Submission: current route refuses the legacy split between workflow insertion and document state. Build one transaction for current routing inputs, workflow/steps, current document version and audit, with replay-safe submission. External delivery would be a separately retried durable event, not an inline side effect. A successful submission is never an approval.
- Prepare/run and exception recheck: enqueue one version-bound job in the same audited transaction that enables the recheck. Derive organisation from stored records and preserve evidence. Until that transaction exists, do not report resolution/waiver success or start ephemeral work. Waiver is a separate human decision with fresh MFA, written reasons, current authority and existing approval policy; never treat it as a status toggle or use it for missing GL coding.
- Coding and advanced correction/reset: an edit is not final financial approval. Changes to material supplier, date, invoice number, currency, totals, tax, allocations or coding invalidate the prior approval and require reapproval under the existing policy; keep previous versions and decisions. Retain the current advanced-write denial until this lifecycle is atomic. Do not promise that voiding in InvoiAI reverses accounting entries.
- Dispatch/providers: approved-bill creation only, never supplier payment execution. Bind dispatch to the approved version, isolate the configured provider and tenant, use durable retry plus reconciliation, and hold ambiguous outcomes for review rather than emitting a duplicate. Suspected duplicates remain reviewable. Keep bank changes/W-9 and payment execution disabled; do not activate them as part of this release.
- Dimensions and history: deny unsupported references; do not manufacture a cost-centre/project or silently strip a rule dimension. Keep historical prohibited actions non-executable and available for authorised cleanup without rewriting historical decisions. Keep existing product-approved amount limits and tolerances; no generic threshold or retention period is introduced here.

## Ordered migration package — review only

Staging returned 14 ledger rows. The baseline and named matches described in `ac8-deployment-delta-20261203.md` remain the provenance for older files; an equivalent name does not prove its installed body is current. The 34 listed Ticket 4 migrations plus `20261203_ticket4_public_truncate_guard.sql` are the 35-file Ticket 4 delta. Insert the new file after `20261203_ticket4_manual_chart_of_accounts.sql`, before `20261203_ticket4_save_coding_rule.sql`. Review the exact lexical sequence in the generated `ticket-04-ordered-staging-delta.txt` and per-file hashes in `ticket-04-manifest.json`; do not include Ticket 7. Of 46 distinct names defined by that delta, staging showed only the previous `remove_org_member_with_audit`, `ticket4_policy_merge` and `update_organization_settings_with_audit` definitions (not version-equivalence); 43 names absent. There was no Ticket 4 trigger.

Preflight: verify staging project and version again; match every file digest, locked backup/restore point and rollback operator; inspect current table/column/type/owner dependencies and deny if the role/DDL baseline differs. Verify the canonical caller-permission cutover precedes the late function grants. Use an isolated PG17 restore with synthetic-only fixtures for composed rehearsal; the local PG16 unit transactions are not equivalent to this. Secret-safe preflight uses only `backend/.env.staging.local` (never the source/default file). The interim TRUNCATE correction can be reviewed and approved separately without the full app cutover; it does not depend on the caller migration. Never restore the unsafe ACL as an ordinary rollback.

Exact readback (catalog only, no fixture writes):

```sql
select n.nspname, c.relname, c.relrowsecurity, c.relacl,
       has_table_privilege('anon', c.oid, 'TRUNCATE') as anon_truncate,
       has_table_privilege('authenticated', c.oid, 'TRUNCATE') as auth_truncate
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('r','p') order by c.relname;
select schemaname, tablename, policyname, roles, cmd, permissive, qual, with_check
from pg_policies where schemaname in ('public','storage') order by 1,2,3;
select p.oid::regprocedure, p.prosecdef, p.proconfig, p.proacl, md5(pg_get_functiondef(p.oid)) as body_md5
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.prokind='f' order by 1;
select c.conrelid::regclass, c.conname, c.convalidated, pg_get_constraintdef(c.oid)
from pg_constraint c where c.connamespace='public'::regnamespace and c.contype='f' order by 1,2;
select tgrelid::regclass, tgname, pg_get_triggerdef(oid)
from pg_trigger where not tgisinternal and tgname like 'ticket4%' order by 1,2;
select indexname,indexdef from pg_indexes where schemaname='public' and tablename='audit_logs' order by 1;
select version,name from supabase_migrations.schema_migrations order by version;
```

Expect zero effective API-role TRUNCATE, no change to row policies from the grant-only fix, newly reviewed caller permissions and bound storage policies only after the full cutover, pinned function search paths and reviewed grants, present/validated composite constraints and expected triggers. Compare actual body hashes, not just names, to a rehearsed manifest. If readback differs, halt before running the new API; preserve both the schema and the backup until recovery is agreed.

Runtime approval is separate. Use `staging-runtime-matrix-20261203.md` with tenants A/B, separate reviewer and approver identities, genuine AAL1 and fresh/stale AAL2 sessions, verified worker-owned staging queue and controlled storage/bill/notification sinks. Use tagged synthetic fixture IDs; compare foreign/missing outcomes both ways, revoke membership/profile while retaining sessions, and verify stale/retried jobs plus denial-side audit/state counts. Do not install fault-injection triggers in hosted staging. Remove only tagged test fixtures, sessions, storage and queue items, verify zero residue and retain evidence without credentials or invoice contents.

## Verification and release inventory

Exact Ticket 4 scratch tree: immutable base `a9caf8958ba6dc68a615fbd93df3321ca09249ee` plus its own explicit overlays. Run from `backend/`: `$HOME/InvoiAI/.venv/bin/python -m pytest -q -rs`; with the documented disposable PG16.15 and synthetic config this returned **1,886 passed, 1 opt-in live skip**. The mixed worktree returned **1,909 passed, 1 opt-in live skip**. No staged CI claim. Root Ruff, diff check and migration parity passed. Scope and file checksums: `~/.hermes/cache/scratch/invoiai-release-review/ticket-04-manifest.json`, which also lists excluded dirty files; artifact construction is `build.py` in the same directory. The script restored Ticket 4 versions of both ingress files against the earlier hash snapshot, removed the OTP entry from its manifest, and left both working copies untouched. The test/CI workflow overlay is shared and uses distinct synthetic credentials and PG16 binaries. Review JSON and proof artifacts are not included as source changes.

Approval ordering: independent review of the Ticket 4 package and isolated CI publication; optionally approve only the narrow staging ACL correction; approve full staging schema/application cutover only after remaining AC7 implementation, exact-tree CI and staging-schema rehearsal; approve synthetic runtime/cleanup separately. No production access, hosted writes, deployments, commits, pushes, merges or PR changes occurred.

## Sources

[1] https://www.gov.uk/government/publications/help-with-vat-compliance-controls-guidelines-for-compliance-gfc8/procure-to-pay-part-4 — HMRC: Procure to pay (part 4)
[2] https://www.postgresql.org/docs/17/ddl-rowsecurity.html — PostgreSQL 17: Row Security Policies
