-- Ticket 4: clock-driven delegation expiry must leave durable evidence.
-- Time, not this observation marker, remains authoritative for permissions.
alter table public.approval_delegations add column if not exists expiry_recorded_at timestamptz;
create or replace function public.expire_approval_delegations_with_audit(p_org_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_before public.approval_delegations%rowtype;
    v_after public.approval_delegations%rowtype;
    v_count integer := 0;
begin
    if p_org_id is null then
        raise exception 'Organization is required' using errcode='22023';
    end if;
    for v_before in
        select * from public.approval_delegations
        where org_id=p_org_id and revoked_at is null
          and ends_at <= clock_timestamp() and expiry_recorded_at is null
        order by id for update
    loop
        update public.approval_delegations
           set expiry_recorded_at=clock_timestamp()
         where id=v_before.id and org_id=p_org_id
         returning * into v_after;
        insert into public.audit_logs(
            org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered,metadata
        ) values (
            p_org_id,null,'approval.delegation_expired','approval_delegation',v_before.id,
            to_jsonb(v_before),to_jsonb(v_after),false,
            jsonb_build_object('actor_type','system','source','delegation_expiry',
                'reason','effective_interval_elapsed','initiated_by',v_before.created_by,
                'correlation_id',gen_random_uuid()::text)
        );
        v_count := v_count+1;
    end loop;
    return v_count;
end;
$function$;
revoke all on function public.expire_approval_delegations_with_audit(uuid) from public,anon,authenticated;
grant execute on function public.expire_approval_delegations_with_audit(uuid) to service_role;
