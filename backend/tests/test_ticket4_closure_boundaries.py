"""Continuous Ticket 4 closure: caller HTTP + composed disposable SQL boundaries."""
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
from app.core.enum.database import OrgRole
from app.routers import ap
from app.services.ap.chart_of_accounts_seed import STARTER_ACCOUNTS
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_document_actions import actions_db as actions_db
from tests.test_ticket4_ap_reference_conversion import LocalRpcBridge

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ["20261203_ticket4_seed_chart.sql", "20261203_ticket4_select_invoice.sql",
              "20261203_ticket4_secure_email_address.sql"]


@pytest.fixture(scope="module")
def closure_db(actions_db):
    actions_db("""
create or replace function auth.uid() returns uuid language sql stable as $$
 select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
 select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
alter table public.chart_of_accounts alter column id set default gen_random_uuid();
alter table public.chart_of_accounts add column account_type text,add column account_subtype text,
 add column is_postable boolean default true,add column source text,add column external_id text;
""")
    actions_db((ROOT / "migrations/20261109_ap_email_address_rotation.sql").read_text())
    actions_db((ROOT / "migrations/20261203_ticket4_manual_chart_of_accounts.sql").read_text())
    for name in sorted(MIGRATIONS):
        path = ROOT / "migrations" / name
        if path.exists():
            actions_db(path.read_text())
    return actions_db


@pytest.fixture
def api(closure_db, monkeypatch):
    org, actor, doc, foreign_org, foreign_doc = [uuid4() for _ in range(5)]
    closure_db(f"""
insert into public.organizations values('{org}'),('{foreign_org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.documents(id,org_id,total_amount) values('{doc}','{org}',100),('{foreign_doc}','{foreign_org}',999);
""")
    bridge = LocalRpcBridge(closure_db,actor)
    monkeypatch.setattr(ap,"db",lambda: bridge)
    monkeypatch.setattr("app.core.supabase.get_supabase",lambda: bridge)
    invalidated = []
    async def invalidate(_self,org_id):
        invalidated.append(org_id)
    monkeypatch.setattr(ap.ChartOfAccountsService,"invalidate",invalidate)
    ctx = SimpleNamespace(org_id=org,user_id=str(actor),permissions={"finance:manage"},role=OrgRole.ADMIN)
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    try:
        with TestClient(app,raise_server_exceptions=False) as client:
            yield SimpleNamespace(client=client,sql=closure_db,db=bridge,ctx=ctx,org=org,actor=actor,
                                  doc=doc,foreign_doc=foreign_doc,foreign_org=foreign_org,invalidated=invalidated)
    finally:
        closure_db(f"""
delete from public.audit_logs where org_id in ('{org}','{foreign_org}');
delete from public.ap_email_intake_addresses where org_id in ('{org}','{foreign_org}');
delete from public.approval_workflows where org_id='{org}';
delete from public.document_match_allocations where org_id='{org}';
delete from public.invoice_codings where org_id='{org}';
delete from public.payment_instructions where org_id='{org}';
delete from public.vendor_credit_applications where org_id='{org}';
delete from public.chart_of_accounts where org_id in ('{org}','{foreign_org}');
delete from public.documents where org_id in ('{org}','{foreign_org}');
delete from public.org_members where org_id='{org}';
delete from public.organization_roles where org_id='{org}';
delete from public.organizations where id in ('{org}','{foreign_org}');
""")


def call(api, action, target=None):
    path = {"seed":"/ap/chart-of-accounts/seed","select":f"/ap/documents/{target or api.doc}/select",
            "email":"/ap/email-address","rotate":"/ap/email-address/rotate"}[action]
    return api.client.post(path)


def snapshot(api):
    tables = ["documents","chart_of_accounts","ap_email_intake_addresses","audit_logs",
              "approval_workflows","invoice_codings","document_match_allocations","payment_instructions"]
    return api.sql("select jsonb_build_object(" + ",".join(
        f"'{t}',(select jsonb_agg(to_jsonb(r) order by id) from public.{t} r)" for t in tables
    ) + ");").strip()


