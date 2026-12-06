"""Atomic capture header/line/audit edits in private disposable PostgreSQL.

Minimal schema mirrors persistence columns; this is not hosted schema parity.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import time
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_ac7_vendor_crud import SCHEMA as VENDOR_SCHEMA

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261202_ticket4_zzz_document_capture_audit.sql"
SCHEMA = """
alter type public.org_role add value if not exists 'viewer';
create table public.documents(
 id uuid primary key default gen_random_uuid(),org_id uuid not null,
 vendor_id uuid,purchase_order_id uuid,vendor_name text,document_type text default 'invoice',
 document_number text,document_date date,due_date date,currency text default 'GBP',
 payment_terms text,payment_method text,subtotal numeric,tax_rate numeric,tax_amount numeric,
 discount_amount numeric,total_amount numeric,amount_paid numeric,amount_due numeric,
 capture_overrides jsonb default '{}',classification_confidence numeric,
 classification_reason text,classified_at timestamptz,workflow_route text,
 status text default 'needs_review',ap_status text default 'received',ap_enabled boolean default false,
 intelligence_status text default 'complete',processing_step text,processing_message text,
 processing_progress integer,error_message text,is_archived boolean default false,
 erp_bill_id text,file_url text,created_by uuid,updated_at timestamptz default now()
);
create table public.document_line_items(
 id uuid primary key default gen_random_uuid(),org_id uuid not null,
 document_id uuid not null references public.documents(id),position integer,
 description text,quantity numeric,unit_price numeric,amount numeric,
 tax_rate numeric,tax_amount numeric,discount numeric,metadata jsonb,
 created_at timestamptz default now()
);
create table public.purchase_orders(id uuid primary key,org_id uuid not null,vendor_id uuid);
create table public.chart_of_accounts(id uuid primary key,org_id uuid not null,
 account_code text,account_name text,is_active boolean default true);
create table public.approval_workflows(id uuid primary key,org_id uuid,document_id uuid,status text);
create table public.document_match_allocations(id uuid primary key,org_id uuid,document_id uuid,status text);
create table public.payment_instructions(id uuid primary key,org_id uuid,document_id uuid,status text);
create table public.invoice_codings(id uuid primary key,org_id uuid,document_id uuid,status text);
create table public.vendor_credit_applications(id uuid primary key,org_id uuid,document_id uuid);
"""


@pytest.fixture(scope="module")
def capture_db(postgres):
    postgres(VENDOR_SCHEMA + SCHEMA)
    guards = (ROOT / "migrations/20261202_ticket4_z_caller_permissions.sql").read_text()
    postgres(guards[guards.index("create or replace function public.ticket4_has_permission"):
                    guards.index("-- Guard the existing function body")])
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare org uuid:=gen_random_uuid(); foreign_org uuid:=gen_random_uuid();
 actor uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid(); foreign_doc uuid:=gen_random_uuid();
 vendor uuid:=gen_random_uuid(); foreign_vendor uuid:=gen_random_uuid();
 po uuid:=gen_random_uuid(); foreign_po uuid:=gen_random_uuid();
 account uuid:=gen_random_uuid(); foreign_account uuid:=gen_random_uuid();
 result jsonb; before_doc jsonb; before_lines jsonb;
begin
 insert into public.organizations values(org),(foreign_org);
 insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),org,actor,'admin',true);
 insert into public.vendors(id,org_id,name,normalized_name)
 values(vendor,org,'Vendor','vendor'),(foreign_vendor,foreign_org,'Other','other');
 insert into public.purchase_orders values(po,org,vendor),(foreign_po,foreign_org,foreign_vendor);
 insert into public.chart_of_accounts values(account,org,'4000','Office',true),
 (foreign_account,foreign_org,'9999','Foreign',true);
 insert into public.documents(id,org_id,vendor_id,total_amount,file_url,created_by)
 values(doc,org,vendor,100,'immutable.pdf',actor),(foreign_doc,foreign_org,foreign_vendor,999,'foreign.pdf',actor);
 insert into public.document_line_items(org_id,document_id,position,description,quantity,unit_price,amount,metadata)
 values(org,doc,1,'Original',1,100,100,'{"extracted":true}');
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,'aal','aal2',
 'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp())::bigint)))::text,true);
"""
CALL = """result:=public.ticket4_update_document_capture(org,doc,actor,
 jsonb_build_object('document_number','INV-2','total_amount','12.30','vendor_id',vendor,
 'purchase_order_id',po,'gl_account_id',account,
 'lines',jsonb_build_array(jsonb_build_object('description','Corrected','quantity','2',
 'unit_price','6.15','amount','12.30','gl_account_id',account))));"""


