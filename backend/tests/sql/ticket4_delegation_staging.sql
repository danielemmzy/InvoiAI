-- Ticket 4 opt-in hosted staging check. Run only after verifying the connection
-- points to project woobcttpojvnegwnheds. Never run on production/source.
-- No customer rows are selected. All generated fixtures are rolled back.
begin;
set local statement_timeout = '30s';
do $$
declare
    org_a uuid := gen_random_uuid(); org_b uuid := gen_random_uuid();
    actor uuid := gen_random_uuid(); other_actor uuid := gen_random_uuid();
    admin_member uuid := gen_random_uuid(); delegator uuid := gen_random_uuid();
    delegatee uuid := gen_random_uuid(); foreign_member uuid := gen_random_uuid();
    result jsonb; revoked jsonb; first_revoked_at text;
begin
    insert into auth.users (id,email) values
        (actor,'ticket4-delegation-'||actor||'@example.test'),
        (other_actor,'ticket4-delegation-'||other_actor||'@example.test');
    insert into public.organizations (id,name,slug) values
        (org_a,'Synthetic delegation verification','ticket4-delegation-'||org_a),
        (org_b,'Synthetic other tenant','ticket4-delegation-'||org_b);
    insert into public.org_members (id,org_id,user_id,role,is_active) values
        (admin_member,org_a,actor,'admin',true),
        (delegator,org_a,null,'member',true),
        (delegatee,org_a,null,'member',true),
        (foreign_member,org_b,other_actor,'owner',true);

    result := public.create_approval_delegation_with_audit(
        org_a, actor, delegator, delegatee, '{"invoice":true,"payment":false}',
        now() - interval '1 minute', now() + interval '1 day', 'Synthetic cover');
    assert result->>'org_id' = org_a::text;
    assert result->>'created_by' = actor::text;
    assert (select count(*)=1 from public.audit_logs
        where org_id=org_a and user_id=actor and action='approval.delegation_created'
        and resource_type='approval_delegation' and resource_id=(result->>'id')::uuid
        and old_values='{}'::jsonb and new_values=result and not ai_triggered);

    -- Foreign and nonexistent IDs are indistinguishable and cause no writes.
    assert public.revoke_approval_delegation_with_audit(org_b, (result->>'id')::uuid, other_actor) is null;
    assert public.revoke_approval_delegation_with_audit(org_b, gen_random_uuid(), other_actor) is null;
    assert public.create_approval_delegation_with_audit(org_a, actor, delegator, foreign_member,
        '{"invoice":true}', now(), now()+interval '1 day', null) is null;
    assert public.create_approval_delegation_with_audit(org_a, actor, foreign_member, delegatee,
        '{"invoice":true}', now(), now()+interval '1 day', null) is null;
    assert (select count(*)=1 from public.audit_logs where org_id in (org_a,org_b));

    -- Current actor membership/authority is re-evaluated in the transaction.
    begin
        perform public.revoke_approval_delegation_with_audit(org_a,(result->>'id')::uuid,other_actor);
        raise exception 'Expected foreign actor denial';
    exception when insufficient_privilege then null;
    end;
    update public.org_members set is_active=false where id=admin_member;
    begin
        perform public.revoke_approval_delegation_with_audit(org_a,(result->>'id')::uuid,actor);
        raise exception 'Expected inactive actor denial';
    exception when insufficient_privilege then null;
    end;
    update public.org_members set is_active=true,role='member' where id=admin_member;
    begin
        perform public.create_approval_delegation_with_audit(org_a, actor, delegator, delegatee,
            '{"invoice":true}', now(), now()+interval '1 day', null);
        raise exception 'Expected unprivileged actor denial';
    exception when insufficient_privilege then null;
    end;
    update public.org_members set role='admin' where id=admin_member;

    -- Database checks, not just request validation, reject invalid references/time.
    begin
        perform public.create_approval_delegation_with_audit(org_a,actor,delegator,delegator,
            '{"invoice":true}',now(),now()+interval '1 day',null);
        raise exception 'Expected self delegation denial';
    exception when check_violation then null;
    end;
    begin
        perform public.create_approval_delegation_with_audit(org_a,actor,delegator,delegatee,
            '{"invoice":true}',now(),now()-interval '1 day',null);
        raise exception 'Expected invalid time denial';
    exception when check_violation then null;
    end;
    assert (select revoked_at is null from public.approval_delegations where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.approval_delegations where org_id=org_a);

    revoked := public.revoke_approval_delegation_with_audit(org_a, (result->>'id')::uuid, actor);
    assert revoked->>'revoked_at' is not null;
    assert (select count(*)=1 from public.audit_logs
        where org_id=org_a and user_id=actor and action='approval.delegation_revoked'
        and resource_type='approval_delegation' and resource_id=(result->>'id')::uuid
        and old_values=result and new_values=revoked and not ai_triggered);
    first_revoked_at := revoked->>'revoked_at';
    revoked := public.revoke_approval_delegation_with_audit(org_a, (result->>'id')::uuid, actor);
    assert revoked->>'revoked_at' = first_revoked_at;
    assert (select count(*)=2 from public.audit_logs where org_id in (org_a,org_b));
end $$;
rollback;
-- Independent post-rollback read verifies fixture cleanup, including audit rows.
select
    (select count(*) from auth.users where email like 'ticket4-delegation-%@example.test') as synthetic_users,
    (select count(*) from public.organizations where slug like 'ticket4-delegation-%') as synthetic_organizations,
    (select count(*) from public.approval_delegations where reason='Synthetic cover') as synthetic_delegations,
    (select count(*) from public.audit_logs where new_values->>'reason'='Synthetic cover') as synthetic_audits;
