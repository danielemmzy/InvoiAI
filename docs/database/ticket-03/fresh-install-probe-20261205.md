# Fresh-install migration probe — cannot be satisfied from the repository

Date: 2026-12-05 (audit session 3)
Status: **VERIFICATION GAP** (INV-F39). Not a code defect; a release-process gap.

## What was run

A private disposable PostgreSQL 17 cluster (`initdb`, unix socket only), with a
Supabase-compatible shim:

- roles `anon`, `authenticated`, `service_role`, `supabase_admin`
- extensions `pgcrypto`, `uuid-ossp`, `vector` (all present in the bundled PG17)
- schema `auth` with `auth.users`, `auth.role()`, `auth.uid()`, `auth.jwt()`
- schema `storage` with `storage.objects` and `storage.buckets`

Then every file in `backend/migrations/` was applied in lexical order with
`psql -v ON_ERROR_STOP=1` to an empty database.

## Result

```
applied=0
first_failure=backend/migrations/20260926_industry_standard_org_approval_controls.sql
ERROR:  relation "public.organizations" does not exist
```

The chain cannot bootstrap an empty database. No file in the repository creates
`public.organizations` (or the rest of the base schema). `backend/schema.sql`
states explicitly:

> Supabase/PostgreSQL is authoritative. Apply migrations in backend/migrations/
> in lexical order. This file intentionally does not duplicate the complete legacy
> schema.

So the repository contains **incremental migrations only**; the baseline schema
exists only in the hosted projects.

## Consequences for this audit

- "Fresh-install compatibility" **cannot be verified locally** and has no
  automated test. It is blocked on a committed schema-only snapshot.
- "Populated database compatibility" is likewise only verifiable against the
  hosted schema; the local PG tests build per-ticket minimal shims, not the real
  chain.
- The manifest parity test (`tests/test_migration_parity.py`) proves the 84 files
  and the manifest agree with each other — not that they apply to any database.

## Required correction

1. Commit a schema-only snapshot of the authoritative database (structure, roles,
   RLS policies, functions; no data, no secrets) under `docs/database/`.
2. Add a CI test that creates an empty cluster, applies the snapshot plus the
   migration chain, and applies the chain a second time to prove idempotency.
3. Record in `MIGRATION_VERIFICATION_REPORT.md` that `DATABASE_VERIFIED` means
   "verified against that snapshot", not "verified against a synthetic shim".

Until then, `PRODUCTION_READINESS_REPORT.md` keeps fresh-install verification as
NOT VERIFIED, not as passed.
