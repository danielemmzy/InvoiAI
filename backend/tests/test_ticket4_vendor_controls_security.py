"""Deferred supplier controls must fail closed before persistence or disclosure.

This is a product/security boundary, not acceptance of a W-9 or banking flow.
No hosted database or storage is used.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.core.enum.ap import VendorDocumentRequestStatus, VendorDocumentRequestType
from app.core.error_handler import AppError
from app.services.vendor.vendor_controls_service import VendorControlsService


OPERATIONS = [
    "request_w9",
    "request_bank",
    "list",
    "lookup",
    "submit_w9",
    "submit_bank",
    "approve_bank",
    "reject_bank",
]
MESSAGE = "Supplier document requests and bank-change controls are not available."


def controls():
    org, vendor, actor, request_id = [uuid4() for _ in range(4)]
    request = SimpleNamespace(
        id=request_id,
        org_id=org,
        vendor_id=vendor,
        request_type=VendorDocumentRequestType.W9,
        status=VendorDocumentRequestStatus.PENDING,
        expires_at=datetime.now(UTC) + timedelta(days=1),
        submitted_data={"routing_number": "synthetic-private-routing"},
    )
    requests = SimpleNamespace(
        get=AsyncMock(return_value=request),
        get_by_token=AsyncMock(return_value=request),
        create_request=AsyncMock(return_value=request),
        update_status=AsyncMock(return_value=request),
        list_for_vendor=AsyncMock(return_value=[request]),
    )
    vendors = SimpleNamespace(
        get=AsyncMock(return_value=SimpleNamespace(
            id=vendor, org_id=org, name="Synthetic vendor", metadata={}
        )),
        update=AsyncMock(),
    )
    return VendorControlsService(requests=requests, vendors=vendors), request, actor


async def invoke(service, request, actor, operation):
    if operation.startswith("request_"):
        return await service.request_document(
            org_id=request.org_id, vendor_id=request.vendor_id, requested_by=actor,
            request_type=(VendorDocumentRequestType.W9 if operation == "request_w9"
                          else VendorDocumentRequestType.BANK_VERIFICATION),
        )
    if operation == "list":
        return await service.list_for_vendor(request.org_id, request.vendor_id)
    if operation == "lookup":
        return await service.get_by_token_public("synthetic-private-token")
    if operation == "submit_w9":
        return await service.submit_w9(
            token="synthetic-private-token", document_url="https://foreign.invalid/private.pdf"
        )
    if operation == "submit_bank":
        return await service.submit_bank_verification(
            token="synthetic-private-token", submitted_data=request.submitted_data
        )
    return await service.verify_bank_change(
        org_id=request.org_id, request_id=request.id, actor_id=actor,
        approve=operation == "approve_bank", reason="Synthetic review",
    )


@pytest.mark.parametrize("operation", OPERATIONS)
async def test_deferred_controls_deny_without_any_repository_access(operation):
    service, request, actor = controls()
    if operation in {"submit_bank", "approve_bank", "reject_bank"}:
        request.request_type = VendorDocumentRequestType.BANK_VERIFICATION
    if operation in {"approve_bank", "reject_bank"}:
        request.status = VendorDocumentRequestStatus.SUBMITTED

    with pytest.raises(AppError) as denied:
        await invoke(service, request, actor, operation)

    assert denied.value.status_code == 403
    assert denied.value.code == "VENDOR_CONTROLS_DISABLED"
    assert denied.value.message == MESSAGE
    assert denied.value.retryable is False
    for repository in (service.requests, service.vendors):
        for method in vars(repository).values():
            method.assert_not_called()


def test_disabled_service_does_not_initialize_database_clients(monkeypatch):
    def forbidden_client(*args, **kwargs):
        pytest.fail("Deferred controls must not initialize a database client")

    monkeypatch.setattr(
        "app.services.vendor.vendor_controls_service.VendorDocumentRequestRepository",
        forbidden_client,
    )
    monkeypatch.setattr(
        "app.services.vendor.vendor_controls_service.VendorRepository", forbidden_client
    )
    service = VendorControlsService()
    assert service.requests is None
    assert service.vendors is None


@pytest.mark.parametrize("method,path,payload", [
    ("GET", "/vendor-portal/synthetic-token", None),
    ("POST", "/vendor-portal/synthetic-token/submit-w9", {"document_url": "https://foreign.invalid/w9.pdf"}),
    ("POST", "/vendor-portal/synthetic-token/submit-bank-verification", {
        "account_holder_name": "Synthetic", "bank_name": "Synthetic", "account_number_last4": "0000",
        "routing_number": "synthetic-private-routing"}),
    ("GET", "/ap/vendors/{id}/document-requests", None),
    ("POST", "/ap/vendors/{id}/document-requests", {"request_type": "w9"}),
    ("POST", "/ap/vendors/document-requests/{id}/verify-bank-change", {"approve": True}),
])
def test_deferred_public_and_authenticated_http_paths_are_denied(monkeypatch, method, path, payload):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.core.auth import get_current_user, require_verified_user
    from app.core.error_handler import register_error_handlers
    from app.core.ocm import get_org_context
    from app.routers import ap_workflow, vendor_portal

    def forbidden_client(*args, **kwargs):
        pytest.fail("Disabled HTTP flow reached persistence")

    monkeypatch.setattr("app.services.vendor.vendor_controls_service.VendorDocumentRequestRepository", forbidden_client)
    monkeypatch.setattr("app.services.vendor.vendor_controls_service.VendorRepository", forbidden_client)
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(vendor_portal.router)
    app.include_router(ap_workflow.router)
    actor = uuid4()
    ctx = SimpleNamespace(org_id=uuid4(), permissions={"ap_rules:manage", "finance:view", "payments:override"})
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    app.dependency_overrides[get_org_context] = lambda: ctx
    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.request(method, path.format(id=uuid4()), json=payload)
    assert response.status_code == 403, response.text
    assert response.json()["detail"]["code"] == "VENDOR_CONTROLS_DISABLED"
    assert response.json()["detail"]["retryable"] is False
    assert "synthetic-private" not in response.text
    assert "foreign.invalid" not in response.text
