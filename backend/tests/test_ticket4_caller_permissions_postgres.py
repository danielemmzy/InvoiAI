"""Caller identity, current permissions, MFA, ACLs and RLS in real PostgreSQL."""
from pathlib import Path
import json
from uuid import uuid4

import pytest
from tests.test_ticket4_membership_postgres import SCHEMA, AUTHORITY_SCHEMA, FIXTURE
from tests.test_delegation_audit_postgres import postgres as postgres, hostile_libpq_environment as hostile_libpq_environment

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261202_ticket4_z_caller_permissions.sql"


@pytest.fixture(scope="module")
def caller_db(postgres):
    postgres(SCHEMA + AUTHORITY_SCHEMA)
    postgres("""
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
create table public.documents(id uuid primary key default gen_random_uuid(),org_id uuid, document_number text);
create table public.document_line_items(id uuid primary key default gen_random_uuid(),org_id uuid, document_id uuid, amount numeric);
create table public.approval_workflows(id uuid primary key default gen_random_uuid(),org_id uuid, document_id uuid, status text);
create table public.vendors(id uuid primary key default gen_random_uuid(),org_id uuid, name text);
create table public.purchase_orders(id uuid primary key default gen_random_uuid(),org_id uuid, vendor_id uuid);
create table public.vendor_credits(id uuid primary key default gen_random_uuid(),org_id uuid, vendor_id uuid, status text);
create table public.vendor_credit_applications(id uuid primary key default gen_random_uuid(),org_id uuid, vendor_credit_id uuid, document_id uuid);
create table public.vendor_credit_events(id uuid primary key default gen_random_uuid(),org_id uuid, vendor_credit_id uuid, event_type text);
create table public.auth_mfa_recovery_step_ups(user_id uuid, session_id uuid, expires_at timestamptz);
create schema storage;
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,owner_id uuid);
grant usage on schema storage to authenticated,anon;
grant all on storage.objects to authenticated;
""")
    postgres((ROOT / "migrations/20261201_ticket4_membership_audit.sql").read_text())
    postgres("""
do $body$
declare name text;
begin
 foreach name in array array['remove_org_member_with_audit','mutate_org_invitation_with_audit',
  'mutate_approval_group_with_audit','create_organization_role_with_audit',
  'update_organization_settings_with_audit','mutate_approval_rule_with_audit',
  'upsert_approval_authority_with_audit','create_approval_delegation_with_audit',
  'revoke_approval_delegation_with_audit','mutate_approval_workflow_with_audit',
  'record_approval_sod_denial_with_audit','start_approval_workflow_with_audit',
  'apply_approval_auto_decision_with_audit','override_gl_coding_with_audit',
  'transition_payment_instruction_with_event','override_payment_authorization_with_audit',
  'mutate_accounting_tax_mapping_with_audit'] loop
  execute format('create function public.%I(p_org_id uuid,p_actor_id uuid) returns jsonb language plpgsql security definer as $f$ begin return %L::jsonb; end $f$',name,name);
 end loop;
 create function public.create_workspace_with_audit(p_actor_id uuid,p_workspace_id uuid,p_organization jsonb,p_settings jsonb,p_month date) returns uuid language plpgsql security definer as $f$ begin return p_workspace_id; end $f$;
 create function public.complete_onboarding_workspace(p_user_id uuid,p_workspace_candidate uuid,p_data jsonb,p_organization jsonb,p_settings jsonb,p_month date) returns uuid language plpgsql security definer as $f$ begin return p_workspace_candidate; end $f$;
 create function public.claim_onboarding_workspace(p_user_id uuid) returns uuid language plpgsql security definer as $f$ begin return p_user_id; end $f$;
end $body$;
""")
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def claims(actor, aal="aal2"):
    import time
    return json.dumps({"role": "authenticated", "sub": str(actor), "aal": aal,
                       "amr": [{"method": "totp", "timestamp": int(time.time())}]})


def test_rpc_rejects_spoofed_actor_before_mutation(caller_db):
    caller_db("begin; do $$" + FIXTURE + """
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',gen_random_uuid())::text,true);
 begin
  perform public.mutate_org_membership_with_audit(org_a,member,actor,'role','{"role":"admin"}');
  raise exception 'forged actor accepted';
 exception when insufficient_privilege then null; end;
 assert (select role='member' from public.org_members where id=member);
 assert not exists(select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;""")


@pytest.mark.parametrize("aal", ["aal1", "aal2"])
def test_owner_rpc_requires_real_recent_mfa_claims(caller_db, aal):
    caller_db("begin; do $$" + FIXTURE + f"""
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,'aal','{aal}',
 'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp())::bigint)))::text,true);
 """ + ("""
 result:=public.mutate_org_membership_with_audit(org_a,member,actor,'role','{"role":"admin"}');
 assert result->>'role'='admin';
 """ if aal == "aal2" else """
 begin perform public.mutate_org_membership_with_audit(org_a,member,actor,'role','{"role":"admin"}');
 raise exception 'AAL1 accepted'; exception when insufficient_privilege then null; end;
 """) + "end $$; rollback;")


