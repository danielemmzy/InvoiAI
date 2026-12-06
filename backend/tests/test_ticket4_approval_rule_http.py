"""AP-rule HTTP boundaries must persist through one attributed audit operation."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.core.ocm import get_org_context
from app.routers import ap_workflow
from app.services.ap.approval_rule_service import ApprovalRuleService


@pytest.fixture
def api(monkeypatch):
    org, actor, rule = (uuid4() for _ in range(3))
    row = {
        "id": str(rule),
        "org_id": str(org),
        "name": "Review",
        "created_by": str(actor),
        "created_at": datetime.now(UTC).isoformat(),
        "updated_at": datetime.now(UTC).isoformat(),
        "approver_type": "role",
        "approver_role": "approver",
        "is_active": True,
    }
    repo = SimpleNamespace(
        get=AsyncMock(return_value=row),
        mutate_with_audit=AsyncMock(return_value=row),
        create=AsyncMock(side_effect=AssertionError("No unaudited create")),
        update=AsyncMock(side_effect=AssertionError("No unaudited update")),
        delete=AsyncMock(side_effect=AssertionError("No unaudited delete")),
    )
    service = ApprovalRuleService(repo)
    monkeypatch.setattr(ap_workflow, "ApprovalRuleService", lambda: service)
    app = FastAPI()
    app.include_router(ap_workflow.router)
    ctx = SimpleNamespace(
        org_id=org, user_id=str(actor), permissions={"ap_rules:manage"}
    )
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[ap_workflow.require_verified_user] = lambda: None
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            client=client, org=org, actor=actor, rule=rule, repo=repo, ctx=ctx, row=row
        )


def request(api, action):
    if action == "create":
        return api.client.post(
            "/ap/rules",
            json={
                "name": "Review",
                "approver_type": "role",
                "approver_role": "approver",
            },
        )
    if action == "delete":
        return api.client.delete(f"/ap/rules/{api.rule}")
    return api.client.patch(
        f"/ap/rules/{api.rule}", json={"description": None, "is_active": False}
    )


def test_create_uses_current_actor_and_one_atomic_boundary(api):
    response = request(api, "create")
    assert response.status_code == 201, response.text
    api.repo.mutate_with_audit.assert_awaited_once_with(
        org_id=api.org,
        actor_id=api.actor,
        action="create",
        rule_id=None,
        data={"name": "Review", "approver_type": "role", "approver_role": "approver"},
    )


@pytest.mark.parametrize("method", ["create", "update"])
def test_http_rule_mutation_refuses_automatic_financial_decisions(api, method):
    body = {
        "name": "Legacy",
        "actions": [{"type": "auto_approve", "reason": "Legacy"}],
    }
    if method == "create":
        response = api.client.post("/ap/rules", json=body)
    else:
        response = api.client.patch(f"/ap/rules/{api.rule}", json=body)
    assert response.status_code == 422, response.text
    assert "HUMAN_DECISION_REQUIRED" in response.text
    api.repo.mutate_with_audit.assert_not_awaited()


@pytest.mark.parametrize("action,status", [("update", 200), ("delete", 204)])
def test_other_mutations_use_current_actor_and_atomic_boundary(api, action, status):
    response = request(api, action)
    assert response.status_code == status, response.text
    api.repo.mutate_with_audit.assert_awaited_once_with(
        org_id=api.org,
        actor_id=api.actor,
        action=action,
        rule_id=api.rule,
        data={} if action == "delete" else {"description": None, "is_active": False},
    )


@pytest.mark.parametrize("action", ["create", "update", "delete"])
@pytest.mark.parametrize(
    "code,status", [("42501", 403), ("22023", 422), ("23503", 422), ("23514", 422)]
)
def test_rpc_rejections_are_safe_and_do_not_fall_back(api, action, code, status):
    class Rejection(Exception):
        pass

    exc = Rejection("PRIVATE database identifiers and payload")
    exc.code = code
    api.repo.mutate_with_audit.side_effect = exc
    response = request(api, action)
    assert response.status_code == status, response.text
    assert "PRIVATE" not in response.text
    assert str(api.rule) not in response.text
    api.repo.mutate_with_audit.assert_awaited_once()
    api.repo.create.assert_not_awaited()
    api.repo.update.assert_not_awaited()
    api.repo.delete.assert_not_awaited()


@pytest.mark.parametrize("action", ["update", "delete"])
def test_disappeared_target_is_safe_not_found(api, action):
    api.repo.mutate_with_audit.return_value = None
    response = request(api, action)
    assert response.status_code == 404, response.text
    assert response.json() == {"detail": "Approval rule not found."}


@pytest.mark.parametrize("action", ["create", "update", "delete"])
def test_permission_denial_never_reaches_mutation(api, action):
    api.ctx.permissions = set()
    assert request(api, action).status_code == 403
    api.repo.mutate_with_audit.assert_not_awaited()


@pytest.mark.parametrize("action", ["create", "update", "delete"])
def test_lost_audit_is_failure_not_best_effort_success(api, action):
    api.repo.mutate_with_audit.side_effect = RuntimeError("PRIVATE audit failure")
    response = request(api, action)
    assert response.status_code == 500
    assert "PRIVATE" not in response.text
    api.repo.create.assert_not_awaited()
    api.repo.update.assert_not_awaited()
    api.repo.delete.assert_not_awaited()
