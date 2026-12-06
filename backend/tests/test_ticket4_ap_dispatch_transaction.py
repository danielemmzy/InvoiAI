"""AP reset, durable dispatch and audit are one real PostgreSQL transaction."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import monotonic, sleep
from uuid import uuid4

import pytest
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_gl_coding_boundary import gl_db as gl_db

MIGRATION = Path(__file__).resolve().parents[1] / "migrations/20261204_ticket4_ac7_00_dispatch.sql"


@pytest.fixture(scope="module")
def dispatch_db(gl_db):
    gl_db("""
alter table public.documents add column document_type text default 'invoice',
 add column document_number text default 'INV-TEST',add column total_amount numeric default 100,
 add column currency text default 'GBP',add column vendor_id uuid,
 add column purchase_order_id uuid,add column goods_receipt_id uuid,
 add column ap_match_mode text,add column ap_enabled boolean default false,
 add column match_status text,add column is_archived boolean default false,
 add column two_way_match_passed boolean,add column three_way_match_passed boolean,
 add column match_exception_count integer default 0,
 add column human_review_status text,add column processing_step text,
 add column processing_message text,add column processing_progress integer,
 add column error_message text,add column updated_at timestamptz default now();
create table public.purchase_orders(id uuid primary key,org_id uuid,vendor_id uuid,currency text,is_open boolean default true);
create table public.goods_receipts(id uuid primary key,org_id uuid,purchase_order_id uuid,status text);
create table public.invoice_exceptions(id uuid primary key default gen_random_uuid(),org_id uuid,document_id uuid,status text);
create table public.invoice_status_log(id uuid primary key default gen_random_uuid(),document_id uuid,org_id uuid,
 from_status text,to_status text,actor_id uuid,triggered_by text,reason text,created_at timestamptz default now());
""")
    if MIGRATION.exists():
        gl_db(MIGRATION.read_text())
    return gl_db


SETUP = """
declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
 result jsonb; again jsonb; request_id uuid; token uuid; before_rows jsonb;
begin
insert into public.organizations values(org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,actor,'admin',true);
insert into public.documents(id,org_id,status,ap_status) values(doc,org,'needs_review','received');
insert into public.document_line_items(id,org_id,document_id) values(gen_random_uuid(),org,doc);
perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor,'aal','aal2',
 'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp()))))::text,true);
"""
CALL = "result:=public.ticket4_request_ap_run(org,doc,actor,'{\"match_mode\":\"non_po\"}'::jsonb,'first-request');"


def test_reset_and_durable_dispatch_and_audit_commit_together(dispatch_db):
    dispatch_db("begin; do $$" + SETUP + CALL + """
assert result->>'queued'='true';
assert result->>'document_id'=doc::text;
assert exists(select 1 from public.documents where id=doc and ap_enabled and ap_status='validating');
assert exists(select 1 from public.ap_processing_requests where document_id=doc and actor_id=actor and status='queued');
assert exists(select 1 from public.audit_logs where resource_id=doc and action='ap.processing_requested' and user_id=actor);
assert exists(select 1 from public.invoice_status_log where document_id=doc and to_status='validating' and actor_id=actor);
end $$; rollback;""")


def test_dispatch_audit_failure_rolls_back_reset_and_request(dispatch_db):
    dispatch_db("""begin;
create function pg_temp.suppress_audit() returns trigger language plpgsql as $$ begin return null; end $$;
create trigger suppress_audit before insert on public.audit_logs for each row execute function pg_temp.suppress_audit();
do $$""" + SETUP + "begin " + CALL + """
 raise exception 'expected suppression failure';
exception when sqlstate '55000' then null;
end;
assert exists(select 1 from public.documents where id=doc and not ap_enabled and ap_status='received');
assert not exists(select 1 from public.ap_processing_requests where document_id=doc);
assert not exists(select 1 from public.invoice_status_log where document_id=doc);
end $$; rollback;""")


def test_dispatch_replay_and_worker_claim_are_single_use(dispatch_db):
    dispatch_db("begin; do $$" + SETUP + CALL + """
request_id:=(result->>'request_id')::uuid;
""" + CALL + """
assert result->>'duplicate'='true' and (result->>'request_id')::uuid=request_id;
assert (select count(*)=1 from public.ap_processing_requests where document_id=doc);
assert (select count(*)=1 from public.audit_logs where resource_id=doc);
assert not has_function_privilege('authenticated','public.ticket4_claim_ap_processing_request()','execute');
perform set_config('request.jwt.claims','{"role":"service_role"}',true);
again:=public.ticket4_claim_ap_processing_request();
assert (again->>'id')::uuid=request_id;
assert public.ticket4_claim_ap_processing_request() is null;
token:=(again->>'lease_token')::uuid;
begin
 perform public.ticket4_finish_ap_processing_request(request_id,gen_random_uuid(),true);
 raise exception 'expected wrong token denial';
exception when sqlstate '55000' then null;
end;
again:=public.ticket4_finish_ap_processing_request(request_id,token,false);
assert again->>'status'='failed';
assert (select ap_status='match_exception' from public.documents where id=doc);
assert public.ticket4_claim_ap_processing_request() is null;
end $$; rollback;""")


def test_reset_rejects_foreign_reference_and_held_document(dispatch_db):
    dispatch_db("begin; do $$" + SETUP + """
insert into public.organizations values(gen_random_uuid());
insert into public.purchase_orders(id,org_id,currency)
 values(gen_random_uuid(),(select id from public.organizations where id<>org limit 1),'GBP') returning id into request_id;
begin
 perform public.ticket4_request_ap_run(org,doc,actor,jsonb_build_object('match_mode','two_way','purchase_order_id',request_id),'foreign');
 raise exception 'expected invalid reference';
exception when sqlstate '22023' then null;
end;
update public.documents set ap_status='on_hold' where id=doc;
begin
""" + CALL + """
 raise exception 'expected held document denial';
exception when sqlstate '55000' then null;
end;
assert not exists(select 1 from public.ap_processing_requests where document_id=doc);
assert not exists(select 1 from public.audit_logs where resource_id=doc);
assert (select ap_status='on_hold' from public.documents where id=doc);
end $$; rollback;""")


def test_worker_cannot_claim_before_enqueue_commits(dispatch_db):
    org, actor, doc = (uuid4() for _ in range(3))
    observed = """begin;
do $$ begin perform set_config('request.jwt.claims','{"role":"service_role"}',true); end $$;
select (public.ticket4_claim_ap_processing_request()->>'document_id'); commit;"""
    writer = f"""begin;
insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.documents(id,org_id,status,ap_status) values('{doc}','{org}','needs_review','received');
insert into public.document_line_items(id,org_id,document_id) values(gen_random_uuid(),'{org}','{doc}');
do $$ begin
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub','{actor}')::text,true);
 perform public.ticket4_request_ap_run('{org}','{doc}','{actor}','{{"match_mode":"non_po"}}','commit-test');
end $$;
select pg_advisory_xact_lock(41331);
select pg_sleep(2);
commit;"""
    with ThreadPoolExecutor(max_workers=1) as pool:
        commit = pool.submit(dispatch_db, writer)
        deadline = monotonic() + 10
        while dispatch_db("select exists(select 1 from pg_locks where locktype='advisory' and objid=41331 and granted);").strip() != "t":
            assert monotonic() < deadline and not commit.done(), "enqueue did not reach the pre-commit barrier"
            sleep(0.01)
        assert str(doc) not in dispatch_db(observed)
        commit.result(timeout=10)
    assert str(doc) in dispatch_db(observed)
    assert str(doc) not in dispatch_db(observed)
