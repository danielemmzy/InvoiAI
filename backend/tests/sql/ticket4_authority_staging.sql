-- Run only after verifying hosted staging project woobcttpojvnegwnheds.
-- No customer data or persistent fixtures; source/production is forbidden.
begin;
set local statement_timeout='30s';
do $$
declare
    org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid();
    actor uuid:=gen_random_uuid(); other_actor uuid:=gen_random_uuid();
    admin_member uuid:=gen_random_uuid(); target_member uuid:=gen_random_uuid();
    foreign_member uuid:=gen_random_uuid(); result jsonb; updated jsonb;
begin
    insert into auth.users(id,email) values
        (actor,'ticket4-authority-'||actor||'@example.test'),
        (other_actor,'ticket4-authority-'||other_actor||'@example.test');
    insert into public.organizations(id,name,slug) values
        (org_a,'Synthetic authority verification','ticket4-authority-'||org_a),
        (org_b,'Synthetic other authority tenant','ticket4-authority-'||org_b);
    insert into public.org_members(id,org_id,user_id,role,is_active) values
        (admin_member,org_a,actor,'admin',true),
        (target_member,org_a,null,'member',true),
        (foreign_member,org_b,other_actor,'owner',true);

    result:=public.upsert_approval_authority_with_audit(org_a,target_member,actor,
        jsonb_build_object('org_id',org_b,'membership_id',foreign_member,'actor_id',other_actor,
            'approval_type','invoice','currency','GBP','limit_amount','90071992547409.91'));
    assert result->>'org_id'=org_a::text;
    assert result->>'membership_id'=target_member::text;
    assert (result->>'limit_amount')::numeric=90071992547409.91;
    assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
        and resource_type='approval_authority' and resource_id=(result->>'id')::uuid
        and action='approval.authority_created' and old_values='{}'::jsonb and new_values=result);

    assert public.upsert_approval_authority_with_audit(org_a,foreign_member,actor,
        '{"approval_type":"invoice","currency":"GBP","limit_amount":"500.01"}') is null;
    assert public.upsert_approval_authority_with_audit(org_a,gen_random_uuid(),actor,
        '{"approval_type":"invoice","currency":"GBP","limit_amount":"500.01"}') is null;
    begin
        perform public.upsert_approval_authority_with_audit(org_a,target_member,other_actor,
            '{"approval_type":"invoice","currency":"GBP","limit_amount":"0"}');
        raise exception 'Expected foreign actor denial';
    exception when insufficient_privilege then null;
    end;
    update public.org_members set is_active=false where id=admin_member;
    begin
        perform public.upsert_approval_authority_with_audit(org_a,target_member,actor,
            '{"approval_type":"invoice","currency":"GBP","limit_amount":"0"}');
        raise exception 'Expected inactive actor denial';
    exception when insufficient_privilege then null;
    end;
    update public.org_members set is_active=true,role='member' where id=admin_member;
    begin
        perform public.upsert_approval_authority_with_audit(org_a,target_member,actor,
            '{"approval_type":"invoice","currency":"GBP","limit_amount":"0"}');
        raise exception 'Expected unprivileged actor denial';
    exception when insufficient_privilege then null;
    end;
    update public.org_members set role='admin' where id=admin_member;
    assert (select count(*)=1 from public.audit_logs where org_id in(org_a,org_b));

    updated:=public.upsert_approval_authority_with_audit(org_a,target_member,actor,
        '{"approval_type":"invoice","currency":"gbp","limit_amount":"500.01","can_self_approve":true}');
    assert updated->>'id'=result->>'id';
    assert (updated->>'limit_amount')::numeric=500.01;
    assert (updated->>'can_self_approve')::boolean;
    assert (select count(*)=1 from public.approval_authorities where org_id=org_a);
    assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor
        and action='approval.authority_updated' and resource_id=(result->>'id')::uuid
        and old_values=result and new_values=updated);
    assert (select count(*)=2 from public.audit_logs where org_id in(org_a,org_b));
end $$;
rollback;
select
    (select count(*) from auth.users where email like 'ticket4-authority-%@example.test') as synthetic_users,
    (select count(*) from public.organizations where slug like 'ticket4-authority-%') as synthetic_organizations,
    (select count(*) from public.approval_authorities a join public.organizations o on o.id=a.org_id
        where o.slug like 'ticket4-authority-%') as synthetic_authorities,
    (select count(*) from public.audit_logs a join public.organizations o on o.id=a.org_id
        where o.slug like 'ticket4-authority-%') as synthetic_audits;
