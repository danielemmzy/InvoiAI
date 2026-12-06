"""Legacy AP line-save uses the real hardened GL RPC, never table writes."""
from pathlib import Path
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
from tests.test_ticket4_gl_coding_boundary import gl_db as gl_db
from tests.test_ticket4_ap_reference_conversion import LocalRpcBridge

MIGRATION = Path(__file__).resolve().parents[1] / "migrations/20261202_ticket4_zzzz_ap_line_coding.sql"


@pytest.fixture(scope="module")
def line_db(gl_db):
    gl_db("alter table public.documents add column is_archived boolean default false;"
          "alter table public.document_line_items add column amount numeric;")
    if MIGRATION.exists():
        gl_db(MIGRATION.read_text())
    return gl_db


@pytest.fixture
def coding_api(line_db, monkeypatch):
    org, actor, doc, line, account = [uuid4() for _ in range(5)]
    line_db(f"""
insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.documents(id,org_id,status,ap_status,gl_coding_status) values('{doc}','{org}','needs_review','coding','pending');
insert into public.document_line_items(id,org_id,document_id,amount) values('{line}','{org}','{doc}',100);
insert into public.chart_of_accounts values('{account}','{org}','4000','Synthetic office',true,true);
""")
    bridge = LocalRpcBridge(line_db, actor)
    monkeypatch.setattr(ap, "db", lambda: bridge)
    ctx = SimpleNamespace(org_id=org,user_id=str(actor),permissions={"finance:manage", "documents:edit"})
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            yield SimpleNamespace(client=client, sql=line_db, db=bridge, ctx=ctx,
                                  org=org,actor=actor,doc=doc,line=line,account=account)
    finally:
        line_db(f"""
delete from public.audit_logs where org_id='{org}';
delete from public.invoice_codings where org_id='{org}';
delete from public.approval_workflows where org_id='{org}';
delete from public.document_line_items where org_id='{org}';
delete from public.chart_of_accounts where org_id='{org}';
delete from public.documents where org_id='{org}';
delete from public.org_members where org_id='{org}';
delete from public.organizations where id='{org}';
""")


def save(api, **body):
    return api.client.put(f"/ap/codings/{api.doc}/line/{api.line}",
                          json={"gl_account_id":str(api.account), **body})


def test_legacy_line_save_commits_coding_line_and_audit(coding_api):
    api = coding_api
    response = save(api, amount="100.00", org_id=str(uuid4()),actor_id=str(uuid4()))
    assert response.status_code == 200, (response.text,api.db.error)
    assert response.json()["saved"] and response.json()["gl_account"]["account_code"] == "4000"
    api.sql(f"""do $$ begin
assert exists(select 1 from public.invoice_codings where document_id='{api.doc}' and amount=100 and created_by='{api.actor}' and source='manual');
assert exists(select 1 from public.document_line_items where id='{api.line}' and gl_account_id='{api.account}');
assert exists(select 1 from public.audit_logs where resource_id='{api.doc}' and action='ap.line_coding_saved' and user_id='{api.actor}');end $$;""")


def state(api):
    tables = ["documents", "document_line_items", "invoice_codings", "approval_workflows", "audit_logs"]
    expression = ",".join(f"'{name}',(select jsonb_agg(to_jsonb(t) order by id) from public.{name} t)" for name in tables)
    return api.sql(f"select jsonb_build_object({expression});").strip()


@pytest.mark.parametrize("denial", ["forged", "inactive", "permission", "aal1", "stale_mfa", "revoked_profile"])
def test_line_save_http_rechecks_authority(coding_api, denial):
    api = coding_api
    if denial == "forged":
        api.db.claims["sub"] = str(uuid4())
    elif denial == "aal1":
        api.db.claims["aal"] = "aal1"
    elif denial == "stale_mfa":
        api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()", "clock_timestamp()-interval '6 minutes'")
    elif denial == "inactive":
        api.sql(f"update public.org_members set is_active=false where user_id='{api.actor}';")
    elif denial == "permission":
        api.sql(f"update public.org_members set role='viewer' where user_id='{api.actor}';")
    else:
        profile = uuid4()
        api.sql(f"insert into public.organization_roles values('{profile}','{api.org}','[\"finance:manage\",\"documents:edit\"]',false); update public.org_members set role='viewer',access_role_id='{profile}' where user_id='{api.actor}';")
    before = state(api)
    assert save(api).status_code == 403
    assert state(api) == before


