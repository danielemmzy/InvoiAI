-- Ticket 4: initial workspace ownership is a protected access-control grant.
-- Cover both onboarding RPC and the legacy workspace service at persistence,
-- not a best-effort service callback. Failure aborts the membership INSERT.
create or replace function public.audit_workspace_initial_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
    if new.role::text = 'owner' and new.is_active
       and exists (select 1 from public.organizations o
                   where o.id = new.org_id and o.created_by = new.user_id) then
        insert into public.audit_logs (
            org_id, user_id, action, resource_type, resource_id,
            old_values, new_values, ai_triggered
        ) values (
            new.org_id, new.user_id, 'membership.owner_granted', 'org_member', new.id,
            '{}'::jsonb, to_jsonb(new), false
        );
    end if;
    return new;
end;
$function$;
revoke all on function public.audit_workspace_initial_owner() from public, anon, authenticated;
drop trigger if exists ticket4_workspace_initial_owner_audit on public.org_members;
create trigger ticket4_workspace_initial_owner_audit
    after insert on public.org_members
    for each row execute function public.audit_workspace_initial_owner();
