-- AC2: identity/current permission guards, reviewed RPC execution, safe read projections.
-- No direct financial-authority, membership, policy or queue state write grants.
revoke all privileges on all tables in schema public from public,anon,authenticated;
revoke all privileges on all sequences in schema public from public,anon,authenticated;
revoke execute on all functions in schema public from public,anon,authenticated;

create or replace function public.ticket4_has_permission(p_org_id uuid,p_permission text)
returns boolean language sql stable security definer set search_path=pg_catalog,public,auth as $body$
 select exists (
  select 1 from public.org_members m left join public.organization_roles r
    on r.id=m.access_role_id and r.org_id=m.org_id and r.is_active
  where m.org_id=p_org_id and m.user_id=auth.uid() and m.is_active
    and (p_permission='' or ('{
  "owner": [
    "ai:run",
    "ai:view",
    "analytics:view",
    "ap_rules:manage",
    "approval_authority:manage",
    "approval_delegations:manage",
    "approvals:approve",
    "approvals:view",
    "audit:view",
    "billing:manage",
    "billing:view",
    "documents:delete",
    "documents:edit",
    "documents:upload",
    "documents:view",
    "finance:manage",
    "finance:view",
    "insights:manage",
    "insights:view",
    "integrations:manage",
    "integrations:view",
    "members:invite",
    "members:remove",
    "members:view",
    "payments:authorize",
    "payments:override",
    "roles:manage",
    "settings:update",
    "settings:view",
    "sod:manage",
    "vendors:manage",
    "vendors:view"
  ],
  "admin": [
    "ai:run",
    "ai:view",
    "analytics:view",
    "ap_rules:manage",
    "approval_authority:manage",
    "approval_delegations:manage",
    "approvals:approve",
    "approvals:view",
    "audit:view",
    "billing:view",
    "documents:delete",
    "documents:edit",
    "documents:upload",
    "documents:view",
    "finance:manage",
    "finance:view",
    "insights:manage",
    "insights:view",
    "integrations:manage",
    "integrations:view",
    "members:invite",
    "members:view",
    "payments:authorize",
    "roles:manage",
    "settings:update",
    "settings:view",
    "sod:manage",
    "vendors:manage",
    "vendors:view"
  ],
  "member": [
    "ai:run",
    "ai:view",
    "analytics:view",
    "approvals:view",
    "documents:edit",
    "documents:upload",
    "documents:view",
    "finance:manage",
    "finance:view",
    "insights:view",
    "vendors:view"
  ],
  "approver": [
    "ai:view",
    "approvals:approve",
    "approvals:view",
    "documents:view",
    "finance:view",
    "insights:view",
    "payments:authorize"
  ],
  "finance_manager": [
    "ai:run",
    "ai:view",
    "analytics:view",
    "ap:approve",
    "ap:edit",
    "ap:process",
    "ap:reject",
    "ap:view",
    "approvals:approve",
    "approvals:view",
    "documents:edit",
    "documents:upload",
    "documents:view",
    "finance:manage",
    "finance:view",
    "insights:view",
    "payments:approve",
    "payments:authorize",
    "payments:view",
    "vendors:manage",
    "vendors:view"
  ],
  "ap_manager": [
    "ai:run",
    "ai:view",
    "ap:approve",
    "ap:edit",
    "ap:process",
    "ap:reject",
    "ap:view",
    "ap_rules:manage",
    "approvals:approve",
    "approvals:view",
    "documents:edit",
    "documents:upload",
    "documents:view",
    "finance:view",
    "insights:view",
    "vendors:view"
  ],
  "ap_member": [
    "ai:run",
    "ai:view",
    "ap:edit",
    "ap:process",
    "ap:view",
    "documents:edit",
    "documents:upload",
    "documents:view",
    "finance:view",
    "vendors:view"
  ],
  "payment_approver": [
    "ap:view",
    "approvals:view",
    "documents:view",
    "finance:view",
    "payments:approve",
    "payments:authorize",
    "payments:view"
  ],
  "viewer": [
    "ai:view",
    "analytics:view",
    "documents:view",
    "finance:view",
    "insights:view"
  ]
}'::jsonb -> m.role::text) ? p_permission
         or coalesce(r.permissions,'[]'::jsonb) ? p_permission
         or coalesce(r.permissions,'[]'::jsonb) ? '*')
 );
$body$;
revoke all on function public.ticket4_has_permission(uuid,text) from public,anon;
grant execute on function public.ticket4_has_permission(uuid,text) to authenticated,service_role;

