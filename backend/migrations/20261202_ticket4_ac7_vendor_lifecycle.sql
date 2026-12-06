-- AC7: vendor deactivation and payment-block changes are financial-authority
-- mutations and cannot outlive audit failure. Service-only and actor-bound.
create or replace function public.mutate_vendor_with_audit(
    p_org_id uuid,
    p_vendor_id uuid,
    p_actor_id uuid,
    p_action text,
    p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_previous public.vendors%rowtype;
    v_saved public.vendors%rowtype;
    v_action text;
begin
    perform 1 from public.organizations where id = p_org_id for update;
    if not found then
        return null;
    end if;

    select * into v_actor
      from public.org_members
     where org_id = p_org_id and user_id = p_actor_id and is_active
     for share;
    if not found then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select r.permissions into v_permissions
      from public.organization_roles r
     where r.org_id = p_org_id and r.id = v_actor.access_role_id and r.is_active
     for share;
    if v_actor.role::text not in ('owner', 'admin', 'ap_manager')
       and not coalesce(v_permissions ?| array['vendors:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select * into v_previous
      from public.vendors
     where org_id = p_org_id and id = p_vendor_id
     for update;
    if not found then
        return null;
    end if;

    if p_action = 'deactivate' then
        if not v_previous.is_active then
            return to_jsonb(v_previous);
        end if;
        update public.vendors
           set is_active = false, updated_at = clock_timestamp()
         where id = v_previous.id and org_id = p_org_id
         returning * into v_saved;
        v_action := 'vendor.deactivated';
    elsif p_action = 'block' then
        if nullif(btrim(p_reason), '') is null then
            raise exception 'A block reason is required' using errcode = '22023';
        end if;
        if v_previous.is_blocked then
            return to_jsonb(v_previous);
        end if;
        update public.vendors
           set is_blocked = true,
               blocked_reason = btrim(p_reason),
               updated_at = clock_timestamp()
         where id = v_previous.id and org_id = p_org_id
         returning * into v_saved;
        v_action := 'vendor.blocked';
    elsif p_action = 'unblock' then
        if not v_previous.is_blocked then
            return to_jsonb(v_previous);
        end if;
        update public.vendors
           set is_blocked = false,
               blocked_reason = null,
               updated_at = clock_timestamp()
         where id = v_previous.id and org_id = p_org_id
         returning * into v_saved;
        v_action := 'vendor.unblocked';
    else
        raise exception 'Invalid vendor action' using errcode = '22023';
    end if;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, v_action, 'vendor', v_saved.id,
        to_jsonb(v_previous), to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.mutate_vendor_with_audit(uuid,uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.mutate_vendor_with_audit(uuid,uuid,uuid,text,text) to service_role;
