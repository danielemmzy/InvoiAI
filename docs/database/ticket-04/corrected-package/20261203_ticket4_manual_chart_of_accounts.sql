-- Manual COA mutations only. Starter seeding and provider sync are not changed.
-- Reuse the canonical current-permission/fresh-MFA helper and audit envelope.
create or replace function public.ticket4_mutate_chart_of_account(
    p_org_id uuid, p_actor_id uuid, p_action text,
    p_account_id uuid default null, p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $body$
declare
    actor public.org_members%rowtype;
    previous public.chart_of_accounts%rowtype;
    saved public.chart_of_accounts%rowtype;
    changes jsonb;
    event text;
    key text;
begin
    -- The shared guard allows workers; this interactive RPC deliberately does not.
    if auth.role() is distinct from 'authenticated' then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
    select * into actor from public.org_members
        where org_id=p_org_id and user_id=p_actor_id and is_active for share;
    if not found then raise exception 'Not authorized' using errcode='42501'; end if;
    perform 1 from public.organization_roles
        where org_id=p_org_id and id=actor.access_role_id for share;
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');

    if p_action is null or p_action not in ('create','update','deactivate')
        or (p_action='create' and p_account_id is not null)
        or (p_action<>'create' and p_account_id is null) then
        raise exception 'Invalid account change' using errcode='22023';
    end if;
    if p_payload is null or jsonb_typeof(p_payload)<>'object' then
        raise exception 'Invalid account change' using errcode='22023';
    end if;
    if (p_action='update' and p_payload='{}'::jsonb)
        or (p_action='deactivate' and p_payload<>'{}'::jsonb) then
        raise exception 'Invalid account change' using errcode='22023';
    end if;
    for key in select jsonb_object_keys(p_payload) loop
        if key not in ('account_code','account_name','account_type','account_subtype',
                       'external_id','is_active','is_postable')
            or (key='external_id' and p_action<>'create') then
            raise exception 'Invalid account change' using errcode='22023';
        end if;
        if key in ('is_active','is_postable') then
            if jsonb_typeof(p_payload->key)<>'boolean' then
                raise exception 'Invalid account change' using errcode='22023';
            end if;
        elsif jsonb_typeof(p_payload->key)<>'string'
            and not (key in ('account_subtype','external_id') and p_payload->key='null'::jsonb) then
            raise exception 'Invalid account change' using errcode='22023';
        end if;
    end loop;
    if ((p_action='create' or p_payload ? 'account_code') and
        (nullif(btrim(p_payload->>'account_code'),'') is null
         or length(btrim(p_payload->>'account_code'))>32))
        or ((p_action='create' or p_payload ? 'account_name') and
        (nullif(btrim(p_payload->>'account_name'),'') is null
         or length(btrim(p_payload->>'account_name'))>200))
        or (p_payload ? 'account_type' and p_payload->>'account_type'
            not in ('asset','liability','equity','revenue','expense')) then
        raise exception 'Invalid account change' using errcode='22023';
    end if;
    -- Serialize manual writers even on legacy schemas without a code constraint.
    -- A conflicting create is a 409, never an implicit update of an existing row.
    perform pg_advisory_xact_lock(hashtextextended(p_org_id::text||':manual-chart-of-accounts',0));
    if p_action<>'create' then
        select * into previous from public.chart_of_accounts
            where org_id=p_org_id and id=p_account_id for update;
        if not found then return null; end if;
    end if;
    -- Check again after every potentially blocking authority/resource lock.
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
    if p_payload ? 'account_code' and exists(select 1 from public.chart_of_accounts
        where org_id=p_org_id and account_code=btrim(p_payload->>'account_code')
          and (p_account_id is null or id<>p_account_id)) then
        raise exception 'Account code already exists' using errcode='23505';
    end if;
    if p_action='create' then
        -- Populate typed columns as PostgREST did (including enum categories),
        -- but derive identity, scope, defaults and source on the server.
        saved:=jsonb_populate_record(null::public.chart_of_accounts,p_payload ||
            jsonb_build_object('id',gen_random_uuid(),'org_id',p_org_id,'source','manual',
                'account_code',btrim(p_payload->>'account_code'),
                'account_name',btrim(p_payload->>'account_name'),
                'account_type',coalesce(p_payload->>'account_type','expense'),
                'is_active',coalesce((p_payload->>'is_active')::boolean,true),
                'is_postable',coalesce((p_payload->>'is_postable')::boolean,true)));
        insert into public.chart_of_accounts(id,org_id,account_code,account_name,
            account_type,account_subtype,external_id,is_active,is_postable,source)
        values(saved.id,saved.org_id,saved.account_code,saved.account_name,
            saved.account_type,saved.account_subtype,saved.external_id,
            saved.is_active,saved.is_postable,saved.source) returning * into saved;
        event:='ap.chart_of_account_created';
    else
        changes:=case when p_action='deactivate' then '{"is_active":false}'::jsonb else p_payload end;
        if changes ? 'account_code' then
            changes:=jsonb_set(changes,'{account_code}',to_jsonb(btrim(changes->>'account_code')));
        end if;
        if changes ? 'account_name' then
            changes:=jsonb_set(changes,'{account_name}',to_jsonb(btrim(changes->>'account_name')));
        end if;
        saved:=jsonb_populate_record(previous,changes);
        -- An authenticated no-op retry does not invent a second mutation event.
        if to_jsonb(saved)=to_jsonb(previous) then return to_jsonb(previous); end if;
        update public.chart_of_accounts set account_code=saved.account_code,
            account_name=saved.account_name,account_type=saved.account_type,
            account_subtype=saved.account_subtype,is_active=saved.is_active,
            is_postable=saved.is_postable
            where org_id=p_org_id and id=p_account_id returning * into saved;
        event:=case when p_action='deactivate' then 'ap.chart_of_account_deactivated'
                    else 'ap.chart_of_account_updated' end;
    end if;
    if not found or saved.id is null then
        raise exception 'Account persistence unavailable';
    end if;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,
        old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,event,'chart_of_account',saved.id,
        case when p_action='create' then '{}'::jsonb else to_jsonb(previous) end,
        to_jsonb(saved),false);
    if not found then raise exception 'Required account audit unavailable'; end if;
    return to_jsonb(saved);
end;
$body$;
revoke all on function public.ticket4_mutate_chart_of_account(uuid,uuid,text,uuid,jsonb)
    from public,anon,service_role;
grant execute on function public.ticket4_mutate_chart_of_account(uuid,uuid,text,uuid,jsonb)
    to authenticated;
