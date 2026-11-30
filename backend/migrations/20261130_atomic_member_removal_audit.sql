-- Keep membership removal and its audit event in one database transaction.

create or replace function public.remove_org_member_with_audit(
    p_org_id uuid,
    p_membership_id uuid,
    p_actor_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    target_member public.org_members%rowtype;
    active_owner_count integer;
    deleted_count integer;
begin
    perform 1
      from public.organizations
     where id = p_org_id
     for update;

    if not found then
        return false;
    end if;

    perform 1
      from public.org_members
     where org_id = p_org_id
       and user_id = p_actor_id
       and is_active is true
       and role in ('owner', 'admin')
     for key share;

    if not found then
        raise exception 'Actor cannot remove members from this organization'
            using errcode = '42501';
    end if;

    select *
      into target_member
      from public.org_members
     where id = p_membership_id
       and org_id = p_org_id
     for update;

    if not found then
        return false;
    end if;

    if target_member.role = 'owner' then
        select count(*)
          into active_owner_count
          from public.org_members
         where org_id = p_org_id
           and role = 'owner'
           and is_active is true;

        if active_owner_count <= 1 then
            return false;
        end if;
    end if;

    insert into public.audit_logs (
        org_id,
        user_id,
        action,
        resource_type,
        resource_id,
        old_values,
        new_values,
        ai_triggered
    ) values (
        p_org_id,
        p_actor_id,
        'member.removed',
        'membership',
        target_member.id,
        jsonb_build_object(
            'user_id', target_member.user_id,
            'role', target_member.role,
            'is_active', target_member.is_active
        ),
        jsonb_build_object('removed', true),
        false
    );

    delete from public.org_members
     where id = p_membership_id
       and org_id = p_org_id;

    get diagnostics deleted_count = row_count;
    if deleted_count <> 1 then
        raise exception 'Membership removal did not affect exactly one row'
            using errcode = '40001';
    end if;

    return true;
end;
$$;

revoke all on function public.remove_org_member_with_audit(uuid, uuid, uuid)
    from public, anon, authenticated;
grant execute on function public.remove_org_member_with_audit(uuid, uuid, uuid)
    to service_role;
