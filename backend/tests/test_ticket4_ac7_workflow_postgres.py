"""Shared AC7 fixture: private PostgreSQL, actual caller guard, AP aggregates.

This is a minimal persistence fixture, not a hosted schema parity claim.
"""
from pathlib import Path

import pytest
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_membership_postgres import SCHEMA as MEMBERS_SCHEMA
from tests.test_authority_audit_postgres import SCHEMA as AUTHORITY_SCHEMA
from tests.test_ticket4_ac7_approval_transactions import SCHEMA as APPROVAL_SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"
SCHEMA = MEMBERS_SCHEMA + AUTHORITY_SCHEMA + APPROVAL_SCHEMA.replace(
    "create table public.approval_authorities(id uuid primary key default gen_random_uuid(),org_id uuid,membership_id uuid,approval_type text,currency text,limit_amount numeric,is_active boolean,effective_from timestamptz,effective_until timestamptz);", ""
) + """
alter table public.documents drop column processed_by;
alter type public.org_role add value if not exists 'viewer';
alter type public.org_role add value if not exists 'finance_manager';
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
create table public.auth_mfa_recovery_step_ups(user_id uuid,session_id uuid,expires_at timestamptz);
create type public.workflow_coding_status as enum ('pending','auto_coded','needs_review','approved');
alter table public.documents add column document_type text default 'invoice';
alter table public.documents add column vendor_id uuid;
alter table public.documents add column if not exists document_number text;
alter table public.documents add column if not exists total_amount numeric(18,2);
alter table public.documents add column if not exists currency text;
alter table public.documents add column if not exists is_archived boolean default false;
alter table public.documents add column if not exists human_review_status text;
alter table public.documents add column ap_enabled boolean default true;
alter table public.documents add column gl_coding_status public.workflow_coding_status default 'needs_review';
alter table public.documents add column match_status text default 'not_required';
alter table public.documents add column ap_match_mode text default 'none';
alter table public.documents add column two_way_match_passed boolean;
alter table public.documents add column three_way_match_passed boolean;
alter table public.documents add column match_exception_count integer default 0;
alter table public.documents add column purchase_order_id uuid;
alter table public.documents add column goods_receipt_id uuid;
alter table public.documents add column erp_bill_id text;
alter table public.documents add column external_source_data jsonb default '{}';
alter table public.documents add column capture_overrides jsonb default '{}';
alter table public.documents add column processing_step text;
alter table public.documents add column processing_message text;
alter table public.documents add column processing_progress integer;
alter table public.documents add column error_message text;
alter table public.documents add column updated_at timestamptz default now();
create table public.document_analyses(id uuid primary key default gen_random_uuid(),org_id uuid not null,
 document_id uuid not null references public.documents,risk_level text default 'medium',created_at timestamptz default now());
create table public.vendors(id uuid primary key,org_id uuid not null,name text,
 is_active boolean default true,is_verified boolean default true,is_blocked boolean default false,po_required boolean default false);
create table public.chart_of_accounts(id uuid primary key,org_id uuid not null,account_code text,account_name text,
 is_active boolean default true,is_postable boolean default true);
create table public.document_line_items(id uuid primary key,org_id uuid not null,document_id uuid not null references public.documents,
 amount numeric(18,2),gl_account_id uuid,gl_account_code text,gl_account_name text);
create table public.invoice_codings(id uuid primary key default gen_random_uuid(),org_id uuid not null,
 document_id uuid not null references public.documents,line_item_id uuid,gl_account_id uuid,gl_account_code text,gl_account_name text,
 amount numeric(18,2),source text,status public.workflow_coding_status default 'pending',confidence numeric,
 created_by uuid,approved_by uuid,created_at timestamptz default now(),updated_at timestamptz default now(),unique(document_id,line_item_id));
create type public.workflow_exception_status as enum ('open','in_review','escalated','resolved','waived');
create table public.invoice_exceptions(id uuid primary key default gen_random_uuid(),org_id uuid not null,
 document_id uuid not null references public.documents,exception_type text not null,severity text default 'warning',
 status public.workflow_exception_status default 'open',description text,details jsonb default '{}',
 resolved_by uuid,resolved_at timestamptz,resolution_note text,created_at timestamptz default now(),updated_at timestamptz default now());
create table public.purchase_orders(id uuid primary key,org_id uuid not null,vendor_id uuid,status text,currency text,is_open boolean default true);
create table public.goods_receipts(id uuid primary key,org_id uuid not null,purchase_order_id uuid,status text);
create table public.invoice_status_log(id uuid primary key default gen_random_uuid(),document_id uuid not null,org_id uuid not null,
 from_status text,to_status text,actor_id uuid,triggered_by text,reason text,created_at timestamptz default now());
"""


