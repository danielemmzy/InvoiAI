-- Staging-only role-definition audit check; verify woobcttpojvnegwnheds first.
-- No fault-injection triggers. All fixtures roll back.
begin;
set local statement_timeout='30s';
do $$
declare
  org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid();
  actor uuid:=gen_random_uuid(); foreign_actor uuid:=gen_random_uuid();
  member uuid:=gen_random_uuid(); result jsonb;
begin
  begin assert false; raise exception 'Assertions disabled'; exception when assert_failure then null; end;
  insert into auth.users(id,email) values(actor,'ticket4-role-final-'||actor||'@example.test'),(foreign_actor,'ticket4-role-final-'||foreign_actor||'@example.test');
  insert into public.organizations(id,name,slug) values(org_a,'Synthetic role audit','ticket4-role-final-'||org_a),(org_b,'Synthetic foreign role tenant','ticket4-role-final-'||org_b);
  insert into public.org_members(id,org_id,user_id,role,is_active) values(member,org_a,actor,'admin',true),(gen_random_uuid(),org_b,foreign_actor,'owner',true);
  result:=public.create_organization_role_with_audit(org_a,actor,'{"role_key":"review","name":"Review","permissions":["documents:view"]}');
  assert result->>'org_id'=org_a::text and result->>'is_system'='false';
  assert (select count(*)=1 from public.audit_logs where org_id=org_a and user_id=actor and action='organization.role_created' and resource_id=(result->>'id')::uuid and old_values='{}' and new_values=result);
  begin
    perform public.create_organization_role_with_audit(org_a,actor,'{"role_key":"review","name":"Duplicate","permissions":[]}');
    raise exception 'Expected duplicate denial' using errcode='XX000';
  exception when unique_violation then null; end;
  begin
    perform public.create_organization_role_with_audit(org_a,foreign_actor,'{"role_key":"foreign","name":"Foreign","permissions":[]}');
    raise exception 'Expected foreign actor denial' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  update public.org_members set is_active=false where id=member;
  begin
    perform public.create_organization_role_with_audit(org_a,actor,'{"role_key":"inactive","name":"Inactive","permissions":[]}');
    raise exception 'Expected inactive actor denial' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  update public.org_members set is_active=true where id=member;
  begin
    perform public.create_organization_role_with_audit(org_a,actor,'{"role_key":"wild","name":"Wild","permissions":["*"]}');
    raise exception 'Expected owner access denial' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  assert (select count(*)=1 from public.organization_roles where org_id=org_a);
  assert (select count(*)=1 from public.audit_logs where org_id=org_a);
  assert has_function_privilege('authenticated','public.create_organization_role_with_audit(uuid,uuid,jsonb)','execute');  -- guarded by z_caller_permissions
  assert not has_table_privilege('anon','public.organization_roles','TRUNCATE');
end $$;
rollback;
select jsonb_build_object(
 'synthetic_users',(select count(*) from auth.users where email like 'ticket4-role-final-%@example.test'),
 'synthetic_organizations',(select count(*) from public.organizations where slug like 'ticket4-role-final-%'),
 'synthetic_roles',(select count(*) from public.organization_roles r join public.organizations o on o.id=r.org_id where o.slug like 'ticket4-role-final-%'),
 'synthetic_audits',(select count(*) from public.audit_logs a join public.organizations o on o.id=a.org_id where o.slug like 'ticket4-role-final-%'));
