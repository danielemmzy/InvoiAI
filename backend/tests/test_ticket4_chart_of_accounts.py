"""Manual COA HTTP -> caller RPC -> real disposable PostgreSQL audit boundary."""
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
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
MIGRATION = ROOT / "migrations/20261203_ticket4_manual_chart_of_accounts.sql"


@pytest.fixture(scope="module")
def coa_db(gl_db):
    gl_db("""
alter table public.chart_of_accounts alter column id set default gen_random_uuid();
alter table public.chart_of_accounts add column account_type text default 'expense',
 add column account_subtype text, add column external_id text, add column source text;
alter table public.audit_logs add column metadata jsonb, add column request_id text;
alter table public.invoice_codings add foreign key (gl_account_id) references public.chart_of_accounts(id);
""")
    gl_db((ROOT / "migrations/20261202_ticket4_audit_envelope.sql").read_text())
    if MIGRATION.exists():
        gl_db(MIGRATION.read_text())
    return gl_db


@pytest.fixture
def api(coa_db, monkeypatch):
    org, actor, account, foreign_org, foreign_account = [uuid4() for _ in range(5)]
    coa_db(f"""
insert into public.organizations values('{org}'),('{foreign_org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.chart_of_accounts(id,org_id,account_code,account_name,source)
 values('{account}','{org}','4000','Synthetic office','manual'),
 ('{foreign_account}','{foreign_org}','9000','Foreign account','manual');
""")
    bridge = LocalRpcBridge(coa_db, actor)
    monkeypatch.setattr(ap, "db", lambda: bridge)
    invalidated = []

    async def invalidate(_self, org_id):
        invalidated.append(org_id)

    monkeypatch.setattr(ap.ChartOfAccountsService, "invalidate", invalidate)
    ctx = SimpleNamespace(org_id=org, user_id=str(actor), permissions={"finance:manage"})
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            yield SimpleNamespace(client=client, sql=coa_db, db=bridge, ctx=ctx,
                                  org=org, actor=actor, account=account,
                                  foreign_org=foreign_org, foreign_account=foreign_account,
                                  invalidated=invalidated)
    finally:
        coa_db(f"""
delete from public.invoice_codings where org_id='{org}';
delete from public.audit_logs where org_id in ('{org}','{foreign_org}');
delete from public.chart_of_accounts where org_id in ('{org}','{foreign_org}');
delete from public.org_members where org_id='{org}';
delete from public.organization_roles where org_id='{org}';
delete from public.organizations where id in ('{org}','{foreign_org}');
""")


def change(api, action, *, target=None, **body):
    path = "/ap/chart-of-accounts"
    if action == "create":
        return api.client.post(path, json={"account_code": "5000", "account_name": "Synthetic travel", **body})
    path += f"/{target or api.account}"
    if action == "update":
        return api.client.patch(path, json={"account_name": "Updated synthetic", **body})
    return api.client.delete(path)


def snapshot(api):
    return api.sql("select jsonb_build_object(" + ",".join(
        f"'{name}',(select jsonb_agg(to_jsonb(t) order by id) from public.{name} t)"
        for name in ("chart_of_accounts", "invoice_codings", "audit_logs")
    ) + ");").strip()


def test_create_uses_only_caller_rpc_and_commits_real_audit(api):
    response = change(api, "create", account_code=" 5000 ", account_name=" Synthetic travel ",
                      org_id=str(api.foreign_org), actor_id=str(uuid4()), source="forged")
    assert response.status_code == 200, (response.text, api.db.error)
    saved = response.json()
    assert saved["org_id"] == str(api.org) and saved["source"] == "manual"
    assert saved["account_code"] == "5000" and saved["account_name"] == "Synthetic travel"
    rows = json.loads(api.sql(f"select jsonb_agg(to_jsonb(a)) from public.audit_logs a where resource_id='{saved['id']}';"))
    assert len(rows) == 1
    audit = rows[0]
    assert audit["action"] == "ap.chart_of_account_created"
    assert audit["resource_type"] == "chart_of_account" and audit["org_id"] == str(api.org)
    assert audit["user_id"] == str(api.actor) and audit["old_values"] == {}
    assert audit["new_values"] == saved and audit["metadata"]["source"] == "api"
    assert audit["metadata"]["correlation_id"] == audit["request_id"]
    assert audit["metadata"]["outcome"] == "success"
    assert api.invalidated == [api.org]
    assert len(api.db.calls) == 1
    assert api.db.calls[0][1]["p_org_id"] == str(api.org)
    assert api.db.calls[0][1]["p_actor_id"] == str(api.actor)