@pytest.fixture(scope="module")
def workflow_db(postgres):
    postgres(SCHEMA)
    guards = (ROOT / "20261202_ticket4_z_caller_permissions.sql").read_text()
    postgres(guards[guards.index("create or replace function public.ticket4_has_permission"):
                    guards.index("-- Guard the existing function body")])
    dispatch = ROOT / "20261204_ticket4_ac7_00_dispatch.sql"
    if dispatch.exists():
        postgres(dispatch.read_text())
    else:
        postgres("""create table public.ap_processing_requests(id uuid primary key default gen_random_uuid(),
 org_id uuid not null,document_id uuid not null,actor_id uuid not null,kind text not null,payload jsonb not null,
 idempotency_key text,status text not null default 'queued' check(status in('queued','processing','completed','failed')),
 created_at timestamptz not null default now(),finished_at timestamptz);""")
    migration = ROOT / "20261204_ticket4_ac7_10_human_workflows.sql"
    if migration.exists():
        postgres(migration.read_text())
    return postgres


FIXTURE = """
declare org uuid:=gen_random_uuid(); foreign_org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 member uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid(); analysis uuid:=gen_random_uuid();
 vendor uuid:=gen_random_uuid(); line uuid:=gen_random_uuid(); account uuid:=gen_random_uuid();
 result jsonb; replay jsonb; plan jsonb; before_rows jsonb;
begin
insert into public.organizations(id) values(org),(foreign_org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(member,org,actor,'admin',true);
insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount,is_active)
 values(org,member,'invoice','GBP',1000,true);
insert into public.vendors(id,org_id,name) values(vendor,org,'Vendor');
insert into public.documents(id,org_id,created_by,currency,total_amount,vendor_name,vendor_id,status,ap_status,document_number)
 values(doc,org,actor,'GBP',100,'Vendor',vendor,'needs_review','coding','INV-TEST');
insert into public.document_analyses(id,org_id,document_id) values(analysis,org,doc);
insert into public.document_line_items(id,org_id,document_id,amount) values(line,org,doc,100);
insert into public.chart_of_accounts(id,org_id,account_code,account_name) values(account,org,'4000','Office');
insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,amount,source,status)
 values(org,doc,line,account,100,'ai_suggested','needs_review');
perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,'aal','aal2',
 'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp()))))::text,true);
plan:=jsonb_build_object('analysis_id',analysis,'execution_mode','sequential','risk_level','medium','rule_snapshot','[]'::jsonb,
 'vendor_snapshot',jsonb_build_object('po_required',false,'is_verified',true,'is_blocked',false),
 'document_updated_at',(select updated_at from public.documents where id=doc),
 'steps',jsonb_build_array(jsonb_build_object('step_number',1,'step_name','Approve','approver_id',actor,'approver_role','admin')));
"""
CODING = "result:=public.ticket4_approve_ap_coding(org,doc,actor);"
SUBMIT = "result:=public.ticket4_submit_ap_approval(org,doc,actor,plan);"


def test_submission_creates_canonical_workflow_and_safe_replay(workflow_db):
    workflow_db("begin; do $$" + FIXTURE + CODING + """
-- Submission must not replace an earlier processor with the submitter.
update public.documents set ap_processed_by=vendor where id=doc;
plan:=jsonb_set(plan,'{document_updated_at}',(select to_jsonb(updated_at) from public.documents where id=doc));
""" + SUBMIT + """
assert result->>'submitted'='true' and result->>'ap_status'='awaiting_approval';
assert result->>'org_id'=org::text and result->>'document_id'=doc::text and result->>'actor_id'=actor::text;
assert (select status='in_review' and document_amount=100 and not auto_approved and initiated_by=actor from public.approval_workflows where id=(result->>'workflow_id')::uuid);
assert (select count(*)=1 from public.approval_steps where workflow_id=(result->>'workflow_id')::uuid and decision='pending');
assert (select count(*)=1 from public.approval_history where workflow_id=(result->>'workflow_id')::uuid);
assert (select status='in_approval' and ap_status='awaiting_approval' and ap_processed_by=vendor from public.documents where id=doc);
replay:=public.ticket4_submit_ap_approval(org,doc,actor,plan);
assert replay->>'workflow_id'=result->>'workflow_id' and replay->>'already_submitted'='true';
assert (select count(*)=1 from public.audit_logs where org_id=org and action='approval.workflow_started');
end $$; rollback;""")


