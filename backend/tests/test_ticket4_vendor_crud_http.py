"""Vendor HTTP seams: real router/service, isolated persistence and cache."""
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.core.error_handler import register_error_handlers
from app.core.ocm import get_org_context
from app.models.domain.vendor import Vendor
from app.routers import vendors
from app.services.vendor.vendor_service import VendorService


@pytest.fixture
def api(monkeypatch):
    org, actor, vendor_id = (uuid4() for _ in range(3))
    row = Vendor(id=vendor_id, org_id=org, name="Supplier", normalized_name="supplier")
    repo = SimpleNamespace(
        get=AsyncMock(return_value=row),
        get_by_name=AsyncMock(return_value=None),
        get_by_email=AsyncMock(return_value=None),
        get_by_tax_id=AsyncMock(return_value=None),
        create_vendor_with_audit=AsyncMock(return_value=row),
        update_vendor_with_audit=AsyncMock(return_value=row),
        set_preferred_with_audit=AsyncMock(return_value=row),
        create_vendor=AsyncMock(side_effect=AssertionError("unaudited fallback")),
        update=AsyncMock(side_effect=AssertionError("unaudited fallback")),
        set_preferred=AsyncMock(side_effect=AssertionError("unaudited fallback")),
    )
    ctx = SimpleNamespace(org_id=org, permissions={"vendors:manage"})
    service = VendorService(repo)
    monkeypatch.setattr(vendors, "get_container", lambda: SimpleNamespace(vendor_service=service))
    invalidate = AsyncMock()
    monkeypatch.setattr(vendors.cache, "delete_prefix", invalidate)
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(vendors.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(client=client, repo=repo, ctx=ctx, row=row,
                              actor=actor, invalidate=invalidate)


def request(api, operation, vendor_id=None):
    target = vendor_id or api.row.id
    if operation == "create":
        return api.client.post("/vendors", json={"name": "Supplier"})
    if operation == "update":
        return api.client.patch(f"/vendors/{target}", json={"city": "Montreal"})
    if operation == "preferred":
        return api.client.post(f"/vendors/{target}/preferred")
    return api.client.delete(f"/vendors/{target}/preferred")


def mutation(api, operation):
    return getattr(api.repo, {"create": "create_vendor_with_audit",
                              "update": "update_vendor_with_audit"}.get(
                                  operation, "set_preferred_with_audit"))


@pytest.mark.parametrize("operation", ["create", "update", "preferred", "unpreferred"])
def test_routes_forward_authenticated_actor_and_tenant(api, operation):
    response = request(api, operation)
    assert response.status_code == (201 if operation == "create" else 200), response.text
    call = mutation(api, operation).await_args.kwargs
    assert call["actor_id"] == api.actor
    assert call["org_id"] == api.ctx.org_id
    if operation != "create":
        assert call["vendor_id"] == api.row.id
    if operation in ("preferred", "unpreferred"):
        assert call["preferred"] is (operation == "preferred")
    api.invalidate.assert_awaited_once_with(f"v2:vendors:{api.ctx.org_id}:")


@pytest.mark.parametrize("operation", ["create", "update", "preferred", "unpreferred"])
@pytest.mark.parametrize("code,status", [("42501", 403), ("22023", 422), ("23505", 409)])
def test_rpc_denials_have_safe_nonretryable_http_status(api, operation, code, status):
    class Rejection(Exception):
        pass

    exc = Rejection("private database details")
    exc.code = code
    mutation(api, operation).side_effect = exc
    response = request(api, operation)
    assert response.status_code == status, response.text
    assert "private database details" not in response.text
    api.invalidate.assert_not_awaited()
    api.repo.create_vendor.assert_not_awaited()
    api.repo.update.assert_not_awaited()
    api.repo.set_preferred.assert_not_awaited()


@pytest.mark.parametrize("operation", ["create", "update", "preferred", "unpreferred"])
def test_audit_failure_never_falls_back_or_reports_success(api, operation):
    mutation(api, operation).side_effect = RuntimeError("private audit failure")
    response = request(api, operation)
    assert response.status_code == 500
    assert "private audit failure" not in response.text
    api.invalidate.assert_not_awaited()
    api.repo.create_vendor.assert_not_awaited()
    api.repo.update.assert_not_awaited()
    api.repo.set_preferred.assert_not_awaited()


@pytest.mark.parametrize("operation", ["update", "preferred", "unpreferred"])
def test_foreign_and_missing_vendor_responses_are_identical(api, operation):
    api.repo.get.return_value = api.row.model_copy(update={"org_id": uuid4()})
    foreign = request(api, operation, uuid4())
    api.repo.get.return_value = None
    missing = request(api, operation, uuid4())
    assert foreign.status_code == missing.status_code == 404
    foreign_body, missing_body = foreign.json(), missing.json()
    # Opaque per-response correlation identifiers are intentionally distinct.
    foreign_body["detail"].pop("error_id")
    missing_body["detail"].pop("error_id")
    assert foreign_body == missing_body
    mutation(api, operation).assert_not_awaited()


@pytest.mark.parametrize("operation", ["create", "update", "preferred", "unpreferred"])
def test_missing_route_permission_prevents_mutation(api, operation):
    api.ctx.permissions.clear()
    assert request(api, operation).status_code == 403
    mutation(api, operation).assert_not_awaited()
