"""Save-as-rule HTTP -> audited caller RPC, using real disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4
import json
import time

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
from tests.test_ticket4_ap_reference_conversion import LocalRpcBridge, sql_literal

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261203_ticket4_save_coding_rule.sql"


@pytest.fixture(scope="module")
def rule_db(gl_db):
    gl_db("""
create table public.vendors(id uuid primary key,org_id uuid not null references public.organizations);
create table public.coding_rules(
 id uuid primary key default gen_random_uuid(),org_id uuid not null references public.organizations,
 name text not null,description text,vendor_id uuid references public.vendors,
 description_pattern text,sku_pattern text,gl_account_id uuid not null references public.chart_of_accounts,
 department_id uuid,cost_center_id uuid,project_id uuid,tax_code_id uuid,
 priority integer default 100,is_active boolean default true,match_count integer default 0,
 created_by uuid,created_at timestamptz default now(),updated_at timestamptz default now());
alter table public.audit_logs add column metadata jsonb,add column request_id text;
""")
    gl_db((ROOT / "migrations/20261202_ticket4_audit_envelope.sql").read_text())
    if MIGRATION.exists():
        gl_db(MIGRATION.read_text())
    return gl_db


@pytest.fixture
def api(rule_db, monkeypatch):
    org, actor, account, vendor, foreign_org, foreign_account, foreign_vendor = [uuid4() for _ in range(7)]
    rule_db(f"""
