-- Ticket 12 / INV-F44 (follow-up) — reservation ownership, settling authority
-- and database-enforced ingestion identity.
--
-- Session 6 independent inspection found three gaps in
-- `20261211_ticket12_allowance_reservation_identity.sql`:
--
--   1. `ticket12_settle_document_allowance` recorded any caller-supplied
--      document id, including a document owned by another organization.
--   2. `ticket12_release_document_allowance` trusted only the operation
--      identity, so a superseded worker could refund a reservation that a new
--      attempt for the same operation had reacquired.
--   3. Nothing bound the allowance ledger to the document that paid for it, so
--      a crash between document creation and settlement could not be reconciled.
--
-- This migration is additive:
--   * reservations gain an `attempt_id` ownership token and a lease;
--   * reserve, settle and release are fenced on that token;
--   * settle refuses a document that does not exist in the reserving org;
--   * `documents.ingestion_identity` is the durable operation identity, with a
--     unique index that makes a second document for the same ingestion
--     operation impossible at the database level;
--   * `ticket12_reconcile_document_allowances` settles provable reservations
--     and refunds only reservations whose lease expired and whose document
--     provably does not exist.
--
-- Counter accounting stays in `organization_usage`. Safe to re-run.

-- ── Ownership and lease on the ledger ───────────────────────────────────────
alter table public.document_allowance_reservations
    add column if not exists attempt_id uuid not null default gen_random_uuid();
alter table public.document_allowance_reservations
    add column if not exists lease_expires_at timestamptz not null
        default (clock_timestamp() + interval '15 minutes');

do $$
declare constraint_row record;
begin
    -- The original status check predates the 'abandoned' terminal state.
    for constraint_row in
        select conname
          from pg_constraint
         where conrelid = 'public.document_allowance_reservations'::regclass
           and contype = 'c'
           and pg_get_constraintdef(oid) like '%''reserved''%'
    loop
        execute format(
            'alter table public.document_allowance_reservations drop constraint %I',
            constraint_row.conname
        );
    end loop;
end $$;

alter table public.document_allowance_reservations
    add constraint document_allowance_reservations_status_check
    check (status in ('reserved', 'consumed', 'released', 'abandoned'));

-- ── Durable ingestion identity on documents ─────────────────────────────────
-- Nullable: an upload that does not name an operation keeps the previous
-- behaviour (its own random identity), and historical rows are unaffected.
alter table public.documents
    add column if not exists ingestion_identity text;

create unique index if not exists uq_documents_org_ingestion_identity
    on public.documents (org_id, ingestion_identity)
    where ingestion_identity is not null;

comment on column public.documents.ingestion_identity is
    'Durable ingestion operation identity (INV-F38/F44). The partial unique '
    'index makes a second document for one operation impossible.';

-- The caller-safe intake RPC whitelists columns; add the new one so an
-- authenticated upload can carry its operation identity. Financial and
-- approval fields remain excluded.
create or replace function public.ticket4_intake_document(p_org_id uuid,p_actor_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $body$
declare data jsonb; saved public.documents%rowtype; columns_sql text; values_sql text; path text;
begin
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:upload',false);
 path:=p_data->>'file_url';
 if path is null or (path not like p_org_id::text||'/'||p_actor_id::text||'/%'
  and path not like 'quarantine/'||p_org_id::text||'/'||p_actor_id::text||'/%')
  or path ~ '(^|/)\.\.?(/|$)' then raise exception 'Invalid document path' using errcode='22023'; end if;
 -- Whitelist intake metadata. Financial/approval/provider fields are never
 -- accepted from an authenticated upload, even if supplied to the RPC directly.
 select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into data from jsonb_each(p_data)
 where key=any(array['id','source','document_type','industry','file_url','file_name','file_type',
 'file_size_bytes','file_hash','currency','validation_warnings','external_source_data',
 'ingestion_identity']);
 if data ? 'ingestion_identity' and (
   jsonb_typeof(data->'ingestion_identity') <> 'string'
   or length(data->>'ingestion_identity') < 1
   or length(data->>'ingestion_identity') > 200
 ) then raise exception 'Invalid ingestion identity' using errcode='22023'; end if;
 data:=data||jsonb_build_object('org_id',p_org_id,'created_by',p_actor_id,
  'status',case when p_data->>'status'='quarantined' then 'quarantined' else 'pending' end,
  'pipeline_stage',case when p_data->>'status'='quarantined' then 'failed' else 'intake' end,'ap_enabled',false);
 select string_agg(quote_ident(key),',' order by key),string_agg('x.'||quote_ident(key),',' order by key)
 into columns_sql,values_sql from jsonb_object_keys(data) key
 where exists(select 1 from pg_attribute where attrelid='public.documents'::regclass and attname=key and attnum>0 and not attisdropped);
 execute format('insert into public.documents(%s) select %s from jsonb_populate_record(null::public.documents,$1) x returning *',columns_sql,values_sql)
 into saved using data;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'document.uploaded','document',saved.id,'{}',
  jsonb_build_object('status',saved.status,'file_name',saved.file_name),false);
 return to_jsonb(saved);
