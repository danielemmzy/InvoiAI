"""Regression coverage for the preview upload failure.

The frozen preview backend routed POST /api/v2/documents through the real
Container, but Container did not expose ``usage_service``. The upload failed
before any reservation, document, job or storage write. The route tests in
``test_ticket12_allowance_call_sites.py`` replace the container with a stub, so
they could not see the missing wiring.

These tests use the real Container for the usage-service lookup and replace only
the external boundaries (allowance RPCs, upload service, OCR dispatch).
"""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user, require_verified_user
from app.core.container import Container, get_container
from app.core.enum.database import (
    DocumentSource,
    DocumentStatus,
    DocumentType,
    FileType,
    OrgRole,
    PipelineStage,
    PlanType,
)
from app.core.ocm import get_org_context
from app.core.permissions import UPLOAD_DOCUMENTS
from app.routers import documents as documents_router
from app.schemas.document import DocumentResponse
from app.services.document.document_upload_service import DuplicateDocumentError
from app.services.usage_service import UsageService

ORG_ID = uuid4()
USER_ID = uuid4()
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


class RecordingUsage:
    def __init__(self) -> None:
        self.consumed: list[dict] = []
        self.settled: list[dict] = []
        self.released: list[dict] = []

    async def reserve_document_allowance_for(
        self, *, org_id, identity, user_id=None, storage_bytes=0
    ):
        attempt = f"attempt-{len(self.consumed) + 1}"
        self.consumed.append(
            {
                "org_id": str(org_id),
                "identity": identity,
                "user_id": str(user_id),
                "storage_bytes": storage_bytes,
                "attempt_id": attempt,
            }
        )
        return {"status": "reserved", "reused": False, "attempt_id": attempt}

    async def settle_document_allowance_for(
        self, *, org_id, identity, document_id, attempt_id
    ):
        self.settled.append(
            {
                "org_id": str(org_id),
                "identity": identity,
                "document_id": str(document_id),
                "attempt_id": attempt_id,
            }
        )
        return {"settled": True}

    async def release_document_allowance_for(self, *, org_id, identity, attempt_id):
        self.released.append(
            {
                "org_id": str(org_id),
                "identity": identity,
                "attempt_id": attempt_id,
            }
        )
        return {"released": True}


class FakeUpload:
    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.error: Exception | None = None
        self.document: DocumentResponse | None = None

    async def upload(self, **kwargs):
        self.calls.append(kwargs)
        if self.error is not None:
            raise self.error
        return self.document or _document(kwargs["org_id"])


def _document(org_id):
    return DocumentResponse(
        id=uuid4(),
        org_id=org_id,
        source=DocumentSource.MANUAL,
        document_type=DocumentType.INVOICE,
        industry="general",
        file_url=f"{org_id}/invoice.pdf",
        file_name="invoice.pdf",
        file_type=FileType.PDF,
        pipeline_stage=PipelineStage.INTAKE,
        status=DocumentStatus.PENDING,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )


def _context():
    return OrganizationContext(
        user_id=str(USER_ID),
        org_id=ORG_ID,
        name="Test Org",
        slug="test-org",
        plan=PlanType.PRO,
        role=OrgRole.OWNER,
        permissions={UPLOAD_DOCUMENTS},
        document_limit=1000,
        documents_used=0,
        remaining_documents=1000,
        default_currency="USD",
        timezone="UTC",
    )