def test_seed_is_atomic_audited_and_preserves_every_existing_account(api):
    api.sql(f"""insert into public.chart_of_accounts(org_id,account_code,account_name,is_active,source)
 values('{api.org}','1000','Renamed and inactive',false,'manual');""")
    before = json.loads(snapshot(api))["chart_of_accounts"]
    response = call(api,"seed")
    assert response.status_code == 200,(response.text,api.db.error)
    assert response.json() == {"created":len(STARTER_ACCOUNTS)-1,"skipped":1}
    state = json.loads(snapshot(api))
    assert all(row in state["chart_of_accounts"] for row in before)
    audit = state["audit_logs"][0]
    assert audit["action"] == "ap.chart_of_accounts_seeded" and audit["resource_id"] == str(api.org)
    inserted = audit["new_values"]["accounts"]
    assert len(inserted) == len(STARTER_ACCOUNTS)-1
    expected = [r for r in state["chart_of_accounts"] if r not in before]
    assert {json.dumps(r,sort_keys=True) for r in inserted} == {json.dumps(r,sort_keys=True) for r in expected}
    assert audit["user_id"] == str(api.actor) and audit["metadata"]["source"] == "api"
    stable = snapshot(api)
    assert call(api,"seed").json() == {"created":0,"skipped":len(STARTER_ACCOUNTS)}
    assert snapshot(api) == stable


def test_select_is_additive_audited_and_idempotent_without_financial_reset(api):
    before = json.loads(snapshot(api))
    response = call(api,"select")
    assert response.status_code == 200,(response.text,api.db.error)
    assert response.json() == {"selected":True,"document_id":str(api.doc),"ap_enabled":True,"ap_status":"received"}
    after = json.loads(snapshot(api))
    prior = next(r for r in before["documents"] if r["id"] == str(api.doc))
    saved = next(r for r in after["documents"] if r["id"] == str(api.doc))
    assert {k:v for k,v in prior.items() if k != "ap_enabled"} == {k:v for k,v in saved.items() if k != "ap_enabled"}
    audit = after["audit_logs"][0]
    assert audit["action"] == "ap.invoice_selected" and audit["old_values"] == prior and audit["new_values"] == saved
    stable = snapshot(api)
    assert call(api,"select").status_code == 200
    assert snapshot(api) == stable


def test_email_create_rotation_and_retry_are_atomic_with_capability_redacted_audit(api):
    response = call(api,"email")
    assert response.status_code == 200,(response.text,api.db.error)
    original = response.json()
    stable = snapshot(api)
    assert call(api,"email").json() == original
    assert snapshot(api) == stable
    rotated = call(api,"rotate")
    assert rotated.status_code == 200,(rotated.text,api.db.error)
    assert rotated.json()["id"] != original["id"]
    state = json.loads(snapshot(api))
    assert sum(r["is_active"] for r in state["ap_email_intake_addresses"]) == 1
    audits = state["audit_logs"]
    assert {a["action"] for a in audits} == {"ap.email_address_created","ap.email_address_rotated"}
    assert all(a["org_id"] == str(api.org) and a["user_id"] == str(api.actor) for a in audits)
    serialized = json.dumps(audits)
    assert original["email_address"] not in serialized and rotated.json()["email_address"] not in serialized
    assert original["email_address"].split("@",1)[0] not in serialized
    assert all(a["metadata"]["redacted_fields"] == ["email_address"] for a in audits)


@pytest.mark.parametrize("action",["seed","select","email","rotate"])
@pytest.mark.parametrize("denial",["forged","inactive","permission","aal1","stale","revoked_profile","foreign_org"])
def test_all_closure_actions_recheck_database_authority_and_mfa(api,action,denial):
    if denial == "forged":
        api.db.claims["sub"] = str(uuid4())
    elif denial == "aal1":
        api.db.claims["aal"] = "aal1"
    elif denial == "stale":
        api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()","clock_timestamp()-interval '6 minutes'")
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
    assert call(api,action).status_code == 403
    assert snapshot(api) == before


@pytest.mark.parametrize("action",["seed","select","email","rotate"])
def test_route_permission_denial_never_calls_persistence(api,action):
    api.ctx.permissions.clear()
    assert call(api,action).status_code == 403
    assert not api.db.calls


