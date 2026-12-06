-- Ticket 12: the monthly document allowance must be consumed atomically.
-- Reading the counter and incrementing it in two statements lets concurrent
-- uploads pass the same stale check and exceed the plan allowance. This function
-- locks the organization (so a concurrent plan change cannot move the limit) and
-- the monthly usage row, then checks and increments in one transaction.
create or replace function public.usage_consume_document_allowance(
    p_org_id uuid,
    p_month date,
    p_user_id uuid,
    p_storage_bytes bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_limit integer;
    v_used integer;
begin
    if p_org_id is null or p_month is null then
        raise exception 'Document allowance input is incomplete';
    end if;

    select document_limit
      into v_limit
      from public.organizations
     where id = p_org_id
     for update;

    if not found then
        raise exception 'Organization is unavailable' using errcode = 'P0002';
    end if;

    insert into public.organization_usage (
        org_id, month, documents_processed, storage_used_bytes,
        ai_tokens_used, api_calls, ai_cost_usd, created_by
    ) values (
        p_org_id, p_month, 0, 0, 0, 0, 0, p_user_id
    ) on conflict (org_id, month) do nothing;

    select documents_processed
      into v_used
      from public.organization_usage
     where org_id = p_org_id and month = p_month
     for update;

    if v_limit is not null and v_limit > 0 and coalesce(v_used, 0) >= v_limit then
        raise exception 'DOCUMENT_ALLOWANCE_EXHAUSTED'
            using errcode = 'P0001',
                  detail = jsonb_build_object(
                      'document_limit', v_limit,
                      'documents_processed', coalesce(v_used, 0)
                  )::text;
    end if;

    update public.organization_usage
       set documents_processed = documents_processed + 1,
           storage_used_bytes = storage_used_bytes
               + greatest(coalesce(p_storage_bytes, 0), 0)
     where org_id = p_org_id and month = p_month;

    return jsonb_build_object(
        'documents_processed', coalesce(v_used, 0) + 1,
        'document_limit', v_limit,
        'remaining', case
            when v_limit is null or v_limit <= 0 then null
            else greatest(v_limit - (coalesce(v_used, 0) + 1), 0)
        end
    );
end $function$;

revoke all on function public.usage_consume_document_allowance(uuid, date, uuid, bigint)
    from public, anon, authenticated;
grant execute on function public.usage_consume_document_allowance(uuid, date, uuid, bigint)
    to service_role;

-- A reservation is released when the upload itself fails, so a rejected file
-- never spends allowance permanently.
create or replace function public.usage_release_document_allowance(
    p_org_id uuid,
    p_month date,
    p_storage_bytes bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_used integer;
begin
    if p_org_id is null or p_month is null then
        raise exception 'Document allowance input is incomplete';
    end if;

    update public.organization_usage
       set documents_processed = greatest(documents_processed - 1, 0),
           storage_used_bytes = greatest(
               storage_used_bytes - greatest(coalesce(p_storage_bytes, 0), 0), 0
           )
     where org_id = p_org_id and month = p_month
    returning documents_processed into v_used;

    return jsonb_build_object('documents_processed', coalesce(v_used, 0));
end $function$;

revoke all on function public.usage_release_document_allowance(uuid, date, bigint)
    from public, anon, authenticated;
grant execute on function public.usage_release_document_allowance(uuid, date, bigint)
    to service_role;
