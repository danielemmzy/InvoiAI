-- Ticket 4: the dedicated authority endpoint must commit its required audit
-- event with the authority mutation. Existing tables/policies remain unchanged.
create or replace function public.upsert_approval_authority_with_audit(
    p_org_id uuid,
    p_membership_id uuid,
    p_actor_id uuid,
    p_data jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    previous public.approval_authorities%rowtype;
    saved public.approval_authorities%rowtype;
    authority_type text;
    authority_currency text;
    authority_limit numeric;
    audit_action text;
    before_values jsonb;
begin
    perform 1 from public.organizations where id=p_org_id for update;
    if not found then return null; end if;
    perform 1 from public.org_members
     where org_id=p_org_id and user_id=p_actor_id
       and is_active is true and role in ('owner','admin') for share;
    if not found then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    perform 1 from public.org_members
     where org_id=p_org_id and id=p_membership_id for key share;
    if not found then return null; end if;

    authority_type := p_data->>'approval_type';
    authority_currency := upper(p_data->>'currency');
    authority_limit := (p_data->>'limit_amount')::numeric;
    if authority_limit is null or authority_limit < 0
       or authority_limit::text in ('NaN','Infinity','-Infinity') then
        raise exception 'Invalid authority limit' using errcode='22023';
    end if;

    -- Explicit columns ignore caller-supplied org/actor/id/active-state fields.
    -- DO NOTHING then a locked read captures a real before-state even when a
    -- concurrent legacy writer inserts the same unique key first.
    insert into public.approval_authorities (
        org_id,membership_id,approval_type,currency,limit_amount,
        can_self_approve,can_approve_exceptions,effective_from,effective_until
    ) values (
        p_org_id,p_membership_id,authority_type,authority_currency,authority_limit,
        coalesce((p_data->>'can_self_approve')::boolean,false),
        coalesce((p_data->>'can_approve_exceptions')::boolean,false),
        (p_data->>'effective_from')::timestamptz,(p_data->>'effective_until')::timestamptz
    ) on conflict (membership_id,approval_type,currency) do nothing
    returning * into saved;

    if found then
        audit_action := 'approval.authority_created';
        before_values := '{}'::jsonb;
    else
        select * into previous from public.approval_authorities
         where org_id=p_org_id and membership_id=p_membership_id
           and approval_type=authority_type and currency=authority_currency for update;
        if not found then return null; end if;
        before_values := to_jsonb(previous);
        update public.approval_authorities set
            limit_amount=authority_limit,
            can_self_approve=coalesce((p_data->>'can_self_approve')::boolean,false),
            can_approve_exceptions=coalesce((p_data->>'can_approve_exceptions')::boolean,false),
            effective_from=(p_data->>'effective_from')::timestamptz,
            effective_until=(p_data->>'effective_until')::timestamptz,
            updated_at=clock_timestamp()
         where org_id=p_org_id and id=previous.id returning * into saved;
        -- Preserve the existing upsert contract: an inactive row stays inactive.
        audit_action := 'approval.authority_updated';
    end if;

    insert into public.audit_logs (
        org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered
    ) values (
        p_org_id,p_actor_id,audit_action,'approval_authority',saved.id,
        before_values,to_jsonb(saved),false
    );
    return to_jsonb(saved);
end;
$$;

revoke all on function public.upsert_approval_authority_with_audit(uuid,uuid,uuid,jsonb)
    from public,anon,authenticated;
grant execute on function public.upsert_approval_authority_with_audit(uuid,uuid,uuid,jsonb)
    to service_role;
