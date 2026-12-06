"""Without the trusted planner, submission must fail closed."""
from types import SimpleNamespace
from uuid import UUID, uuid4
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.core.auth import get_current_user, require_verified_user
from app.core.error_handler import register_error_handlers
from app.core.ocm import get_org_context
from app.routers import ap


@pytest.mark.parametrize("target",["own","foreign","missing"])
def test_submission_contract_gate_precedes_persistence_and_worker_effects(monkeypatch,target):
    touched = []
    def forbidden(*_args,**_kwargs):
        touched.append("side_effect_context")
        raise AssertionError("No partial persistence or dispatch before an atomic submission contract")
    monkeypatch.setattr(ap,"db",forbidden)
    monkeypatch.setattr(ap,"get_container",forbidden)

    org,actor,document = [uuid4() for _ in range(3)]
    ctx = SimpleNamespace(org_id=org,user_id=str(actor),permissions={"finance:manage"})
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda:ctx
    app.dependency_overrides[get_current_user] = lambda:SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda:None
    with TestClient(app,raise_server_exceptions=False) as client:
        response = client.post(f"/ap/documents/{document if target == 'own' else uuid4()}/submit-for-approval")
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "AP_HUMAN_WORKFLOW_UNAVAILABLE"
        assert not response.json()["detail"]["retryable"] and not touched
        ctx.permissions.clear()
        assert client.post(f"/ap/documents/{document}/submit-for-approval").status_code == 403
        assert not touched


@pytest.mark.anyio
async def test_fixed_ingress_preserves_caller_scope_and_ignores_client_plan(monkeypatch):
    import httpx
    from app.core import trusted_worker
    from app.core.supabase import request_uses_caller
    from app.routers import ap_submission

    org, actor, doc, workflow = [uuid4() for _ in range(4)]
    submitted = []

    class Planner:
        def __init__(self, *, attest):
            assert attest is ap_submission._attest
        async def submit(self, **context):
            assert request_uses_caller()
            submitted.append(context)
            return {"workflow_id": str(workflow), "submitted": True}

    monkeypatch.setattr(ap_submission, "APHumanWorkflowService", Planner)
    worker = FastAPI()
    worker.include_router(ap_submission.router, prefix="/api/v2")
    worker.add_middleware(trusted_worker.TrustedWorkerGate)
    worker.dependency_overrides[get_org_context] = lambda: SimpleNamespace(
        org_id=org, user_id=str(actor), permissions={"finance:manage"},
    )
    worker.dependency_overrides[require_verified_user] = lambda: None
    worker.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    monkeypatch.setattr(trusted_worker, "worker_transport", lambda: httpx.ASGITransport(app=worker))
    api = FastAPI()
    api.add_middleware(trusted_worker.PrivilegedIngressMiddleware)
    path = f"/api/v2/ap/documents/{doc}/submit-for-approval"
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api), base_url="http://api") as client:
        response = await client.post(path, headers={"Authorization": "Bearer synthetic-authenticated-caller"},
                                     json={"actor_id": str(uuid4()), "plan": {"approval": "forged"}})
    assert response.status_code == 200 and response.json()["workflow_id"] == str(workflow)
    assert submitted == [{"org_id": org, "document_id": doc, "actor_id": actor}]


