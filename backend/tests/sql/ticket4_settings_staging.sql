-- Staging woobcttpojvnegwnheds only; synthetic rollback, no fault injection.
begin;
set local statement_timeout='30s';
do $$
declare
  org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); member uuid:=gen_random_uuid();
  result jsonb; before_policy jsonb; event_count integer;
begin
  begin assert false; raise exception 'Assertions disabled'; exception when assert_failure then null; end;
  insert into auth.users(id,email) values(actor,'ticket4-settings-final-'||actor||'@example.test');
  insert into public.organizations(id,name,slug) values(org,'Synthetic settings before','ticket4-settings-final-'||org);
  insert into public.org_members(id,org_id,user_id,role,is_active) values(member,org,actor,'admin',true);
  insert into public.organization_settings(org_id) values(org) on conflict(org_id) do nothing;
  result:=public.update_organization_settings_with_audit(org,actor,'{"name":"Synthetic settings after","currency":"GBP"}',
    '{"default_currency":"GBP","supported_currencies":["GBP","EUR"],"supported_document_types":["invoice"],"timezone":"Europe/London","sso_provider":"google","sso_config":{"secret":"synthetic-only"},"slack_webhook_url":"synthetic-only"}',
    '{"approvals":{"self_approval":false,"reminder":24},"audit":{"enabled":false}}');
  assert result->'organization'->>'name'='Synthetic settings after';
  assert result->'settings'->>'timezone'='Europe/London';
  assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor and action='organization.settings_updated'
    and old_values->'organization'->>'name'='Synthetic settings before' and new_values->'organization'->>'name'='Synthetic settings after'
    and not(new_values->'settings' ? 'sso_config') and not(new_values->'settings' ? 'slack_webhook_url'));
  result:=public.update_organization_settings_with_audit(org,actor,'{}','{}','{"approvals":{"self_approval":true}}');
  assert result->'settings'->'approval_policy'->'approvals'='{"self_approval":true,"reminder":24}';
  select count(*) into event_count from public.audit_logs where org_id=org;
  update public.org_members set is_active=false where id=member;
  begin
    perform public.update_organization_settings_with_audit(org,actor,'{"name":"Forbidden"}','{}','{}');
    raise exception 'Expected inactive actor denial' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  assert event_count=(select count(*) from public.audit_logs where org_id=org);
  assert has_function_privilege('authenticated','public.update_organization_settings_with_audit(uuid,uuid,jsonb,jsonb,jsonb)','execute');  -- guarded by z_caller_permissions
end $$;
rollback;
select jsonb_build_object(
 'users',(select count(*) from auth.users where email like 'ticket4-settings-final-%@example.test'),
 'organizations',(select count(*) from public.organizations where slug like 'ticket4-settings-final-%'),
 'settings',(select count(*) from public.organization_settings s join public.organizations o on o.id=s.org_id where o.slug like 'ticket4-settings-final-%'),
 'audits',(select count(*) from public.audit_logs a join public.organizations o on o.id=a.org_id where o.slug like 'ticket4-settings-final-%'));
