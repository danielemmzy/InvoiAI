"""Atomic membership RPC wiring; persistence guarantees live in PostgreSQL tests."""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.core.mfa import require_fresh_mfa
from app.core.ocm import get_org_context
from app.routers import members
from app.repositories.organization.member_repository import MemberRepository


@pytest.fixture
def api(monkeypatch):
    org_id, member_id, actor_id, profile_id = (uuid4() for _ in range(4))
    repo = SimpleNamespace(mutate_membership_with_audit=AsyncMock())
    container = SimpleNamespace(
        member_service=SimpleNamespace(members=repo), member_repository=repo
    )
    monkeypatch.setattr(members, "get_container", lambda: container)
    app = FastAPI()
    app.include_router(members.router)
    ctx = SimpleNamespace(
        org_id=org_id, permissions={"roles:manage", "approval_authority:manage"}
    )
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor_id)
    app.dependency_overrides[require_fresh_mfa] = lambda: None
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            client=client,
            repo=repo,
            ctx=ctx,
            member_id=member_id,
            actor_id=actor_id,
            profile_id=profile_id,
        )


def request(api, action):
    if action == "access_role":
        return api.client.patch(
            f"/members/{api.member_id}/access-role/{api.profile_id}"
        )
    if action == "role":
        return api.client.patch(
            f"/members/{api.member_id}/role", json={"role": "admin"}
        )
    return api.client.patch(
        f"/members/{api.member_id}/approval-limits",
        json={"spending_limit": "90071992547409.91", "payment_approval_limit": None},
    )


@pytest.mark.parametrize("action", ["role", "access_role", "approval_limits"])
def test_routes_use_one_atomic_actor_attributed_operation(api, action):
    api.repo.mutate_membership_with_audit.return_value = SimpleNamespace(
        model_dump=lambda **kw: {"id": str(api.member_id)}
    )
    response = request(api, action)
    assert response.status_code == 200, response.text
    assert response.json() == {"id": str(api.member_id)}
    expected = (
        {"role": "admin"}
        if action == "role"
        else {"access_role_id": str(api.profile_id)}
        if action == "access_role"
        else {"spending_limit": "90071992547409.91", "payment_approval_limit": None}
    )
    api.repo.mutate_membership_with_audit.assert_awaited_once_with(
        org_id=api.ctx.org_id,
        membership_id=api.member_id,
        actor_id=api.actor_id,
        action=action,
        data=expected,
    )


@pytest.mark.parametrize("action", ["role", "access_role", "approval_limits"])
@pytest.mark.parametrize("condition", ["missing", "audit_failure", "permission"])
def test_no_unaudited_fallback_or_success_on_failure(api, action, condition):
    expected = {"missing": 404, "audit_failure": 500, "permission": 403}[condition]
    api.repo.mutate_membership_with_audit.return_value = None
    if condition == "audit_failure":
        api.repo.mutate_membership_with_audit.side_effect = RuntimeError(
            "private database details"
        )
    if condition == "permission":
        api.ctx.permissions.clear()
    response = request(api, action)
    assert response.status_code == expected
    assert "private database details" not in response.text
    if condition == "permission":
        api.repo.mutate_membership_with_audit.assert_not_awaited()


@pytest.mark.parametrize("action", ["role", "access_role", "approval_limits"])
@pytest.mark.parametrize("code,status", [("42501", 403), ("22023", 422)])
def test_database_validation_is_safe_http_error(api, action, code, status):
    class DatabaseError(Exception):
        pass

    exc = DatabaseError("private database details")
    exc.code = code
    api.repo.mutate_membership_with_audit.side_effect = exc
    response = request(api, action)
    assert response.status_code == status
    assert "private database details" not in response.text


@pytest.mark.parametrize(
    "amount", ["-1", "NaN", "Infinity", "1.001", "10000000000000000"]
)
def test_limits_request_validates_exact_amount_before_persistence(api, amount):
    response = api.client.patch(
        f"/members/{api.member_id}/approval-limits", json={"spending_limit": amount}
    )
    assert response.status_code == 422
    api.repo.mutate_membership_with_audit.assert_not_awaited()


async def test_repository_encodes_exact_values_and_uses_only_rpc():
    org_id, member_id, actor_id, supervisor_id = (uuid4() for _ in range(4))
    calls = []

    class Database:
        def rpc(self, name, params):
            calls.append((name, params))
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=None))

        def table(self, name):
            raise AssertionError("No non-atomic writes")

    repo = object.__new__(MemberRepository)
    repo.db = Database()
    result = await repo.mutate_membership_with_audit(
        org_id=org_id,
        membership_id=member_id,
        actor_id=actor_id,
        action="approval_limits",
        data={
            "spending_limit": Decimal("90071992547409.91"),
            "supervisor_id": supervisor_id,
            "payment_approval_limit": None,
        },
    )
    assert result is None
    assert calls == [
        (
            "mutate_org_membership_with_audit",
            {
                "p_org_id": str(org_id),
                "p_membership_id": str(member_id),
                "p_actor_id": str(actor_id),
                "p_action": "approval_limits",
                "p_data": {
                    "spending_limit": "90071992547409.91",
                    "supervisor_id": str(supervisor_id),
                    "payment_approval_limit": None,
                },
            },
        )
    ]
