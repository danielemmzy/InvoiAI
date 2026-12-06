#!/usr/bin/env bash
# Build the authoritative integration template database (local only).
#
# Produces a database named by INVOIA_REHEARSAL_TEMPLATE (default
# `invoiai_auth_baseline`) that holds exactly:
#
#   staging schema export  +  the pending migration chain, no application rows
#
# Every integration test then does `create database <tmp> template <template>`, which is a
# file-copy: a few milliseconds for the whole 93-table schema instead of restoring a dump.
# The template is never used to run a test directly, so a test cannot leak rows into it.
#
# Requires a disposable cluster that is already running (see
# docs/database/ticket-03/authoritative-baseline-20261205.md). Never contacts a hosted
# database.
#
#   INVOIA_REHEARSAL_DUMP     pg_dump --schema-only custom archive of the staging schema
#   INVOIA_REHEARSAL_SOCK     socket directory of the disposable cluster
#   INVOIA_REHEARSAL_PORT     port of the disposable cluster (default 55432)
#   INVOIA_REHEARSAL_PSQL     psql binary matching the staging major version
#   INVOIA_REHEARSAL_PG_RESTORE  pg_restore binary (defaults to pg_restore)
#   INVOIA_REHEARSAL_TEMPLATE    database name to build (default invoiai_auth_baseline)
set -u -o pipefail

: "${INVOIA_REHEARSAL_DUMP:?set INVOIA_REHEARSAL_DUMP to the staging schema dump}"
: "${INVOIA_REHEARSAL_SOCK:?set INVOIA_REHEARSAL_SOCK to the disposable cluster socket directory}"
: "${INVOIA_REHEARSAL_PSQL:=psql}"
PORT="${INVOIA_REHEARSAL_PORT:-55432}"
TEMPLATE="${INVOIA_REHEARSAL_TEMPLATE:-invoiai_auth_baseline}"
PG_RESTORE="${INVOIA_REHEARSAL_PG_RESTORE:-pg_restore}"
MIGRATIONS="$(cd "$(dirname "$0")/../.." && pwd)/migrations"

psql_() { "$INVOIA_REHEARSAL_PSQL" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -X -q "$@"; }
psql_db() { "$INVOIA_REHEARSAL_PSQL" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -X -q -d "$TEMPLATE" "$@"; }
scalar() { psql_db -A -t -c "$1"; }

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
20261227_ticket46_vendor_credit_status.sql
20261228_ticket47_document_status_quarantine.sql
20261229_ticket48_stripe_event_attempts.sql
20261230_ticket49_subscription_status_members.sql
20261231_ticket50_payment_requires_balance.sql
20270101_ticket51_over_receipt.sql
20270102_ticket52_waiver_evidence.sql
20270103_ticket53_net_payable.sql
20270104_ticket54_document_dispatch.sql
"

echo "== build $TEMPLATE"
psql_ -c "drop database if exists \"$TEMPLATE\";" >/dev/null
psql_ -c "create database \"$TEMPLATE\";" >/dev/null

# The dump references the extensions and the Supabase-managed auth/storage schemas; these
# substitutes are the only documented difference from staging (see the baseline document).
psql_db -c "
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid \$\$;
create or replace function auth.role() returns text language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'authenticated') \$\$;
create or replace function auth.jwt() returns jsonb language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb \$\$;
create or replace function auth.email() returns text language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.email', true),'') \$\$;
create table if not exists auth.users(id uuid primary key);" >/dev/null
psql_db -c "create schema if not exists extensions;" >/dev/null
# Supabase installs the uuid generators in `extensions`, and the exported tables default to
# `extensions.gen_random_uuid()`; without them the archive cannot create a single table.
psql_db -c "create extension if not exists pgcrypto with schema extensions;" >/dev/null
psql_db -c "create extension if not exists vector with schema public;
             create extension if not exists pg_trgm with schema public;
             create extension if not exists unaccent with schema public;" >/dev/null

"$PG_RESTORE" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -d "$TEMPLATE" \
  --schema-only --no-comments "$INVOIA_REHEARSAL_DUMP" >/tmp/authoritative-template-restore.log 2>&1 || true

# A schema-only archive declares objects in dependency order, but the `extensions` schema
# is created by the archive itself, so one pass can strand later objects; a second pass
# picks them up (pg_restore is not transactional across a schema-only archive).
"$PG_RESTORE" -h "$INVOIA_REHEARSAL_SOCK" -p "$PORT" -U postgres -d "$TEMPLATE" \
  --schema-only --no-comments "$INVOIA_REHEARSAL_DUMP" >/tmp/authoritative-template-restore-2.log 2>&1 || true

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

# `INVOIA_REHEARSAL_ORDER` lets a rehearsal build the *predecessor* schema (empty) or a
# partial chain, which is what the staging runbook is rehearsed against.
for name in ${INVOIA_REHEARSAL_ORDER-$ORDER}; do
  if ! psql_db -v ON_ERROR_STOP=1 -f "$MIGRATIONS/$name" >/dev/null 2>/tmp/authoritative-template-apply.log; then
    echo "   FAIL $name"; grep -m3 ERROR /tmp/authoritative-template-apply.log; exit 1
  fi
done
echo "   applied $(echo ${INVOIA_REHEARSAL_ORDER-$ORDER} | wc -w) migrations"

# A template must be row-free: a stray row would be copied into every test database.
for table in $(scalar "select tablename from pg_tables where schemaname='public'"); do
  count=$(scalar "select count(*) from public.\"$table\"")
  if [ "$count" != "0" ]; then
    echo "   TEMPLATE NOT EMPTY: public.$table has $count rows"; exit 1
  fi
done
echo "   $TEMPLATE is empty"
echo "   $(scalar "select 'tables=' || count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")" \
     "$(scalar "select 'columns=' || count(*) from information_schema.columns where table_schema='public'")" \
     "$(scalar "select 'procs=' || count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'")"

# Concurrent sessions on a template are impossible while it is marked as one, so it is left
# as an ordinary database and used only with `template=`.
psql_ -c "update pg_database set datistemplate = false, datallowconn = true where datname = '$TEMPLATE';" >/dev/null
echo "== template ready: $TEMPLATE"