@pytest.mark.parametrize("action",["seed","select","email","rotate"])
@pytest.mark.parametrize("kind",["audit_raise","audit_suppress","persist_raise","persist_suppress"])
def test_closure_faults_never_report_success_or_leave_partial_writes(api,action,kind):
    if action == "rotate":
        assert call(api,"email").status_code == 200
    relation = "audit_logs" if kind.startswith("audit") else {
        "seed":"chart_of_accounts","select":"documents","email":"ap_email_intake_addresses","rotate":"ap_email_intake_addresses"}[action]
    body = "raise exception 'synthetic closure write unavailable';" if kind.endswith("raise") else "return null;"
    api.sql(f"""create function public.ticket4_test_closure_fault() returns trigger language plpgsql as $$
begin {body} end $$;
create trigger ticket4_test_closure_fault before insert or update on public.{relation}
for each row execute function public.ticket4_test_closure_fault();""")
    before = snapshot(api)
    try:
        assert call(api,action).status_code >= 400
        assert snapshot(api) == before
    finally:
        api.sql(f"drop trigger ticket4_test_closure_fault on public.{relation}; drop function public.ticket4_test_closure_fault();")


def test_partial_bulk_seed_suppression_rolls_back_every_prior_insert(api):
    api.sql("""create function public.ticket4_test_closure_fault() returns trigger language plpgsql as $$
begin if new.account_code='6200' then return null; end if; return new; end $$;
create trigger ticket4_test_closure_fault before insert on public.chart_of_accounts
for each row execute function public.ticket4_test_closure_fault();""")
    before = snapshot(api)
    try:
        assert call(api,"seed").status_code == 500
        assert snapshot(api) == before
    finally:
        api.sql("drop trigger ticket4_test_closure_fault on public.chart_of_accounts; drop function public.ticket4_test_closure_fault();")


def test_seed_sql_catalog_exactly_matches_existing_python_catalog(api):
    assert call(api,"seed").json() == {"created":len(STARTER_ACCOUNTS),"skipped":0}
    rows = json.loads(snapshot(api))["chart_of_accounts"]
    assert sorted([{k:r[k] for k in STARTER_ACCOUNTS[0]} for r in rows],key=lambda r:r["account_code"]) == STARTER_ACCOUNTS
    assert all(r["source"] == "starter" and r["is_active"] and r["is_postable"] for r in rows)


@pytest.mark.parametrize("setup",[
    "is_archived=true","status='quarantined'","status='approved'","status='processing'",
    "ap_status='approved'","erp_bill_id='posted'","document_type='purchase_order'",
])
def test_initial_selection_rejects_protected_or_noninvoice_state(api,setup):
    api.sql(f"update public.documents set {setup} where id='{api.doc}';")
    before = snapshot(api)
    assert call(api,"select").status_code == 409
    assert snapshot(api) == before


@pytest.mark.parametrize("relation",["approval_workflows","document_match_allocations","invoice_codings","payment_instructions","vendor_credit_applications"])
def test_initial_selection_does_not_invent_reset_for_financial_dependencies(api,relation):
    api.sql(f"insert into public.{relation}(id,org_id,document_id) values(gen_random_uuid(),'{api.org}','{api.doc}');")
    before = snapshot(api)
    assert call(api,"select").status_code == 409
    assert snapshot(api) == before


def test_foreign_and_missing_selection_are_indistinguishable(api):
    responses = [call(api,"select",target) for target in (api.foreign_doc,uuid4())]
    assert [r.status_code for r in responses] == [404,404]
    assert responses[0].json()["detail"]["message"] == responses[1].json()["detail"]["message"]
    assert all(str(api.foreign_doc) not in r.text for r in responses)


def test_already_selected_advanced_invoice_is_read_only_not_reset(api):
    api.sql(f"update public.documents set ap_enabled=true,ap_status='approved',status='approved',erp_bill_id='posted' where id='{api.doc}';")
    before = snapshot(api)
    assert call(api,"select").json()["ap_status"] == "approved"
    assert snapshot(api) == before


@pytest.mark.parametrize("action",["email","rotate"])
def test_admin_only_forwarding_control_cannot_be_bypassed_by_finance_permission(api,action):
    api.sql(f"update public.org_members set role='finance_manager' where user_id='{api.actor}';")
    before = snapshot(api)
    assert call(api,action).status_code == 403
    assert snapshot(api) == before


def invoke(api,action):
    bridge = LocalRpcBridge(api.sql,api.actor)
    names = {"seed":"ticket4_seed_chart_of_accounts","select":"ticket4_select_ap_invoice",
             "email":"ticket4_manage_ap_email_address","rotate":"ticket4_manage_ap_email_address"}
    params = {"p_org_id":str(api.org),"p_actor_id":str(api.actor)}
    if action == "select":
        params["p_document_id"] = str(api.doc)
    elif action in {"email","rotate"}:
        params = {"p_org_id":str(api.org),"p_created_by":str(api.actor),
                  "p_email_address":f"invoices+{uuid4().hex}@example.test","p_rotate":action == "rotate"}
    return bridge.rpc(names[action],params).execute().data