def test_coding_approval_atomically_persists_human_decision(workflow_db):
    workflow_db("begin; do $$" + FIXTURE + CODING + """
assert result->>'document_id'=doc::text and result->>'actor_id'=actor::text;
assert result->>'approved'='true' and result->>'gl_coding_status'='approved';
assert (select status='approved' and approved_by=actor from public.invoice_codings where document_id=doc);
assert (select gl_coding_status='approved' and ap_status='coding' and ap_processed_by=actor from public.documents where id=doc);
assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor and action='ap.coding_approved' and not ai_triggered);
assert not exists(select 1 from public.approval_workflows where document_id=doc);
end $$; rollback;""")


def test_submission_requires_a_private_plan_bound_to_the_caller(workflow_db):
    workflow_db("begin; do $$" + FIXTURE + CODING + """
assert not has_function_privilege('authenticated','public.ticket4_submit_ap_approval(uuid,uuid,uuid,jsonb)','execute');
assert not has_function_privilege('authenticated','public.ticket4_prepare_ap_approval_plan(uuid,uuid,uuid,jsonb)','execute');
assert has_function_privilege('authenticated','public.ticket4_commit_ap_approval(uuid,uuid,uuid,uuid)','execute');
plan:=jsonb_set(plan,'{document_updated_at}',(select to_jsonb(updated_at) from public.documents where id=doc));
replay:=current_setting('request.jwt.claims',true)::jsonb;
perform set_config('request.jwt.claims','{"role":"service_role"}',true);
result:=public.ticket4_prepare_ap_approval_plan(org,doc,actor,plan);
perform set_config('request.jwt.claims',replay::text,true);
result:=public.ticket4_commit_ap_approval(org,doc,actor,(result->>'plan_id')::uuid);
assert result->>'submitted'='true';
assert not exists(select 1 from public.ap_approval_plan_attestations where document_id=doc);
end $$; rollback;""")


ATTEST = """
plan:=jsonb_set(plan,'{document_updated_at}',(select to_jsonb(updated_at) from public.documents where id=doc));
replay:=current_setting('request.jwt.claims',true)::jsonb;
set local role service_role;
perform set_config('request.jwt.claims','{"role":"service_role"}',true);
result:=public.ticket4_prepare_ap_approval_plan(org,doc,actor,plan);
reset role;
perform set_config('request.jwt.claims',replay::text,true);
"""
COMMIT = "result:=public.ticket4_commit_ap_approval(org,doc,actor,(result->>'plan_id')::uuid);"


def test_authenticated_submission_consumes_one_private_attestation_and_replays(workflow_db):
    workflow_db("begin; do $$" + FIXTURE + CODING + """
insert into public.ap_approval_rules(id,org_id) values(gen_random_uuid(),org),(gen_random_uuid(),foreign_org);
plan:=jsonb_set(plan,'{rule_snapshot}',(select jsonb_agg(to_jsonb(r) order by r.id)
 from public.ap_approval_rules r where r.org_id=org));
""" + ATTEST + """
set local role authenticated;
""" + COMMIT + """
replay:=public.ticket4_commit_ap_approval(org,doc,actor,null);
reset role;
assert result->>'submitted'='true' and result->>'already_submitted'='false';
assert replay->>'workflow_id'=result->>'workflow_id' and replay->>'already_submitted'='true';
assert (select count(*)=1 from public.approval_workflows where org_id=org and document_id=doc);
assert (select count(*)=1 from public.approval_steps where org_id=org and workflow_id=(result->>'workflow_id')::uuid);
assert (select count(*)=1 from public.approval_history where org_id=org and workflow_id=(result->>'workflow_id')::uuid);
assert (select count(*)=1 from public.audit_logs where org_id=org and action='approval.workflow_started');
assert not exists(select 1 from public.ap_approval_plan_attestations where document_id=doc);
end $$; rollback;""")


