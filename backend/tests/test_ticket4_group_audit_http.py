"""HTTP contracts for audited approval group mutations, with isolated dependencies."""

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
from app.services.ap.approval_group_service import ApprovalGroupService


@pytest.fixture
def api(monkeypatch):
    org, actor, group, target = (uuid4() for _ in range(4))
    row = {
        "id": str(group),
        "org_id": str(org),
        "name": "Review",
        "description": None,
        "created_by": str(actor),
        "created_at": datetime.now(UTC).isoformat(),
        "updated_at": datetime.now(UTC).isoformat(),
    }
    repo = SimpleNamespace(mutate_with_audit=AsyncMock(return_value=row))
    service = ApprovalGroupService(groups=repo, members=object(), steps=object())
    monkeypatch.setattr(ap_workflow, "ApprovalGroupService", lambda: service)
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
            client=client,
            org=org,
            actor=actor,
            group=group,
            target=target,
            repo=repo,
            ctx=ctx,
        )


def request(api, action):
    if action == "create":
        return api.client.post("/ap/groups", json={"name": "Review"})
    if action == "delete":
        return api.client.delete(f"/ap/groups/{api.group}")
    if action == "add_member":
        return api.client.post(
            f"/ap/groups/{api.group}/members", json={"user_id": str(api.target)}
        )
    return api.client.delete(f"/ap/groups/{api.group}/members/{api.target}")


@pytest.mark.parametrize(
    "action,status",
    [("create", 201), ("delete", 204), ("add_member", 201), ("remove_member", 204)],
)
def test_mutation_routes_forward_current_actor_and_tenant_to_atomic_service(
    api, action, status
):
    response = request(api, action)
    assert response.status_code == status, response.text
    api.repo.mutate_with_audit.assert_awaited_once_with(
        org_id=api.org,
        actor_id=api.actor,
        action=action,
        group_id=None if action == "create" else api.group,
        data={"name": "Review", "description": None} if action == "create" else {},
        user_id=api.target if action in ("add_member", "remove_member") else None,
    )


@pytest.mark.parametrize("action", ["create", "delete", "add_member", "remove_member"])
@pytest.mark.parametrize(
    "code,status", [("42501", 403), ("22023", 422), ("23505", 409), ("23503", 409)]
)
def test_database_rejections_become_safe_http_errors(api, action, code, status):
    class Rejection(Exception):
        pass

    exc = Rejection("private database details")
    exc.code = code
    api.repo.mutate_with_audit.side_effect = exc
    response = request(api, action)
    assert response.status_code == status, response.text
    assert "private database details" not in response.text


@pytest.mark.parametrize("action", ["create", "delete", "add_member", "remove_member"])
@pytest.mark.parametrize("condition", ["audit_failure", "missing", "permission"])
def test_failed_or_unauthorized_requests_never_report_success_or_fallback(
    api, action, condition
):
    if condition == "audit_failure":
        api.repo.mutate_with_audit.side_effect = RuntimeError(
            "private audit persistence failure"
        )
        expected = 500
    elif condition == "missing":
        api.repo.mutate_with_audit.return_value = None
        expected = {
            "create": 500,
            "delete": 404,
            "add_member": 422,
            "remove_member": 404,
        }[action]
    else:
        api.ctx.permissions.clear()
        expected = 403
    response = request(api, action)
    assert response.status_code == expected, response.text
    assert "private audit persistence failure" not in response.text
    assert api.repo.mutate_with_audit.await_count == (
        0 if condition == "permission" else 1
    )
