"""Role creation exposes only the actor-attributed transactional boundary."""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.ocm import get_org_context
from app.routers import organization_access


@pytest.fixture
def api(monkeypatch):
    org, actor, role = (uuid4() for _ in range(3))
    calls = []
    state = SimpleNamespace(
        error=None, result={"id": str(role), "org_id": str(org), "role_key": "review"}
    )

    class DB:
        def rpc(self, name, data):
            calls.append((name, data))

            def execute():
                if state.error:
                    raise state.error
                return SimpleNamespace(data=state.result)

            return SimpleNamespace(execute=execute)

        def table(self, name):
            raise AssertionError("No unscoped pre-read or unaudited write")

    monkeypatch.setattr(organization_access, "get_supabase", lambda: DB())
    ctx = SimpleNamespace(org_id=org, user_id=str(actor), permissions={"roles:manage"})
    app = FastAPI()
    app.include_router(organization_access.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            client=client, org=org, actor=actor, calls=calls, state=state, ctx=ctx
        )


def test_create_role_calls_single_atomic_operation_with_current_actor(api):
    response = api.client.post(
        "/organization-access/roles",
        json={
            "role_key": "review",
            "name": "Review",
            "permissions": ["documents:view"],
        },
    )
    assert response.status_code == 201, response.text
    assert api.calls == [
        (
            "create_organization_role_with_audit",
            {
                "p_org_id": str(api.org),
                "p_actor_id": str(api.actor),
                "p_data": {
                    "role_key": "review",
                    "name": "Review",
                    "description": None,
                    "permissions": ["documents:view"],
                },
            },
        )
    ]


@pytest.mark.parametrize(
    "code,status", [("42501", 403), ("23505", 409), ("22023", 422), ("P0001", 500)]
)
def test_role_database_rejections_are_safe_and_never_report_success(api, code, status):
    class Rejection(Exception):
        pass

    exc = Rejection("private persistence details")
    exc.code = code
    api.state.error = exc
    response = api.client.post(
        "/organization-access/roles", json={"role_key": "review", "name": "Review"}
    )
    assert response.status_code == status, response.text
    assert "private persistence details" not in response.text
    assert len(api.calls) == 1


def test_role_creation_requires_current_request_permission(api):
    api.ctx.permissions.clear()
    response = api.client.post(
        "/organization-access/roles", json={"role_key": "review", "name": "Review"}
    )
    assert response.status_code == 403
    assert api.calls == []
