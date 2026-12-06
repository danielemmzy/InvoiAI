#!/usr/bin/env bash
# Authoritative database rehearsal (local only).
#
# Restores a schema-only export of the authorized staging project into a disposable
# PostgreSQL cluster, seeds representative pre-migration data, applies the pending migration
# chain in deployment order, and verifies that nothing is lost and nothing is left
# unguarded. It never contacts a hosted database: the export is produced separately by an
# approved read-only operator and passed in.
#
# Required environment (no credentials live in this file):
#   INVOIA_REHEARSAL_DUMP   path to the pg_dump --schema-only custom archive of staging
#   INVOIA_REHEARSAL_SOCK   unix socket directory of the disposable cluster
#   INVOIA_REHEARSAL_PORT   port of the disposable cluster (default 55432)
#   INVOIA_REHEARSAL_PSQL   path to a psql binary matching the staging major version
#
# The cluster itself is created by the operator (initdb + pg_ctl) so this script never
# manages a server it does not own. See
# docs/database/ticket-03/authoritative-baseline-20261205.md for the full procedure,
# including the read-only export step and the "extensions/auth/storage" substitutes.
set -u -o pipefail

: "${INVOIA_REHEARSAL_DUMP:?set INVOIA_REHEARSAL_DUMP to the staging schema dump}"
: "${INVOIA_REHEARSAL_SOCK:?set INVOIA_REHEARSAL_SOCK to the disposable cluster socket directory}"
: "${INVOIA_REHEARSAL_PSQL:=psql}"
PORT="${INVOIA_REHEARSAL_PORT:-55432}"
MIGRATIONS="$(cd "$(dirname "$0")/../.." && pwd)/migrations"
PG_RESTORE="${INVOIA_REHEARSAL_PG_RESTORE:-pg_restore}"

psql_() { "$INVOIA_REHEARSAL_PSQL" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -X -q "$@"; }
scalar() { psql_ -A -t -c "$1"; }

ORDER="
20261204_ticket5_retention_boundaries.sql
20261204_ticket6_analysis_queue_timestamp.sql
20261205_ticket25_erp_sync_intent.sql
20261205_ticket25_z_connection_binding.sql
20261206_ticket12_document_allowance.sql
20261206_ticket20_coa_tax_reference.sql
20261207_ticket23_approval_financial_version.sql
20261208_ticket23_atomic_approval.sql
20261209_ticket36_sync_binds_approved_version.sql
20261210_ticket38_email_attachment_claim_id.sql
20261211_ticket12_allowance_reservation_identity.sql
20261212_ticket12_allowance_ownership.sql
20261213_ticket12_ingestion_commit_fence.sql
20261214_ticket23_financial_child_fence.sql
20261215_ticket31_payment_version_binding.sql
20261216_ticket25_claim_returns_submission_evidence.sql
20261217_ticket41_vendor_statement_aggregate.sql
20261218_ticket42_exception_variance_text.sql
20261219_ticket43_oauth_refresh_lease.sql
20261220_ticket43_oauth_persistence_fence.sql
20261221_ticket44_capture_version_fence.sql
20261222_ticket4z_truncate_guard_reassert.sql
20261223_ticket4zz_vendor_generated_name.sql
20261224_ticket4zz_approval_step_updated_at.sql
20261225_ticket25_invoice_coding_document_fk.sql
20261226_ticket45_subscription_event_fence.sql
"

echo "== 1. restore the authoritative baseline"
psql_ -c "drop schema if exists public cascade; drop schema if exists storage cascade;" >/dev/null
psql_ -c "
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid \$\$;
create or replace function auth.role() returns text language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'authenticated') \$\$;
create or replace function auth.jwt() returns jsonb language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb \$\$;
create or replace function auth.email() returns text language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.email', true),'') \$\$;
create table if not exists auth.users(id uuid primary key);" >/dev/null
"$PG_RESTORE" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -d postgres \
  --schema-only --no-comments "$INVOIA_REHEARSAL_DUMP" >/tmp/rehearsal-restore-1.log 2>&1 || true
psql_ -c "create extension if not exists vector with schema public;
          create extension if not exists pg_trgm with schema public;
          create extension if not exists unaccent with schema public;" >/dev/null
"$PG_RESTORE" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -d postgres \
  --schema-only --no-comments "$INVOIA_REHEARSAL_DUMP" >/tmp/rehearsal-restore-2.log 2>&1 || true
psql_ -c "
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
echo "   $(scalar "select 'tables=' || count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")" \
     "$(scalar "select 'columns=' || count(*) from information_schema.columns where table_schema='public'")" \
     "$(scalar "select 'procs=' || count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'")" \
     "$(scalar "select 'policies=' || count(*) from pg_policies where schemaname='public'")" \
     "$(scalar "select 'triggers=' || count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal")"

echo "== 2. seed representative pre-migration data (optional)"
if [ -n "${INVOIA_REHEARSAL_SEED:-}" ]; then
  psql_ -v ON_ERROR_STOP=1 -f "$INVOIA_REHEARSAL_SEED" >/dev/null && echo "   seeded $INVOIA_REHEARSAL_SEED"
fi
ROWS_BEFORE=$(scalar "select (select count(*) from public.documents) || '/' || (select count(*) from public.organizations) || '/' || (select count(*) from public.invoice_exceptions) || '/' || (select count(*) from public.payment_instructions) || '/' || (select count(*) from public.audit_logs)")
echo "   document/org/exception/instruction/audit rows: $ROWS_BEFORE"

echo "== 3. apply the pending chain in deployment order"
for name in $ORDER; do
  if ! psql_ -v ON_ERROR_STOP=1 -f "$MIGRATIONS/$name" >/dev/null 2>/tmp/rehearsal-apply.log; then
    echo "   FAIL $name"; grep -m2 ERROR /tmp/rehearsal-apply.log; exit 1
  fi
  echo "   ok   $name"
done

echo "== 4. verify the post-migration state"
ROWS_AFTER=$(scalar "select (select count(*) from public.documents) || '/' || (select count(*) from public.organizations) || '/' || (select count(*) from public.invoice_exceptions) || '/' || (select count(*) from public.payment_instructions) || '/' || (select count(*) from public.audit_logs)")
[ "$ROWS_BEFORE" = "$ROWS_AFTER" ] || { echo "   ROWS LOST: $ROWS_BEFORE -> $ROWS_AFTER"; exit 1; }
[ "$(scalar "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prorettype='trigger'::regtype and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))")" = "0" ] \
  || { echo "   trigger function executable by an untrusted role"; exit 1; }
[ "$(scalar "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace, unnest(array['TRUNCATE','REFERENCES','TRIGGER']) p where n.nspname='public' and c.relkind='r' and (has_table_privilege('anon',c.oid,p) or has_table_privilege('authenticated',c.oid,p))")" = "0" ] \
  || { echo "   an untrusted role retains TRUNCATE/REFERENCES/TRIGGER"; exit 1; }
[ "$(scalar "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='mutate_approval_workflow_with_audit' and position('ap_processed_by' in pg_get_functiondef(p.oid)) > 0")" = "1" ] \
  || { echo "   the approval RPC does not reference ap_processed_by"; exit 1; }
echo "   rows preserved: $ROWS_AFTER"
echo "   final function signatures:"
scalar "select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('ticket41_vendor_statement_aggregate','ticket43_store_refreshed_tokens','ticket44_bump_capture_version','ticket31_grant_payment_ready','ticket25_claim_erp_sync') order by 1" | sed 's/^/     /'
echo "== rehearsal OK"
