# INV-F39 — schema-only snapshot procedure (prepared, NOT executed)

> SUPERSEDED FOR EXECUTION by §4 of `controlled-staging-package-20261205.md`.
> No export was executed in the Hermes takeover; explicit staging-only export
> authorization remains required. Do not use the commands below unchanged:
> stripping owners/ACLs and excluding required dependency schemas defeats security
> parity; schema-only can still contain literal secrets; inserted_at is not a
> verified ledger column; /tmp is not the configured private scratch destination.
> Historical authorized schema restores exist in Ticket 4 evidence, but an
> available/authorized baseline for the newer delta is not established here.
> Retain approved schema artifacts privately outside Git, not automatically in a
> commit. No approval-digest backfill or blanket historical replay is allowed.

Status: **prepared; blocked on explicit owner authorization.** No hosted access
was made in this session. Nothing here has been run against staging or
production.

The repository still cannot initialize an empty database: the fresh-install probe
applied **0 of 84 migrations** because the foundational schema is not in the repo
(`docs/database/ticket-03/fresh-install-probe-20261205.md`). The missing piece is
an authoritative, schema-only baseline. Fabricating one is not acceptable, so it
must be exported from the authorized staging project (`woobcttpojvnegwnheds`,
never `lyjvctomtlqqqivjjrzc`).

## 1. Preconditions

- Owner approval for a **read-only** export from staging.
- `pg_dump` **17.x** on the operator host (`pg_dump` refuses to dump a newer
  server; a 17 client matches the staging major version).
- A connection string passed through an environment variable, never a file that
  becomes part of the repository. Do not use the source `.env`.

```bash
export STAGING_DB_URL='postgresql://...@...:5432/postgres?sslmode=require'
```

## 2. The exact command

```bash
pg_dump --schema-only --no-owner --no-privileges --no-comments \
  --exclude-schema='auth' --exclude-schema='storage' \
  --exclude-schema='extensions' --exclude-schema='graphql' \
  --exclude-schema='graphql_public' --exclude-schema='realtime' \
  --exclude-schema='supabase_migrations' --exclude-schema='vault' \
  --exclude-schema='pgbouncer' \
  --file=/tmp/invoiai-schema-baseline.sql \
  "$STAGING_DB_URL"
```

Expected output: one SQL file of `CREATE TYPE/TABLE/FUNCTION/POLICY/TRIGGER/
INDEX/VIEW` statements and `ALTER TABLE ... ADD CONSTRAINT` lines, **no `COPY`,
no `INSERT`, no `GRANT`/`REVOKE`** (`--no-privileges`). Exit status 0.

`--schema-only` means no rows are read into the dump. `--no-owner`/`--no-comments`
remove role and comment text; privileges are excluded because they belong to the
migration chain and to Supabase's own defaults, not to a portable baseline.

## 3. Inspect before retaining anything

```bash
# 1. Must be empty. Any hit aborts the export.
grep -nE '^(COPY|INSERT INTO)|\\copy' /tmp/invoiai-schema-baseline.sql

# 2. No secrets or connection material in defaults/comments/function bodies.
grep -niE 'password|secret|token|api[_-]?key|bearer|postgres(ql)?://|sk_live|sk_test' \
  /tmp/invoiai-schema-baseline.sql

# 3. Any literal that looks like a real credential or customer value.
grep -nE "'[A-Za-z0-9_\-]{32,}'" /tmp/invoiai-schema-baseline.sql

# 4. Confirm the objects we depend on are present.
grep -cE '^CREATE (TABLE|FUNCTION|TRIGGER|POLICY|INDEX)' /tmp/invoiai-schema-baseline.sql

# 5. Confirm Supabase-managed schemas were excluded.
grep -nE '^(CREATE SCHEMA|SET search_path)' /tmp/invoiai-schema-baseline.sql
```

Review every hit from (2) and (3) by hand. A function body that references
`current_setting('app.settings.jwt_secret')` is fine; a literal key is not. If a
hit cannot be cleared, do not retain the file.

## 4. Establish the migration boundary

The snapshot already contains the effects of everything applied on staging. Both
of these must be answered before any migration is replayed on top of it:

```sql
-- What has staging actually applied?
select version, name, inserted_at
  from supabase_migrations.schema_migrations
 order by inserted_at;

-- Is the snapshot at, before or after each repository migration?
select to_regclass('public.documents'),                 -- base schema
       to_regclass('public.erp_sync_attempts'),         -- 20261205 ticket25
       (select count(*) from information_schema.columns
         where table_schema='public' and table_name='documents'
           and column_name='approved_financial_version'), -- 20261207
       to_regproc('public.ticket23_financial_digest');   -- 20261208
```

Record the answers next to the snapshot. The rule that follows:

- **Baseline = the snapshot as exported.** Migrations whose effects are already
  present must not be replayed; mark them applied.
- **Pending migrations = the repository chain after the boundary**, applied in
  filename order (the manifest in `backend/schema.sql` is authoritative).

## 5. Two reproducible verification paths

Once the snapshot is available locally (still synthetic-data-free):

**A. Clean installation**

```bash
initdb -D /tmp/pg && pg_ctl -D /tmp/pg -o '-k /tmp/pgsock -h ""' start
psql -h /tmp/pgsock -U postgres -f invoiai-schema-baseline.sql
psql -h /tmp/pgsock -U postgres -f backend/migrations/<each pending migration>
# assert: no error, second full re-apply of idempotent migrations is a no-op
```

Then `pytest backend/tests/test_ticket4_api_table_privileges_postgres.py` etc. on
that database, and compare `information_schema` counts and `pg_policies` against
the snapshot.

**B. Populated pre-upgrade database**

Restore a synthetic pre-upgrade dump into another cluster, apply the pending
migrations, and verify: legacy rows unchanged, foreign keys valid, function
privileges unchanged, RLS still denies cross-tenant reads, and a failing
statement rolls back cleanly.

Neither path may be claimed as executed until the snapshot exists.

## 6. What is explicitly not done here

- No hosted connection, dump, or schema export was performed.
- No credentials are stored in the repository.
- The snapshot must be committed only after the owner approves retaining it; the
  inspection in §3 is a precondition, and the commit must exclude any `.env`,
  dump, or log artifact.