@pytest.mark.parametrize("change,table,expected", [
    ("erp_bill_id='POSTED'", "documents", 409), ("is_archived=true", "documents", 409),
    ("status='quarantined'", "documents", 409), ("ap_status='payment_ready'", "documents", 409),
    ("is_active=false", "chart_of_accounts", 409), ("is_postable=false", "chart_of_accounts", 409),
    ("document_id=gen_random_uuid()", "document_line_items", 422),
])
def test_line_save_rejects_protected_or_unscoped_records(coding_api, change, table, expected):
    api = coding_api
    api.sql(f"update public.{table} set {change} where org_id='{api.org}';")
    before = state(api)
    assert save(api).status_code == expected
    assert state(api) == before


def test_line_amount_cannot_override_captured_amount(coding_api):
    before = state(coding_api)
    assert save(coding_api, amount="101.00").status_code == 422
    assert state(coding_api) == before


def test_line_save_is_idempotent_and_account_change_revokes_approval(coding_api):
    api = coding_api
    assert save(api).status_code == 200
    before = state(api)
    assert save(api).status_code == 200
    assert state(api) == before
    new_account, workflow = uuid4(), uuid4()
    api.sql(f"""
insert into public.chart_of_accounts values('{new_account}','{api.org}','5000','Synthetic travel',true,true);
update public.documents set status='approved',ap_status='approved',gl_coding_status='approved' where id='{api.doc}';
insert into public.approval_workflows values('{workflow}','{api.org}','{api.doc}','approved',now());
""")
    response = save(api, gl_account_id=str(new_account))
    assert response.status_code == 200, (response.text, api.db.error)
    assert response.json()["approval_revoked"]
    api.sql(f"""do $$ begin
assert(select status='needs_review' and approved_by is null from public.invoice_codings where document_id='{api.doc}');
assert(select status='cancelled' from public.approval_workflows where id='{workflow}');
assert(select status='needs_review' and ap_status='coding' from public.documents where id='{api.doc}');
end $$;""")


def test_final_line_audit_failure_rolls_back_nested_gl_audit_and_all_rows(coding_api):
    api = coding_api
    assert save(api).status_code == 200
    account, workflow = uuid4(), uuid4()
    api.sql(f"""insert into public.chart_of_accounts values('{account}','{api.org}','5000','New',true,true);
update public.documents set status='approved',ap_status='approved' where id='{api.doc}';
insert into public.approval_workflows values('{workflow}','{api.org}','{api.doc}','approved',now());""")
    before = state(api)
    api.sql("""create function public.reject_line_audit() returns trigger language plpgsql as $$
begin if new.action='ap.line_coding_saved' then raise exception 'synthetic audit unavailable'; end if; return new; end $$;
create trigger reject_line_audit before insert on public.audit_logs for each row execute function public.reject_line_audit();""")
    try:
        assert save(api, gl_account_id=str(account)).status_code == 500
        assert state(api) == before
    finally:
        api.sql("drop trigger reject_line_audit on public.audit_logs; drop function public.reject_line_audit();")


def test_line_save_concurrent_http_retries_do_not_duplicate_coding_or_audit(coding_api):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    barrier = Barrier(2)

    def request(_):
        barrier.wait(timeout=10)
        response = save(coding_api)
        assert response.status_code == 200, (response.text, coding_api.db.error)
        return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(request, range(2)))
    assert results[0] == results[1]
    coding_api.sql(f"do $$ begin assert(select count(*)=1 from public.invoice_codings where document_id='{coding_api.doc}'); assert(select count(*)=1 from public.audit_logs where resource_id='{coding_api.doc}' and action='ap.line_coding_saved');end $$;")


def test_missing_coding_approval_migration_fails_without_fallback(coding_api):
    api = coding_api
    before = state(api)
    for _ in range(2):
        response = api.client.post(f"/ap/codings/{api.doc}/approve")
        assert response.status_code == 503, response.text
        assert response.json()["detail"]["code"] == "AP_HUMAN_WORKFLOW_UNAVAILABLE"
    assert [name for name, _ in api.db.calls] == ["ticket4_approve_ap_coding"] * 2
    assert state(api) == before
