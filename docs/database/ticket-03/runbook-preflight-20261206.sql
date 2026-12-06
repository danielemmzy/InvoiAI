-- ============================================================
-- Runbook §4 — PREFLIGHT (read-only; run immediately before applying the chain)
--
--   psql "$STAGING_URL" -X -v ON_ERROR_STOP=1 -f runbook-preflight-20261206.sql
--
-- Every statement here must run against the *predecessor* schema — the real staging schema
-- before the package is applied — where the objects the package adds do not exist yet. A
-- preflight that references those objects directly cannot be run at the only moment it
-- matters, so anything that may be missing is resolved through the catalog
-- (`to_regclass`, `information_schema`) or through dynamic SQL inside a `DO` block.
--
-- The `do $stop$` blocks raise. A raised exception means STOP: do not apply anything.
-- Read the message, record it in the approval record, and investigate.
-- ============================================================

begin transaction isolation level repeatable read read only;
set local statement_timeout = '30s';
set local lock_timeout = '3s';

-- 4.1 Where am I, and can I write? (read_only must be 'on')
select current_database()                              as database,
       current_user                                     as role,
       current_setting('transaction_read_only')         as read_only,
       current_setting('server_version')                as server_version;

-- 4.2 The ledger must end at the recorded boundary and must not already contain the package.
select count(*) as ledger_rows,
       max(version) as newest_version,
       count(*) filter (where version between '20261205000001' and '20261205000035')
         as package_rows_present
  from supabase_migrations.schema_migrations;

do $stop$
declare
  newest text;
  present integer;
begin
  -- Order matters: "partly applied" is the more specific diagnosis, so it is checked first.
  select count(*) into present from supabase_migrations.schema_migrations
   where version between '20261205000001' and '20261205000035';
  if present > 0 then
    raise exception 'STOP: % package version(s) already recorded; the package is partly applied', present;
  end if;
  select max(version) into newest from supabase_migrations.schema_migrations;
  if newest is distinct from '20261204102949' then
    raise exception 'STOP: ledger newest version is %, expected the recorded boundary 20261204102949', newest;
  end if;
end $stop$;

-- 4.3 Nothing the package creates already exists. Every column must read false.
select
  (to_regclass('public.document_allowance_reservations') is not null)   as allowance_ledger,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='documents'      and c.column_name='analysis_queued_at')      as analysis_queued_at,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='documents'      and c.column_name='approved_financial_version') as approved_financial_version,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='documents'      and c.column_name='capture_version')         as capture_version,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='approval_steps' and c.column_name='updated_at')              as approval_step_updated_at,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='stripe_events'  and c.column_name='attempts')                as stripe_event_attempts,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='goods_receipt_lines' and c.column_name='over_receipt_quantity')
                                                                                          as over_receipt_quantity,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='invoice_exceptions' and c.column_name='waiver_financial_version')
                                                                                          as waiver_evidence,
  exists (select 1 from information_schema.columns c where c.table_schema='public'
           and c.table_name='invoice_exceptions' and c.column_name='over_receipt_scope')
                                                                                          as over_receipt_scope;

do $stop$
declare
  offenders text[] := array[]::text[];
begin
  if to_regclass('public.document_allowance_reservations') is not null then
    offenders := offenders || 'public.document_allowance_reservations';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='documents' and column_name='analysis_queued_at') then
    offenders := offenders || 'documents.analysis_queued_at';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='documents' and column_name='approved_financial_version') then
    offenders := offenders || 'documents.approved_financial_version';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='documents' and column_name='capture_version') then
    offenders := offenders || 'documents.capture_version';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='approval_steps' and column_name='updated_at') then
    offenders := offenders || 'approval_steps.updated_at';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='stripe_events' and column_name='attempts') then
    offenders := offenders || 'stripe_events.attempts';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='goods_receipt_lines' and column_name='over_receipt_quantity') then
    offenders := offenders || 'goods_receipt_lines.over_receipt_quantity';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='invoice_exceptions' and column_name='waiver_financial_version') then
    offenders := offenders || 'invoice_exceptions.waiver_financial_version';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public'
              and table_name='invoice_exceptions' and column_name='over_receipt_scope') then
    offenders := offenders || 'invoice_exceptions.over_receipt_scope';
  end if;
  if array_length(offenders, 1) is not null then
    raise exception 'STOP: the package is partly applied — these already exist: %',
      array_to_string(offenders, ', ');
  end if;
