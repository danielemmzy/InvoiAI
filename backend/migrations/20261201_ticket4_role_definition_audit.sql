-- Role-definition creation and required before/after audit commit together.
create or replace function public.create_organization_role_with_audit(
    p_org_id uuid, p_actor_id uuid, p_data jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
    actor public.org_members%rowtype;
    saved public.organization_roles%rowtype;
    actor_permissions jsonb;
begin
    perform 1 from public.organizations where id=p_org_id for update;
    if not found then return null; end if;
    select * into actor from public.org_members
      where org_id=p_org_id and user_id=p_actor_id and is_active is true for share;
    if not found then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select permissions into actor_permissions from public.organization_roles
      where org_id=p_org_id and id=actor.access_role_id and is_active is true for share;
    actor_permissions:=coalesce(actor_permissions,'[]'::jsonb);
    if actor.role not in ('owner','admin') and not (actor_permissions ?| array['roles:manage','*']) then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    if actor.role<>'owner' and (p_data->>'role_key'='owner' or p_data->'permissions' ? '*') then
        raise exception 'Only an owner can grant owner access' using errcode='42501';
    end if;
    if actor.role not in ('owner','admin') and not (actor_permissions ? '*') and exists(
      select 1 from jsonb_array_elements_text(coalesce(p_data->'permissions','[]'::jsonb)) permission
        where not (actor_permissions ? permission)) then
        raise exception 'Cannot expand delegated permissions' using errcode='42501';
    end if;
    insert into public.organization_roles(org_id,role_key,name,description,permissions,is_system)
    values(p_org_id,p_data->>'role_key',p_data->>'name',p_data->>'description',
      coalesce(p_data->'permissions','[]'::jsonb),false) returning * into saved;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,'organization.role_created','organization_role',saved.id,
      '{}'::jsonb,to_jsonb(saved),false);
    return to_jsonb(saved);
end $$;
revoke all on function public.create_organization_role_with_audit(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.create_organization_role_with_audit(uuid,uuid,jsonb) to service_role;
