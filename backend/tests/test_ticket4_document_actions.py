"""Document action HTTP -> real service -> private PostgreSQL RPC.

Only transport/auth dependency seams are replaced; SQL guards are the actual
shared definitions. This is not PostgREST, hosted schema, queue or worker proof.
"""
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import importlib
import json
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from postgrest.exceptions import APIError

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_ac7_vendor_crud import SCHEMA as VENDOR_SCHEMA
from tests.test_ticket4_capture_postgres import SCHEMA as CAPTURE_SCHEMA

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261202_ticket4_zzzz_document_actions.sql"


@pytest.fixture(scope="module")
def actions_db(postgres):
    postgres(VENDOR_SCHEMA + CAPTURE_SCHEMA + """
alter table public.documents add column human_review_status text default 'pending',
 add column capture_status text default 'complete',
 add column archived_at timestamptz,add column archived_by uuid,add column archive_reason text;
alter table public.audit_logs add column metadata jsonb,add column request_id text;
create table public.document_analyses(id uuid primary key,org_id uuid,document_id uuid,
 reviewed_by uuid,reviewed_at timestamptz,final_decision text);
grant usage on schema public,auth to authenticated;
""")
    guards = (ROOT / "migrations/20261202_ticket4_z_caller_permissions.sql").read_text()
    postgres(guards[guards.index("create or replace function public.ticket4_has_permission"):
                    guards.index("-- Guard the existing function body")])
    postgres((ROOT / "migrations/20261202_ticket4_audit_envelope.sql").read_text())
    postgres((ROOT / "migrations/20261202_ticket4_zzz_document_capture_audit.sql").read_text())
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    # Transport adapter catches SQLSTATE without weakening the application RPC.
    postgres("""
create function public.test_document_action_call(o uuid,d uuid,a uuid,act text,reason text)
returns jsonb language plpgsql as $$
declare result jsonb;
begin
 result:=public.ticket4_document_action(o,d,a,act,reason);
 return jsonb_build_object('data',result);
exception when others then return jsonb_build_object('error',SQLSTATE);
end $$;
grant execute on function public.test_document_action_call(uuid,uuid,uuid,text,text) to authenticated;
""")
    return postgres