insert into public.organizations values('{org}'),('{foreign_org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.chart_of_accounts(id,org_id,account_code,account_name)
 values('{account}','{org}','4000','Synthetic office'),('{foreign_account}','{foreign_org}','9000','Foreign account');
insert into public.vendors values('{vendor}','{org}'),('{foreign_vendor}','{foreign_org}');
""")
    bridge = LocalRpcBridge(rule_db, actor)
    monkeypatch.setattr(ap, "db", lambda: bridge)
    ctx = SimpleNamespace(org_id=org,user_id=str(actor),permissions={"finance:manage"})
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            yield SimpleNamespace(client=client,sql=rule_db,db=bridge,ctx=ctx,
                                  org=org,actor=actor,account=account,vendor=vendor,
                                  foreign_org=foreign_org,foreign_account=foreign_account,foreign_vendor=foreign_vendor)
    finally:
        rule_db(f"""
delete from public.audit_logs where org_id in ('{org}','{foreign_org}');
delete from public.coding_rules where org_id in ('{org}','{foreign_org}');
delete from public.invoice_codings where org_id='{org}';
delete from public.chart_of_accounts where org_id in ('{org}','{foreign_org}');
delete from public.vendors where org_id in ('{org}','{foreign_org}');
delete from public.org_members where org_id='{org}';
delete from public.organization_roles where org_id='{org}';
delete from public.organizations where id in ('{org}','{foreign_org}');
""")


def create(api, **body):
    return api.client.post("/ap/coding-rules",json={"name":"Synthetic rule",
        "description":"Saved by a reviewer","description_pattern":"Office supplies",
        "gl_account_id":str(api.account),"vendor_id":str(api.vendor),**body})


def snapshot(api):
    return api.sql("select jsonb_build_object(" + ",".join(
        f"'{name}',(select jsonb_agg(to_jsonb(t) order by id) from public.{name} t)"
        for name in ("coding_rules","audit_logs","chart_of_accounts","vendors","invoice_codings")
    ) + ");").strip()


def test_save_rule_has_one_caller_bound_insert_and_full_transactional_audit(api):
    api.sql(f"""insert into public.invoice_codings(org_id,gl_account_id,gl_account_code,status)
 values('{api.org}','{api.account}','4000','approved');""")
    old_codings = json.loads(snapshot(api))["invoice_codings"]
    response = create(api,org_id=str(api.foreign_org),created_by=str(uuid4()),is_active=False,match_count=999)
    assert response.status_code == 200,(response.text,api.db.error)
    saved = response.json()
    assert saved["org_id"] == str(api.org) and saved["created_by"] == str(api.actor)
    assert saved["is_active"] is True and saved["match_count"] == 0
    assert saved["gl_account_id"] == str(api.account) and saved["vendor_id"] == str(api.vendor)
    assert saved["priority"] == 100 and saved["description_pattern"] == "Office supplies"
    state = json.loads(snapshot(api))
    assert state["coding_rules"] == [saved]
    assert state["invoice_codings"] == old_codings
    audit = state["audit_logs"][0]
    assert audit["action"] == "ap.coding_rule_created" and audit["resource_type"] == "coding_rule"
    assert audit["org_id"] == str(api.org) and audit["user_id"] == str(api.actor)
    assert audit["resource_id"] == saved["id"] and audit["old_values"] == {} and audit["new_values"] == saved
    assert audit["metadata"]["source"] == "api" and audit["metadata"]["outcome"] == "success"
    assert audit["metadata"]["correlation_id"] == audit["request_id"]
    assert len(api.db.calls) == 1
    assert api.db.calls[0][1]["p_org_id"] == str(api.org) and api.db.calls[0][1]["p_actor_id"] == str(api.actor)


@pytest.mark.parametrize("denial", ["forged","inactive","permission","aal1","stale_mfa","missing_mfa","revoked_profile","foreign_org"])
def test_current_authority_and_mfa_fail_closed(api, denial):
    if denial == "forged":
        api.db.claims["sub"] = str(uuid4())
    elif denial == "aal1":
        api.db.claims["aal"] = "aal1"
    elif denial == "stale_mfa":
        api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()","clock_timestamp()-interval '6 minutes'")
    elif denial == "missing_mfa":
        api.db.extra_claims_sql = ""
    elif denial == "inactive":
        api.sql(f"update public.org_members set is_active=false where user_id='{api.actor}';")
    elif denial == "permission":
        api.sql(f"update public.org_members set role='viewer' where user_id='{api.actor}';")
    elif denial == "foreign_org":
        api.ctx.org_id = api.foreign_org
    else:
        profile = uuid4()
        api.sql(f"insert into public.organization_roles values('{profile}','{api.org}','[\"finance:manage\"]',false); update public.org_members set role='viewer',access_role_id='{profile}' where user_id='{api.actor}';")
    before = snapshot(api)
    assert create(api).status_code == 403
    assert snapshot(api) == before


def test_route_permission_denial_never_calls_database(api):
    api.ctx.permissions.clear()
    assert create(api).status_code == 403
    assert not api.db.calls


@pytest.mark.parametrize("reference,status", [("gl_account_id",404),("vendor_id",422)])
def test_foreign_and_missing_references_have_identical_denials(api, reference, status):
    foreign = api.foreign_account if reference == "gl_account_id" else api.foreign_vendor
    before = snapshot(api)
    responses = [create(api,**{reference:str(target)}) for target in (foreign,uuid4())]
    assert [r.status_code for r in responses] == [status,status]
    assert responses[0].json()["detail"]["code"] == responses[1].json()["detail"]["code"]
    assert responses[0].json()["detail"]["message"] == responses[1].json()["detail"]["message"]
    assert all(str(foreign) not in r.text and "Foreign account" not in r.text for r in responses)
    assert snapshot(api) == before


@pytest.mark.parametrize("column,value", [("is_active","false"),("is_postable","false"),("is_active","null"),("is_postable","null")])
def test_account_must_be_active_and_postable(api, column, value):
    api.sql(f"update public.chart_of_accounts set {column}={value} where id='{api.account}';")
    before = snapshot(api)
    assert create(api).status_code == 409
    assert snapshot(api) == before


@pytest.mark.parametrize("dimension", ["department_id","cost_center_id","project_id","tax_code_id"])
def test_unverified_dimension_ids_are_rejected_not_silently_discarded(api, dimension):
    before = snapshot(api)
    response = create(api,**{dimension:str(uuid4())})
    assert response.status_code == 422
    assert snapshot(api) == before


@pytest.mark.parametrize("relation", ["coding_rules","audit_logs"])
@pytest.mark.parametrize("mode", ["raise","suppress"])
def test_persistence_and_audit_faults_rollback_the_complete_snapshot(api, relation, mode):
    body = "raise exception 'synthetic rule write unavailable';" if mode == "raise" else "return null;"
    api.sql(f"""create function public.ticket4_test_rule_fault() returns trigger language plpgsql as $$
begin {body} end $$;
create trigger ticket4_test_rule_fault before insert on public.{relation}
for each row execute function public.ticket4_test_rule_fault();""")
    before = snapshot(api)
    try:
        assert create(api).status_code == 500
        assert snapshot(api) == before
    finally:
        api.sql(f"drop trigger ticket4_test_rule_fault on public.{relation}; drop function public.ticket4_test_rule_fault();")


def test_retry_retains_append_only_post_contract_with_an_audit_for_each_rule(api):
    first,second = create(api),create(api)
    assert first.status_code == second.status_code == 200
    assert first.json()["id"] != second.json()["id"]
    state = json.loads(snapshot(api))
    assert len(state["coding_rules"]) == len(state["audit_logs"]) == 2
    assert {row["id"] for row in state["coding_rules"]} == {row["resource_id"] for row in state["audit_logs"]}
    api.sql(f"update public.org_members set is_active=false where user_id='{api.actor}';")
    before = snapshot(api)
    assert create(api).status_code == 403
    assert snapshot(api) == before


@pytest.mark.parametrize("priority,expected", [(None,100),(0,100),(200,200),(-10,-10)])
def test_existing_priority_defaults_and_optional_vendor_contract(api, priority, expected):
    response = create(api,priority=priority,vendor_id=None,sku_pattern="SKU-1")
    assert response.status_code == 200,(response.text,api.db.error)
    assert response.json()["priority"] == expected and response.json()["vendor_id"] is None
    assert response.json()["sku_pattern"] == "SKU-1"


def rpc(api, payload):
    bridge = LocalRpcBridge(api.sql,api.actor)
    return bridge.rpc("ticket4_create_coding_rule",{
        "p_org_id":str(api.org),"p_actor_id":str(api.actor),"p_payload":payload,
    }).execute().data


@pytest.mark.parametrize("invalid", [
    None,[],{"name":" "},{"name":123},{"gl_account_id":None},
    {"org_id":str(uuid4())},{"created_by":str(uuid4())},{"id":str(uuid4())},
    {"is_active":False},{"match_count":123},{"priority":"100"},{"priority":True},
    {"priority":2147483648},{"gl_account_id":"not-a-uuid"},{"vendor_id":"not-a-uuid"},
    {"description_pattern":{}},{"tax_code_id":str(uuid4())},
])
def test_direct_rpc_rejects_malformed_or_forged_payload(api, invalid):
    before = snapshot(api)
    payload = {"name":"Synthetic rule","gl_account_id":str(api.account),**invalid} if isinstance(invalid,dict) else invalid
    with pytest.raises(RuntimeError) as error:
        rpc(api,payload)
    assert getattr(error.value,"code") in {"22023","22P02","22003"}
    assert snapshot(api) == before


@pytest.mark.parametrize("role", ["anon","service_role"])
def test_noncaller_roles_cannot_execute_rpc(api, role):
    before = snapshot(api)
    with pytest.raises(AssertionError,match="permission denied for function"):
        api.sql(f"""begin; set local role {role};
select set_config('request.jwt.claims',{sql_literal({**api.db.claims,'role':role})}::text,true);
select public.ticket4_create_coding_rule('{api.org}','{api.actor}','{{}}'); commit;""")
    assert snapshot(api) == before


def test_migration_replay_preserves_rows_acl_and_search_path(api):
    assert create(api).status_code == 200
    before = snapshot(api)
    api.sql(MIGRATION.read_text())
    assert snapshot(api) == before
    api.sql("""do $$ declare signature text:='public.ticket4_create_coding_rule(uuid,uuid,jsonb)'; begin
assert has_function_privilege('authenticated',signature,'execute');
assert not has_function_privilege('anon',signature,'execute');
assert not has_function_privilege('service_role',signature,'execute');
assert not exists(select 1 from pg_proc p,aclexplode(p.proacl) a
 where p.oid=signature::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE');
assert (select prosecdef and proconfig=array['search_path=pg_catalog, public'] from pg_proc where oid=signature::regprocedure);
assert not has_table_privilege('authenticated','public.coding_rules','insert,update,delete,truncate');
end $$;""")


def test_concurrent_posts_create_independent_fully_audited_rules(api):
    barrier = Barrier(2)

    def run(_):
        barrier.wait(timeout=5)
        return rpc(api,{"name":"Concurrent rule","gl_account_id":str(api.account),"vendor_id":str(api.vendor)})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run,range(2)))
    state = json.loads(snapshot(api))
    assert len({row["id"] for row in results}) == 2
    assert len(state["coding_rules"]) == len(state["audit_logs"]) == 2
    assert {json.dumps(a["new_values"],sort_keys=True) for a in state["audit_logs"]} == {json.dumps(r,sort_keys=True) for r in state["coding_rules"]}


def wait_for(api, condition):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if int(api.sql(f"select count(*) from pg_stat_activity where {condition};").strip()):
            return
        time.sleep(0.01)
    pytest.fail("Expected independent-session contention was not observed")


@pytest.mark.parametrize("reference,status", [("account",409),("vendor",422)])
def test_reference_changes_committed_while_waiting_are_not_bypassed(api, reference, status):
    marker = "rule-holder-" + str(uuid4())
    change = (f"update public.chart_of_accounts set is_active=false where id='{api.account}';" if reference == "account"
              else f"update public.vendors set org_id='{api.foreign_org}' where id='{api.vendor}';")
    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(api.sql,f"select set_config('application_name','{marker}',false); begin; {change} select pg_sleep(1); commit;")
        wait_for(api,f"application_name='{marker}' and wait_event='PgSleep'")
        pending = pool.submit(create,api)
        wait_for(api,"position('select public.ticket4_create_coding_rule' in query)>0 and wait_event_type='Lock'")
        holder.result(timeout=5)
        response = pending.result(timeout=5)
    assert response.status_code == status,(response.text,api.db.error)
    state = json.loads(snapshot(api))
    assert state["coding_rules"] is None and state["audit_logs"] is None


def test_fresh_mfa_is_rechecked_after_account_lock_wait(api):
    marker = "rule-holder-" + str(uuid4())
    before = snapshot(api)
    api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()","clock_timestamp()-interval '299 seconds'")
    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(api.sql,f"""select set_config('application_name','{marker}',false); begin;
select id from public.chart_of_accounts where id='{api.account}' for update;
select pg_sleep(2); commit;""")
        wait_for(api,f"application_name='{marker}' and wait_event='PgSleep'")
        pending = pool.submit(create,api)
        wait_for(api,"position('select public.ticket4_create_coding_rule' in query)>0 and wait_event_type='Lock'")
        holder.result(timeout=5)
        response = pending.result(timeout=5)
    assert response.status_code == 403,(response.text,api.db.error)
    assert snapshot(api) == before


@pytest.mark.parametrize("result_kind", ["empty","foreign","wrong_actor","wrong_account","wrong_vendor","inactive","null"])
def test_invalid_rpc_response_never_reports_success_or_falls_back(api, monkeypatch, result_kind):
    valid = {"id":str(uuid4()),"org_id":str(api.org),"created_by":str(api.actor),
             "gl_account_id":str(api.account),"vendor_id":str(api.vendor),"is_active":True}
    result = {"empty":{},"foreign":{**valid,"org_id":str(api.foreign_org)},
              "wrong_actor":{**valid,"created_by":str(uuid4())},
              "wrong_account":{**valid,"gl_account_id":str(api.foreign_account)},
              "wrong_vendor":{**valid,"vendor_id":str(api.foreign_vendor)},
              "inactive":{**valid,"is_active":False},"null":None}[result_kind]
    monkeypatch.setattr(api.db,"rpc",lambda *_args: SimpleNamespace(execute=lambda: SimpleNamespace(data=result)))
    before = snapshot(api)
    response = create(api)
    assert response.status_code >= 400 and str(api.foreign_org) not in response.text
    assert snapshot(api) == before


def test_active_custom_profile_grant_is_honored_and_revocation_denies_retry(api):
    profile = uuid4()
    api.sql(f"""insert into public.organization_roles values('{profile}','{api.org}','["finance:manage"]',true);
update public.org_members set role='viewer',access_role_id='{profile}' where user_id='{api.actor}';""")
    assert create(api).status_code == 200
    api.sql(f"update public.organization_roles set is_active=false where id='{profile}';")
    before = snapshot(api)
    assert create(api).status_code == 403
    assert snapshot(api) == before