def test_every_reviewed_rpc_gets_caller_identity_guard_and_least_privilege_acl(caller_db):
    caller_db("""do $$
declare signature text; guard boolean;
begin
 for signature in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname=any(array[
   'mutate_org_membership_with_audit','remove_org_member_with_audit','mutate_org_invitation_with_audit',
   'mutate_approval_group_with_audit','create_organization_role_with_audit','update_organization_settings_with_audit',
   'mutate_approval_rule_with_audit','upsert_approval_authority_with_audit','create_approval_delegation_with_audit',
   'revoke_approval_delegation_with_audit','mutate_approval_workflow_with_audit','record_approval_sod_denial_with_audit',
   'start_approval_workflow_with_audit','apply_approval_auto_decision_with_audit','override_gl_coding_with_audit',
   'transition_payment_instruction_with_event','override_payment_authorization_with_audit',
   'mutate_accounting_tax_mapping_with_audit','create_workspace_with_audit','complete_onboarding_workspace',
   'claim_onboarding_workspace']) loop
  select prosrc like '%ticket4_assert_caller%' or prosrc like '%auth.uid() is distinct from%' into guard
   from pg_proc where oid=signature::regprocedure;
  assert guard,'missing caller guard: '||signature;
  assert has_function_privilege('authenticated',signature,'execute'),'caller ACL missing: '||signature;
  assert not has_function_privilege('anon',signature,'execute'),'anon ACL leaked: '||signature;
 end loop;
end $$;""")


def test_authenticated_acl_allows_guarded_rpc_not_direct_authority_writes(caller_db):
    caller_db("""do $$ begin
 assert has_function_privilege('authenticated','public.mutate_org_membership_with_audit(uuid,uuid,uuid,text,jsonb)','execute');
 assert not has_table_privilege('authenticated','public.org_members','insert,update,delete,truncate');
 assert not has_table_privilege('anon','public.org_members','select,insert,update,delete,truncate');
 assert not has_table_privilege('authenticated','public.approval_authorities','insert,update,delete,truncate');
end $$;""")


def test_real_caller_rls_isolates_tenants_and_revoked_members(caller_db):
    org_a, org_b, actor, doc_a, doc_b = [str(uuid4()) for _ in range(5)]
    caller_db(f"""begin;
insert into public.organizations values('{org_a}','GBP'),('{org_b}','GBP');
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),'{org_a}','{actor}','member',true);
insert into public.documents values('{doc_a}','{org_a}','OWN'),('{doc_b}','{org_b}','FOREIGN');
create policy legacy_member_read on public.documents for select to authenticated using(exists(select 1 from public.org_members m where m.org_id=documents.org_id and m.user_id=auth.uid() and m.is_active));
set local role authenticated;
select set_config('request.jwt.claims','{claims(actor)}',true);
do $$ begin
 assert (select count(*)=1 from public.documents);
 assert not exists(select 1 from public.documents where id='{doc_b}');
 assert not exists(select 1 from public.documents where id=gen_random_uuid());
end $$;
reset role;
update public.org_members set is_active=false where user_id='{actor}';
set local role authenticated;
do $$ begin assert not exists(select 1 from public.documents); end $$;
rollback;""")


@pytest.mark.parametrize("path,allowed", [
    ("{org}/member/fixture.pdf", True), ("{foreign}/member/fixture.pdf", False),
    ("{org}/../{foreign}/fixture.pdf", False), ("not-an-org/fixture.pdf", False),
])
def test_storage_key_path_enforces_current_tenant_and_permission(caller_db, path, allowed):
    org, foreign, actor = [str(uuid4()) for _ in range(3)]
    caller_db(f"""begin;
insert into public.organizations values('{org}','GBP'),('{foreign}','GBP');
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),'{org}','{actor}','member',true);
set local role authenticated;
select set_config('request.jwt.claims','{claims(actor)}',true);
do $$ begin
 assert public.ticket4_has_permission(public.ticket4_storage_org(replace('{path}','{{org}}','{org}')),'documents:upload')={str(allowed).lower()};
end $$;
rollback;""")


def test_real_storage_rows_are_tenant_isolated_and_mutation_scoped(caller_db):
    org, foreign, actor = [str(uuid4()) for _ in range(3)]
    caller_db(f"""begin;
insert into public.organizations values('{org}','GBP'),('{foreign}','GBP');
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),'{org}','{actor}','member',true);
insert into storage.objects(id,bucket_id,name,owner_id) values
 (gen_random_uuid(),'documents','{org}/{actor}/own.pdf','{actor}'),
 (gen_random_uuid(),'documents','{foreign}/someone/foreign.pdf','{actor}');
set local role authenticated;
select set_config('request.jwt.claims','{claims(actor)}',true);
do $$ begin
 assert (select count(*)=1 from storage.objects);
 assert (select name like '{org}/%' from storage.objects);
 begin
  insert into storage.objects(bucket_id,name) values('documents','{foreign}/member/forged.pdf');
  raise exception 'foreign storage insert accepted';
 exception when insufficient_privilege then null; end;
end $$;
rollback;""")


def test_roster_view_redacts_invitation_capability(caller_db):
    caller_db("begin; do $$" + FIXTURE + """
 update public.org_members set invite_token='must-not-disclose' where id=member;
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
 assert (select invite_token is distinct from 'must-not-disclose' from public.api_org_members where id=member);
end $$; rollback;""")
