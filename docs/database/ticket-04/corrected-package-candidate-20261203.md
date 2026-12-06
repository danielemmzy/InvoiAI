# Ticket 4 — corrected migration 13 package candidate (2026-12-03)

**Status: CANDIDATE BUILT, NOT APPLIED. Execution requires explicit approval.**
Staging remains at the approved 12/31 prefix; no SQL from this candidate has been
sent to any database.

## Failure being corrected

Migration #13 `20261202_ticket4_z_caller_permissions.sql` stopped at line 428:

```
alter table storage.objects enable row level security;
```

PostgreSQL returned SQLSTATE `42501` (`must be owner of table objects`). Staging
`storage.objects` is owned by `supabase_storage_admin`; `postgres` is not a
superuser and is not a member of `supabase_storage_admin` or `supabase_admin`.
RLS is already enabled on that table and the four predecessor policies are
intact, so the statement is a no-op even where it is permitted.

Read-only probes (transactions rolled back, policy count verified unchanged at
4 afterwards) showed that policy DDL on `storage.objects` succeeds for the
migration role, while the table-level `ALTER` fails. All 91 `public` tables and
every `public` function/view touched by migration 13 are owned by `postgres`, so
`storage.objects` is the only ownership-sensitive statement in the file.

## Candidate

- Directory: `docs/database/ticket-04/corrected-package/`
- Contents: the 31 approved files in the approved lexical order, `manifest.json`,
  and `migration-13.diff`
- Change: one deleted line in migration 13 (line 428). No insertions. All other
  bytes of migration 13 and all 30 other files are byte-identical to the
  approved package.
- All five Storage policies (`ticket4_caller_storage`, `..._ceiling`,
  `..._insert`, `..._update`, `..._delete`), their operations, roles,
  `USING`/`WITH CHECK` expressions, the two `ticket4_storage_org` grants, and
  every other statement are preserved verbatim.

### Digests (SHA-256)

| Item | Value |
|---|---|
| Approved source package digest | `b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522` |
| Corrected candidate digest | `62a3f13fcdfea5a841498c17eccf198e2f756aced33364b92d74801bf18ff9c5` |
| Original migration 13 | `0873debf36ba07ae85d63ce2671a597e4efce3555d9b4d771071693d4326a19a` (24 124 bytes, 475 lines) |
| Corrected migration 13 | `380e04fc349b97023538fd16372c68ae20845f993b997c3fa36fa45cb663718f` (24 067 bytes, 474 lines) |
| `manifest.json` | `70ce1cfb48e0567c549d9047544a90422ae23421b879624fbccbee2518eded9c` |
| `migration-13.diff` | `532f369776c81f84d1507f7452a282f7e4c9c73770b48deb5f7bd5f84c955a73` |

The ordered digest uses the existing audit rule
`filename<space>lowercase-sha256<LF>`. `manifest.json` carries all 31 per-file
hashes and is directly consumable by
`scripts/ticket4_migration_audit.py --inventory ... --migration-dir ...`.

### Exact diff

```diff
--- backend/migrations/20261202_ticket4_z_caller_permissions.sql
+++ docs/database/ticket-04/corrected-package/20261202_ticket4_z_caller_permissions.sql
@@ -425,7 +425,6 @@
 do $block$
 begin
  if to_regclass('storage.objects') is not null then
-  alter table storage.objects enable row level security;
   drop policy if exists ticket4_caller_storage on storage.objects;
   drop policy if exists ticket4_caller_storage_ceiling on storage.objects;
   create policy ticket4_caller_storage on storage.objects for select to authenticated using(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:view'));
```

## Verification performed (local, no database writes)

| Check | Result |
|---|---|
| `pytest --noconftest backend/tests/test_ticket4_corrected_package.py` | 6 passed |
| Existing audit/preflight tests | 36 passed, 1 skipped |
| `scripts/ticket4_corrected_package.py --check` | candidate verified, digest matches |
| Audit on corrected package (manifest-driven) | 31 files, 0 blocking |
| Audit on canonical package | 31 files, 0 blocking (unchanged) |
| `scripts/check_migration_parity.py` | manifest OK, 73 entries; staging comparison skipped |
| `ruff check` (new and touched scripts/tests) | passed |
| `git diff --check` | clean |

The six candidate tests assert: (1) the approved 31 files/order; (2) only
migration 13 differs and only by the single deleted line, with the original
source still containing it; (3) all five Storage policies and expressions are
preserved; (4) the helper function and both grants are preserved; (5) the
manifest hashes and ordered digest are reproducible; (6) the corrected package
passes the migration audit and produces a 31-operation offline apply plan with
no storage `ENABLE ROW LEVEL SECURITY` payload.

## Not done / guardrails

- Nothing was applied; migrations #13–#31 were not submitted and #1–#12 were not
  rerun.
- `backend/migrations/` was not modified; the approved inventory was not
  modified (source digest re-verified before derivation).
- No RLS was disabled, no policy weakened, no ownership/membership changed, and
  no production credential was used.
- No commit, push, merge, or deployment.

## Residual uncertainty

The corrected block still runs `DROP POLICY IF EXISTS` / `CREATE POLICY` on
`storage.objects`. A minimal `CREATE`/`DROP` probe on staging succeeded inside a
transaction that was rolled back, which is direct evidence for the migration
role, but the first real apply remains the final proof. If approval is given,
apply only this candidate digest and verify the ledger plus the five policies
afterwards.
