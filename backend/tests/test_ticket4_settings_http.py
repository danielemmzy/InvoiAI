"""Settings updates cannot report success through an unaudited fallback."""

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.mfa import require_fresh_mfa
from app.core.ocm import get_org_context
from app.routers import organization_settings


@pytest.fixture
def api(monkeypatch):
    org, actor = (uuid4() for _ in range(2))
    calls = []
    state = SimpleNamespace(error=None, result={"saved": True})

    class DB:
        def rpc(self, name, data):
            calls.append((name, data))

            def execute():
                if state.error:
                    raise state.error
                return SimpleNamespace(data=state.result)

            return SimpleNamespace(execute=execute)

        def table(self, name):
            raise AssertionError("No unaudited persistence")

    organizations = SimpleNamespace(
        db=DB(),
        update_organization=AsyncMock(
            side_effect=AssertionError("No unaudited organization update")
        ),
        get_organization=AsyncMock(
            return_value=SimpleNamespace(model_dump=lambda **kw: {"id": str(org)})
        ),
    )
    settings = SimpleNamespace(
        update_settings=AsyncMock(
            side_effect=AssertionError("No unaudited settings update")
        ),
        get_settings=AsyncMock(
            return_value=SimpleNamespace(approval_policy={}, model_dump=lambda **kw: {})
        ),
    )
    container = SimpleNamespace(
        organization_service=SimpleNamespace(
            organizations=organizations, settings=settings
        ),
        audit_service=SimpleNamespace(
            log=AsyncMock(side_effect=AssertionError("No best-effort audit"))
        ),
    )
    monkeypatch.setattr(organization_settings, "get_container", lambda: container)
    app = FastAPI()
    app.include_router(organization_settings.router)
    ctx = SimpleNamespace(
        org_id=org, user_id=str(actor), permissions={"settings:update"}
    )
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[require_fresh_mfa] = lambda: None
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            client=client, org=org, actor=actor, calls=calls, state=state, ctx=ctx
        )


def test_settings_update_uses_one_actor_attributed_transaction(api):
    response = api.client.patch(
        "/organization-settings",
        json={
            "organization": {"name": "Example", "currency": "gbp"},
            "settings": {
                "default_currency": "gbp",
                "supported_currencies": ["gbp", "eur"],
                "timezone": "Europe/London",
            },
            "policy_settings": {"security": {"mfa_required": True}},
        },
    )
    assert response.status_code == 200, response.text
    assert api.calls == [
        (
            "update_organization_settings_with_audit",
            {
                "p_org_id": str(api.org),
                "p_actor_id": str(api.actor),
                "p_organization": {"name": "Example", "currency": "GBP"},
                "p_settings": {
                    "default_currency": "GBP",
                    "supported_currencies": ["GBP", "EUR"],
                    "timezone": "Europe/London",
                },
                "p_policy": {"security": {"mfa_required": True}},
            },
        )
    ]


@pytest.mark.parametrize(
    "code,status",
    [("42501", 403), ("22023", 422), ("22P02", 422), ("23514", 422), ("P0001", 500)],
)
def test_settings_database_failure_never_reports_success_or_leaks_details(
    api, code, status
):
    class Failure(Exception):
        pass

    exc = Failure("private database details")
    exc.code = code
    api.state.error = exc
    response = api.client.patch(
        "/organization-settings", json={"settings": {"timezone": "UTC"}}
    )
    assert response.status_code == status, response.text
    assert "private database details" not in response.text
    assert len(api.calls) == 1


@pytest.mark.parametrize("condition", ["missing", "permission"])
def test_settings_rejections_do_not_fall_back_to_legacy_writes(api, condition):
    if condition == "missing":
        api.state.result = None
    else:
        api.ctx.permissions.clear()
    response = api.client.patch(
        "/organization-settings", json={"settings": {"timezone": "UTC"}}
    )
    assert response.status_code == (404 if condition == "missing" else 403)
    assert len(api.calls) == (1 if condition == "missing" else 0)