create or replace function public.ticket4_assert_caller(p_actor uuid,p_org uuid,p_permission text,p_fresh boolean default true)
returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $body$
declare
 claims jsonb:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 member_role text;
 mfa_ok boolean:=false;
begin
 if auth.role()='service_role' then return; end if;
 if auth.role() is distinct from 'authenticated' or auth.uid() is null or auth.uid() is distinct from p_actor then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 if not public.ticket4_has_permission(p_org,p_permission) then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 select role::text into member_role from public.org_members where org_id=p_org and user_id=auth.uid() and is_active;
 if p_fresh and member_role in ('owner','admin') then
  select claims->>'aal'='aal2' and exists (
   select 1 from jsonb_array_elements(coalesce(claims->'amr','[]')) a
   where a->>'method'='totp' and jsonb_typeof(a->'timestamp')='number'
    and (a->>'timestamp')::numeric between extract(epoch from clock_timestamp())-300 and extract(epoch from clock_timestamp())+30
  ) into mfa_ok;
  if not coalesce(mfa_ok,false) and to_regclass('public.auth_mfa_recovery_step_ups') is not null then
   select exists(select 1 from public.auth_mfa_recovery_step_ups where user_id=auth.uid()
    and session_id::text=claims->>'session_id' and expires_at>clock_timestamp()) into mfa_ok;
  end if;
  if not coalesce(mfa_ok,false) then raise exception 'MFA_STEP_UP_REQUIRED' using errcode='42501'; end if;
 end if;
end;
$body$;
revoke all on function public.ticket4_assert_caller(uuid,uuid,text,boolean) from public,anon;
grant execute on function public.ticket4_assert_caller(uuid,uuid,text,boolean) to authenticated,service_role;

-- Guard the existing function body before its first privileged statement.
-- Preserve signatures, transactions, locks and the existing permission checks.
do $block$
declare f record; definition text; permission_sql text; guard_sql text;
begin
 for f in select p.oid,p.proname,p.prosrc,p.proargnames,pg_get_function_identity_arguments(p.oid) args
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname=any(array[
    'mutate_org_membership_with_audit','remove_org_member_with_audit',
    'mutate_org_invitation_with_audit','mutate_approval_group_with_audit',
    'create_organization_role_with_audit','update_organization_settings_with_audit',
    'mutate_approval_rule_with_audit','upsert_approval_authority_with_audit',
    'create_approval_delegation_with_audit','revoke_approval_delegation_with_audit',
    'mutate_approval_workflow_with_audit','record_approval_sod_denial_with_audit','start_approval_workflow_with_audit',
    'apply_approval_auto_decision_with_audit','override_gl_coding_with_audit','transition_payment_instruction_with_event',
    'override_payment_authorization_with_audit','mutate_accounting_tax_mapping_with_audit'
  ]) loop
  if not ('p_actor_id'=any(f.proargnames)) then
   raise exception 'Unreviewed actor signature: %',f.proname;
  end if;
  permission_sql:=case f.proname
   when 'mutate_org_membership_with_audit' then $expr$case when p_action='approval_limits' then case when public.ticket4_has_permission(p_org_id,'ap_rules:manage') then 'ap_rules:manage' else 'approval_authority:manage' end else 'roles:manage' end$expr$
   when 'remove_org_member_with_audit' then quote_literal('members:remove')
   when 'mutate_org_invitation_with_audit' then quote_literal('members:invite')
   when 'create_organization_role_with_audit' then quote_literal('roles:manage')
   when 'update_organization_settings_with_audit' then quote_literal('settings:update')
   when 'mutate_approval_workflow_with_audit' then quote_literal('approvals:approve')
   when 'record_approval_sod_denial_with_audit' then quote_literal('approvals:approve')
   when 'start_approval_workflow_with_audit' then quote_literal('approvals:approve')
   when 'apply_approval_auto_decision_with_audit' then quote_literal('ap_rules:manage')
   when 'override_gl_coding_with_audit' then quote_literal('documents:edit')
   when 'transition_payment_instruction_with_event' then quote_literal('payments:authorize')
   when 'override_payment_authorization_with_audit' then quote_literal('payments:override')
   when 'mutate_accounting_tax_mapping_with_audit' then quote_literal('ap_rules:manage')
   when 'upsert_approval_authority_with_audit' then quote_literal('approval_authority:manage')
   when 'create_approval_delegation_with_audit' then quote_literal('approval_delegations:manage')
   when 'revoke_approval_delegation_with_audit' then quote_literal('approval_delegations:manage')
   else quote_literal('ap_rules:manage') end;
  guard_sql:='perform public.ticket4_assert_caller(p_actor_id,p_org_id,'||permission_sql||',true);';
  if f.proname='mutate_org_invitation_with_audit' then
   guard_sql:='if p_action=''accept'' then if auth.role() is distinct from ''service_role'' and (auth.role() is distinct from ''authenticated'' or auth.uid() is distinct from p_actor_id) then raise exception ''Not authorized'' using errcode=''42501''; end if; else '||guard_sql||' end if;';
  end if;
  if position('-- ticket4 caller guard v1' in f.prosrc)=0 then
   definition:=pg_get_functiondef(f.oid);
   definition:=regexp_replace(definition,'\mBEGIN\M','BEGIN -- ticket4 caller guard v1'||chr(10)||guard_sql,'i');
   execute definition;
  end if;
  execute format('revoke all on function public.%I(%s) from public,anon',f.proname,f.args);
  execute format('grant execute on function public.%I(%s) to authenticated,service_role',f.proname,f.args);
 end loop;