@pytest.mark.parametrize("action,event", [
    ("update", "ap.chart_of_account_updated"),
    ("deactivate", "ap.chart_of_account_deactivated"),
])
def test_existing_account_change_preserves_coding_history_and_audits(api, action, event):
    api.sql(f"""insert into public.invoice_codings(org_id,gl_account_id,gl_account_code,gl_account_name,status)
 values('{api.org}','{api.account}','4000','Synthetic office','approved');""")
    before = json.loads(snapshot(api))
    response = change(api, action)
    assert response.status_code == 200, (response.text, api.db.error)
    after = json.loads(snapshot(api))
    assert after["invoice_codings"] == before["invoice_codings"]
    own_before = next(r for r in before["chart_of_accounts"] if r["id"] == str(api.account))
    own_after = next(r for r in after["chart_of_accounts"] if r["id"] == str(api.account))
    audit = after["audit_logs"][0]
    assert audit["action"] == event and audit["old_values"] == own_before
    assert audit["new_values"] == own_after and audit["user_id"] == str(api.actor)
    assert audit["resource_id"] == str(api.account) and audit["org_id"] == str(api.org)
    if action == "update":
        assert response.json() == own_after and own_after["account_name"] == "Updated synthetic"
    else:
        assert response.json() == {"id": str(api.account), "is_active": False}
        assert own_after["is_active"] is False
    assert api.invalidated == [api.org]


@pytest.mark.parametrize("action", ["create", "update", "deactivate"])
@pytest.mark.parametrize("denial", ["forged", "inactive", "permission", "aal1", "stale_mfa", "missing_mfa", "revoked_profile"])
def test_current_authority_and_mfa_are_rechecked_before_every_write(api, action, denial):
    if denial == "forged":
        api.db.claims["sub"] = str(uuid4())
    elif denial == "aal1":
        api.db.claims["aal"] = "aal1"
    elif denial == "stale_mfa":
        api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()", "clock_timestamp()-interval '6 minutes'")
    elif denial == "missing_mfa":
        api.db.extra_claims_sql = ""
    elif denial == "inactive":
        api.sql(f"update public.org_members set is_active=false where user_id='{api.actor}';")
    elif denial == "permission":
        api.sql(f"update public.org_members set role='viewer' where user_id='{api.actor}';")
    else:
        profile = uuid4()
        api.sql(f"insert into public.organization_roles values('{profile}','{api.org}','[\"finance:manage\"]',false); update public.org_members set role='viewer',access_role_id='{profile}' where user_id='{api.actor}';")
    before = snapshot(api)
    assert change(api, action).status_code == 403
    assert snapshot(api) == before and not api.invalidated


@pytest.mark.parametrize("action", ["update", "deactivate"])
def test_foreign_and_missing_accounts_have_identical_safe_denials(api, action):
    before = snapshot(api)
    responses = [change(api, action, target=target) for target in (api.foreign_account, uuid4())]
    assert [r.status_code for r in responses] == [404, 404]
    assert [r.json()["detail"]["message"] for r in responses] == ["Account not found."] * 2
    assert responses[0].json()["detail"]["code"] == responses[1].json()["detail"]["code"]
    assert all(str(api.foreign_account) not in r.text and "Foreign account" not in r.text for r in responses)
    assert snapshot(api) == before and not api.invalidated


@pytest.mark.parametrize("action", ["create", "update", "deactivate"])
@pytest.mark.parametrize("failure", ["audit_raise", "audit_suppress", "persist_raise", "persist_suppress"])
def test_audit_and_persistence_failures_never_report_success_or_leave_partial_state(api, action, failure):
    relation = "audit_logs" if failure.startswith("audit") else "chart_of_accounts"
    statement = "raise exception 'synthetic write unavailable';" if failure.endswith("raise") else "return null;"
    api.sql(f"""create function public.ticket4_test_reject_coa() returns trigger language plpgsql as $$
begin {statement} end $$;
create trigger ticket4_test_reject_coa before insert or update on public.{relation}
for each row execute function public.ticket4_test_reject_coa();""")
    before = snapshot(api)
    try:
        response = change(api, action)
        assert response.status_code >= 400, (response.text, api.db.error)
        assert snapshot(api) == before
        assert not api.invalidated
    finally:
        api.sql(f"drop trigger ticket4_test_reject_coa on public.{relation}; drop function public.ticket4_test_reject_coa();")


@pytest.mark.parametrize("action", ["create", "update", "deactivate"])
def test_retry_does_not_duplicate_audit_or_implicitly_replace_account(api, action):
    assert change(api, action).status_code == 200
    before = snapshot(api)
    assert change(api, action).status_code == (409 if action == "create" else 200)
    assert snapshot(api) == before


