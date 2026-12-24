"""Ticket 12 — the monthly document allowance at the actual route call sites.

The RPC is proven under real concurrency elsewhere
(``test_ticket12_document_allowance_postgres.py``). It proves nothing about the
routes: mutation testing showed that deleting every reservation call left 246
document/intake/allowance tests green. These tests pin the wiring for each
ingestion path — reserve exactly once, release exactly once on failure, never
store a document without a reservation, and never release a reservation that was
never granted.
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
from app.core.permissions import MANAGE_FINANCE, UPLOAD_DOCUMENTS
from app.schemas.document import DocumentResponse
from app.services.usage_service import DocumentAllowanceExhausted

ORG_ID = uuid4()
USER_ID = uuid4()
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


class RecordingUsage:
    """Records reservation/release calls and can exhaust the allowance."""

    def __init__(self, *, exhaust_on_call: int | None = None):
        self.consumed: list[dict] = []
        self.released: list[dict] = []
        self.settled: list[dict] = []
        self.attempts: dict[str, str] = {}
        self._exhaust_on = exhaust_on_call

    async def reserve_document_allowance_for(
        self, *, org_id, identity, user_id=None, storage_bytes=0
    ):
        # The real RPC refuses without consuming when the monthly limit is hit.
        if self._exhaust_on is not None and len(self.consumed) + 1 >= self._exhaust_on:
            raise DocumentAllowanceExhausted("Monthly document limit reached.")
        attempt = self.attempts.get(identity) or f"attempt-{len(self.attempts) + 1}"
        self.attempts[identity] = attempt
        if identity not in {item["identity"] for item in self.consumed}:
            self.consumed.append(
                {
                    "org_id": str(org_id),
                    "user_id": str(user_id),
                    "storage_bytes": storage_bytes,
                    "identity": identity,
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
            {"org_id": str(org_id), "identity": identity, "attempt_id": attempt_id}
        )
        return {"released": True}


class FakeUpload:
    def __init__(self, *, fail_on_call: int | None = None, error: Exception | None = None):
        self.calls: list[dict] = []
        self._fail_on = fail_on_call
        self._error = error

    async def upload(self, **kwargs):
        self.calls.append(kwargs)
        if self._fail_on is not None and len(self.calls) >= self._fail_on:
            raise self._error or RuntimeError("upload failed")
        return DocumentResponse(
            id=uuid4(),
            org_id=kwargs["org_id"],
            source=DocumentSource.MANUAL,
            document_type=kwargs.get("document_type") or DocumentType.INVOICE,
            industry=kwargs.get("industry") or "general",
            file_url=f"{kwargs['org_id']}/file.pdf",
            file_name=kwargs.get("filename") or "invoice.pdf",
            file_type=FileType.PDF,
            pipeline_stage=PipelineStage.INTAKE,
            status=DocumentStatus.PENDING,
            created_at=datetime.now(UTC),
            updated_at=datetime.now(UTC),
        )


def _context(permissions):
    return OrganizationContext(
        user_id=str(USER_ID),
        org_id=ORG_ID,
        name="Test Org",
        slug="test-org",
        plan=PlanType.FREE,
        role=OrgRole.OWNER,
        permissions=set(permissions),
        document_limit=3,
        documents_used=0,
        remaining_documents=3,
        default_currency="GBP",
        timezone="Europe/London",
    )


@pytest.fixture
def configure(monkeypatch):
    """Install a fake container behind the real upload routes."""

    from app.main import app
    from app.core.container import get_container as real_get_container
    import app.routers.ap as ap_router
    import app.routers.documents as documents_router

    from app.core.limiter import limiter

    state = SimpleNamespace(app=app)
    previous_ap_container = ap_router.get_container

    def _configure(*, usage=None, upload=None, permissions=(UPLOAD_DOCUMENTS, MANAGE_FINANCE)):
        # The batch route is rate limited to 5/minute against a process-wide
        # in-memory bucket; other suites share it, so start from a clean window.
        limiter.reset()
        state.usage = usage or RecordingUsage()
        state.upload = upload or FakeUpload()
        container = SimpleNamespace(
            usage_service=state.usage,
            document_upload_service=state.upload,
            ocr_worker=SimpleNamespace(execute=AsyncMock()),
        )
        monkeypatch.setattr(
            documents_router.DocumentMapper,
            "to_response",
            staticmethod(lambda document: document),
        )
        monkeypatch.setattr(documents_router, "get_container", lambda: container)
        monkeypatch.setattr(
            ap_router, "get_container", lambda: container, raising=True
        )
        # The API delegates the service-role allowance RPCs to the trusted worker;
        # these call-site tests double that boundary with the same recording usage
        # service. The worker boundary itself is covered by
        # test_preview_upload_container_wiring.py.
        from app.services import document_allowance_bridge as bridge

        monkeypatch.setattr(
            bridge,
            "reserve_document_allowance_for",
            lambda **kw: state.usage.reserve_document_allowance_for(
                org_id=kw["org_id"],
                identity=kw["identity"],
                user_id=kw.get("user_id"),
                storage_bytes=kw.get("storage_bytes", 0),
            ),
        )
        monkeypatch.setattr(
            bridge,
            "settle_document_allowance_for",
            lambda **kw: state.usage.settle_document_allowance_for(
                org_id=kw["org_id"],
                identity=kw["identity"],
                document_id=kw["document_id"],
                attempt_id=kw["attempt_id"],
            ),
        )
        monkeypatch.setattr(
            bridge,
            "release_document_allowance_for",
            lambda **kw: state.usage.release_document_allowance_for(
                org_id=kw["org_id"],
                identity=kw["identity"],
                attempt_id=kw["attempt_id"],
            ),
        )
        user = AuthUser(id=USER_ID, email="owner@example.com", verified=True)
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[require_verified_user] = lambda: user
        app.dependency_overrides[get_org_context] = lambda: _context(permissions)
        return state

    # Start from a clean override map: another module's leaked override must
    # never decide which identity or organization this route test runs as.
    previous_overrides = dict(app.dependency_overrides)
    app.dependency_overrides.clear()
    yield _configure
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous_overrides)
    ap_router.get_container = previous_ap_container
    _ = real_get_container


def _upload_once(
    client,
    name="invoice.pdf",
    content=PDF,
    content_type="application/pdf",
    headers=None,
):
    return client.post(
        "/api/v2/documents",
        files={"file": (name, content, content_type)},
        data={"industry": "general", "document_type": "invoice", "currency": "GBP"},
        headers=headers or {},
    )


def _upload_batch(client, names=("a.pdf", "b.pdf")):
    return client.post(
        "/api/v2/documents/batch",
        files=[("files", (name, PDF, "application/pdf")) for name in names],
        data={"industry": "general", "document_type": "invoice", "currency": "GBP"},
    )


def _results(body):
    return body if isinstance(body, list) else body.get("results", [])


# ---------------------------------------------------------------------------
# Single upload
# ---------------------------------------------------------------------------


def test_single_upload_reserves_exactly_one_document(configure):
    state = configure()
    with TestClient(state.app) as client:
        response = _upload_once(client)

    assert response.status_code in (200, 201, 202), response.text
    assert len(state.usage.consumed) == 1
    assert state.usage.consumed[0]["org_id"] == str(ORG_ID)
    assert state.usage.consumed[0]["user_id"] == str(USER_ID)
    assert state.usage.consumed[0]["storage_bytes"] == len(PDF)
    assert state.usage.released == []
    assert len(state.upload.calls) == 1
    # The document exists, so the slot is bound to it rather than refunded.
    assert len(state.usage.settled) == 1
    assert state.usage.settled[0]["identity"] == state.usage.consumed[0]["identity"]


def test_single_upload_without_allowance_never_uploads(configure):
    state = configure(usage=RecordingUsage(exhaust_on_call=1))
    with TestClient(state.app) as client:
        response = _upload_once(client)

    assert response.status_code == 429
    assert state.upload.calls == []
    assert state.usage.released == []


def test_single_upload_releases_the_slot_when_nothing_was_stored(configure):
    from app.services.document.document_upload_service import DuplicateDocumentError

    duplicate = DuplicateDocumentError(
        "This file already exists.",
        existing_document_id=uuid4(),
        existing_file_name="invoice.pdf",
    )
    state = configure(upload=FakeUpload(fail_on_call=1, error=duplicate))
    with TestClient(state.app) as client:
        response = _upload_once(client)

    assert response.status_code == 409
    assert len(state.usage.consumed) == 1
    assert len(state.usage.released) == 1
    assert state.usage.released[0]["identity"].startswith("upload:")
    assert state.usage.released[0]["attempt_id"] == state.usage.attempts[
        state.usage.released[0]["identity"]
    ]


class _IdempotentUpload(FakeUpload):
    """One document per operation: a retry adopts the first document."""

    def __init__(self, *, identical: bool = True):
        super().__init__()
        self.identities: list[str | None] = []
        self.document = None
        self.identical = identical

    async def upload(self, **kwargs):
        self.identities.append(kwargs.get("ingestion_identity"))
        if self.document is None:
            self.document = await super().upload(**kwargs)
            return self.document
        from app.services.document.document_upload_service import (
            DuplicateDocumentError,
        )

        raise DuplicateDocumentError(
            existing_document_id=self.document.id,
            existing_file_name=self.document.file_name,
            same_operation=True,
            identical_replay=self.identical,
            existing_document=self.document,
        )


def test_a_retried_upload_returns_the_document_it_already_created(configure):
    """An unknown outcome is recoverable by retrying: same key, same file, same document."""

    upload = _IdempotentUpload()
    state = configure(upload=upload)
    with TestClient(state.app) as client:
        first = _upload_once(client, headers={"Idempotency-Key": "retry-1"})
        second = _upload_once(client, headers={"Idempotency-Key": "retry-1"})

    assert first.status_code in (200, 201, 202), first.text
    # A replay is not an error: it is the answer to the request the client never saw.
    assert second.status_code == 202, second.text
    assert second.headers.get("Idempotent-Replay") == "true"
    assert second.json()["id"] == first.json()["id"]
    assert upload.identities[0] == upload.identities[1]
    assert len(state.usage.consumed) == 1
    # Settlement is idempotent: the retry replays the same document binding.
    assert {item["document_id"] for item in state.usage.settled} == {
        str(upload.document.id)
    }
    assert state.usage.released == [], "an existing document keeps its charge"


def test_reusing_a_key_for_a_different_file_is_a_conflict_not_a_replay(configure):
    upload = _IdempotentUpload(identical=False)
    state = configure(upload=upload)
    with TestClient(state.app) as client:
        _upload_once(client, headers={"Idempotency-Key": "retry-2"})
        second = _upload_once(client, headers={"Idempotency-Key": "retry-2"})

    assert second.status_code == 409, second.text
    assert second.json()["detail"]["code"] == "IDEMPOTENCY_KEY_REUSED"
    assert len(state.usage.consumed) == 1


def test_uploads_without_a_key_are_separate_operations(configure):
    state = configure()
    with TestClient(state.app) as client:
        _upload_once(client)
        _upload_once(client)

    assert len(state.usage.consumed) == 2
    assert len({item["identity"] for item in state.usage.consumed}) == 2


def test_single_upload_releases_the_slot_on_an_unexpected_failure(configure):
    state = configure(upload=FakeUpload(fail_on_call=1, error=RuntimeError("storage down")))
    with TestClient(state.app, raise_server_exceptions=False) as client:
        response = _upload_once(client)

    assert response.status_code >= 500
    assert len(state.usage.released) == 1


# ---------------------------------------------------------------------------
# Batch upload
# ---------------------------------------------------------------------------


def test_batch_upload_reserves_one_slot_per_stored_file(configure):
    state = configure()
    with TestClient(state.app) as client:
        response = _upload_batch(client, ("a.pdf", "b.pdf", "c.pdf"))

    assert response.status_code == 202, response.text
    assert len(state.usage.consumed) == 3
    assert len(state.upload.calls) == 3
    assert state.usage.released == []
    assert len(_results(response.json())) == 3


def test_batch_files_are_separate_ingestion_operations(configure):
    state = configure()
    with TestClient(state.app) as client:
        _upload_batch(client, ("a.pdf", "b.pdf"))

    identities = [item["identity"] for item in state.usage.consumed]
    assert len(identities) == 2
    assert len(set(identities)) == 2


def test_batch_upload_stops_consuming_when_the_allowance_is_exhausted(configure):
    state = configure(usage=RecordingUsage(exhaust_on_call=3))
    with TestClient(state.app) as client:
        response = _upload_batch(client, ("a.pdf", "b.pdf", "c.pdf"))

    assert response.status_code == 202
    assert len(state.usage.consumed) == 2
    assert len(state.upload.calls) == 2, "the exhausted file must not be stored"
    assert state.usage.released == [], "a refusal must not release a slot it never got"
    codes = [r.get("code") for r in _results(response.json()) if r.get("status") == "error"]
    assert "DOCUMENT_ALLOWANCE_EXHAUSTED" in codes


def test_batch_upload_releases_only_the_failed_file_slot(configure):
    state = configure(upload=FakeUpload(fail_on_call=2, error=ValueError("bad extraction")))
    with TestClient(state.app) as client:
        response = _upload_batch(client, ("a.pdf", "b.pdf"))

    assert response.status_code == 202, response.text
    assert len(state.usage.consumed) == 2
    assert len(state.usage.released) == 1, state.usage.released
    assert [r.get("status") for r in _results(response.json())] == ["accepted", "error"]


def test_batch_upload_does_not_consume_for_a_rejected_file_type(configure):
    state = configure()
    with TestClient(state.app) as client:
        response = client.post(
            "/api/v2/documents/batch",
            files=[
                ("files", ("ok.pdf", PDF, "application/pdf")),
                ("files", ("bad.exe", b"MZ\x90\x00", "application/x-msdownload")),
            ],
            data={"industry": "general", "document_type": "invoice", "currency": "GBP"},
        )

    assert response.status_code == 202
    assert len(state.usage.consumed) == 1
    assert _results(response.json())[1]["code"] == "UNSUPPORTED_FILE_TYPE"


def test_batch_upload_releases_a_duplicate_slot(configure):
    from app.services.document.document_upload_service import DuplicateDocumentError

    duplicate = DuplicateDocumentError(
        "This file already exists.",
        existing_document_id=uuid4(),
        existing_file_name="a.pdf",
    )
    state = configure(upload=FakeUpload(fail_on_call=1, error=duplicate))
    with TestClient(state.app) as client:
        response = _upload_batch(client, ("a.pdf",))

    assert response.status_code == 202
    assert _results(response.json())[0]["code"] == "DUPLICATE_DOCUMENT"
    assert len(state.usage.released) == 1


# ---------------------------------------------------------------------------
# AP reference document upload — a stored PO / goods receipt spends a slot
# ---------------------------------------------------------------------------


def test_ap_reference_upload_reserves_exactly_one_document(configure):
    state = configure(permissions=(MANAGE_FINANCE,))
    with TestClient(state.app) as client:
        response = client.post(
            "/api/v2/ap/reference-documents/upload",
            files={"file": ("po.pdf", PDF, "application/pdf")},
            data={"reference_type": "purchase_order"},
        )

    assert response.status_code in (200, 202), response.text
    assert len(state.usage.consumed) == 1
    assert state.usage.consumed[0]["org_id"] == str(ORG_ID)


def test_ap_reference_upload_refuses_without_allowance(configure):
    state = configure(
        usage=RecordingUsage(exhaust_on_call=1), permissions=(MANAGE_FINANCE,)
    )
    with TestClient(state.app) as client:
        response = client.post(
            "/api/v2/ap/reference-documents/upload",
            files={"file": ("po.pdf", PDF, "application/pdf")},
            data={"reference_type": "purchase_order"},
        )

    assert response.status_code == 429
    assert state.upload.calls == []