end;
$block$;

-- Read privileges are explicit. Restrictive policies constrain preexisting
-- permissive policies too. No anonymous or PUBLIC privileges are retained.
do $block$
declare t text; perm text; names text[]:=array[
 'documents','document_line_items','document_analyses','ocr_results','invoice_codings','invoice_exceptions','invoice_comments',
 'vendors','purchase_orders','purchase_order_lines','goods_receipts','chart_of_accounts',
 'approval_workflows','approval_steps','approval_history','approval_authorities','approval_delegations',
 'organization_roles','sod_rules','audit_logs','ap_approval_groups','ap_approval_group_members',
 'coding_rules','allocation_plans','invoice_status_log','matching_tolerances','organization_usage',
 'payment_instructions','payment_instruction_events','payment_authorizations','payments',
 'vendor_credits','vendor_credit_applications','vendor_credit_events','accounting_tax_code_mappings'
];
begin
 foreach t in array names loop
  if to_regclass('public.'||t) is null then continue; end if;
  if not exists(select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='org_id') then continue; end if;
  perm:=case when t='audit_logs' then 'audit:view'
       when t like 'payment%' then 'payments:view'
       when t in ('organization_roles','organization_usage','sod_rules') then ''
       when t in ('approval_authorities','approval_delegations') then 'approvals:view'
       else 'documents:view' end;
  execute format('alter table public.%I enable row level security',t);
  execute format('drop policy if exists ticket4_caller_read on public.%I',t);
  execute format('drop policy if exists ticket4_caller_read_ceiling on public.%I',t);
  execute format('create policy ticket4_caller_read on public.%I for select to authenticated using(public.ticket4_has_permission(org_id,%L))',t,perm);
  execute format('create policy ticket4_caller_read_ceiling on public.%I as restrictive for select to authenticated using(public.ticket4_has_permission(org_id,%L))',t,perm);
  execute format('grant select on public.%I to authenticated',t);
 end loop;
 if to_regclass('public.organizations') is not null then
  alter table public.organizations enable row level security;
  drop policy if exists ticket4_caller_organizations on public.organizations;
  create policy ticket4_caller_organizations on public.organizations for select to authenticated using(public.ticket4_has_permission(id,''));
  drop policy if exists ticket4_caller_organizations_ceiling on public.organizations;
  create policy ticket4_caller_organizations_ceiling on public.organizations as restrictive for select to authenticated using(public.ticket4_has_permission(id,''));
  grant select on public.organizations to authenticated;
 end if;
end;
$block$;

-- Legacy row policies may query only the caller's active membership tuple.
-- Column ACLs expose no invitation token, email, limit or profile metadata.
alter table public.org_members enable row level security;
drop policy if exists ticket4_own_membership_tuple on public.org_members;
drop policy if exists ticket4_own_membership_tuple_ceiling on public.org_members;
create policy ticket4_own_membership_tuple on public.org_members for select to authenticated using(user_id=auth.uid() and is_active);
create policy ticket4_own_membership_tuple_ceiling on public.org_members as restrictive for select to authenticated using(user_id=auth.uid() and is_active);
grant select(org_id,user_id,is_active,role) on public.org_members to authenticated;
do $block$
declare f record;
begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('is_active_org_member','is_org_admin') loop
  execute format('grant execute on function %s to authenticated,service_role',f.oid::regprocedure);
 end loop;
end;
$block$;