@pytest.mark.parametrize("action",["seed","select","email","rotate"])
def test_independent_concurrent_retries_have_complete_atomic_outcomes(api,action):
    if action == "rotate":
        assert call(api,"email").status_code == 200
    barrier = Barrier(2)
    def run(_):
        barrier.wait(timeout=5)
        return invoke(api,action)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run,range(2)))
    state = json.loads(snapshot(api))
    if action == "seed":
        assert sorted(r["created"] for r in results) == [0,len(STARTER_ACCOUNTS)]
        assert len(state["chart_of_accounts"]) == len(STARTER_ACCOUNTS)
        assert len(state["audit_logs"]) == 1
    elif action == "select":
        assert results[0] == results[1] and len(state["audit_logs"]) == 1
    else:
        assert sum(r["is_active"] for r in state["ap_email_intake_addresses"]) == 1
        assert len(state["audit_logs"]) == (3 if action == "rotate" else 1)


def wait_for(api,condition):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if int(api.sql(f"select count(*) from pg_stat_activity where {condition};").strip()):
            return
        time.sleep(0.01)
    pytest.fail("Expected lock contention was not observed")


@pytest.mark.parametrize("action",["seed","select","email"])
def test_wall_clock_mfa_is_checked_after_observed_blocking_lock(api,action):
    marker = "closure-holder-" + str(uuid4())
    lock = {"seed":f"select pg_advisory_xact_lock(hashtextextended('{api.org}:manual-chart-of-accounts',0));",
            "select":f"select id from public.documents where id='{api.doc}' for update;",
            "email":f"select pg_advisory_xact_lock(hashtextextended('ap_email_intake_addresses:{api.org}',0));"}[action]
    before = snapshot(api)
    api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()","clock_timestamp()-interval '299 seconds'")
    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(api.sql,f"select set_config('application_name','{marker}',false); begin; {lock} select pg_sleep(2); commit;")
        wait_for(api,f"application_name='{marker}' and wait_event='PgSleep'")
        pending = pool.submit(call,api,action)
        wait_for(api,"position('select public.ticket4_' in query)>0 and wait_event_type='Lock'")
        holder.result(timeout=5)
        response = pending.result(timeout=5)
    assert response.status_code == 403,(response.text,api.db.error)
    assert snapshot(api) == before


def test_selection_waits_for_finance_child_then_rejects_instead_of_resetting(api):
    marker = "closure-child-" + str(uuid4())
    with ThreadPoolExecutor(max_workers=2) as pool:
        child = pool.submit(api.sql,f"""select set_config('application_name','{marker}',false); begin;
insert into public.invoice_codings(id,org_id,document_id) values(gen_random_uuid(),'{api.org}','{api.doc}');
select pg_sleep(1); commit;""")
        wait_for(api,f"application_name='{marker}' and wait_event='PgSleep'")
        pending = pool.submit(call,api,"select")
        wait_for(api,"position('select public.ticket4_select_ap_invoice' in query)>0 and wait_event_type='Lock'")
        child.result(timeout=5)
        response = pending.result(timeout=5)
    assert response.status_code == 409
    state = json.loads(snapshot(api))
    assert state["audit_logs"] is None and not next(r for r in state["documents"] if r["id"] == str(api.doc))["ap_enabled"]


def test_seed_and_existing_manual_writer_share_the_same_serialization(api):
    barrier = Barrier(2)
    def manual():
        barrier.wait(timeout=5)
        try:
            return LocalRpcBridge(api.sql,api.actor).rpc("ticket4_mutate_chart_of_account",{
                "p_org_id":str(api.org),"p_actor_id":str(api.actor),"p_action":"create","p_account_id":None,
                "p_payload":{"account_code":"1000","account_name":"Manual cash"},
            }).execute().data
        except RuntimeError as error:
            return getattr(error,"code")
    def seed():
        barrier.wait(timeout=5)
        return invoke(api,"seed")
    with ThreadPoolExecutor(max_workers=2) as pool:
        m,s = pool.submit(manual),pool.submit(seed)
        manual_result,seed_result = m.result(timeout=5),s.result(timeout=5)
    state = json.loads(snapshot(api))
    assert len(state["chart_of_accounts"]) == len(STARTER_ACCOUNTS)
    assert sum(r["account_code"] == "1000" for r in state["chart_of_accounts"]) == 1
    assert seed_result["created"] == len(STARTER_ACCOUNTS)-(0 if manual_result == "23505" else 1)