@pytest.mark.parametrize("action", ["create", "update", "deactivate"])
def test_http_permission_denial_does_not_even_call_persistence(api, action):
    api.ctx.permissions.clear()
    assert change(api, action).status_code == 403
    assert not api.db.calls and not api.invalidated


def rpc(api, action, payload=None, target=None):
    bridge = LocalRpcBridge(api.sql, api.actor)
    return bridge.rpc("ticket4_mutate_chart_of_account", {
        "p_org_id": str(api.org), "p_actor_id": str(api.actor), "p_action": action,
        "p_account_id": str(target or api.account) if action != "create" else None,
        "p_payload": payload if payload is not None else {},
    }).execute().data


@pytest.mark.parametrize("action,payload", [
    ("create", {}), ("create", []),
    ("create", {"account_code": "X" * 33, "account_name": "Test"}),
    ("create", {"account_code": "5000", "account_name": "Test", "org_id": "forged"}),
    ("update", {}), ("update", {"id": str(uuid4())}),
    ("update", {"source": "forged"}), ("update", {"external_id": "forged"}),
    ("update", {"is_active": None}), ("update", {"is_postable": "false"}),
    ("update", {"account_name": 123}), ("update", {"account_name": " "}),
    ("update", {"account_type": "forged"}), ("update", {"account_type": None}),
    ("deactivate", {"is_active": True}), ("delete", {}),
])
def test_direct_rpc_validates_allowlist_and_types_without_trusting_route(api, action, payload):
    before = snapshot(api)
    with pytest.raises(RuntimeError) as error:
        rpc(api, action, payload)
    assert error.value.code == "22023"
    assert snapshot(api) == before


@pytest.mark.parametrize("role", ["anon", "service_role"])
def test_function_acls_deny_noncaller_roles_even_with_matching_actor_claim(api, role):
    before = snapshot(api)
    claims = {**api.db.claims, "role": role}
    with pytest.raises(AssertionError, match="permission denied for function"):
        api.sql(f"""begin; set local role {role};
select set_config('request.jwt.claims',{sql_literal(claims)}::text,true);
select public.ticket4_mutate_chart_of_account('{api.org}','{api.actor}','deactivate','{api.account}','{{}}');
commit;""")
    assert snapshot(api) == before


def test_migration_replay_preserves_rows_acl_and_pinned_search_path(api):
    before = snapshot(api)
    api.sql(MIGRATION.read_text())
    assert snapshot(api) == before
    api.sql("""do $$ declare signature text:='public.ticket4_mutate_chart_of_account(uuid,uuid,text,uuid,jsonb)'; begin
assert has_function_privilege('authenticated',signature,'execute');
assert not has_function_privilege('anon',signature,'execute');
assert not has_function_privilege('service_role',signature,'execute');
assert not exists(select 1 from pg_proc p,aclexplode(p.proacl) a
 where p.oid=signature::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE');
assert (select prosecdef and proconfig=array['search_path=pg_catalog, public']
 from pg_proc where oid=signature::regprocedure);
assert not has_table_privilege('authenticated','public.chart_of_accounts','insert,update,delete,truncate');
end $$;""")


def test_custom_profile_grant_and_nullable_subtype_preserve_uneditable_fields(api):
    profile = uuid4()
    api.sql(f"""insert into public.organization_roles values('{profile}','{api.org}','["finance:manage"]',true);
update public.org_members set role='viewer',access_role_id='{profile}' where user_id='{api.actor}';
update public.chart_of_accounts set source='quickbooks',external_id='historical-id',account_subtype='Office' where id='{api.account}';""")
    response = change(api, "update", account_subtype=None, account_code=" 4100 ")
    assert response.status_code == 200, (response.text, api.db.error)
    assert response.json()["account_subtype"] is None
    assert response.json()["account_code"] == "4100"
    assert response.json()["source"] == "quickbooks" and response.json()["external_id"] == "historical-id"
    api.sql(f"update public.organization_roles set is_active=false where id='{profile}';")
    before = snapshot(api)
    assert change(api, "update", account_subtype=None, account_code="4100").status_code == 403
    assert snapshot(api) == before


def test_code_uniqueness_is_tenant_scoped(api):
    assert change(api, "create", account_code="9000").status_code == 200
    before = snapshot(api)
    assert change(api, "update", account_code="9000").status_code == 409
    assert snapshot(api) == before


