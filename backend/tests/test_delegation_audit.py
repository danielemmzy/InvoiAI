"""Ticket 4: delegation mutations must use the atomic audit persistence seam."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest

from app.repositories.approval.delegation_repository import ApprovalDelegationRepository
from app.routers import organization_access


@pytest.fixture
def delegation_api(monkeypatch, fake_db):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.core.ocm import get_org_context
    from app.core.permissions import MANAGE_DELEGATIONS

    org_id, actor_id = uuid4(), uuid4()
    delegator, delegatee = uuid4(), uuid4()
    fake_db.seed(
        "org_members",
        {"id": str(delegator), "org_id": str(org_id)},
        {"id": str(delegatee), "org_id": str(org_id)},
    )
    repository = SimpleNamespace(create=AsyncMock(), revoke=AsyncMock())
    audit = SimpleNamespace(log=AsyncMock())
    container = SimpleNamespace(
        approval_authority_service=SimpleNamespace(delegations=repository),
        audit_service=audit,
    )
    monkeypatch.setattr(organization_access, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(organization_access, "get_container", lambda: container)
    app = FastAPI()
    app.include_router(organization_access.router, prefix="/api/v2")
    ctx = SimpleNamespace(
        org_id=org_id, user_id=str(actor_id), permissions={MANAGE_DELEGATIONS}
    )
    app.dependency_overrides[get_org_context] = lambda: ctx
    payload = {
        "delegator_membership_id": str(delegator),
        "delegatee_membership_id": str(delegatee),
        "starts_at": datetime.now(UTC).isoformat(),
        "ends_at": (datetime.now(UTC) + timedelta(days=1)).isoformat(),
    }
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(
            client=client, repository=repository, audit=audit, ctx=ctx, payload=payload
        )


def test_create_route_does_not_enqueue_a_second_best_effort_audit(delegation_api):
    api = delegation_api
    persisted = {"id": str(uuid4()), "org_id": str(api.ctx.org_id)}
    api.repository.create.return_value = persisted
    response = api.client.post(
        "/api/v2/organization-access/delegations", json=api.payload
    )
    assert response.status_code == 201
    assert response.json() == persisted
    assert api.repository.create.await_args.args[0] == api.ctx.org_id
    assert api.repository.create.await_args.args[1]["created_by"] == api.ctx.user_id
    api.audit.log.assert_not_awaited()


def test_revoke_route_passes_authenticated_actor_to_atomic_operation(delegation_api):
    api = delegation_api
    delegation_id = uuid4()
    persisted = {"id": str(delegation_id), "revoked_at": datetime.now(UTC).isoformat()}
    api.repository.revoke.return_value = persisted
    response = api.client.post(
        f"/api/v2/organization-access/delegations/{delegation_id}/revoke"
    )
    assert response.status_code == 200
    assert response.json() == persisted
    api.repository.revoke.assert_awaited_once_with(
        api.ctx.org_id, delegation_id, actor_id=UUID(api.ctx.user_id)
    )
    api.audit.log.assert_not_awaited()


@pytest.mark.parametrize("operation", ["create", "revoke"])
def test_missing_or_foreign_delegation_is_a_safe_404(delegation_api, operation):
    api = delegation_api
    getattr(api.repository, operation).return_value = None
    if operation == "create":
        response = api.client.post(
            "/api/v2/organization-access/delegations", json=api.payload
        )
    else:
        response = api.client.post(
            f"/api/v2/organization-access/delegations/{uuid4()}/revoke"
        )
    assert response.status_code == 404
    api.audit.log.assert_not_awaited()


@pytest.mark.parametrize("operation", ["create", "revoke"])
def test_atomic_audit_failure_never_reports_success(delegation_api, operation):
    api = delegation_api
    getattr(api.repository, operation).side_effect = RuntimeError(
        "Private persistence failure"
    )
    if operation == "create":
        response = api.client.post(
            "/api/v2/organization-access/delegations", json=api.payload
        )
    else:
        response = api.client.post(
            f"/api/v2/organization-access/delegations/{uuid4()}/revoke"
        )
    assert response.status_code == 500
    assert "Private persistence failure" not in response.text
    api.audit.log.assert_not_awaited()


def test_create_foreign_membership_is_denied_before_mutation(delegation_api):
    api = delegation_api
    api.payload["delegatee_membership_id"] = str(uuid4())
    response = api.client.post(
        "/api/v2/organization-access/delegations", json=api.payload
    )
    assert response.status_code == 404
    assert api.payload["delegatee_membership_id"] not in response.text
    api.repository.create.assert_not_awaited()


@pytest.mark.parametrize("operation", ["create", "revoke"])
def test_delegation_requires_current_server_permission(delegation_api, operation):
    api = delegation_api
    api.ctx.permissions = set()
    if operation == "create":
        response = api.client.post(
            "/api/v2/organization-access/delegations", json=api.payload
        )
    else:
        response = api.client.post(
            f"/api/v2/organization-access/delegations/{uuid4()}/revoke"
        )
    assert response.status_code == 403
    api.repository.create.assert_not_awaited()
    api.repository.revoke.assert_not_awaited()


async def test_create_delegation_persists_actor_and_audit_in_one_rpc():
    org_id, actor_id = uuid4(), uuid4()
    payload = {
        "delegator_membership_id": str(uuid4()),
        "delegatee_membership_id": str(uuid4()),
        "scope": {"invoice": True, "payment": False},
        "starts_at": datetime.now(UTC).isoformat(),
        "ends_at": (datetime.now(UTC) + timedelta(days=1)).isoformat(),
        "reason": "Holiday cover",
        "created_by": str(actor_id),
    }
    persisted = {**payload, "id": str(uuid4()), "org_id": str(org_id)}
    calls = []

    class Database:
        def table(self, _name):
            raise AssertionError("Delegation and audit must be one transaction")

        def rpc(self, name, params):
            calls.append((name, params))
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=persisted))

    result = await ApprovalDelegationRepository(db=Database()).create(org_id, payload)

    assert result == persisted
    assert calls == [
        (
            "create_approval_delegation_with_audit",
            {
                "p_org_id": str(org_id),
                "p_actor_id": str(actor_id),
                "p_delegator_membership_id": payload["delegator_membership_id"],
                "p_delegatee_membership_id": payload["delegatee_membership_id"],
                "p_scope": payload["scope"],
                "p_starts_at": payload["starts_at"],
                "p_ends_at": payload["ends_at"],
                "p_reason": payload["reason"],
            },
        )
    ]


async def test_revoke_delegation_persists_actor_and_audit_in_one_rpc():
    org_id, actor_id, delegation_id = uuid4(), uuid4(), uuid4()
    persisted = {
        "id": str(delegation_id),
        "org_id": str(org_id),
        "revoked_at": datetime.now(UTC).isoformat(),
    }
    calls = []

    class Database:
        def table(self, _name):
            raise AssertionError("Delegation and audit must be one transaction")

        def rpc(self, name, params):
            calls.append((name, params))
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=persisted))

    result = await ApprovalDelegationRepository(db=Database()).revoke(
        org_id, delegation_id, actor_id=actor_id
    )
    assert result == persisted
    assert calls == [
        (
            "revoke_approval_delegation_with_audit",
            {
                "p_org_id": str(org_id),
                "p_delegation_id": str(delegation_id),
                "p_actor_id": str(actor_id),
            },
        )
    ]