end;
$body$;
revoke all on function public.ticket4_intake_document(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ticket4_intake_document(uuid,uuid,jsonb) to service_role;
do $$ begin
  -- Caller-mode uploads run as `authenticated`; keep the existing grant while
  -- the RPC keeps its own permission assertion.
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.ticket4_intake_document(uuid,uuid,jsonb) to authenticated;
  end if;
end $$;

-- ── Reserve (idempotent per identity, fenced by attempt) ────────────────────
create or replace function public.ticket12_reserve_document_allowance(
    p_org_id uuid,
    p_identity text,
    p_month date,
    p_user_id uuid default null,
    p_storage_bytes bigint default 0
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $function$
declare
    v_inserted boolean := false;
    v_row public.document_allowance_reservations%rowtype;
    v_consumed jsonb;
    v_new_attempt uuid;
begin
    if p_org_id is null or p_month is null
       or nullif(btrim(coalesce(p_identity, '')), '') is null then
        raise exception 'Document allowance identity is required' using errcode = '22023';
    end if;

    insert into public.document_allowance_reservations(
        org_id, month, identity, storage_bytes, user_id, status,
        attempt_id, lease_expires_at
    ) values (
        p_org_id, p_month, p_identity, greatest(coalesce(p_storage_bytes, 0), 0),
        p_user_id, 'reserved', gen_random_uuid(),
        clock_timestamp() + interval '15 minutes'
    )
    on conflict (org_id, identity) do nothing;
    get diagnostics v_inserted = row_count;

    if v_inserted then
        -- Exhaustion aborts the whole statement, so a rejected reservation never
        -- leaves a ledger row behind.
        v_consumed := public.usage_consume_document_allowance(
            p_org_id, p_month, p_user_id, p_storage_bytes
        );
        return jsonb_build_object(
            'status', 'reserved', 'reused', false, 'taken_over', false,
            'attempt_id', (
                select attempt_id from public.document_allowance_reservations
                 where org_id = p_org_id and identity = p_identity
            ),
            'documents_processed', v_consumed->>'documents_processed'
        );
    end if;

    select * into v_row from public.document_allowance_reservations
      where org_id = p_org_id and identity = p_identity
      for update;

    if v_row.status in ('released', 'abandoned') then
        -- The earlier attempt gave the slot back; this retry is a new attempt
        -- for the same operation and consumes again.
        v_consumed := public.usage_consume_document_allowance(
            p_org_id, p_month, p_user_id, p_storage_bytes
        );
        v_new_attempt := gen_random_uuid();
        update public.document_allowance_reservations
           set status = 'reserved', month = p_month,
               storage_bytes = greatest(coalesce(p_storage_bytes, 0), 0),
               user_id = p_user_id, document_id = null,
               attempt_id = v_new_attempt,
               lease_expires_at = clock_timestamp() + interval '15 minutes',
               updated_at = clock_timestamp()
         where id = v_row.id;
        return jsonb_build_object(
            'status', 'reserved', 'reused', false, 'taken_over', false,
            'attempt_id', v_new_attempt,
            'documents_processed', v_consumed->>'documents_processed'
        );
    end if;

    if v_row.status = 'consumed' then
        -- The document exists and paid for it; a retry cannot spend again.
        return jsonb_build_object(
            'status', 'consumed', 'reused', true, 'taken_over', false,
            'attempt_id', v_row.attempt_id, 'document_id', v_row.document_id
        );
    end if;

    -- A live reservation (reserved, lease not expired) is never charged twice
    -- and is never stolen from the attempt that holds it.
    if v_row.lease_expires_at > clock_timestamp() then
        return jsonb_build_object(
            'status', v_row.status, 'reused', true, 'taken_over', false,
            'attempt_id', v_row.attempt_id
        );
    end if;

    -- The lease expired: a new attempt may take the operation over. The slot is
    -- already paid for, so takeover never consumes the counter again; the stale
    -- attempt's settle/release is refused from here on.
    v_new_attempt := gen_random_uuid();
    update public.document_allowance_reservations
       set attempt_id = v_new_attempt,
           lease_expires_at = clock_timestamp() + interval '15 minutes',
           updated_at = clock_timestamp()
     where id = v_row.id;
    return jsonb_build_object(
        'status', 'reserved', 'reused', false, 'taken_over', true,
        'attempt_id', v_new_attempt
    );
end $function$;

revoke all on function public.ticket12_reserve_document_allowance(uuid,text,date,uuid,bigint)
    from public, anon, authenticated;
grant execute on function public.ticket12_reserve_document_allowance(uuid,text,date,uuid,bigint)
    to service_role;

-- ── Settle (fenced, and only for a document this organization owns) ──────────
drop function if exists public.ticket12_settle_document_allowance(uuid, text, uuid);

create or replace function public.ticket12_settle_document_allowance(
    p_org_id uuid,
    p_identity text,
    p_document_id uuid,
    p_attempt_id uuid
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $function$
declare
    v_row public.document_allowance_reservations%rowtype;
begin
    if p_org_id is null or nullif(btrim(coalesce(p_identity, '')), '') is null then
        raise exception 'Document allowance identity is required' using errcode = '22023';
    end if;
    if p_attempt_id is null then
        raise exception 'Document allowance attempt is required' using errcode = '22023';
    end if;

    select * into v_row from public.document_allowance_reservations
      where org_id = p_org_id and identity = p_identity
      for update;

    if not found then
        return jsonb_build_object('settled', false, 'reason', 'unknown');
    end if;

    if v_row.status = 'consumed' then
        -- Idempotent replay, but never a second document for one reservation.
        if v_row.document_id is not distinct from p_document_id then
            return jsonb_build_object(
                'settled', true, 'replayed', true, 'document_id', v_row.document_id
            );
        end if;
        return jsonb_build_object(
            'settled', false, 'reason', 'document_mismatch',
            'status', v_row.status, 'document_id', v_row.document_id
        );
    end if;

    if v_row.status <> 'reserved' then
        return jsonb_build_object(
            'settled', false, 'reason', v_row.status, 'status', v_row.status
        );
    end if;

    if v_row.attempt_id is distinct from p_attempt_id then
        -- Another attempt reacquired the operation after this lease expired.
        return jsonb_build_object('settled', false, 'reason', 'stale_attempt');
    end if;

    if p_document_id is null or not exists (
        select 1 from public.documents
         where id = p_document_id and org_id = p_org_id
    ) then
        -- A missing or foreign document never settles a reservation.
        return jsonb_build_object(
            'settled', false, 'reason', 'invalid_document', 'status', v_row.status
        );
    end if;

    update public.document_allowance_reservations
       set status = 'consumed', document_id = p_document_id,
           updated_at = clock_timestamp()
     where id = v_row.id;

    return jsonb_build_object('settled', true, 'document_id', p_document_id);
end $function$;

revoke all on function public.ticket12_settle_document_allowance(uuid,text,uuid,uuid)
    from public, anon, authenticated;
grant execute on function public.ticket12_settle_document_allowance(uuid,text,uuid,uuid)
    to service_role;

-- ── Release (fenced to the attempt that holds the reservation) ──────────────
drop function if exists public.ticket12_release_document_allowance(uuid, text);

create or replace function public.ticket12_release_document_allowance(
    p_org_id uuid,
    p_identity text,
    p_attempt_id uuid
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $function$
declare
    v_row public.document_allowance_reservations%rowtype;
begin
    if p_org_id is null or nullif(btrim(coalesce(p_identity, '')), '') is null then
        raise exception 'Document allowance identity is required' using errcode = '22023';
    end if;
    if p_attempt_id is null then
        raise exception 'Document allowance attempt is required' using errcode = '22023';
    end if;

    select * into v_row from public.document_allowance_reservations
      where org_id = p_org_id and identity = p_identity
      for update;

    if not found then
        return jsonb_build_object('released', false, 'reason', 'unknown');
    end if;

    if v_row.status <> 'reserved' then
        -- Already released, abandoned or settled: refunding again would credit
        -- another operation's allowance.
        return jsonb_build_object(
            'released', false, 'reason', v_row.status, 'status', v_row.status
        );
    end if;

    if v_row.attempt_id is distinct from p_attempt_id then
        -- A superseded worker must not refund a reservation another attempt owns.
        return jsonb_build_object('released', false, 'reason', 'stale_attempt');
    end if;

    update public.document_allowance_reservations
       set status = 'released', updated_at = clock_timestamp()
     where id = v_row.id;

    perform public.usage_release_document_allowance(
        p_org_id, v_row.month, v_row.storage_bytes
    );
    return jsonb_build_object('released', true);
end $function$;

revoke all on function public.ticket12_release_document_allowance(uuid,text,uuid)
    from public, anon, authenticated;
grant execute on function public.ticket12_release_document_allowance(uuid,text,uuid)
    to service_role;

-- ── Reconciliation (bounded, idempotent) ────────────────────────────────────
-- Two provable outcomes only:
--   * a reservation whose document exists is settled (the document keeps its
--     allowance);
--   * a reservation whose lease expired and whose document does not exist is
--     refunded once and marked 'abandoned'.
-- An operation is never refunded merely because it is old: ownership requires
-- both an expired lease and the absence of the document.
create or replace function public.ticket12_reconcile_document_allowances(
    p_org_id uuid default null,
    p_limit integer default 100,
    p_grace interval default '1 hour'
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $function$
declare
    v_row record;
    v_document uuid;
    v_settled integer := 0;
    v_abandoned integer := 0;
    v_limit integer := greatest(coalesce(p_limit, 100), 1);
    v_grace interval := greatest(coalesce(p_grace, interval '1 hour'), interval '0');
    v_remaining integer := 0;
begin
    for v_row in
        select r.id, r.org_id, r.identity
          from public.document_allowance_reservations r
         where r.status = 'reserved'
           and (p_org_id is null or r.org_id = p_org_id)
           and exists (
               select 1 from public.documents d
                where d.org_id = r.org_id
                  and d.ingestion_identity = r.identity
           )
         order by r.created_at
         limit v_limit
           for update of r skip locked
    loop
        select d.id into v_document
          from public.documents d
         where d.org_id = v_row.org_id
           and d.ingestion_identity = v_row.identity
         order by d.created_at
         limit 1;

        update public.document_allowance_reservations
           set status = 'consumed', document_id = v_document,
               updated_at = clock_timestamp()
         where id = v_row.id;
        v_settled := v_settled + 1;
    end loop;

    for v_row in
        select r.id, r.org_id, r.identity, r.month, r.storage_bytes
          from public.document_allowance_reservations r
         where r.status = 'reserved'
           and (p_org_id is null or r.org_id = p_org_id)
           and r.lease_expires_at < clock_timestamp() - v_grace
           and not exists (
               select 1 from public.documents d
                where d.org_id = r.org_id
                  and d.ingestion_identity = r.identity
           )
         order by r.lease_expires_at
         limit v_limit
           for update of r skip locked
    loop
        update public.document_allowance_reservations
           set status = 'abandoned', updated_at = clock_timestamp()
         where id = v_row.id;

        perform public.usage_release_document_allowance(
            v_row.org_id, v_row.month, v_row.storage_bytes
        );
        v_abandoned := v_abandoned + 1;
    end loop;

    select count(*) into v_remaining
      from public.document_allowance_reservations r
     where r.status = 'reserved'
       and (p_org_id is null or r.org_id = p_org_id);

    return jsonb_build_object(
        'settled', v_settled,
        'abandoned', v_abandoned,
        'remaining', v_remaining
    );
end $function$;

revoke all on function public.ticket12_reconcile_document_allowances(uuid,integer,interval)
    from public, anon, authenticated;
grant execute on function public.ticket12_reconcile_document_allowances(uuid,integer,interval)
    to service_role;

-- ── Direct table access cannot bypass the ledger ────────────────────────────
-- All writes go through the SECURITY DEFINER functions above. Remove table
-- privileges from the API roles so a future caller cannot write the ledger
-- directly and desynchronise the counter from its reservation.
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute 'revoke all on public.document_allowance_reservations from service_role';
    end if;
end $$;
revoke all on public.document_allowance_reservations from public, anon, authenticated;

alter table public.document_allowance_reservations enable row level security;

comment on column public.document_allowance_reservations.attempt_id is
    'Ownership token of the attempt that currently holds this reservation '
    '(INV-F44). Settle/release from any other attempt is refused.';
comment on table public.document_allowance_reservations is
    'Idempotent ledger for monthly document-allowance reservations (INV-F44). '
    'Counter accounting remains in organization_usage; writes only via '
    'ticket12_* functions.';