@pytest.mark.parametrize("case,change,code", [
    ("permission", "update public.org_members set role='viewer' where id=member;", "42501"),
    ("inactive", "update public.org_members set is_active=false where id=member;", "42501"),
    ("foreign", """
insert into public.org_members(org_id,user_id,role,is_active) values(foreign_org,gen_random_uuid(),'admin',true);
perform set_config('request.jwt.claims',jsonb_set(replay,'{sub}',
 (select to_jsonb(user_id) from public.org_members where org_id=foreign_org))::text,true);
""", "42501"),
    ("audit", "", "55000"),
    ("rules-changed", "insert into public.ap_approval_rules(id,org_id) values(gen_random_uuid(),org);", "55000"),
])
def test_caller_commit_does_not_consume_plan_or_mutate_on_denial(workflow_db, case, change, code):
    audit_trigger = """
create function pg_temp.suppress_submission_audit() returns trigger language plpgsql as $$
begin if new.action='approval.workflow_started' then return null; end if; return new; end $$;
create trigger suppress_submission_audit before insert on public.audit_logs
for each row execute function pg_temp.suppress_submission_audit();
""" if case == "audit" else ""
    workflow_db("begin;" + audit_trigger + "do $$ <<fixture>>" + FIXTURE + CODING + ATTEST + change + """
before_rows:=(select to_jsonb(d) from public.documents d where id=doc);
set local role authenticated;
begin
""" + COMMIT + f"""
 raise exception 'expected caller commit denial';
exception when sqlstate '{code}' then
 if '{case}'='audit' then assert sqlerrm='Required audit was not persisted'; end if;
 if '{case}'='rules-changed' then assert sqlerrm='Approval rules changed after routing'; end if;
end;
reset role;
assert (select to_jsonb(d)=before_rows from public.documents d where id=doc);
assert not exists(select 1 from public.approval_workflows where document_id=doc);
assert not exists(select 1 from public.approval_steps where org_id=org);
assert not exists(select 1 from public.approval_history where org_id=org);
assert not exists(select 1 from public.audit_logs where org_id=org and action='approval.workflow_started');
assert (select id=(result->>'plan_id')::uuid and ap.plan=fixture.plan from public.ap_approval_plan_attestations ap where document_id=doc);
end $$; rollback;""")


def test_authenticated_caller_cannot_read_private_rules_or_prepare_attestation(workflow_db):
    workflow_db("begin; do $$" + FIXTURE + """
insert into public.ap_approval_rules(id,org_id) values(gen_random_uuid(),org),(gen_random_uuid(),foreign_org);
set local role authenticated;
assert public.ticket4_has_permission(org,'finance:manage');
assert not public.ticket4_has_permission(foreign_org,'finance:manage');
begin
 perform 1 from public.ap_approval_rules;
 raise exception 'approved finance caller can read private rules';
exception when insufficient_privilege then null; end;
begin
 perform public.ticket4_prepare_ap_approval_plan(org,doc,actor,plan);
 raise exception 'approved finance caller can forge an attestation';
exception when insufficient_privilege then null; end;
reset role;
replay:=current_setting('request.jwt.claims',true)::jsonb;
insert into public.org_members(org_id,user_id,role,is_active) values(foreign_org,gen_random_uuid(),'admin',true);
perform set_config('request.jwt.claims',jsonb_set(replay,'{sub}',
 (select to_jsonb(user_id) from public.org_members where org_id=foreign_org))::text,true);
set local role authenticated;
begin
 perform public.ticket4_commit_ap_approval(foreign_org,doc,
   (current_setting('request.jwt.claims')::jsonb->>'sub')::uuid,null);
 raise exception 'authenticated foreign caller found the document';
exception when no_data_found then null; end;
reset role;
end $$; rollback;""")


@pytest.mark.parametrize("change,code", [
    ("update public.chart_of_accounts set is_active=false where id=account;", "55000"),
    ("delete from public.invoice_codings where document_id=doc;", "55000"),
    ("update public.chart_of_accounts set org_id=foreign_org where id=account;", "55000"),
    ("perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,'aal','aal1')::text,true);", "42501"),
])
def test_coding_denies_invalid_references_or_stale_mfa(workflow_db, change, code):
    workflow_db("begin; do $$" + FIXTURE + change + "begin " + CODING + f"""
 raise exception 'expected coding denial';
exception when sqlstate '{code}' then null;
end;
assert not exists(select 1 from public.invoice_codings where document_id=doc and status='approved');
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("workflow", [False, True])
def test_human_mutation_rolls_back_if_required_audit_is_suppressed(workflow_db, workflow):
    ready = CODING + """
plan:=jsonb_set(plan,'{document_updated_at}',(select to_jsonb(updated_at) from public.documents where id=doc));
""" if workflow else ""
    target_audit = "approval.workflow_started" if workflow else "ap.coding_approved"
    workflow_db(f"""begin;
create function pg_temp.suppress_audit() returns trigger language plpgsql as $$
begin if new.action='{target_audit}' then return null; end if; return new; end $$;
create trigger suppress_audit before insert on public.audit_logs for each row execute function pg_temp.suppress_audit();
do $$""" + FIXTURE + ready + "begin " + (SUBMIT if workflow else CODING) + """
 raise exception 'expected audit suppression failure';
exception when sqlstate '55000' then null;
end;
assert (select ap_status='coding' from public.documents where id=doc);
assert not exists(select 1 from public.approval_workflows where document_id=doc);
assert not exists(select 1 from public.approval_steps where org_id=org);
assert not exists(select 1 from public.approval_history where org_id=org);
""" + ("" if workflow else "assert (select status='needs_review' and approved_by is null from public.invoice_codings where document_id=doc);")
    + "end $$; rollback;")
