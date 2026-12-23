"""Regression coverage for the preview upload failure.

The frozen preview backend routed ``POST /api/v2/documents`` through the real
``Container``, but ``Container`` did not expose ``usage_service``. The upload
failed with ``AttributeError`` before any reservation, document, job or storage
write. The route tests in ``test_ticket12_allowance_call_sites.py`` replace the
container's usage service with a stub, so they could not see the missing wiring.

These tests go through the **real composition root** (``get_container()`` and the
FastAPI app with its route dependencies), replacing only the external boundaries:
the allowance RPCs, the upload service, the OCR dispatch and the auth context.
They cover single and batch upload, allowance exhaustion, failure release,
idempotent replay, duplicate refusal and tenant isolation, and assert that no
duplicate document, charge or OCR job is produced.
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
from app.services.usage_service import DocumentAllowanceExhausted, UsageService

ORG_ID = uuid4()
OTHER_ORG_ID = uuid4()
USER_ID = uuid4()
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
PDF_B = b"%PDF-1.4\n1 0 obj<<other>>endobj\ntrailer<<>>\n%%EOF\n"


class RecordingUsage:
    """Records the allowance RPCs with the repository's idempotent semantics.

    A reservation for an already-reserved (org, identity) is a reuse, never a
    second charge; exhausting the allowance refuses before consuming.
    """

    def __init__(self, *, exhaust_after: int | None = None) -> None:
        self.consumed: list[dict] = []
        self.settled: list[dict] = []
        self.released: list[dict] = []
        self.attempts: dict[tuple[str, str], str] = {}
        self.exhaust_after = exhaust_after

    async def reserve_document_allowance_for(
        self, *, org_id, identity, user_id=None, storage_bytes=0
    ):
        key = (str(org_id), identity)
        if key in self.attempts:
            return {"status": "reserved", "reused": True, "attempt_id": self.attempts[key]}
        if self.exhaust_after is not None and len(self.consumed) >= self.exhaust_after:
            raise DocumentAllowanceExhausted("Monthly document limit reached.")
        attempt = f"attempt-{len(self.consumed) + 1}"
        self.attempts[key] = attempt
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
    """The upload service boundary: records the call, or raises the configured error."""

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


def _context(org_id=ORG_ID, *, remaining=1000):
    return OrganizationContext(
        user_id=str(USER_ID),
        org_id=org_id,
        name="Test Org",
        slug="test-org",
        plan=PlanType.PRO,
        role=OrgRole.OWNER,
        permissions={UPLOAD_DOCUMENTS},
        document_limit=1000,
        documents_used=0,
        remaining_documents=remaining,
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
    scheduled: list[tuple[str, str]] = []
    context: dict[str, OrganizationContext] = {"current": _context()}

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
        documents_router,
        "_schedule_ocr",
        lambda document_id, mode="intelligence": scheduled.append((str(document_id), mode)),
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
    app.dependency_overrides[get_org_context] = lambda: context["current"]
    try:
        yield SimpleNamespace(
            app=app, usage=usage, upload=upload, scheduled=scheduled, context=context
        )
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


def _upload_batch(client, files=None, *, headers=None):
    files = files or [("files", ("a.pdf", PDF, "application/pdf")), ("files", ("b.pdf", PDF_B, "application/pdf"))]
    return client.post(
        "/api/v2/documents/batch",
        files=files,
        data={"industry": "general", "document_type": "invoice", "currency": "USD"},
        headers=headers or {},
    )


def test_container_wires_usage_service():
    container = Container()
    assert isinstance(container.usage_service, UsageService)
    assert container.usage_service is container.usage_service


def test_container_auth_service_reuses_the_container_usage_service():
    container = Container()
    # One container-level authority: auth shares the same UsageService instance.
    assert getattr(container.auth_service, "usage", None) is container.usage_service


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
    # The charge is settled against the document that was created, once, and the
    # intake OCR job is scheduled exactly once.
    assert preview_route.usage.settled[0]["document_id"] == response.json()["id"]
    assert preview_route.scheduled == [(response.json()["id"], "intake")]


def test_single_upload_exhaustion_refuses_before_any_document_or_charge(preview_route):
    preview_route.usage.exhaust_after = 0
    with TestClient(preview_route.app) as client:
        response = _upload_once(client)

    assert response.status_code == 429, response.text
    assert preview_route.usage.consumed == []
    assert preview_route.usage.settled == []
    assert preview_route.usage.released == []
    assert preview_route.upload.calls == []
    assert preview_route.scheduled == []


def test_single_upload_failure_releases_the_reserved_slot(preview_route):
    preview_route.upload.error = RuntimeError("storage write failed")
    with TestClient(preview_route.app, raise_server_exceptions=False) as client:
        response = _upload_once(client)

    assert response.status_code == 500, response.text
    assert len(preview_route.usage.consumed) == 1
    assert len(preview_route.usage.released) == 1
    assert preview_route.usage.settled == []
    assert preview_route.usage.released[0]["attempt_id"] == (
        preview_route.usage.consumed[0]["attempt_id"]
    )
    assert preview_route.scheduled == []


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
    assert len(preview_route.usage.consumed) == 1
    assert len(preview_route.usage.settled) == 1
    assert preview_route.usage.released == []
    # A replay adopts the stored document; it never dispatches a second OCR job.
    assert preview_route.scheduled == []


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
    assert preview_route.scheduled == []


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
    assert preview_route.scheduled == []


def test_batch_upload_reserves_settles_and_schedules_each_document_once(preview_route):
    with TestClient(preview_route.app) as client:
        response = _upload_batch(client)

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["accepted"] == 2
    assert body["failed"] == 0
    assert len(preview_route.usage.consumed) == 2
    assert len(preview_route.usage.settled) == 2
    assert preview_route.usage.released == []
    assert len(preview_route.upload.calls) == 2
    assert len(preview_route.scheduled) == 2
    assert {call[1] for call in preview_route.scheduled} == {"intake"}
    settled_ids = {item["document_id"] for item in preview_route.usage.settled}
    returned_ids = {item["document_id"] for item in body["results"]}
    assert settled_ids == returned_ids


def test_batch_upload_exhaustion_refuses_the_remaining_files(preview_route):
    preview_route.usage.exhaust_after = 1
    with TestClient(preview_route.app) as client:
        response = _upload_batch(client)

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["accepted"] == 1
    assert body["failed"] == 1
    codes = [item.get("code") for item in body["results"]]
    assert "DOCUMENT_ALLOWANCE_EXHAUSTED" in codes
    assert len(preview_route.usage.consumed) == 1
    assert len(preview_route.usage.settled) == 1
    assert preview_route.usage.released == []
    assert len(preview_route.upload.calls) == 1
    assert len(preview_route.scheduled) == 1


def test_batch_upload_failure_releases_the_slot_and_reports_the_file(preview_route):
    preview_route.upload.error = RuntimeError("storage write failed")
    with TestClient(preview_route.app, raise_server_exceptions=False) as client:
        response = _upload_batch(client)

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["accepted"] == 0
    assert body["failed"] == 2
    assert [item["code"] for item in body["results"]] == ["UPLOAD_FAILED", "UPLOAD_FAILED"]
    assert len(preview_route.usage.consumed) == 2
    assert len(preview_route.usage.released) == 2
    assert preview_route.usage.settled == []
    assert preview_route.scheduled == []


def test_batch_identical_replay_does_not_charge_again_or_schedule_ocr(preview_route):
    existing = _document(ORG_ID)
    preview_route.upload.error = DuplicateDocumentError(
        existing_document_id=existing.id,
        existing_file_name=existing.file_name,
        same_operation=True,
        identical_replay=True,
        existing_document=existing,
    )
    key = f"k-{uuid4().hex}"
    files = [("files", ("a.pdf", PDF, "application/pdf"))]
    with TestClient(preview_route.app) as client:
        response = _upload_batch(client, files, headers={"Idempotency-Key": key})

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["accepted"] == 1
    assert body["failed"] == 0
    assert body["results"][0]["replayed"] is True
    assert body["results"][0]["document_id"] == str(existing.id)
    assert len(preview_route.upload.calls) == 1
    assert len(preview_route.usage.consumed) == 1
    assert len(preview_route.usage.settled) == 1
    assert preview_route.usage.released == []
    assert preview_route.scheduled == []


def test_tenant_isolation_scopes_reservations_and_documents_per_organization(preview_route):
    with TestClient(preview_route.app) as client:
        first = _upload_once(client)
        preview_route.context["current"] = _context(OTHER_ORG_ID)
        second = _upload_once(client)

    assert first.status_code == 202, first.text
    assert second.status_code == 202, second.text
    assert first.json()["org_id"] == str(ORG_ID)
    assert second.json()["org_id"] == str(OTHER_ORG_ID)
    # One charge per tenant, each bound to its own organization and document.
    org_ids = {item["org_id"] for item in preview_route.usage.consumed}
    assert org_ids == {str(ORG_ID), str(OTHER_ORG_ID)}
    assert len(preview_route.usage.consumed) == 2
    assert len(preview_route.usage.settled) == 2
    assert {item["org_id"] for item in preview_route.usage.settled} == {
        str(ORG_ID),
        str(OTHER_ORG_ID),
    }
    assert {str(item["org_id"]) for item in preview_route.upload.calls} == {
        str(ORG_ID),
        str(OTHER_ORG_ID),
    }
    assert len(preview_route.scheduled) == 2