@pytest.mark.parametrize("kind", ["create", "rename"])
def test_concurrent_code_conflicts_commit_only_one_write_and_audit(api, kind):
    other = uuid4()
    if kind == "rename":
        api.sql(f"insert into public.chart_of_accounts(id,org_id,account_code,account_name) values('{other}','{api.org}','4100','Other');")
    barrier = Barrier(2)

    def run(target):
        barrier.wait(timeout=5)
        try:
            return rpc(api, "create" if kind == "create" else "update",
                       {"account_code": "6000", "account_name": "Concurrent"}, target)
        except RuntimeError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, (api.account, other)))
    assert sum(isinstance(r, dict) for r in results) == 1
    assert results.count("23505") == 1
    api.sql(f"""do $$ begin
assert (select count(*)=1 from public.chart_of_accounts where org_id='{api.org}' and account_code='6000');
assert (select count(*)=1 from public.audit_logs where org_id='{api.org}'); end $$;""")


def test_concurrent_update_deactivate_audits_form_a_complete_snapshot_chain(api):
    before = json.loads(snapshot(api))
    original = next(row for row in before["chart_of_accounts"] if row["id"] == str(api.account))
    barrier = Barrier(2)

    def run(action):
        barrier.wait(timeout=5)
        return rpc(api, action, {"account_name": "Concurrent update"} if action == "update" else {})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, ("update", "deactivate")))
    assert all(isinstance(row, dict) for row in results)
    after = json.loads(snapshot(api))
    final = next(row for row in after["chart_of_accounts"] if row["id"] == str(api.account))
    assert final["is_active"] is False and final["account_name"] == "Concurrent update"
    audits = after["audit_logs"]
    assert len(audits) == 2
    first = next(a for a in audits if a["old_values"] == original)
    second = next(a for a in audits if a["id"] != first["id"])
    assert first["new_values"] == second["old_values"] and second["new_values"] == final


def wait_for_lock(api, *, waiting=False):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        count = api.sql(f"select count(*) from pg_locks where locktype='advisory' and granted is {'false' if waiting else 'true'};").strip()
        if int(count):
            return
        time.sleep(0.01)
    pytest.fail("Expected independent-session lock was not observed")


def test_mfa_is_rechecked_after_waiting_for_a_concurrent_writer(api):
    before = snapshot(api)
    api.db.extra_claims_sql = api.db.extra_claims_sql.replace("clock_timestamp()", "clock_timestamp()-interval '299 seconds'")
    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(api.sql, f"""begin;
select pg_advisory_xact_lock(hashtextextended('{api.org}:manual-chart-of-accounts',0));
select pg_sleep(2); commit;""")
        wait_for_lock(api)
        pending = pool.submit(change, api, "update")
        wait_for_lock(api, waiting=True)
        holder.result(timeout=5)
        response = pending.result(timeout=5)
    assert response.status_code == 403, (response.text, api.db.error)
    assert snapshot(api) == before and not api.invalidated


@pytest.mark.parametrize("action", ["create", "update", "deactivate"])
@pytest.mark.parametrize("response_kind", ["empty", "foreign", "null"])
def test_invalid_rpc_results_fail_closed_without_fallback_or_cache_invalidation(api, monkeypatch, action, response_kind):
    result = {"empty": {}, "foreign": {"id": str(api.foreign_account),
              "org_id": str(api.foreign_org), "is_active": False}, "null": None}[response_kind]
    monkeypatch.setattr(api.db, "rpc", lambda *_args: SimpleNamespace(
        execute=lambda: SimpleNamespace(data=result)))
    before = snapshot(api)
    response = change(api, action)
    assert response.status_code >= 400
    assert str(api.foreign_org) not in response.text
    assert snapshot(api) == before and not api.invalidated


def test_create_handles_typed_account_category_and_preserves_audit(api):
    # Legacy schemas can use an enum rather than text. Do not rely on an
    # implicit SQL text-to-enum assignment that PostgREST previously supplied.
    api.sql("""create type public.ticket4_test_account_type as enum ('asset','liability','equity','revenue','expense');
alter table public.chart_of_accounts alter column account_type drop default;
alter table public.chart_of_accounts alter column account_type type public.ticket4_test_account_type
 using account_type::public.ticket4_test_account_type;""")
    try:
        response = change(api, "create", account_type="asset")
        assert response.status_code == 200, (response.text, api.db.error)
        assert response.json()["account_type"] == "asset"
        api.sql(f"do $$ begin assert exists(select 1 from public.audit_logs where org_id='{api.org}' and new_values->>'account_type'='asset'); end $$;")
    finally:
        api.sql("""alter table public.chart_of_accounts alter column account_type type text using account_type::text;
alter table public.chart_of_accounts alter column account_type set default 'expense';
drop type public.ticket4_test_account_type;""")
