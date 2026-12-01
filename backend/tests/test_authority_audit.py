"""Ticket 4: authority upserts must never fall back to unaudited persistence."""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.core.ocm import get_org_context
from app.core.permissions import MANAGE_APPROVAL_AUTHORITY
from app.repositories.approval.authority_repository import ApprovalAuthorityRepository
from app.routers import organization_access


@pytest.fixture
def authority_api(fake_db, monkeypatch):
    org_id, actor_id, member_id = uuid4(), uuid4(), uuid4()
    fake_db.seed("org_members", {"id": str(member_id), "org_id": str(org_id)})
    authorities = SimpleNamespace(
        upsert=AsyncMock(side_effect=AssertionError("Unaudited upsert is forbidden")),
        upsert_with_audit=AsyncMock(),
    )
    container = SimpleNamespace(
        approval_authority_service=SimpleNamespace(authorities=authorities)
    )
    monkeypatch.setattr(organization_access, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(organization_access, "get_container", lambda: container)
    app = FastAPI()
    app.include_router(organization_access.router, prefix="/api/v2")
    ctx = SimpleNamespace(
        org_id=org_id, user_id=str(actor_id), permissions={MANAGE_APPROVAL_AUTHORITY}
    )
    app.dependency_overrides[get_org_context] = lambda: ctx
    payload = {
        "membership_id": str(member_id),
        "approval_type": "invoice",
        "currency": "gbp",
        "limit_amount": "90071992547409.91",
    }
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            client=client, authorities=authorities, ctx=ctx, payload=payload
        )


def test_authority_route_uses_atomic_actor_attributed_operation(authority_api):
    api = authority_api
    persisted = {"id": str(uuid4()), "limit_amount": "90071992547409.91"}
    api.authorities.upsert_with_audit.return_value = persisted
    response = api.client.put(
        "/api/v2/organization-access/authorities", json=api.payload
    )
    assert response.status_code == 200
    assert response.json() == persisted
    call = api.authorities.upsert_with_audit.await_args
    assert call.args[:2] == (api.ctx.org_id, UUID(api.payload["membership_id"]))
    assert call.args[2]["limit_amount"] == "90071992547409.91"
    assert call.args[2]["currency"] == "GBP"
    assert call.kwargs == {"actor_id": UUID(api.ctx.user_id)}
    api.authorities.upsert.assert_not_awaited()


def test_authority_target_disappearing_during_transaction_is_safe_404(authority_api):
    api = authority_api
    api.authorities.upsert_with_audit.return_value = None
    response = api.client.put(
        "/api/v2/organization-access/authorities", json=api.payload
    )
    assert response.status_code == 404
    assert api.payload["membership_id"] not in response.text


@pytest.mark.parametrize("condition", ["foreign", "permission", "audit_failure"])
def test_authority_api_denies_without_unaudited_fallback(authority_api, condition):
    api = authority_api
    expected = {"foreign": 404, "permission": 403, "audit_failure": 500}[condition]
    if condition == "foreign":
        api.payload["membership_id"] = str(uuid4())
    elif condition == "permission":
        api.ctx.permissions = set()
    else:
        api.authorities.upsert_with_audit.side_effect = RuntimeError(
            "Private audit failure"
        )
    response = api.client.put(
        "/api/v2/organization-access/authorities", json=api.payload
    )
    assert response.status_code == expected
    assert "Private audit failure" not in response.text
    api.authorities.upsert.assert_not_awaited()
    if condition != "audit_failure":
        api.authorities.upsert_with_audit.assert_not_awaited()


@pytest.mark.parametrize("amount", ["-0.01", "NaN", "Infinity"])
def test_authority_request_rejects_invalid_limit_before_persistence(
    authority_api, amount
):
    api = authority_api
    api.payload["limit_amount"] = amount
    response = api.client.put(
        "/api/v2/organization-access/authorities", json=api.payload
    )
    assert response.status_code == 422
    api.authorities.upsert_with_audit.assert_not_awaited()


async def test_authority_repository_uses_one_rpc_without_float_conversion():
    org_id, member_id, actor_id = uuid4(), uuid4(), uuid4()
    payload = {
        "approval_type": "invoice",
        "currency": "GBP",
        "limit_amount": Decimal("90071992547409.91"),
    }
    persisted = {"id": str(uuid4())}
    calls = []

    class Database:
        def table(self, _name):
            raise AssertionError("Authority and audit must share a transaction")

        def rpc(self, name, params):
            calls.append((name, params))
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=persisted))

    result = await ApprovalAuthorityRepository(db=Database()).upsert_with_audit(
        org_id, member_id, payload, actor_id=actor_id
    )
    assert result == persisted
    assert calls == [
        (
            "upsert_approval_authority_with_audit",
            {
                "p_org_id": str(org_id),
                "p_membership_id": str(member_id),
                "p_actor_id": str(actor_id),
                "p_data": {**payload, "limit_amount": "90071992547409.91"},
            },
        )
    ]
