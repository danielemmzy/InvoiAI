"""Actual legacy reference HTTP -> service -> RPC -> disposable PostgreSQL path.

The local transport replaces PostgREST only; it executes real functions as the
SQL authenticated role with synthetic signed-claim equivalents. No hosted I/O.
"""
import json
from pathlib import Path
import re
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user, require_verified_user
from app.core.error_handler import register_error_handlers
from app.core.ocm import get_org_context
from app.routers import ap
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_late_caller_guards import late_db as late_db

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261202_ticket4_zzzz_ap_reference_conversion.sql"
SCHEMA = """
alter table public.documents add column document_type text,add column status text default 'ocr_complete',
 add column processing_step text default 'capture_complete',add column external_source_data jsonb default '{}',
 add column file_name text,add column subtotal numeric,add column notes text,
 add column document_number text,add column document_date date,add column due_date date,
 add column is_archived boolean default false,add column capture_status text default 'complete';
create table public.document_line_items(id uuid primary key default gen_random_uuid(),org_id uuid,
 document_id uuid,position integer,description text,quantity numeric,unit_price numeric,amount numeric,sku text,product_code text);
"""


@pytest.fixture(scope="module")
def conversion_db(late_db):
    late_db(SCHEMA)
    if MIGRATION.exists():
        late_db(MIGRATION.read_text())
    return late_db


def sql_literal(value):
    if value is None:
        return "null"
    if isinstance(value, (dict, list)):
        return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"
    return "'" + str(value).replace("'", "''") + "'"


class LocalRpcBridge:
    def __init__(self, sql, actor):
        self.sql, self.actor, self.calls = sql, actor, []
        self.error = None
        self.claims = {"role": "authenticated", "sub": str(actor), "aal": "aal2"}
        self.extra_claims_sql = """
 || jsonb_build_object('amr',jsonb_build_array(jsonb_build_object('method','totp',
 'timestamp',extract(epoch from clock_timestamp()))))
"""

    def table(self, name):
        raise AssertionError(f"Legacy route attempted direct table access: {name}")

    def rpc(self, name, params):
        assert re.fullmatch(r"[a-z][a-z0-9_]*", name)
        assert all(re.fullmatch(r"p_[a-z_]+", key) for key in params)
        self.calls.append((name, params))
        args = ",".join(f"{key}=>{sql_literal(value)}" for key, value in params.items())

        def execute():
            query = ("\\set VERBOSITY verbose\nbegin; set local role authenticated; "
                     "do $$ begin perform set_config('request.jwt.claims',(" + sql_literal(self.claims)
                     + self.extra_claims_sql + ")::text,true); end $$;"
                     + f"select public.{name}({args}); commit;")
            try:
                output = self.sql(query)
            except AssertionError as error:
                self.error = str(error)
                code = re.search(r"ERROR:\s+([A-Z0-9]{5}):", str(error))
                exc = RuntimeError(str(error))
                exc.code = code.group(1) if code else "XX000"
                raise exc from error
            for line in output.splitlines():
                if line.startswith("{") or line.startswith("["):
                    return SimpleNamespace(data=json.loads(line))
            return SimpleNamespace(data=None)
        return SimpleNamespace(execute=execute)


@pytest.fixture
def api(conversion_db, monkeypatch):
    org, actor, source, vendor, po, foreign_org, foreign_source = [uuid4() for _ in range(7)]
    conversion_db(f"""
insert into public.organizations values('{org}'),('{foreign_org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.vendors(id,org_id,name) values('{vendor}','{org}','Synthetic');
insert into public.purchase_orders(id,org_id,vendor_id,po_number,amount,status)
 values('{po}','{org}','{vendor}','TARGET',100,'open');
insert into public.documents(id,org_id,vendor_id,document_type,document_number,total_amount,currency)
 values('{source}','{org}','{vendor}','purchase_order','SOURCE',100,'USD'),
 ('{foreign_source}','{foreign_org}',null,'purchase_order','FOREIGN',999,'USD');
insert into public.document_line_items(org_id,document_id,position,description,quantity,unit_price,amount)
 values('{org}','{source}',1,'Synthetic line',2,50,100);
""")
    bridge = LocalRpcBridge(conversion_db, actor)
    monkeypatch.setattr(ap, "db", lambda: bridge)
    # The service resolves the same caller-bound client as the route.
    monkeypatch.setattr("app.core.supabase.get_supabase", lambda: bridge)
    ctx = SimpleNamespace(org_id=org, user_id=str(actor), permissions={"finance:manage", "vendors:manage"})
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            yield SimpleNamespace(client=client, sql=conversion_db, db=bridge, ctx=ctx,
                                  org=org, actor=actor, source=source, po=po, vendor=vendor,
                                  foreign_source=foreign_source)
    finally:
        conversion_db(f"""
delete from public.audit_logs where org_id in ('{org}','{foreign_org}');
delete from public.goods_receipt_lines where goods_receipt_id in
 (select id from public.goods_receipts where org_id='{org}');
delete from public.goods_receipts where org_id='{org}';
delete from public.purchase_order_lines where purchase_order_id in
 (select id from public.purchase_orders where org_id='{org}');
delete from public.purchase_orders where org_id='{org}';
delete from public.document_line_items where document_id in ('{source}','{foreign_source}');
delete from public.documents where org_id in ('{org}','{foreign_org}');
delete from public.vendors where org_id='{org}';
delete from public.org_members where org_id='{org}';
delete from public.organizations where id in ('{org}','{foreign_org}');
""")