def test_capture_commits_header_lines_state_and_attributed_audit_together(capture_db):
    capture_db("begin; do $$" + FIXTURE + CALL + """
 assert result->>'document_number'='INV-2';
 assert (result->>'total_amount')::numeric=12.30;
 assert result->>'ap_status'='received' and result->>'ap_enabled'='false';
 assert result->'capture_overrides'->>'gl_account_id'=account::text;
 assert result->'capture_overrides'->>'gl_account_code'='4000';
 assert (select count(*)=1 from public.document_line_items where document_id=doc and org_id=org
 and description='Corrected' and amount=12.30 and metadata->>'human_edited'='true'
 and metadata->>'actor_id'=actor::text and metadata->>'gl_account_id'=account::text);
 assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
 and resource_id=doc and action='document.capture_edited'
 and old_values->'document'->>'total_amount'='100'
 and old_values->'lines'->0->>'description'='Original'
 and new_values->'document'->>'document_number'='INV-2'
 and new_values->'lines'->0->>'description'='Corrected');
 assert result->>'file_url'='immutable.pdf';
end $$; rollback;""")


def test_capture_audit_failure_restores_exact_header_and_line_snapshots(capture_db):
    capture_db("begin; do $$" + FIXTURE + """
 select to_jsonb(d) into before_doc from public.documents d where id=doc;
 select jsonb_agg(to_jsonb(l) order by l.id) into before_lines from public.document_line_items l where document_id=doc;
 execute 'create function pg_temp.reject_capture_audit() returns trigger language plpgsql as $f$ begin raise exception ''audit unavailable''; end $f$';
 execute 'create trigger reject_capture_audit before insert on public.audit_logs for each row execute function pg_temp.reject_capture_audit()';
 begin
 """ + CALL + """
 raise exception 'Expected audit failure';
 exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
 assert (select to_jsonb(d)=before_doc from public.documents d where id=doc);
 assert (select jsonb_agg(to_jsonb(l) order by l.id)=before_lines from public.document_line_items l where document_id=doc);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("denial", ["forged", "inactive", "aal1", "stale_mfa", "no_permission", "revoked_profile", "service_role"])
def test_capture_current_actor_permission_and_mfa_fail_closed(capture_db, denial):
    setup = {
        "forged": "perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);",
        "inactive": "update public.org_members set is_active=false where user_id=actor;",
        "aal1": "perform set_config('request.jwt.claims','{\"aal\":\"aal1\"}',true);",
        "stale_mfa": "perform set_config('request.jwt.claims','{\"aal\":\"aal2\",\"amr\":[{\"method\":\"totp\",\"timestamp\":0}]}',true);",
        "no_permission": "update public.org_members set role='viewer' where user_id=actor;",
        "revoked_profile": "insert into public.organization_roles(id,org_id,permissions,is_active) values(account,org,'[\"documents:edit\"]',false); update public.org_members set role='viewer',access_role_id=account where user_id=actor;",
        "service_role": "perform set_config('request.jwt.claim.role','service_role',true);",
    }[denial]

    capture_db("begin; do $$" + FIXTURE + setup + """
 begin
 """ + CALL + """
 raise exception 'Expected authorization denial'; exception when insufficient_privilege then null; end;
 assert (select total_amount=100 from public.documents where id=doc);
 assert (select description='Original' from public.document_line_items where document_id=doc);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_foreign_and_missing_documents_have_identical_null_response(capture_db):
    capture_db("begin; do $$" + FIXTURE + """
 assert public.ticket4_update_document_capture(org,foreign_doc,actor,'{"total_amount":1}') is null;
 assert public.ticket4_update_document_capture(org,gen_random_uuid(),actor,'{"total_amount":1}') is null;
 assert (select total_amount=999 from public.documents where id=foreign_doc);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("field", ["vendor_id", "purchase_order_id", "gl_account_id", "line_account"])
@pytest.mark.parametrize("target", ["foreign", "missing"])
def test_capture_references_cannot_cross_tenants_or_disclose_existence(capture_db, field, target):
    reference = {"vendor_id": "foreign_vendor", "purchase_order_id": "foreign_po",
                 "gl_account_id": "foreign_account", "line_account": "foreign_account"}[field] if target == "foreign" else "gen_random_uuid()"
    payload = (f"jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('amount','1','gl_account_id',{reference})))"
               if field == "line_account" else f"jsonb_build_object('{field}',{reference})")
    capture_db("begin; do $$" + FIXTURE + f"""
 begin
 perform public.ticket4_update_document_capture(org,doc,actor,{payload});
 raise exception 'Expected reference denial'; exception when invalid_parameter_value then null; end;
 assert (select total_amount=100 from public.documents where id=doc);
 assert (select description='Original' from public.document_line_items where document_id=doc);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("setup", [
    "update public.documents set ap_status='approved' where id=doc;",
    "update public.documents set ap_status='syncing_to_erp' where id=doc;",
    "update public.documents set ap_status='payment_ready' where id=doc;",
    "update public.documents set ap_status='awaiting_approval' where id=doc;",
    "update public.documents set status='approved' where id=doc;",
    "update public.documents set is_archived=true where id=doc;",
    "update public.documents set erp_bill_id='posted' where id=doc;",
    "insert into public.approval_workflows values(gen_random_uuid(),org,doc,'pending');",
    "insert into public.document_match_allocations values(gen_random_uuid(),org,doc,'allocated');",
    "insert into public.invoice_codings values(gen_random_uuid(),org,doc,'approved');",
    "insert into public.payment_instructions values(gen_random_uuid(),org,doc,'requested');",
    "insert into public.vendor_credit_applications values(gen_random_uuid(),org,doc);",
])
def test_capture_cannot_bypass_existing_financial_authority_or_references(capture_db, setup):
    capture_db("begin; do $$" + FIXTURE + setup + """
 begin
 """ + CALL + """
 raise exception 'Expected conflict'; exception when object_not_in_prerequisite_state then null; end;
 assert (select total_amount=100 from public.documents where id=doc);
 assert (select description='Original' from public.document_line_items where document_id=doc);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_header_only_edits_preserve_lines_and_ap_exception_context(capture_db):
    capture_db("begin; do $$" + FIXTURE + """
 update public.documents set ap_status='match_exception',ap_enabled=true,purchase_order_id=po,
 processing_step='matching',processing_progress=55 where id=doc;
 result:=public.ticket4_update_document_capture(org,doc,actor,'{"document_number":"NEW"}');
 assert result->>'ap_status'='match_exception' and result->>'ap_enabled'='true';
 assert result->>'purchase_order_id'=po::text and result->>'processing_step'='matching';
 assert (select description='Original' from public.document_line_items where document_id=doc);
end $$; rollback;""")


def test_payload_cannot_forge_source_tenancy_or_approval_state(capture_db):
    capture_db("begin; do $$" + FIXTURE + """
 result:=public.ticket4_update_document_capture(org,doc,actor,jsonb_build_object(
 'document_number','SAFE','org_id',foreign_org,'created_by',foreign_vendor,
 'status','approved','ap_status','approved','file_url','forged.pdf','erp_bill_id','forged',
 'lines',jsonb_build_array(jsonb_build_object('id',foreign_doc,'org_id',foreign_org,
 'document_id',foreign_doc,'amount',1,'metadata',jsonb_build_object('actor_id',foreign_vendor)))));
 assert result->>'org_id'=org::text and result->>'created_by'=actor::text;
 assert result->>'status'='needs_review' and result->>'ap_status'='received';
 assert result->>'file_url'='immutable.pdf' and result->>'erp_bill_id' is null;
 assert (select org_id=org and metadata->>'actor_id'=actor::text
 from public.document_line_items where document_id=doc);
end $$; rollback;""")


@pytest.mark.parametrize("payload", [
    '{"total_amount":"NaN"}', '{"lines":[{"amount":"Infinity"}]}',
    '{"lines":[{"quantity":-1}]}', '{"lines":{}}',
    '{"overrides":{"department":"unverified-authority"}}',
])
def test_capture_invalid_financial_values_fail_atomically(capture_db, payload):
    capture_db("begin; do $$" + FIXTURE + f"""
 begin
 perform public.ticket4_update_document_capture(org,doc,actor,'{payload}');
 raise exception 'Expected invalid input'; exception when invalid_parameter_value then null; end;
 assert (select total_amount=100 from public.documents where id=doc);
 assert (select description='Original' from public.document_line_items where document_id=doc);
 assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_capture_empty_lines_clear_is_audited_and_noop_is_not(capture_db):
    capture_db("begin; do $$" + FIXTURE + """
 result:=public.ticket4_update_document_capture(org,doc,actor,'{}');
 assert not exists(select 1 from public.audit_logs where org_id=org);
 result:=public.ticket4_update_document_capture(org,doc,actor,'{"lines":[]}');
 assert not exists(select 1 from public.document_line_items where document_id=doc);
 assert (select count(*)=1 from public.audit_logs where org_id=org
 and jsonb_array_length(old_values->'lines')=1 and new_values->'lines'='[]'::jsonb);
end $$; rollback;""")


def test_capture_security_definer_search_path_and_acl(capture_db):
    capture_db("""do $$ declare rpc regprocedure:='public.ticket4_update_document_capture(uuid,uuid,uuid,jsonb)'::regprocedure;
begin
 assert (select prosecdef and proconfig=array['search_path=pg_catalog, public'] from pg_proc where oid=rpc);
 assert has_function_privilege('authenticated',rpc,'execute');
 assert not has_function_privilege('anon',rpc,'execute');
 assert not has_function_privilege('service_role',rpc,'execute');
end $$;""")


def test_authenticated_role_can_execute_capture_without_direct_table_grants(capture_db):
    capture_db("begin; do $$" + FIXTURE + """
 execute 'set local role authenticated';
 """ + CALL + """
 assert result->>'document_number'='INV-2';
 execute 'reset role';
 assert (select count(*)=1 from public.audit_logs where resource_id=doc);
end $$; rollback;""")


@pytest.mark.parametrize("relation", ["approval_workflows", "document_match_allocations", "invoice_codings", "payment_instructions", "vendor_credit_applications"])
def test_concurrent_finance_child_cannot_slip_past_capture_check(capture_db, relation):
    org, actor, doc, child = [uuid4() for _ in range(4)]
    name = f"capture-race-{child}"
    capture_db(f"""
insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','member',true);
insert into public.documents(id,org_id,total_amount) values('{doc}','{org}',100);
""")
    status = {"approval_workflows": "pending", "document_match_allocations": "allocated",
              "invoice_codings": "approved", "payment_instructions": "requested"}.get(relation)
    columns = "id,org_id,document_id" + (",status" if status else "")
    values = f"'{child}','{org}','{doc}'" + (f",'{status}'" if status else "")

    def add_child():
        capture_db(f"""begin;
set application_name='{name}';
insert into public.{relation}({columns}) values({values});
select pg_sleep(0.5);
commit;""")

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(add_child)
            # Observe the child after its INSERT has acquired the parent lock.
            # The next independent connection must wait, then see that child.
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                ready = capture_db(f"select exists(select 1 from pg_stat_activity where application_name='{name}' and wait_event='PgSleep');").strip()
                if ready == "t":
                    break
                time.sleep(0.01)
            else:
                pytest.fail("Child transaction did not reach synchronized point")
            capture_db(f"""begin;
set local lock_timeout='3s';
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','{actor}',true);
do $$ begin
 begin
 perform public.ticket4_update_document_capture('{org}','{doc}','{actor}','{{"total_amount":1}}');
 raise exception 'Expected committed child conflict';
 exception when object_not_in_prerequisite_state then null; end;
 assert (select total_amount=100 from public.documents where id='{doc}');
 assert not exists(select 1 from public.audit_logs where resource_id='{doc}');
end $$;
rollback;""")
            future.result(timeout=10)
    finally:
        capture_db(f"""
delete from public.{relation} where id='{child}';
delete from public.audit_logs where org_id='{org}';
delete from public.documents where id='{doc}';
delete from public.org_members where org_id='{org}';
delete from public.organizations where id='{org}';
do $$ begin assert not exists(select 1 from public.documents where id='{doc}'); end $$;
""")