@pytest.fixture
def api(actions_db, monkeypatch):
    from app.routers import documents
    org, actor, doc, foreign_org, foreign_doc, analysis = [uuid4() for _ in range(6)]
    actions_db(f"""
insert into public.organizations values('{org}'),('{foreign_org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.documents(id,org_id,total_amount) values('{doc}','{org}',100),('{foreign_doc}','{foreign_org}',999);
insert into public.document_analyses values('{analysis}','{org}','{doc}',null,null,null);
""")
    calls = []
    claims = {"role": "authenticated", "sub": str(actor), "aal": "aal2",
              "amr": [{"method": "totp", "timestamp": int(time.time())}]}

    class Database:
        def table(self, name):
            raise AssertionError(f"Unaudited table access in action route: {name}")

        def rpc(self, name, params):
            assert name == "ticket4_document_action"
            calls.append((name, params.copy()))
            def quote(value):
                return "null" if value is None else "'" + str(value).replace("'", "''") + "'"
            def execute():
                values = [params[k] for k in ("p_org_id", "p_document_id", "p_actor_id", "p_action", "p_reason")]
                output = actions_db("begin; set local role authenticated;" +
                    "select set_config('request.jwt.claim.role','authenticated',true);" +
                    f"select set_config('request.jwt.claim.sub','{claims['sub']}',true);" +
                    f"select set_config('request.jwt.claims',{quote(json.dumps(claims))},true);" +
                    "select public.test_document_action_call(" + ",".join(map(quote, values)) + "); commit;")
                result = next(json.loads(line) for line in output.splitlines() if line.startswith('{"data"') or line.startswith('{"error"'))
                if "error" in result:
                    raise APIError({"code": result["error"], "message": "database action denied"})
                return SimpleNamespace(data=result["data"])
            return SimpleNamespace(execute=execute)

    db = Database()
    monkeypatch.setattr(documents, "get_supabase", lambda: db)
    try:
        service = importlib.import_module("app.services.document.document_action_service")
    except ModuleNotFoundError:
        service = None
    if service:
        monkeypatch.setattr(service, "get_supabase", lambda: db)
    def forbidden(*_args, **_kwargs):
        raise AssertionError("No legacy mutation fallback or unverified dispatch")
    monkeypatch.setattr(documents, "_schedule_ocr", forbidden)
    monkeypatch.setattr(documents, "get_container", forbidden)
    app = FastAPI()
    app.include_router(documents.router)
    app.dependency_overrides[documents.get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[documents.require_verified_user] = lambda: None
    app.dependency_overrides[documents.get_org_context] = lambda: SimpleNamespace(org_id=org)
    for route in documents.router.routes:
        for dependency in route.dependant.dependencies:
            if dependency.call not in app.dependency_overrides:
                app.dependency_overrides[dependency.call] = lambda: None
    state = SimpleNamespace(db=actions_db, org=org, actor=actor, doc=doc,
                            foreign_doc=foreign_doc, analysis=analysis, calls=calls, claims=claims)
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            state.client = client
            yield state
    finally:
        actions_db(f"""
delete from public.audit_logs where org_id in ('{org}','{foreign_org}');
delete from public.document_analyses where org_id in ('{org}','{foreign_org}');
delete from public.documents where org_id in ('{org}','{foreign_org}');
delete from public.org_members where org_id='{org}';
delete from public.organizations where id in ('{org}','{foreign_org}');
""")


def test_http_intake_acceptance_is_audited_not_financial_approval(api):
    response = api.client.post(f"/documents/{api.doc}/review?decision=approve")
    assert response.status_code == 200, response.text
    assert response.json()["financial_approval"] is False
    assert response.json()["deleted"] is False
    assert api.calls == [("ticket4_document_action", {
        "p_org_id": str(api.org), "p_document_id": str(api.doc), "p_actor_id": str(api.actor),
        "p_action": "accept", "p_reason": None,
    })]
    api.db(f"""do $$ begin
 assert (select human_review_status='accepted' and status='needs_review' and ap_status='received'
  and not ap_enabled and total_amount=100 from public.documents where id='{api.doc}');
 assert (select final_decision is null and reviewed_at is null and reviewed_by is null
  from public.document_analyses where id='{api.analysis}');
 assert (select count(*)=1 from public.audit_logs where org_id='{api.org}' and user_id='{api.actor}'
  and resource_id='{api.doc}' and action='document.intake_accepted'
  and old_values->>'human_review_status'='pending' and new_values->>'human_review_status'='accepted'
  and not ai_triggered);
end $$;""")


@pytest.mark.parametrize("action", ["decline", "archive"])
def test_http_archival_is_soft_reasoned_audited_and_idempotent(api, action):
    url = (f"/documents/{api.doc}/review?decision=reject&reason=Synthetic+decline"
           if action == "decline" else f"/documents/{api.doc}?reason=Synthetic+archive")
    request = api.client.post if action == "decline" else api.client.delete
    response = request(url)
    assert response.status_code == (200 if action == "decline" else 204), response.text
    if action == "decline":
        assert response.json()["deleted"] is False and response.json()["archived"] is True
    assert api.calls[-1][1]["p_action"] == action
    snapshot = api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';")
    again = request(url)
    assert again.status_code == response.status_code, again.text
    assert api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';") == snapshot
    api.db(f"""do $$ begin
 assert (select is_archived and archived_by='{api.actor}' and archived_at is not null
  and archive_reason='Synthetic {action}' and status='needs_review' and ap_status='received'
  and total_amount=100 and human_review_status='{'declined' if action == 'decline' else 'pending'}'
  from public.documents where id='{api.doc}');
 assert (select count(*)=1 from public.audit_logs where resource_id='{api.doc}'
  and user_id='{api.actor}' and action='document.{'intake_declined' if action == 'decline' else 'archived'}'
  and old_values->>'is_archived'='false' and new_values->>'is_archived'='true'
  and new_values->>'archive_reason'='Synthetic {action}');
 assert (select final_decision is null from public.document_analyses where id='{api.analysis}');
end $$;""")


@pytest.mark.parametrize("action", ["accept", "decline", "archive"])
def test_http_audit_failure_cannot_leave_partial_document_action(api, action):
    before = api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';")
    api.db("""create function public.reject_document_action_audit() returns trigger language plpgsql
 as $$ begin raise exception 'audit unavailable'; end $$;
 create trigger reject_document_action_audit before insert on public.audit_logs
 for each row execute function public.reject_document_action_audit();""")
    try:
        url = (f"/documents/{api.doc}?reason=Archive" if action == "archive" else
               f"/documents/{api.doc}/review?decision={'approve' if action == 'accept' else 'reject'}&reason=Decline")
        response = api.client.delete(url) if action == "archive" else api.client.post(url)
        assert response.status_code == 500, response.text
        assert api.calls[-1][1]["p_action"] == action
        assert api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';") == before
        api.db(f"do $$ begin assert not exists(select 1 from public.audit_logs where resource_id='{api.doc}'); end $$;")
    finally:
        api.db("drop trigger reject_document_action_audit on public.audit_logs; drop function public.reject_document_action_audit();")


@pytest.mark.parametrize("endpoint", ["analyze", "retry-processing", "ocr"])
def test_a_processing_request_is_dispatched_or_refused_without_mutating(api, endpoint):
    """Ticket 54 made the dispatch contract explicit; the invariant did not change.

    A processing request either commits a transition into the queue state the workers poll
    (`pending` for extraction, `ocr_complete` for analysis) or refuses and changes nothing.
    A document that has not finished capture, or that has not failed, is refused.
    """

    before = api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';")
    response = api.client.post(f"/documents/{api.doc}/{endpoint}")
    assert response.status_code == 409, response.text
    # The refusal text itself is asserted end to end in
    # `tests/test_authoritative_document_dispatch.py`, where the real RPC runs; this harness
    # masks the database message, so it asserts the status and the no-mutation invariant.
    assert response.json()["detail"]
    assert api.calls[-1][1]["p_action"] == ("retry" if endpoint == "retry-processing" else "analyze")
    assert api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';") == before
    api.db(f"do $$ begin assert not exists(select 1 from public.audit_logs where resource_id='{api.doc}'); end $$;")


@pytest.mark.parametrize("endpoint", ["review?decision=approve", "review?decision=reject&reason=Decline",
                                      "analyze", "retry-processing", "ocr", "archive"])
def test_action_http_foreign_and_missing_documents_have_identical_denial(api, endpoint):
    responses = []
    for doc in (api.foreign_doc, uuid4()):
        url = f"/documents/{doc}" + ("?reason=Archive" if endpoint == "archive" else f"/{endpoint}")
        response = api.client.delete(url) if endpoint == "archive" else api.client.post(url)
        responses.append((response.status_code, response.json()))
    assert responses[0] == responses[1] == (404, {"detail": "Document not found"})


@pytest.mark.parametrize("denial", ["forged", "inactive", "aal1", "stale_mfa", "viewer", "revoked_profile"])
@pytest.mark.parametrize("action", ["accept", "decline", "archive"])
def test_http_rechecks_actual_current_permission_identity_and_mfa(api, denial, action):
    if denial == "forged":
        api.claims["sub"] = str(uuid4())
    elif denial == "inactive":
        api.db(f"update public.org_members set is_active=false where user_id='{api.actor}';")
    elif denial == "aal1":
        api.claims.update(aal="aal1", amr=[])
    elif denial == "stale_mfa":
        api.claims["amr"][0]["timestamp"] = 0
    elif denial == "viewer":
        api.db(f"update public.org_members set role='viewer' where user_id='{api.actor}';")
    elif denial == "revoked_profile":
        api.db(f"""insert into public.organization_roles(id,org_id,permissions,is_active)
 values('{api.actor}','{api.org}','["documents:edit","documents:delete"]',false);
 update public.org_members set role='viewer',access_role_id='{api.actor}' where user_id='{api.actor}';""")
    before = api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';")
    url = (f"/documents/{api.doc}?reason=Archive" if action == "archive" else
           f"/documents/{api.doc}/review?decision={'approve' if action == 'accept' else 'reject'}&reason=Decline")
    response = api.client.delete(url) if action == "archive" else api.client.post(url)
    assert response.status_code == 403, response.text
    assert api.db(f"select to_jsonb(d) from public.documents d where id='{api.doc}';") == before
    api.db(f"do $$ begin assert not exists(select 1 from public.audit_logs where resource_id='{api.doc}'); end $$;")
    if denial == "revoked_profile":
        api.db(f"delete from public.organization_roles where id='{api.actor}';")


@pytest.mark.parametrize("relation", ["approval_workflows", "document_match_allocations", "invoice_codings",
                                      "payment_instructions", "vendor_credit_applications"])
def test_archival_cannot_be_followed_by_new_financial_child(actions_db, relation):
    from tests.test_ticket4_capture_postgres import FIXTURE
    values = "gen_random_uuid(),org,doc" + (",'pending'" if relation != "vendor_credit_applications" else "")
    actions_db("begin; do $$" + FIXTURE + f"""
 result:=public.ticket4_document_action(org,doc,actor,'archive','Synthetic archive');
 begin
  insert into public.{relation} values({values});
  raise exception 'Expected archived parent denial';
 exception when object_not_in_prerequisite_state then null; end;
 assert not exists(select 1 from public.{relation} where document_id=doc);
 assert (select count(*)=1 from public.audit_logs where resource_id=doc);
end $$; rollback;""")


@pytest.mark.parametrize("action", ["accept", "decline", "archive"])
@pytest.mark.parametrize("setup", [
 "update public.documents set status='approved' where id=doc;",
 "update public.documents set status='in_approval' where id=doc;",
 "update public.documents set status='quarantined' where id=doc;",
 "update public.documents set status='pending' where id=doc;",
 "update public.documents set status='ocr_running' where id=doc;",
 "update public.documents set status='analysis_running' where id=doc;",
 "update public.documents set capture_status='pending' where id=doc;",
 "update public.documents set intelligence_status='queued' where id=doc;",
 "update public.documents set ap_enabled=true where id=doc;",
 "update public.documents set ap_status='approved' where id=doc;",
 "update public.documents set ap_status='synced_to_erp' where id=doc;",
 "update public.documents set erp_bill_id='posted' where id=doc;",
 "insert into public.approval_workflows values(gen_random_uuid(),org,doc,'pending');",
 "insert into public.document_match_allocations values(gen_random_uuid(),org,doc,'allocated');",
 "insert into public.invoice_codings values(gen_random_uuid(),org,doc,'draft');",
 "insert into public.payment_instructions values(gen_random_uuid(),org,doc,'requested');",
 "insert into public.vendor_credit_applications values(gen_random_uuid(),org,doc);",
])
def test_advanced_active_and_financially_linked_actions_are_blocked(actions_db, action, setup):
    from tests.test_ticket4_capture_postgres import FIXTURE
    actions_db("begin; do $$" + FIXTURE + setup + f"""
 select to_jsonb(d) into before_doc from public.documents d where id=doc;
 begin
  perform public.ticket4_document_action(org,doc,actor,'{action}','Synthetic reason');
  raise exception 'Expected unsupported state denial';
 exception when object_not_in_prerequisite_state then null; end;
 assert (select to_jsonb(d)=before_doc from public.documents d where id=doc);
 assert not exists(select 1 from public.audit_logs where resource_id=doc);
end $$; rollback;""")


def test_accepting_without_ai_analysis_never_sets_approved(api):
    api.db(f"delete from public.document_analyses where id='{api.analysis}';")
    response = api.client.post(f"/documents/{api.doc}/review?decision=approve")
    assert response.status_code == 200, response.text
    api.db(f"""do $$ begin
 assert (select status='needs_review' and ap_status='received' and human_review_status='accepted'
 from public.documents where id='{api.doc}');
end $$;""")


@pytest.mark.parametrize("action", ["decline", "archive"])
@pytest.mark.parametrize("reason", ["", "   ", "x" * 1001])
def test_archival_requires_bounded_explicit_reason(actions_db, action, reason):
    from tests.test_ticket4_capture_postgres import FIXTURE
    actions_db("begin; do $$" + FIXTURE + f"""
 begin
  perform public.ticket4_document_action(org,doc,actor,'{action}','{reason}');
  raise exception 'Expected reason denial';
 exception when invalid_parameter_value then null; end;
 assert (select not is_archived from public.documents where id=doc);
 assert not exists(select 1 from public.audit_logs where resource_id=doc);
end $$; rollback;""")


def test_document_action_acl_definer_and_service_identity_denial(actions_db):
    from tests.test_ticket4_capture_postgres import FIXTURE
    actions_db("begin; do $$" + FIXTURE + """
 assert (select prosecdef and proconfig=array['search_path=pg_catalog, public']
 from pg_proc where oid='public.ticket4_document_action(uuid,uuid,uuid,text,text)'::regprocedure);
 assert has_function_privilege('authenticated','public.ticket4_document_action(uuid,uuid,uuid,text,text)','execute');
 assert not has_function_privilege('anon','public.ticket4_document_action(uuid,uuid,uuid,text,text)','execute');
 assert not has_function_privilege('service_role','public.ticket4_document_action(uuid,uuid,uuid,text,text)','execute');
 assert not has_table_privilege('authenticated','public.documents','insert,update,delete,truncate');
 perform set_config('request.jwt.claim.role','service_role',true);
 begin
  perform public.ticket4_document_action(org,doc,actor,'accept',null);
  raise exception 'Expected service identity denial';
 exception when insufficient_privilege then null; end;
 execute 'set local role service_role';
 begin
  perform public.ticket4_document_action(org,doc,actor,'accept',null);
  raise exception 'Expected service ACL denial';
 exception when insufficient_privilege then null; end;
 execute 'reset role';
end $$; rollback;""")


@pytest.mark.parametrize("relation", ["approval_workflows", "document_match_allocations", "invoice_codings",
                                      "payment_instructions", "vendor_credit_applications"])
@pytest.mark.parametrize("first", ["child", "archive"])
def test_finance_child_and_archival_serialize_both_directions(actions_db, relation, first):
    from concurrent.futures import ThreadPoolExecutor
    org, actor, doc, child = [uuid4() for _ in range(4)]
    name = f"document-action-race-{child}"
    actions_db(f"""
insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
 values(gen_random_uuid(),'{org}','{actor}','admin',true);
insert into public.documents(id,org_id,total_amount) values('{doc}','{org}',100);
""")
    auth = f"""
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','{actor}',true);
select set_config('request.jwt.claims',jsonb_build_object('aal','aal2','amr',
 jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from clock_timestamp())::bigint)))::text,true);
"""
    values = f"'{child}','{org}','{doc}'" + (",'pending'" if relation != "vendor_credit_applications" else "")
    add = f"insert into public.{relation} values({values});"
    archive = f"perform public.ticket4_document_action('{org}','{doc}','{actor}','archive','Synthetic archive');"
    leading = add if first == "child" else "do $$ begin " + archive + " end $$;"
    trailing = archive if first == "child" else add
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(actions_db, f"begin; set application_name='{name}';" + auth + leading + "select pg_sleep(0.5); commit;")
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if actions_db(f"select exists(select 1 from pg_stat_activity where application_name='{name}' and wait_event='PgSleep');").strip() == "t":
                    break
                time.sleep(0.01)
            else:
                pytest.fail("Leading transaction did not acquire its parent lock")
            actions_db("begin; set local lock_timeout='3s';" + auth + "do $$ begin begin " + trailing + """
 raise exception 'Expected serialized conflict';
 exception when object_not_in_prerequisite_state then null; end; end $$; commit;""")
            future.result(timeout=10)
        actions_db(f"""do $$ begin
 assert (select is_archived={str(first == 'archive').lower()} from public.documents where id='{doc}');
 assert (select count(*)={1 if first == 'child' else 0} from public.{relation} where document_id='{doc}');
 assert (select count(*)={1 if first == 'archive' else 0} from public.audit_logs where resource_id='{doc}');
end $$;""")
    finally:
        actions_db(f"""
delete from public.{relation} where document_id='{doc}';
delete from public.audit_logs where org_id='{org}';
delete from public.documents where org_id='{org}';
delete from public.org_members where org_id='{org}';
delete from public.organizations where id='{org}';
""")


def test_action_migration_replay_preserves_acl_and_existing_capture(actions_db):
    actions_db("""begin;
create temporary table document_action_bodies as select oid,prosrc,proacl from pg_proc
 where proname in ('ticket4_document_action','ticket4_update_document_capture');
""" + MIGRATION.read_text() + """
do $$ begin
 assert not exists(select 1 from document_action_bodies b join pg_proc p using(oid)
 where b.prosrc is distinct from p.prosrc or b.proacl is distinct from p.proacl);
end $$; rollback;""")


@pytest.mark.parametrize("action", ["accept", "decline", "archive"])
def test_unknown_document_status_does_not_authorize_an_intake_action(actions_db, action):
    from tests.test_ticket4_capture_postgres import FIXTURE
    actions_db("begin; do $$" + FIXTURE + f"""
 update public.documents set status=null where id=doc;
 begin
  perform public.ticket4_document_action(org,doc,actor,'{action}','Synthetic reason');
  raise exception 'Expected unknown status denial';
 exception when object_not_in_prerequisite_state then null; end;
 assert (select not is_archived and human_review_status='pending' from public.documents where id=doc);
 assert not exists(select 1 from public.audit_logs where resource_id=doc);
end $$; rollback;""")


@pytest.mark.parametrize("action", ["accept", "decline", "archive"])
def test_document_action_composes_with_real_audit_envelope(actions_db, action):
    from tests.test_ticket4_capture_postgres import FIXTURE
    actions_db("begin; do $$" + FIXTURE + f"""
 perform set_config('request.headers','{{"x-request-id":"document-action-integration","authorization":"do-not-log"}}',true);
 perform public.ticket4_document_action(org,doc,actor,'{action}','Synthetic reason');
 assert coalesce((select request_id='document-action-integration' and metadata->>'source'='api'
  and metadata->>'actor_type'='user' and metadata->>'outcome'='success'
  and metadata->>'reason'='{'Human intake acceptance only; not financial approval' if action == 'accept' else 'Synthetic reason'}'
  and metadata::text not like '%do-not-log%'
  from public.audit_logs where resource_id=doc),false);
end $$; rollback;""")