-- Definer-owned read-only views expose safe roster/settings projections; base
-- table grants remain revoked. Invitation capabilities and SSO/webhook secrets
-- are not disclosed just because the caller joined a workspace.
do $block$
declare t text; fields text; filter_sql text;
begin
 foreach t in array array['org_members','organization_settings'] loop
  if to_regclass('public.'||t) is null then continue; end if;
  select string_agg(case
   when attname='invite_token' then 'case when invite_token is not null then ''<redacted>''::text else null::text end as invite_token'
   when attname in ('sso_config','slack_webhook_url','outbound_webhook_url') then format('null::%s as %I',format_type(atttypid,atttypmod),attname)
   else quote_ident(attname) end,',' order by attnum) into fields
   from pg_attribute where attrelid=('public.'||t)::regclass and attnum>0 and not attisdropped;
  filter_sql:=case when t='org_members' then '(user_id=auth.uid() and is_active) or public.ticket4_has_permission(org_id,''members:view'')' else 'public.ticket4_has_permission(org_id,'''')' end;
  execute format('create or replace view public.%I with(security_barrier=true) as select %s from public.%I where %s','api_'||t,fields,t,filter_sql);
  execute format('revoke all on public.%I from public,anon,authenticated','api_'||t);
  execute format('grant select on public.%I to authenticated','api_'||t);
 end loop;
end;
$block$;

-- Authentication gates read only caller-owned verification state, never OTP hashes.
do $block$
begin
 if to_regclass('public.auth_email_verifications') is not null then
  create or replace view public.api_auth_email_verifications with(security_barrier=true) as
   select user_id,status,created_at from public.auth_email_verifications where user_id=auth.uid();
  grant select on public.api_auth_email_verifications to authenticated;
 end if;
 if to_regclass('public.auth_mfa_recovery_step_ups') is not null then
  alter table public.auth_mfa_recovery_step_ups enable row level security;
  drop policy if exists ticket4_own_step_up on public.auth_mfa_recovery_step_ups;
  create policy ticket4_own_step_up on public.auth_mfa_recovery_step_ups for select to authenticated using(user_id=auth.uid());
  grant select on public.auth_mfa_recovery_step_ups to authenticated;
 end if;
end;
$block$;

-- Bootstrap grants identity, not caller-selected plans/entitlements. These
-- caller-safe wrappers normalize server-owned fields before original atomic work.
do $block$
declare f record; definition text; actor_name text; guard_sql text;
begin
 for f in select p.oid,p.proname,p.prosrc,pg_get_function_identity_arguments(p.oid) args
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  and p.proname in ('create_workspace_with_audit','complete_onboarding_workspace','claim_onboarding_workspace') loop
  actor_name:=case when f.proname='create_workspace_with_audit' then 'p_actor_id' else 'p_user_id' end;
  guard_sql:='if auth.role() is distinct from ''service_role'' then if auth.role() is distinct from ''authenticated'' or auth.uid() is distinct from '||actor_name||' then raise exception ''Not authorized'' using errcode=''42501''; end if;';
  if f.proname<>'claim_onboarding_workspace' then
   guard_sql:=guard_sql||$guard$
    p_organization:=p_organization || jsonb_build_object('plan','free','document_limit',25,
     'features',jsonb_build_object('personal_mode',false,'multi_currency',false,'ai_enabled',true,'copilot_enabled',true,'analytics_enabled',true,'embeddings_enabled',true));
    p_settings:=p_settings || jsonb_build_object('approval_policy','{}'::jsonb,'sso_provider',null,'sso_config','{}'::jsonb);
    p_month:=date_trunc('month',clock_timestamp())::date;
   $guard$;
  end if;
  guard_sql:=guard_sql||' end if;';
  if position('-- ticket4 bootstrap caller v1' in f.prosrc)=0 then
   definition:=regexp_replace(pg_get_functiondef(f.oid),'\mBEGIN\M','BEGIN -- ticket4 bootstrap caller v1'||chr(10)||guard_sql,'i');
   execute definition;
  end if;
  execute format('revoke all on function public.%I(%s) from public,anon',f.proname,f.args);
  execute format('grant execute on function public.%I(%s) to authenticated,service_role',f.proname,f.args);
 end loop;
end;
$block$;

do $block$
begin
 if to_regclass('public.onboarding_drafts') is not null then
  alter table public.onboarding_drafts enable row level security;
  drop policy if exists ticket4_own_draft on public.onboarding_drafts;
  create policy ticket4_own_draft on public.onboarding_drafts for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
  drop policy if exists ticket4_own_draft_ceiling on public.onboarding_drafts;
  create policy ticket4_own_draft_ceiling on public.onboarding_drafts as restrictive for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
  grant select,insert,update on public.onboarding_drafts to authenticated;
 end if;
end;
$block$;

create or replace function public.ticket4_lookup_invitation(p_token text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public,auth as $body$
 select to_jsonb(m)-'invite_token' || jsonb_build_object('invite_token','<redacted>')
 from public.org_members m where m.invite_token=p_token and not m.is_active
  and (auth.role()='service_role' or (auth.role()='authenticated' and exists(
   select 1 from auth.users u where u.id=auth.uid() and lower(u.email)=lower(m.invite_email))))
 limit 1;
$body$;
revoke all on function public.ticket4_lookup_invitation(text) from public,anon;
grant execute on function public.ticket4_lookup_invitation(text) to authenticated,service_role;

-- Actual storage access uses caller JWTs. Restrictive ceilings defeat any old
-- broad membership policy; malformed keys and foreign keys both match no rows.
create or replace function public.ticket4_storage_org(p_name text)
returns uuid language plpgsql immutable set search_path=pg_catalog as $body$
begin
 if split_part(p_name,'/',1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  and p_name not like '%/../%' and p_name not like '%/./%' then
  return split_part(p_name,'/',1)::uuid;
 end if;
 return null;
end;
$body$;
revoke all on function public.ticket4_storage_org(text) from public,anon;
grant execute on function public.ticket4_storage_org(text) to authenticated;
do $block$
begin
 if to_regclass('storage.objects') is not null then
  alter table storage.objects enable row level security;
  drop policy if exists ticket4_caller_storage on storage.objects;
  drop policy if exists ticket4_caller_storage_ceiling on storage.objects;
  create policy ticket4_caller_storage on storage.objects for select to authenticated using(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:view'));
  create policy ticket4_caller_storage_ceiling on storage.objects as restrictive for select to authenticated using(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:view'));
  execute $p$drop policy if exists ticket4_caller_storage_insert on storage.objects$p$;
  execute $p$create policy ticket4_caller_storage_insert on storage.objects for insert to authenticated with check(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:upload'))$p$;
  execute $p$drop policy if exists ticket4_caller_storage_update on storage.objects$p$;
  execute $p$create policy ticket4_caller_storage_update on storage.objects for update to authenticated using(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:edit')) with check(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:edit'))$p$;
  execute $p$drop policy if exists ticket4_caller_storage_delete on storage.objects$p$;
  execute $p$create policy ticket4_caller_storage_delete on storage.objects for delete to authenticated using(bucket_id='documents' and public.ticket4_has_permission(public.ticket4_storage_org(name),'documents:delete'))$p$;
 end if;
end;
$block$;

-- Reviewed caller-safe read RPCs retain invoker RLS. Guard identity selectors
-- before the query, even though row policies independently enforce tenancy.
do $block$
declare f record; definition text; body text; guard_sql text;
begin
 for f in select p.oid,p.proname,p.prosrc,p.proargnames,l.lanname,pg_get_function_identity_arguments(p.oid) args
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
  where n.nspname='public' and p.proname in ('ap_dashboard_invoice_query','ap_exception_queue_page','approval_queue_page_for_user') loop
  guard_sql:='perform public.ticket4_assert_caller(auth.uid(),p_org_id,''documents:view'',false);';
  if 'p_user_id'=any(f.proargnames) then
   guard_sql:=guard_sql||' if auth.role() is distinct from ''service_role'' and p_user_id is distinct from auth.uid() then raise exception ''Not authorized'' using errcode=''42501''; end if;';
  end if;
  if position('-- ticket4 read caller v1' in f.prosrc)=0 then
   definition:=pg_get_functiondef(f.oid);
   if f.lanname='sql' then
    body:='begin -- ticket4 read caller v1'||chr(10)||guard_sql||' return query '||rtrim(regexp_replace(f.prosrc,'[[:space:]]+$',''),';')||'; end;';
    definition:=replace(definition,'LANGUAGE sql','LANGUAGE plpgsql');
    definition:=replace(definition,f.prosrc,body);
   else
    definition:=regexp_replace(definition,'\mBEGIN\M','BEGIN -- ticket4 read caller v1'||chr(10)||guard_sql,'i');
   end if;
   execute definition;
  end if;
  execute format('grant execute on function public.%I(%s) to authenticated,service_role',f.proname,f.args);
 end loop;
 if to_regprocedure('public.ticket4_intake_document(uuid,uuid,jsonb)') is not null then
  grant execute on function public.ticket4_intake_document(uuid,uuid,jsonb) to authenticated;
 end if;
 if to_regprocedure('public.ticket4_record_document_export(uuid,uuid,text)') is not null then
  grant execute on function public.ticket4_record_document_export(uuid,uuid,text) to authenticated;
 end if;
end;
$block$;
