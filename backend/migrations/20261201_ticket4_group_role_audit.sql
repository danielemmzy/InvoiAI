-- Ticket 4: approval-group mutations and their audit records are atomic.
-- Historical schema, policies and migrations remain unchanged.
create or replace function public.mutate_approval_group_with_audit(
    p_org_id uuid, p_actor_id uuid, p_action text, p_group_id uuid,
    p_data jsonb, p_user_id uuid
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
    actor public.org_members%rowtype;
    saved public.ap_approval_groups%rowtype;
    saved_member public.ap_approval_group_members%rowtype;
    before_values jsonb;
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
    if actor.role::text not in ('owner','admin','ap_manager')
      and not coalesce(actor_permissions ?| array['ap_rules:manage','*'],false) then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    if p_action='add_member' then
        select * into saved from public.ap_approval_groups
          where org_id=p_org_id and id=p_group_id for update;
        if not found then return null; end if;
        perform 1 from public.org_members
          where org_id=p_org_id and user_id=p_user_id and is_active is true for share;
        if not found then return null; end if;
        insert into public.ap_approval_group_members(org_id,group_id,user_id)
        values(p_org_id,p_group_id,p_user_id)
        on conflict(group_id,user_id) do nothing returning * into saved_member;
        if not found then
            select * into saved_member from public.ap_approval_group_members
              where org_id=p_org_id and group_id=p_group_id and user_id=p_user_id;
            return to_jsonb(saved_member);
        end if;
        insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
        values(p_org_id,p_actor_id,'approval.group_member_added','approval_group_member',saved_member.id,
          '{}'::jsonb,to_jsonb(saved_member),false);
        return to_jsonb(saved_member);
    elsif p_action='remove_member' then
        select * into saved from public.ap_approval_groups
          where org_id=p_org_id and id=p_group_id for update;
        if not found then return null; end if;
        delete from public.ap_approval_group_members
          where org_id=p_org_id and group_id=p_group_id and user_id=p_user_id
          returning * into saved_member;
        if not found then
            return jsonb_build_object('removed',false,'group_id',p_group_id,'user_id',p_user_id);
        end if;
        insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
        values(p_org_id,p_actor_id,'approval.group_member_removed','approval_group_member',saved_member.id,
          to_jsonb(saved_member),'{}'::jsonb,false);
        return to_jsonb(saved_member);
    elsif p_action='delete' then
        select * into saved from public.ap_approval_groups
          where org_id=p_org_id and id=p_group_id for update;
        if not found then return null; end if;
        perform 1 from public.ap_approval_group_members
          where org_id=p_org_id and group_id=p_group_id order by id for update;
        select to_jsonb(saved)||jsonb_build_object('members',coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]'::jsonb))
          into before_values from public.ap_approval_group_members m
          where m.org_id=p_org_id and m.group_id=p_group_id;
        delete from public.ap_approval_groups where org_id=p_org_id and id=p_group_id;
        insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
        values(p_org_id,p_actor_id,'approval.group_deleted','approval_group',saved.id,
          before_values,'{}'::jsonb,false);
        return before_values;
    elsif p_action is distinct from 'create' then
        raise exception 'Invalid approval group action' using errcode='22023';
    end if;
    if nullif(btrim(p_data->>'name'),'') is null then
        raise exception 'Group name cannot be empty' using errcode='22023';
    end if;
    insert into public.ap_approval_groups(org_id,name,description,created_by)
    values(p_org_id,btrim(p_data->>'name'),p_data->>'description',p_actor_id)
    returning * into saved;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,'approval.group_created','approval_group',saved.id,'{}'::jsonb,to_jsonb(saved),false);
    return to_jsonb(saved);
end $$;
revoke all on function public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)
    from public,anon,authenticated;
grant execute on function public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)
    to service_role;
