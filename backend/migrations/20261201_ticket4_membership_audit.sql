-- Ticket 4: membership state and its redacted audit share one transaction.
create or replace function public.mutate_org_membership_with_audit(
    p_org_id uuid, p_membership_id uuid, p_actor_id uuid, p_action text, p_data jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
    actor public.org_members%rowtype;
    previous public.org_members%rowtype;
    saved public.org_members%rowtype;
    event text;
    profile public.organization_roles%rowtype;
    next_role public.org_role;
    old_authorities jsonb;
    new_authorities jsonb;
    field_name text;
    authority_type text;
    amount numeric;
    org_currency text;
    cursor_id uuid;
    seen uuid[];
    supervisor public.org_members%rowtype;
    actor_permissions jsonb:='[]';
begin
    perform 1 from public.organizations where id=p_org_id for update;
    if not found then return null; end if;
    select * into actor from public.org_members
      where org_id=p_org_id and user_id=p_actor_id and is_active is true for share;
    if not found then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select permissions into actor_permissions from public.organization_roles
      where org_id=p_org_id and id=actor.access_role_id and is_active for share;
    actor_permissions:=coalesce(actor_permissions,'[]'::jsonb);
    if actor.role not in ('owner','admin') and not (actor_permissions ? '*')
      and not (p_action in ('role','access_role') and actor_permissions ? 'roles:manage')
      and not (p_action='approval_limits' and (actor.role::text='ap_manager'
        or actor_permissions ?| array['ap_rules:manage','approval_authority:manage'])) then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select * into previous from public.org_members
      where org_id=p_org_id and id=p_membership_id for update;
    if not found then return null; end if;
    if p_action='role' then
        if (previous.role='owner' or p_data->>'role'='owner') and actor.role<>'owner' then
            raise exception 'Only an organization owner can modify an owner' using errcode='42501';
        end if;
        if previous.role='owner' and previous.is_active and p_data->>'role'<>'owner'
          and (select count(*) from public.org_members where org_id=p_org_id and role='owner' and is_active) <= 1 then
            raise exception 'LAST_ACTIVE_OWNER' using errcode='22023';
        end if;
        update public.org_members set role=(p_data->>'role')::public.org_role,
          access_role_id=null,
          updated_at=clock_timestamp() where id=previous.id returning * into saved;
        event:='membership.role_changed';
    elsif p_action='access_role' then
        select * into profile from public.organization_roles
          where id=(p_data->>'access_role_id')::uuid and org_id=p_org_id and is_active for share;
        if not found then return null; end if;
        if (previous.role='owner' or profile.role_key='owner' or profile.permissions ? '*')
          and actor.role<>'owner' then
            raise exception 'Only an organization owner can modify owner access' using errcode='42501';
        end if;
        if previous.role='owner' and previous.is_active and profile.role_key<>'owner'
          and (select count(*) from public.org_members where org_id=p_org_id and role='owner' and is_active) <= 1 then
            raise exception 'LAST_ACTIVE_OWNER' using errcode='22023';
        end if;
        next_role:=previous.role;
        if profile.role_key=any(enum_range(null::public.org_role)::text[]) then
            next_role:=profile.role_key::public.org_role;
        end if;
        update public.org_members set access_role_id=profile.id, role=next_role,
          updated_at=clock_timestamp() where id=previous.id returning * into saved;
        event:='membership.access_role_changed';
    elsif p_action='approval_limits' then
        -- Organization lock serializes graph writes; row locks protect every
        -- traversed node against deactivation/deletion while validating.
        cursor_id:=(p_data->>'supervisor_id')::uuid;
        seen:=array[previous.id];
        while cursor_id is not null loop
            if cursor_id=any(seen) then
                raise exception 'Supervisor cycle' using errcode='22023';
            end if;
            seen:=array_append(seen,cursor_id);
            select * into supervisor from public.org_members
              where id=cursor_id and org_id=p_org_id and is_active for update;
            if not found then
                raise exception 'Supervisor must be an active same-organization member' using errcode='22023';
            end if;
            cursor_id:=supervisor.supervisor_id;
        end loop;
        perform 1 from public.approval_authorities
          where org_id=p_org_id and membership_id=previous.id order by id for update;
        select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb) into old_authorities
          from public.approval_authorities a where a.org_id=p_org_id and a.membership_id=previous.id;
        select upper(coalesce(currency,'USD')) into org_currency from public.organizations where id=p_org_id;
        foreach field_name in array array['spending_limit','payment_approval_limit'] loop
            if not (p_data ? field_name) then continue; end if;
            authority_type:=case field_name when 'spending_limit' then 'invoice' else 'payment' end;
            amount:=(p_data->>field_name)::numeric;
            if amount is not null and (amount::text in ('NaN','Infinity','-Infinity')
              or amount<0 or amount<>round(amount,2) or amount>=10000000000000000) then
                raise exception 'Invalid approval limit' using errcode='22023';
            end if;
            if amount is null then
                update public.approval_authorities set is_active=false, updated_at=clock_timestamp()
                  where org_id=p_org_id and membership_id=previous.id and approval_type=authority_type;
            else
                -- A legacy scalar limit is denominated in the workspace's
                -- current currency; retire stale currency grants on replacement.
                update public.approval_authorities set is_active=false, updated_at=clock_timestamp()
                  where org_id=p_org_id and membership_id=previous.id
                    and approval_type=authority_type and currency<>org_currency;
                insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount,
                  can_self_approve,can_approve_exceptions,is_active)
                values(p_org_id,previous.id,authority_type,org_currency,amount,false,authority_type='invoice',true)
                on conflict(membership_id,approval_type,currency) do update set
                  limit_amount=excluded.limit_amount,can_self_approve=false,
                  can_approve_exceptions=excluded.can_approve_exceptions,is_active=true,
                  effective_from=null,effective_until=null,
                  updated_at=clock_timestamp();
            end if;
        end loop;
        update public.org_members set
          spending_limit=case when p_data ? 'spending_limit' then (p_data->>'spending_limit')::numeric else spending_limit end,
          payment_approval_limit=case when p_data ? 'payment_approval_limit' then (p_data->>'payment_approval_limit')::numeric else payment_approval_limit end,
          supervisor_id=case when p_data ? 'supervisor_id' then (p_data->>'supervisor_id')::uuid else supervisor_id end,
          updated_at=clock_timestamp() where id=previous.id returning * into saved;
        select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb) into new_authorities
          from public.approval_authorities a where a.org_id=p_org_id and a.membership_id=previous.id;
        event:='membership.approval_limits_changed';
    else
        raise exception 'Invalid membership action' using errcode='22023';
    end if;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,event,'org_member',saved.id,
      (to_jsonb(previous)-'invite_token') || case when old_authorities is not null then jsonb_build_object('approval_authorities',old_authorities) else '{}'::jsonb end,
      (to_jsonb(saved)-'invite_token') || case when new_authorities is not null then jsonb_build_object('approval_authorities',new_authorities) else '{}'::jsonb end,false);
    return to_jsonb(saved)-'invite_token';
end $$;
revoke all on function public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb) to service_role;