@pytest.fixture
def preview_route(monkeypatch):
    from app.core.limiter import limiter
    from app.main import app

    limiter.reset()
    container = get_container()
    usage = RecordingUsage()
    upload = FakeUpload()

    monkeypatch.setattr(
        UsageService,
        "reserve_document_allowance_for",
        lambda self, **kwargs: usage.reserve_document_allowance_for(**kwargs),
    )
    monkeypatch.setattr(
        UsageService,
        "settle_document_allowance_for",
        lambda self, **kwargs: usage.settle_document_allowance_for(**kwargs),
    )
    monkeypatch.setattr(
        UsageService,
        "release_document_allowance_for",
        lambda self, **kwargs: usage.release_document_allowance_for(**kwargs),
    )
    # The real Container must supply usage_service; only external boundaries are doubled.
    monkeypatch.setattr(container, "document_upload_service", upload, raising=False)
    monkeypatch.setattr(
        container, "ocr_worker", SimpleNamespace(execute=AsyncMock()), raising=False
    )
    monkeypatch.setattr(
        documents_router.DocumentMapper,
        "to_response",
        staticmethod(lambda document: document),
    )

    user = AuthUser(id=USER_ID, email="owner@example.test", verified=True)
    previous_overrides = dict(app.dependency_overrides)
    app.dependency_overrides.clear()
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[require_verified_user] = lambda: user
    app.dependency_overrides[get_org_context] = lambda: _context()
    try:
        yield SimpleNamespace(app=app, usage=usage, upload=upload)
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)


def _upload_once(client, *, headers=None):
    return client.post(
        "/api/v2/documents",
        files={"file": ("invoice.pdf", PDF, "application/pdf")},
        data={"industry": "general", "document_type": "invoice", "currency": "USD"},
        headers=headers or {},
    )


def test_container_wires_usage_service():
    container = Container()
    assert isinstance(container.usage_service, UsageService)
    assert container.usage_service is container.usage_service


def test_single_upload_uses_the_container_usage_service(preview_route):
    with TestClient(preview_route.app) as client:
        response = _upload_once(client)

    assert response.status_code == 202, response.text
    assert len(preview_route.usage.consumed) == 1
    assert len(preview_route.usage.settled) == 1
    assert preview_route.usage.released == []
    assert len(preview_route.upload.calls) == 1
    assert preview_route.usage.settled[0]["identity"] == (
        preview_route.usage.consumed[0]["identity"]
    )


def test_identical_replay_keeps_the_existing_document_without_a_second_charge(
    preview_route,
):
    existing = _document(ORG_ID)
    preview_route.upload.error = DuplicateDocumentError(
        existing_document_id=existing.id,
        existing_file_name=existing.file_name,
        same_operation=True,
        identical_replay=True,
        existing_document=existing,
    )
    key = f"k-{uuid4().hex}"
    with TestClient(preview_route.app) as client:
        response = _upload_once(client, headers={"Idempotency-Key": key})

    assert response.status_code == 202, response.text
    assert response.headers.get("Idempotent-Replay") == "true"
    assert response.json()["id"] == str(existing.id)
    assert len(preview_route.upload.calls) == 1
    assert len(preview_route.usage.settled) == 1
    assert preview_route.usage.released == []


def test_same_key_with_different_file_is_refused_not_adopted(preview_route):
    existing = _document(ORG_ID)
    preview_route.upload.error = DuplicateDocumentError(
        existing_document_id=existing.id,
        existing_file_name=existing.file_name,
        same_operation=True,
        identical_replay=False,
    )
    key = f"k-{uuid4().hex}"
    with TestClient(preview_route.app) as client:
        response = _upload_once(client, headers={"Idempotency-Key": key})

    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "IDEMPOTENCY_KEY_REUSED"
    assert detail["existing_document_id"] == str(existing.id)
    assert len(preview_route.upload.calls) == 1
    assert len(preview_route.usage.consumed) == 1


def test_duplicate_file_under_new_key_is_refused_and_slot_released(preview_route):
    existing = _document(ORG_ID)
    preview_route.upload.error = DuplicateDocumentError(
        existing_document_id=existing.id,
        existing_file_name=existing.file_name,
        same_operation=False,
    )
    with TestClient(preview_route.app) as client:
        response = _upload_once(client)

    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "DUPLICATE_DOCUMENT"
    assert detail["existing_document_id"] == str(existing.id)
    assert len(preview_route.upload.calls) == 1
    assert len(preview_route.usage.consumed) == 1
    assert len(preview_route.usage.released) == 1
    assert preview_route.usage.settled == []
