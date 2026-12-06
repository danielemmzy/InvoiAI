#!/usr/bin/env bash
# Fresh-install check (INV-F39): restore the baseline schema, apply the migration package, verify.
#
#   bash backend/tests/support/fresh_install_check.sh <baseline.dump> <payload-dir>
#
# This is the local equivalent of the CI job described in docs/engineering/RELEASE_SOURCE_PLAN.md
# §3. It never contacts a hosted database: it uses the disposable rehearsal cluster named by
# INVOIA_REHEARSAL_SOCK / INVOIA_REHEARSAL_PORT, exactly like tests/support/authoritative_template.sh.
#
# It proves three things a fresh install must have:
#   1. the baseline artefact alone produces the predecessor schema,
#   2. every payload applies in order and records itself in a ledger created from scratch,
#   3. the result has the object counts the authoritative template produces (97/1722/299).
set -u -o pipefail

DUMP="${1:?usage: fresh_install_check.sh <baseline.dump> <payload-dir>}"
PAYLOADS="${2:?usage: fresh_install_check.sh <baseline.dump> <payload-dir>}"
: "${INVOIA_REHEARSAL_SOCK:?set INVOIA_REHEARSAL_SOCK}"
PORT="${INVOIA_REHEARSAL_PORT:-55432}"
PSQL="${INVOIA_REHEARSAL_PSQL:-psql}"
PG_RESTORE="${INVOIA_REHEARSAL_PG_RESTORE:-pg_restore}"
DB="${INVOIA_FRESH_INSTALL_DB:-invoiai_fresh_install}"

psql_admin() { "$PSQL" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -X -q "$@"; }
psql_db() { "$PSQL" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -X -q -d "$DB" "$@"; }
scalar() { psql_db -A -t -c "$1"; }

echo "== fresh install into $DB"
psql_admin -c "drop database if exists \"$DB\";" >/dev/null
psql_admin -c "create database \"$DB\";" >/dev/null

# The Supabase-managed *roles* the baseline and the migrations grant to. A rehearsal cluster that
# was built by `authoritative_template.sh` already has them; a CI cluster does not, and a missing
# role fails the very first payload (`role "anon" does not exist`), so the check creates them here.
psql_admin -d postgres -v ON_ERROR_STOP=1 -c "
do \$\$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated','authenticator','service_role',
    'supabase_admin','supabase_auth_admin','supabase_etl_admin','supabase_privileged_role',
    'supabase_read_only_user','supabase_realtime_admin','supabase_replication_admin',
    'supabase_storage_admin','dashboard_user','pgbouncer'] loop
    if not exists (select 1 from pg_roles where rolname = role_name) then
      execute format('create role %I nologin noinherit', role_name);
    end if;
  end loop;
end
\$\$;" >/dev/null

# The Supabase-managed schemas the baseline references (see the authoritative baseline document).
psql_db -c "
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid \$\$;
create or replace function auth.role() returns text language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'authenticated') \$\$;
create or replace function auth.jwt() returns jsonb language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb \$\$;
create or replace function auth.email() returns text language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.email', true),'') \$\$;
create table if not exists auth.users(id uuid primary key);
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema public;
create extension if not exists pg_trgm with schema public;
create extension if not exists unaccent with schema public;" >/dev/null
"$PG_RESTORE" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -d "$DB" \
  --schema-only --no-comments "$DUMP" >/tmp/fresh-install-restore.log 2>&1 || true
"$PG_RESTORE" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -d "$DB" \
  --schema-only --no-comments "$DUMP" >/tmp/fresh-install-restore-2.log 2>&1 || true
# The Supabase-managed storage schema the baseline's policies reference.
psql_db -c "
create schema if not exists storage;
create table if not exists storage.buckets(
  id text primary key, name text not null, owner uuid, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(),
  updated_at timestamptz default now());
create table if not exists storage.objects(
  id uuid primary key default extensions.gen_random_uuid(),
  bucket_id text references storage.buckets(id), name text, owner uuid,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  last_accessed_at timestamptz default now(), metadata jsonb, path_tokens text[],
  version text, user_metadata jsonb);
delete from auth.users;" >/dev/null

pre_tables=$(scalar "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")
echo "   baseline tables=$pre_tables"
if [ "$pre_tables" -lt 90 ]; then
  echo "   FAIL baseline restore is incomplete"; tail -5 /tmp/fresh-install-restore.log; exit 1
fi

# An empty ledger, exactly as a brand-new environment would have.
psql_db -v ON_ERROR_STOP=1 -c "
create schema if not exists supabase_migrations;
create table supabase_migrations.schema_migrations(
  version text primary key, statements text[], name text, created_by text,
  idempotency_key text unique, rollback text[]);" >/dev/null

for payload in "$PAYLOADS"/[0-9][0-9]-*.sql; do
  if ! psql_db -v ON_ERROR_STOP=1 -f "$payload" >/dev/null 2>/tmp/fresh-install-apply.log; then
    echo "   FAIL $(basename "$payload")"; grep -m3 ERROR /tmp/fresh-install-apply.log; exit 1
  fi
done

rows=$(scalar "select count(*) from supabase_migrations.schema_migrations")
tables=$(scalar "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")
columns=$(scalar "select count(*) from information_schema.columns where table_schema='public'")
procs=$(scalar "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'")
echo "   applied rows=$rows tables=$tables columns=$columns procs=$procs"

[ "$rows" = "35" ] || { echo "   FAIL expected 35 ledger rows"; exit 1; }
[ "$tables" = "97" ] || { echo "   FAIL expected 97 tables"; exit 1; }
[ "$columns" = "1722" ] || { echo "   FAIL expected 1722 columns"; exit 1; }
[ "$procs" = "299" ] || { echo "   FAIL expected 299 functions"; exit 1; }
echo "== fresh install verified"
