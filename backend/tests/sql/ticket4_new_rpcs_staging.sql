-- Verified staging woobcttpojvnegwnheds only; no customer fixtures or fault injection.
begin;
set local statement_timeout='30s';
do $$
declare
  oa uuid:=gen_random_uuid(); ob uuid:=gen_random_uuid();
  actor uuid:=gen_random_uuid(); foreign_actor uuid:=gen_random_uuid();
  target_user uuid:=gen_random_uuid(); invitee uuid:=gen_random_uuid();
  actor_member uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); foreign_member uuid:=gen_random_uuid();
  profile jsonb; member_result jsonb; group_result jsonb; link jsonb; invitation jsonb;
  foreign_profile uuid:=gen_random_uuid(); foreign_group uuid:=gen_random_uuid();
  old_token text:=gen_random_uuid()::text; new_token text:=gen_random_uuid()::text;
  second_token text:=gen_random_uuid()::text; audit_count integer;
begin
  begin assert false; raise exception 'Assertions disabled'; exception when assert_failure then null; end;
  insert into auth.users(id,email,email_confirmed_at) values
    (actor,'ticket4-new-rpcs-'||actor||'@example.test',clock_timestamp()),
    (foreign_actor,'ticket4-new-rpcs-'||foreign_actor||'@example.test',clock_timestamp()),
    (target_user,'ticket4-new-rpcs-'||target_user||'@example.test',clock_timestamp()),
    (invitee,'ticket4-new-rpcs-'||invitee||'@example.test',clock_timestamp());
  insert into public.organizations(id,name,slug,currency) values
    (oa,'Synthetic new RPC verification','ticket4-new-rpcs-'||oa,'GBP'),
    (ob,'Synthetic foreign tenant','ticket4-new-rpcs-'||ob,'GBP');
  insert into public.org_members(id,org_id,user_id,role,is_active) values
    (actor_member,oa,actor,'owner',true),(target,oa,target_user,'member',true),
    (foreign_member,ob,foreign_actor,'owner',true);
  profile:=public.create_organization_role_with_audit(oa,actor,'{"role_key":"review","name":"Review","permissions":["documents:view"]}');
  insert into public.organization_roles(id,org_id,role_key,name,permissions) values(foreign_profile,ob,'foreign','Foreign','[]');
  member_result:=public.mutate_org_membership_with_audit(oa,target,actor,'role','{"role":"ap_manager"}');
  assert member_result->>'role'='ap_manager';
  member_result:=public.mutate_org_membership_with_audit(oa,target,actor,'access_role',jsonb_build_object('access_role_id',profile->>'id'));
  assert member_result->>'access_role_id'=profile->>'id';
  assert public.mutate_org_membership_with_audit(oa,foreign_member,actor,'role','{"role":"admin"}') is null;
  assert public.mutate_org_membership_with_audit(oa,gen_random_uuid(),actor,'role','{"role":"admin"}') is null;
  assert public.mutate_org_membership_with_audit(oa,target,actor,'access_role',jsonb_build_object('access_role_id',foreign_profile)) is null;
  begin
    perform public.mutate_org_membership_with_audit(oa,target,actor,'approval_limits',jsonb_build_object('supervisor_id',foreign_member));
    raise exception 'Expected foreign supervisor denial' using errcode='XX000';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.mutate_org_membership_with_audit(oa,actor_member,actor,'role','{"role":"admin"}');
    raise exception 'Expected last owner denial' using errcode='XX000';
  exception when invalid_parameter_value then null; end;
  member_result:=public.mutate_org_membership_with_audit(oa,target,actor,'approval_limits','{"spending_limit":"12.34","payment_approval_limit":"56.78"}');
  assert (select count(*)=2 from public.approval_authorities where org_id=oa and membership_id=target and is_active);
  member_result:=public.mutate_org_membership_with_audit(oa,target,actor,'approval_limits','{"spending_limit":null,"payment_approval_limit":null}');
  assert not exists(select 1 from public.approval_authorities where org_id=oa and membership_id=target and is_active);
  group_result:=public.mutate_approval_group_with_audit(oa,actor,'create',null,'{"name":"Synthetic review"}',null);
  insert into public.ap_approval_groups(id,org_id,name,created_by) values(foreign_group,ob,'Foreign review',foreign_actor);
  link:=public.mutate_approval_group_with_audit(oa,actor,'add_member',(group_result->>'id')::uuid,'{}',target_user);
  assert link->>'org_id'=oa::text and link->>'user_id'=target_user::text;
  assert public.mutate_approval_group_with_audit(oa,actor,'add_member',(group_result->>'id')::uuid,'{}',target_user)=link;
  assert public.mutate_approval_group_with_audit(oa,actor,'add_member',(group_result->>'id')::uuid,'{}',foreign_actor) is null;
  assert public.mutate_approval_group_with_audit(oa,actor,'delete',foreign_group,'{}',null) is null;
  assert public.mutate_approval_group_with_audit(oa,actor,'delete',gen_random_uuid(),'{}',null) is null;
  perform public.mutate_approval_group_with_audit(oa,actor,'remove_member',(group_result->>'id')::uuid,'{}',target_user);
  assert not exists(select 1 from public.ap_approval_group_members where org_id=oa);
  perform public.mutate_approval_group_with_audit(oa,actor,'add_member',(group_result->>'id')::uuid,'{}',target_user);
  perform public.mutate_approval_group_with_audit(oa,actor,'delete',(group_result->>'id')::uuid,'{}',null);
  assert not exists(select 1 from public.ap_approval_groups where org_id=oa);
  assert not exists(select 1 from public.ap_approval_group_members where org_id=oa);
  invitation:=public.mutate_org_invitation_with_audit(oa,actor,'create',null,
    jsonb_build_object('role','ap_member','email','ticket4-new-rpcs-'||invitee||'@example.test','token',old_token,'expires_at',clock_timestamp()+interval '1 day','spending_limit','10.25'),10);
  assert invitation->>'role'='ap_member';
  assert (select count(*)=1 from public.approval_authorities where membership_id=(invitation->>'id')::uuid and limit_amount=10.25);
  invitation:=public.mutate_org_invitation_with_audit(oa,actor,'resend',(invitation->>'id')::uuid,
    jsonb_build_object('token',new_token,'expires_at',clock_timestamp()+interval '1 day'),10);
  begin
    perform public.mutate_org_invitation_with_audit(oa,invitee,'accept',(invitation->>'id')::uuid,jsonb_build_object('token',old_token),10);
    raise exception 'Expected replaced token denial' using errcode='XX000';
  exception when no_data_found then null; end;
  begin
    perform public.mutate_org_invitation_with_audit(oa,foreign_actor,'accept',(invitation->>'id')::uuid,jsonb_build_object('token',new_token),10);
    raise exception 'Expected wrong recipient denial' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  invitation:=public.mutate_org_invitation_with_audit(oa,invitee,'accept',(invitation->>'id')::uuid,jsonb_build_object('token',new_token),10);
  assert invitation->>'user_id'=invitee::text and (invitation->>'is_active')::boolean and invitation->>'invite_token' is null;
  invitation:=public.mutate_org_invitation_with_audit(oa,actor,'create',null,
    jsonb_build_object('role','approver','email','ticket4-new-rpcs-cancel-'||oa||'@example.test','token',second_token,'expires_at',clock_timestamp()+interval '1 day'),10);
  perform public.mutate_org_invitation_with_audit(oa,actor,'cancel',(invitation->>'id')::uuid,'{}',10);
  select count(*) into audit_count from public.audit_logs where org_id=oa;
  perform public.mutate_org_invitation_with_audit(oa,actor,'cancel',(invitation->>'id')::uuid,'{}',10);
  assert audit_count=(select count(*) from public.audit_logs where org_id=oa);
  assert not exists(select 1 from public.audit_logs where org_id in(oa,ob) and ((old_values ? 'invite_token') or (new_values ? 'invite_token')));
  assert not exists(select 1 from public.audit_logs where org_id=ob);
  assert (select count(*)=1 from public.audit_logs where org_id=oa and action='membership.invitation_accepted' and user_id=invitee);
  update public.org_members set is_active=false where id=actor_member;
  begin
    perform public.mutate_approval_group_with_audit(oa,actor,'create',null,'{"name":"Forbidden"}',null);
    raise exception 'Expected inactive actor denial' using errcode='XX000';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
select jsonb_build_object(
 'users',(select count(*) from auth.users where email like 'ticket4-new-rpcs-%@example.test'),
 'organizations',(select count(*) from public.organizations where slug like 'ticket4-new-rpcs-%'),
 'memberships',(select count(*) from public.org_members m join public.organizations o on o.id=m.org_id where o.slug like 'ticket4-new-rpcs-%'),
 'groups',(select count(*) from public.ap_approval_groups g join public.organizations o on o.id=g.org_id where o.slug like 'ticket4-new-rpcs-%'),
 'authorities',(select count(*) from public.approval_authorities a join public.organizations o on o.id=a.org_id where o.slug like 'ticket4-new-rpcs-%'),
 'audits',(select count(*) from public.audit_logs a join public.organizations o on o.id=a.org_id where o.slug like 'ticket4-new-rpcs-%'));