def convert(api, body=None, source=None):
    return api.client.post(f"/ap/reference-documents/{source or api.source}/convert", json=body or {})


def test_purchase_order_conversion_http_commits_target_and_audit(api):
    response = convert(api, {"org_id": str(uuid4()), "actor_id": str(uuid4())})
    assert response.status_code == 200, (response.text, api.db.error)
    result = response.json()
    assert result["ready"] and result["reference_type"] == "purchase_order"
    api.sql(f"""do $$ begin
assert exists(select 1 from public.purchase_orders where id='{result['purchase_order_id']}' and org_id='{api.org}' and created_by='{api.actor}');
assert (select count(*)=1 from public.audit_logs where resource_id='{api.source}' and user_id='{api.actor}' and action='ap.reference_converted');
end $$;""")
    assert api.db.calls[0][1]["p_org_id"] == str(api.org)
    assert api.db.calls[0][1]["p_actor_id"] == str(api.actor)


def snapshot(api):
    tables = ["documents", "document_line_items", "purchase_orders", "purchase_order_lines",
              "goods_receipts", "goods_receipt_lines", "audit_logs"]
    expression = ",".join(f"'{name}',(select jsonb_agg(to_jsonb(t) order by id) from public.{name} t)" for name in tables)
    return api.sql(f"select jsonb_build_object({expression});").strip()


@pytest.mark.parametrize("denial", ["aal1", "stale_mfa", "forged", "inactive", "permission", "revoked_profile"])
def test_conversion_http_rechecks_database_authority(api, denial):
    if denial == "aal1":
        api.db.claims["aal"] = "aal1"
    elif denial == "stale_mfa":
        api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()", "clock_timestamp()-interval '6 minutes'")
    elif denial == "forged":
        api.db.claims["sub"] = str(uuid4())
    elif denial == "inactive":
        api.sql(f"update public.org_members set is_active=false where user_id='{api.actor}';")
    elif denial == "permission":
        api.sql(f"update public.org_members set role='viewer' where user_id='{api.actor}';")
    else:
        profile = uuid4()
        api.sql(f"insert into public.organization_roles(id,org_id,permissions,is_active) values('{profile}','{api.org}','[\"finance:manage\",\"vendors:manage\"]',false); update public.org_members set role='viewer',access_role_id='{profile}' where user_id='{api.actor}';")
    before = snapshot(api)
    response = convert(api)
    assert response.status_code == 403, (response.text, api.db.error)
    assert snapshot(api) == before


def test_conversion_foreign_and_missing_http_are_identical(api):
    responses = [convert(api, source=source) for source in [api.foreign_source, uuid4()]]
    assert [response.status_code for response in responses] == [404, 404]
    details = [response.json()["detail"] for response in responses]
    for detail in details:
        detail.pop("error_id")  # Deliberately unique public correlation token.
    assert details[0] == details[1]


@pytest.mark.parametrize("change,expected", [
    ("status='quarantined'", 409), ("is_archived=true", 409),
    ("document_type='invoice'", 422), ("total_amount='NaN'", 422),
    ("external_source_data='{\"ap_reference_type\":\"goods_receipt\"}'", 422),
    ("vendor_id=gen_random_uuid()", 422),
])
def test_conversion_invalid_source_cannot_mutate_targets(api, change, expected):
    api.sql(f"update public.documents set {change} where id='{api.source}';")
    before = snapshot(api)
    response = convert(api)
    assert response.status_code == expected, (response.text, api.db.error)
    assert snapshot(api) == before