@pytest.mark.parametrize("role",["anon","service_role"])
def test_closure_and_legacy_email_functions_cannot_bypass_caller_boundary(api,role):
    signatures = ["ticket4_seed_chart_of_accounts(uuid,uuid)","ticket4_select_ap_invoice(uuid,uuid,uuid)",
                  "ticket4_manage_ap_email_address(uuid,uuid,text,boolean)","manage_ap_email_intake_address(uuid,uuid,text,boolean)"]
    api.sql("do $$ begin " + "".join(f"assert not has_function_privilege('{role}','public.{s}','execute');" for s in signatures) + "end $$;")
    with pytest.raises(AssertionError,match="permission denied for function"):
        api.sql(f"begin; set local role {role}; select public.ticket4_seed_chart_of_accounts('{api.org}','{api.actor}'); commit;")


def test_replay_preserves_all_rows_and_auth_only_pinned_function_definitions(api):
    for action in ("seed","select","email"):
        assert call(api,action).status_code == 200
    before = snapshot(api)
    for name in sorted(MIGRATIONS):
        api.sql((ROOT / "migrations" / name).read_text())
    assert snapshot(api) == before
    api.sql("""do $$ declare name text; begin
foreach name in array array['ticket4_seed_chart_of_accounts(uuid,uuid)','ticket4_select_ap_invoice(uuid,uuid,uuid)',
'ticket4_manage_ap_email_address(uuid,uuid,text,boolean)'] loop
 assert has_function_privilege('authenticated','public.'||name,'execute');
 assert (select prosecdef and proconfig=array['search_path=pg_catalog, public'] from pg_proc where oid=('public.'||name)::regprocedure);
end loop;
assert not has_function_privilege('authenticated','public.manage_ap_email_intake_address(uuid,uuid,text,boolean)','execute');
end $$;""")


@pytest.mark.parametrize("action",["seed","select","email","rotate"])
@pytest.mark.parametrize("kind",["empty","null","foreign"])
def test_bad_rpc_responses_fail_closed_without_fallback(api,monkeypatch,action,kind):
    value = {"empty":{},"null":None,"foreign":{"document_id":str(api.foreign_doc),"selected":True,
        "ap_enabled":True,"id":str(uuid4()),"org_id":str(api.foreign_org),"is_active":True,
        "email_address":"invoices+synthetic@example.test","created":-1,"skipped":25}}[kind]
    monkeypatch.setattr(api.db,"rpc",lambda *_args: SimpleNamespace(execute=lambda: SimpleNamespace(data=value)))
    before = snapshot(api)
    response = call(api,action)
    assert response.status_code >= 400 and str(api.foreign_org) not in response.text
    assert snapshot(api) == before


@pytest.mark.parametrize("enabled",[False,True])
def test_early_selection_initializes_missing_ap_state_with_an_audit(api,enabled):
    api.sql(f"update public.documents set ap_enabled={'true' if enabled else 'false'},ap_status=null where id='{api.doc}';")
    response = call(api,"select")
    assert response.status_code == 200 and response.json()["ap_status"] == "received"
    state = json.loads(snapshot(api))
    assert state["audit_logs"][0]["old_values"]["ap_status"] is None
    assert state["audit_logs"][0]["new_values"]["ap_status"] == "received"


@pytest.mark.parametrize("action,value",[
    ("seed",{"created":24,"skipped":0,"unexpected":"foreign data"}),
    ("select",{"selected":True,"ap_enabled":True}),
    ("email",{"email_address":"malformed@@example.test","is_active":True}),
])
def test_incomplete_or_extra_success_fields_are_not_accepted(api,monkeypatch,action,value):
    result = {"id":str(uuid4()),"org_id":str(api.org),"document_id":str(api.doc),**value}
    if action == "seed":
        result = value
    monkeypatch.setattr(api.db,"rpc",lambda *_args: SimpleNamespace(execute=lambda: SimpleNamespace(data=result)))
    assert call(api,action).status_code >= 400
