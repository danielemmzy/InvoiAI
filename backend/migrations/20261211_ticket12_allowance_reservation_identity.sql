-- Ticket 12 / INV-F44 — durable identity for a document-allowance reservation.
--
-- `usage_consume_document_allowance` checks and increments the month counter
-- atomically, but the reservation has no identity: a process that dies after
-- reserving and before creating the document leaks quota, and a retry after a
-- crash can release a reservation twice.
--
-- A reservation is now keyed by the ingestion operation:
--   * reserve  — consumes the counter once per identity; a retry of the same
--                operation reuses the existing reservation;
--   * settle   — records the document that consumed it, idempotently;
--   * release  — refunds once, and only for a reservation that is still held.
--
-- Counter accounting stays in `organization_usage`; this table is the ledger that
-- makes the counter operations replay-safe. Safe to re-run.

create table if not exists public.document_allowance_reservations (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    month date not null,
    identity text not null,
    storage_bytes bigint not null default 0,
    status text not null default 'reserved'
        check (status in ('reserved', 'consumed', 'released')),
    document_id uuid,
    user_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (org_id, identity)
);

create index if not exists idx_document_allowance_reservations_org_month
    on public.document_allowance_reservations (org_id, month);

alter table public.document_allowance_reservations enable row level security;
revoke all on public.document_allowance_reservations from anon, authenticated;

-- ── Reserve (idempotent per identity) ────────────────────────────────────────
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
begin
    if p_org_id is null or p_month is null
       or nullif(btrim(coalesce(p_identity, '')), '') is null then
        raise exception 'Document allowance identity is required' using errcode = '22023';
    end if;

    insert into public.document_allowance_reservations(
        org_id, month, identity, storage_bytes, user_id, status
    ) values (
        p_org_id, p_month, p_identity, greatest(coalesce(p_storage_bytes, 0), 0),
        p_user_id, 'reserved'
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
            'status', 'reserved', 'reused', false,
            'documents_processed', v_consumed->>'documents_processed'
        );
    end if;

    select * into v_row from public.document_allowance_reservations
      where org_id = p_org_id and identity = p_identity
      for update;

    if v_row.status = 'released' then
        -- The earlier attempt released its reservation; this retry is a new
        -- attempt for the same operation and consumes again.
        v_consumed := public.usage_consume_document_allowance(
            p_org_id, p_month, p_user_id, p_storage_bytes
        );
        update public.document_allowance_reservations
           set status = 'reserved', month = p_month,
               storage_bytes = greatest(coalesce(p_storage_bytes, 0), 0),
               user_id = p_user_id, document_id = null, updated_at = clock_timestamp()
         where id = v_row.id;
        return jsonb_build_object(
            'status', 'reserved', 'reused', false,
            'documents_processed', v_consumed->>'documents_processed'
        );
    end if;

    -- A live reservation (reserved or consumed) is never charged twice.
    return jsonb_build_object(
        'status', v_row.status, 'reused', true,
        'document_id', v_row.document_id
    );
end $function$;

revoke all on function public.ticket12_reserve_document_allowance(uuid,text,date,uuid,bigint)
    from public, anon, authenticated;
grant execute on function public.ticket12_reserve_document_allowance(uuid,text,date,uuid,bigint)
    to service_role;

-- ── Settle (idempotent; records the document that consumed it) ───────────────
create or replace function public.ticket12_settle_document_allowance(
    p_org_id uuid,
    p_identity text,
    p_document_id uuid
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $function$
declare
    v_row public.document_allowance_reservations%rowtype;
begin
    if p_org_id is null or nullif(btrim(coalesce(p_identity, '')), '') is null then
        raise exception 'Document allowance identity is required' using errcode = '22023';
    end if;

    update public.document_allowance_reservations
       set status = 'consumed', document_id = p_document_id,
           updated_at = clock_timestamp()
     where org_id = p_org_id and identity = p_identity and status = 'reserved'
    returning * into v_row;

    if found then
        return jsonb_build_object('settled', true, 'document_id', v_row.document_id);
    end if;

    select * into v_row from public.document_allowance_reservations
      where org_id = p_org_id and identity = p_identity;
    if found then
        return jsonb_build_object(
            'settled', false, 'status', v_row.status, 'document_id', v_row.document_id
        );
    end if;
    return jsonb_build_object('settled', false, 'status', 'unknown');
end $function$;

revoke all on function public.ticket12_settle_document_allowance(uuid,text,uuid)
    from public, anon, authenticated;
grant execute on function public.ticket12_settle_document_allowance(uuid,text,uuid)
    to service_role;

-- ── Release (refunds at most once, and only an unsettled reservation) ────────
create or replace function public.ticket12_release_document_allowance(
    p_org_id uuid,
    p_identity text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $function$
declare
    v_row public.document_allowance_reservations%rowtype;
begin
    if p_org_id is null or nullif(btrim(coalesce(p_identity, '')), '') is null then
        raise exception 'Document allowance identity is required' using errcode = '22023';
    end if;

    update public.document_allowance_reservations
       set status = 'released', updated_at = clock_timestamp()
     where org_id = p_org_id and identity = p_identity
       and status = 'reserved'
    returning * into v_row;

    if not found then
        -- Already released, or never reserved: refunding again would credit
        -- another operation's allowance.
        return jsonb_build_object('released', false);
    end if;

    perform public.usage_release_document_allowance(
        p_org_id, v_row.month, v_row.storage_bytes
    );
    return jsonb_build_object('released', true);
end $function$;

revoke all on function public.ticket12_release_document_allowance(uuid,text)
    from public, anon, authenticated;
grant execute on function public.ticket12_release_document_allowance(uuid,text)
    to service_role;

comment on table public.document_allowance_reservations is
    'Idempotent ledger for monthly document-allowance reservations (INV-F44). '
    'Counter accounting remains in organization_usage.';