def test_processing_source_is_not_converted(api):
    api.sql(f"update public.documents set status='processing' where id='{api.source}';")
    before = snapshot(api)
    response = convert(api)
    assert response.status_code == 200 and not response.json()["ready"]
    assert snapshot(api) == before


def test_purchase_order_replay_has_one_conversion_event_and_detects_changed_source(api):
    first, replay = convert(api), convert(api)
    assert first.status_code == replay.status_code == 200
    assert first.json() == replay.json()
    api.sql(f"do $$ begin assert(select count(*)=1 from public.audit_logs where resource_id='{api.source}');end $$;")
    api.sql(f"update public.documents set total_amount=101 where id='{api.source}';")
    before = snapshot(api)
    assert convert(api).status_code == 409
    assert snapshot(api) == before


def test_goods_receipt_header_lines_audits_commit_together_and_replay(api):
    api.sql(f"update public.documents set document_type='delivery_note' where id='{api.source}';")
    response = convert(api, {"purchase_order_id": str(api.po)})
    assert response.status_code == 200, (response.text, api.db.error)
    receipt = response.json()["goods_receipt_id"]
    api.sql(f"""do $$ begin
assert exists(select 1 from public.goods_receipts where id='{receipt}' and received_by='{api.actor}' and purchase_order_id='{api.po}');
assert(select count(*)=1 from public.goods_receipt_lines where goods_receipt_id='{receipt}' and quantity_received=2);
assert(select count(*)=2 from public.audit_logs where org_id='{api.org}');end $$;""")
    before = snapshot(api)
    assert convert(api, {"purchase_order_id": str(api.po)}).json() == response.json()
    assert snapshot(api) == before
    assert convert(api, {"purchase_order_id": str(uuid4())}).status_code == 409
    assert snapshot(api) == before


def test_receipt_invalid_line_rolls_back_header_and_both_audits(api):
    api.sql(f"update public.documents set document_type='delivery_note' where id='{api.source}'; update public.document_line_items set quantity=-1 where document_id='{api.source}';")
    before = snapshot(api)
    response = convert(api, {"purchase_order_id": str(api.po)})
    assert response.status_code == 422, (response.text, api.db.error)
    assert snapshot(api) == before


@pytest.mark.parametrize("kind", ["purchase_order", "delivery_note"])
def test_conversion_final_audit_failure_rolls_back_nested_target_transaction(api, kind):
    api.sql(f"update public.documents set document_type='{kind}' where id='{api.source}';")
    before = snapshot(api)
    api.sql("""create function public.reject_conversion_audit() returns trigger language plpgsql as $$
begin if new.action='ap.reference_converted' then raise exception 'synthetic audit unavailable'; end if; return new; end $$;
create trigger reject_conversion_audit before insert on public.audit_logs for each row execute function public.reject_conversion_audit();""")
    try:
        response = convert(api, {"purchase_order_id": str(api.po)})
        assert response.status_code == 500
        assert snapshot(api) == before
    finally:
        api.sql("drop trigger reject_conversion_audit on public.audit_logs; drop function public.reject_conversion_audit();")


def test_conversion_concurrent_http_calls_reuse_exact_target(api):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    barrier = Barrier(2)

    def request():
        barrier.wait(timeout=10)
        response = convert(api)
        assert response.status_code == 200, (response.text, api.db.error)
        return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: request(), range(2)))
    assert results[0] == results[1]
    api.sql(f"do $$ begin assert(select count(*)=1 from public.purchase_orders where org_id='{api.org}' and po_number='SOURCE'); assert(select count(*)=1 from public.audit_logs where resource_id='{api.source}');end $$;")


def test_conversion_acl_search_path_and_migration_replay(api):
    api.sql(MIGRATION.read_text())
    api.sql("""do $$ declare target regprocedure:='public.ticket4_convert_ap_reference(uuid,uuid,uuid,uuid)'; begin
assert has_function_privilege('authenticated',target,'execute');
assert not has_function_privilege('anon',target,'execute');
assert not has_function_privilege('service_role',target,'execute');
assert(select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where pg_proc.oid=target);
end $$;""")