end $stop$;

-- 4.4 Schema facts the package repairs, written so they are readable *before* the repair.
--     `vendors.normalized_name` must already be a generated column (attgenerated = 's').
select a.attname, a.attgenerated
  from pg_attribute a
 where a.attrelid = 'public.vendors'::regclass
   and a.attname = 'normalized_name';

select enum_range(null::public.document_status)  as document_status_before,
       enum_range(null::public.sub_status)        as sub_status_before,
       enum_range(null::public.ap_exception_type) as ap_exception_type_before;

-- Orphan invoice codings (the package adds the foreign key that forbids them).
select count(*) as orphan_invoice_codings
  from public.invoice_codings c
  left join public.documents d on d.id = c.document_id and d.org_id = c.org_id
 where d.id is null;

-- 4.5 Data-dependent hazards, resolved through the catalog because the objects they read
--     are created by the chain itself (erp_sync_attempts by #3, approved_financial_version
--     by #7). Absent object = nothing to check yet, not an error.
do $stop$
declare
  live integer := 0;
  legacy integer := 0;
begin
  if to_regclass('public.erp_sync_attempts') is null then
    raise notice 'erp_sync_attempts absent (expected before #3): no live synchronization to check';
  else
    execute $q$select count(*) from public.erp_sync_attempts
                where status::text in ('pending','claimed')$q$ into live;
    if live > 0 then
      raise exception 'STOP: % live ERP synchronization claim(s); drain the workers first', live;
    end if;
    execute $q$select count(*) from (
                select 1 from public.erp_sync_attempts
                 where status::text in ('pending','claimed')
                 group by org_id, document_id having count(*) > 1) x$q$ into live;
    if live > 0 then
      raise exception 'STOP: % document(s) with more than one live ERP synchronization', live;
    end if;
  end if;

  if not exists (select 1 from information_schema.columns where table_schema='public'
                  and table_name='documents' and column_name='approved_financial_version') then
    raise notice 'documents.approved_financial_version absent (expected before #7): legacy approvals not yet checkable';
  else
    execute $q$select count(*) from public.documents
                where ap_status::text in ('payment_ready','paid')
                  and approved_financial_version is null$q$ into legacy;
    if legacy > 0 then
      raise exception 'STOP: % payment-ready/paid document(s) without an approved financial version; the owner must accept them before #7', legacy;
    end if;
  end if;

  execute $q$select count(*) from (
              select 1 from public.payment_instructions
               where status::text not in ('cancelled','failed','returned')
               group by org_id, document_id having count(*) > 1) x$q$ into live;
  if live > 0 then
    raise exception 'STOP: % bill(s) with more than one live payment instruction', live;
  end if;

  execute $q$select count(*) from (
              select 1 from public.documents d
               where d.ap_status::text = 'payment_ready'
                 and coalesce(d.amount_due, 1) <= 0) x$q$ into live;
  if live > 0 then
    raise exception 'STOP: % payment-ready bill(s) with no outstanding balance; resolve them before #31', live;
  end if;
end $stop$;

-- 4.6 Work queues must be empty (the chain adds columns the workers write).
do $stop$
declare
  queued integer := 0;
begin
  if to_regclass('public.ap_processing_requests') is not null then
    execute $q$select count(*) from public.ap_processing_requests
                where status::text in ('queued','processing')$q$ into queued;
    if queued > 0 then
      raise exception 'STOP: % AP processing request(s) in flight; drain the workers first', queued;
    end if;
  end if;
  if to_regclass('public.background_jobs') is not null then
    execute $q$select count(*) from public.background_jobs
                where status::text in ('queued','running')$q$ into queued;
    if queued > 0 then
      raise exception 'STOP: % background job(s) in flight; drain the workers first', queued;
    end if;
  end if;
end $stop$;

commit;
