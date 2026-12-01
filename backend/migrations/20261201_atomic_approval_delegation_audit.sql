-- Ticket 4: delegation changes and required audit events share a transaction.
-- Additive, service-role-only RPC; existing tables/RLS/policies stay unchanged.
create or replace function public.create_approval_delegation_with_audit(
    p_org_id uuid,
    p_actor_id uuid,
    p_delegator_membership_id uuid,
    p_delegatee_membership_id uuid,
    p_scope jsonb,
    p_starts_at timestamptz,
    p_ends_at timestamptz,
    p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    delegation public.approval_delegations%rowtype;
begin
    -- Coordinate with member removal and serialize delegation changes per org.
    perform 1 from public.organizations where id = p_org_id for update;
    if not found then
        return null;
    end if;

    -- Match the current membership-derived MANAGE_DELEGATIONS permission.
    -- SHARE also prevents a concurrent role/active-state change during the write.
    perform 1 from public.org_members
     where org_id = p_org_id and user_id = p_actor_id
       and is_active is true and role in ('owner', 'admin')
     for share;
    if not found then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    perform 1 from public.org_members
     where org_id = p_org_id and id = p_delegator_membership_id for key share;
    if not found then
        return null;
    end if;
    perform 1 from public.org_members
     where org_id = p_org_id and id = p_delegatee_membership_id for key share;
    if not found then
        return null;
    end if;

    -- Existing checks reject self-delegation and invalid time ranges.
    insert into public.approval_delegations (
        org_id, delegator_membership_id, delegatee_membership_id,
        scope, starts_at, ends_at, reason, created_by
    ) values (
        p_org_id, p_delegator_membership_id, p_delegatee_membership_id,
        p_scope, p_starts_at, p_ends_at, p_reason, p_actor_id
    ) returning * into delegation;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'approval.delegation_created',
        'approval_delegation', delegation.id, '{}'::jsonb, to_jsonb(delegation), false
    );
    return to_jsonb(delegation);
end;
$$;

revoke all on function public.create_approval_delegation_with_audit(
    uuid, uuid, uuid, uuid, jsonb, timestamptz, timestamptz, text
) from public, anon, authenticated;
grant execute on function public.create_approval_delegation_with_audit(
    uuid, uuid, uuid, uuid, jsonb, timestamptz, timestamptz, text
) to service_role;

create or replace function public.revoke_approval_delegation_with_audit(
    p_org_id uuid,
    p_delegation_id uuid,
    p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    previous public.approval_delegations%rowtype;
    revoked public.approval_delegations%rowtype;
begin
    perform 1 from public.organizations where id = p_org_id for update;
    if not found then
        return null;
    end if;
    perform 1 from public.org_members
     where org_id = p_org_id and user_id = p_actor_id
       and is_active is true and role in ('owner', 'admin')
     for share;
    if not found then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select * into previous from public.approval_delegations
     where org_id = p_org_id and id = p_delegation_id for update;
    if not found then
        return null;
    end if;
    -- Retrying a completed revocation is a no-op, not another authority change.
    if previous.revoked_at is not null then
        return to_jsonb(previous);
    end if;

    update public.approval_delegations set revoked_at = clock_timestamp()
     where org_id = p_org_id and id = p_delegation_id
     returning * into revoked;
    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'approval.delegation_revoked',
        'approval_delegation', previous.id, to_jsonb(previous), to_jsonb(revoked), false
    );
    return to_jsonb(revoked);
end;
$$;

revoke all on function public.revoke_approval_delegation_with_audit(uuid, uuid, uuid)
    from public, anon, authenticated;
grant execute on function public.revoke_approval_delegation_with_audit(uuid, uuid, uuid)
    to service_role;