@pytest.mark.parametrize("case,status", [
    ("own", 200), ("unauthorised", 403), ("revoked", 403), ("foreign", 404), ("replay", 200),
    ("private-rule", 200), ("mismatched-rule-scope", 503),
])
def test_submission_keeps_private_rules_on_worker_and_commit_on_caller(monkeypatch, case, status):
    import httpx
    import jwt
    from app.core import supabase, trusted_worker
    from app.routers import ap_submission

    org, foreign, actor, doc, analysis, vendor, workflow, plan_id = map(str, (uuid4() for _ in range(8)))
    token = jwt.encode({"role": "authenticated", "sub": actor}, "local-test-signing-key-not-used-by-provider")
    caller_key, worker_key = "synthetic-anon-key", "synthetic-service-key"
    monkeypatch.setattr(supabase.settings, "supabase_url", "http://127.0.0.1:1")
    monkeypatch.setattr(supabase.settings, "supabase_anon_key", caller_key)
    monkeypatch.setattr(supabase.settings, "supabase_service_key", worker_key)
    calls = []
    approver, group = str(uuid4()), str(uuid4())
    rule = {"id": str(uuid4()), "org_id": org, "scope": "bill", "is_active": case == "private-rule",
            "name": "Private rule payload", "approver_type": "group", "approver_group_id": group,
            "created_at": "2026-12-04T00:00:00Z", "updated_at": "2026-12-04T00:00:00Z"}

    def upstream(request):
        import json

        name = request.url.path.rsplit("/", 1)[-1]
        privileged = request.headers["apikey"] == worker_key
        calls.append((name, privileged))
        params = request.url.params
        if not privileged:
            assert request.headers["apikey"] == caller_key
            assert request.headers["Authorization"] == f"Bearer {token}"
        if name == "ticket4_has_permission":
            assert not privileged
            assert json.loads(request.content) == {"p_org_id": org, "p_permission": "finance:manage"}
            return httpx.Response(200, json=case != "revoked")
        if name == "documents":
            assert not privileged and params["org_id"] == f"eq.{org}" and params["id"] == f"eq.{doc}"
            state = "awaiting_approval" if case == "replay" else "coding"
            return httpx.Response(200, json=[] if case == "foreign" else [{
                "ap_enabled": True, "ap_status": state, "gl_coding_status": "approved", "vendor_id": vendor,
                "document_type": "invoice", "total_amount": 100, "updated_at": "2026-12-04T00:00:00Z",
            }])
        if name == "document_analyses":
            assert not privileged and params["org_id"] == f"eq.{org}" and params["document_id"] == f"eq.{doc}"
            return httpx.Response(200, json=[{"id": analysis, "risk_level": "medium"}])
        if name == "vendors":
            assert not privileged and params["org_id"] == f"eq.{org}" and params["id"] == f"eq.{vendor}"
            return httpx.Response(200, json=[{"po_required": False, "is_verified": True, "is_blocked": False}])
        if name == "ap_approval_rules":
            if not privileged:
                return httpx.Response(403, json={"code": "42501", "message": "permission denied for table",
                                                "hint": None, "details": None})
            # A missing or foreign scope would return the other tenant's rule.
            rows = {f"eq.{org}": [rule], f"eq.{foreign}": [{"org_id": foreign, "name": "Foreign private rule"}]}
            if case == "mismatched-rule-scope":
                return httpx.Response(200, json=rows[f"eq.{foreign}"])
            return httpx.Response(200, json=rows.get(params.get("org_id"), sum(rows.values(), [])))
        if name == "org_members":
            assert privileged and params["org_id"] == f"eq.{org}"
            return httpx.Response(200, json=[{"user_id": approver, "role": "owner", "spending_limit": 1000}])
        if name == "ticket4_prepare_ap_approval_plan":
            assert privileged
            payload = json.loads(request.content)
            assert (payload["p_org_id"], payload["p_document_id"], payload["p_actor_id"]) == (org, doc, actor)
            assert payload["p_plan"]["rule_snapshot"] == [rule]
            step = payload["p_plan"]["steps"][0]
            assert step["approver_id"] == (None if case == "private-rule" else approver)
            assert step["approver_group_id"] == (group if case == "private-rule" else None)
            return httpx.Response(200, json={"plan_id": plan_id})
        if name == "ticket4_commit_ap_approval":
            assert not privileged
            assert json.loads(request.content) == {
                "p_org_id": org, "p_document_id": doc, "p_actor_id": actor,
                "p_plan_id": None if case == "replay" else plan_id,
            }
            return httpx.Response(200, json=dict(org_id=org, document_id=doc, actor_id=actor, workflow_id=workflow,
                                                  submitted=True, ap_status="awaiting_approval"))
        raise AssertionError(f"Unexpected operation: {name}")

    monkeypatch.setattr(supabase, "_supabase_http_client", lambda: httpx.Client(transport=httpx.MockTransport(upstream)))
    worker = FastAPI()
    register_error_handlers(worker)
    worker.include_router(ap_submission.router, prefix="/api/v2")
    worker.add_middleware(trusted_worker.TrustedWorkerGate)
    worker.dependency_overrides[get_org_context] = lambda: SimpleNamespace(
        org_id=UUID(org), user_id=actor, permissions=set() if case == "unauthorised" else {"finance:manage"},
    )
    worker.dependency_overrides[require_verified_user] = lambda: None
    worker.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    with TestClient(worker, raise_server_exceptions=False) as client:
        response = client.post(f"/api/v2/ap/documents/{doc}/submit-for-approval", headers={
            "Authorization": f"Bearer {token}", "x-invoiai-worker-key": supabase.settings.trusted_worker_key,
        }, json={"org_id": foreign, "plan": {"steps": ["forged"]}})
    assert response.status_code == status, response.text
    assert "Private rule payload" not in response.text and "Foreign private rule" not in response.text
    expected_privileged = {
        "own": ["ap_approval_rules", "org_members", "ticket4_prepare_ap_approval_plan"],
        "private-rule": ["ap_approval_rules", "ticket4_prepare_ap_approval_plan"],
        "mismatched-rule-scope": ["ap_approval_rules"],
    }
    assert [name for name, privileged in calls if privileged] == expected_privileged.get(case, [])
    assert (("ticket4_commit_ap_approval", False) in calls) == (status == 200)
