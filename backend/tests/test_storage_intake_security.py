"""Ticket 5 — content validation, quarantine, and private storage contract."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from io import BytesIO
from types import SimpleNamespace


from uuid import NAMESPACE_URL, uuid4, uuid5

import pytest
from PIL import Image

from app.core.config import settings
from app.core.enum.database import DocumentSource, DocumentStatus, DocumentType, PipelineStage
from app.core.error_handler import PlatformError
from app.services.document.document_upload_service import (
    DocumentUploadService,
    DuplicateDocumentError,
)
from app.services.storage.attachment_scanner import (
    EICAR_SIGNATURE,
    QUARANTINE_PREFIX,
    ScanResult,
    SignatureScanner,
)
from app.services.storage.file_inspection import (
    OversizedUploadError,
    SpoofedFileTypeError,
    UnsupportedFileContentError,
    detect_content_type,
    inspect_upload,
)
from app.services.storage.storage import StorageService, document_path_belongs_to
from tests.test_tenant_isolation import ORG_A, ORG_B, seed_document
from tests.test_tenant_isolation import tenant_client as tenant_client

def _allowance_double(*, remaining: int | None = 10):
    """Minimal document-allowance collaborator for route-level upload tests."""
    from app.services.usage_service import DocumentAllowanceExhausted

    class _Usage:
        def __init__(self):
            self.consumed = 0
            self.released = 0
            self.settled = 0
            self.identities: dict[str, str] = {}

        async def consume_document_allowance(self, *, org_id, user_id=None, storage_bytes=0):
            if remaining is not None and self.consumed >= remaining:
                raise DocumentAllowanceExhausted("Monthly document limit reached.")
            self.consumed += 1
            return {"documents_processed": self.consumed, "remaining": None}

        async def release_document_allowance(self, *, org_id, storage_bytes=0):
            self.consumed = max(self.consumed - 1, 0)
            self.released += 1

        async def reserve_document_allowance_for(
            self, *, org_id, identity, user_id=None, storage_bytes=0
        ):
            if identity not in self.identities:
                await self.consume_document_allowance(
                    org_id=org_id, user_id=user_id, storage_bytes=storage_bytes
                )
                self.identities[identity] = "reserved"
            # The production reservation returns the fenced attempt token; the upload
            # route refuses to proceed without one, so the double must return one too.
            return {
                "status": self.identities[identity],
                "attempt_id": str(uuid5(NAMESPACE_URL, identity)),
            }

        async def settle_document_allowance_for(
            self, *, org_id, identity, document_id, attempt_id=None
        ):
            self.settled += 1
            self.identities[identity] = "consumed"
            return {"settled": True}

        async def release_document_allowance_for(
            self, *, org_id, identity, attempt_id=None
        ):
            if self.identities.get(identity) == "reserved":
                self.identities[identity] = "released"
                self.consumed = max(self.consumed - 1, 0)
                self.released += 1
                return {"released": True}
            return {"released": False}

    return _Usage()

PDF_BYTES = b"%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP_BYTES = b"RIFF\x00\x00\x00\x00WEBP" + b"\x00" * 32


@pytest.fixture(autouse=True)
def _allowance_bridge_double(monkeypatch):
    """Double the worker allowance boundary for the intake-security call-site tests.

    These tests replace the router container with a fake; the API now dispatches
    the service-role allowance RPCs to the trusted worker, so the bridge's HTTP
    seam is doubled here (the worker boundary itself is covered by
    test_preview_upload_container_wiring.py).
    """
    from app.services import document_allowance_bridge as bridge
    from uuid import uuid4 as _uuid4

    async def reserve(**_kwargs):
        return {"status": "reserved", "reused": False, "attempt_id": str(_uuid4())}

    async def settle(**_kwargs):
        return {"settled": True}

    async def release(**_kwargs):
        return {"released": True}

    monkeypatch.setattr(bridge, "reserve_document_allowance_for", reserve)
    monkeypatch.setattr(bridge, "settle_document_allowance_for", settle)
    monkeypatch.setattr(bridge, "release_document_allowance_for", release)


def test_content_detection_ignores_extension():
    assert detect_content_type(PDF_BYTES) == "application/pdf"
    assert detect_content_type(PNG_BYTES) == "image/png"
    assert detect_content_type(JPEG_BYTES) == "image/jpeg"
    assert detect_content_type(WEBP_BYTES) == "image/webp"
    assert detect_content_type(b"not a document") is None


def test_truncated_image_with_valid_magic_is_rejected():
    with pytest.raises(UnsupportedFileContentError):
        inspect_upload(
            content=PNG_BYTES,
            declared_content_type="image/png",
            filename="invoice.png",
        )


def test_image_exceeding_pixel_safety_limit_is_a_validation_rejection(monkeypatch):
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 1)
    buffer = BytesIO()
    Image.new("RGB", (2, 2)).save(buffer, format="PNG")

    with pytest.raises(UnsupportedFileContentError):
        inspect_upload(content=buffer.getvalue(), declared_content_type="image/png", filename="invoice.png")


def test_declared_type_must_match_content():
    with pytest.raises(SpoofedFileTypeError):
        inspect_upload(
            content=PDF_BYTES,
            declared_content_type="image/png",
            filename="invoice.pdf",
        )


def test_extension_must_match_content():
    with pytest.raises(SpoofedFileTypeError):
        inspect_upload(
            content=PDF_BYTES,
            declared_content_type="application/pdf",
            filename="invoice.png",
        )


def test_oversized_upload_is_rejected():
    with pytest.raises(OversizedUploadError):
        inspect_upload(
            content=PDF_BYTES,
            declared_content_type="application/pdf",
            filename="invoice.pdf",
            max_size_mb=0,
        )


async def test_signed_downloads_are_short_lived_and_bounded():
    class Bucket:
        def create_signed_url(self, path, expires_in):
            return {"signedURL": f"/{path}?ttl={expires_in}"}

    class Storage:
        def from_(self, _bucket):
            return Bucket()

    class Client:
        storage = Storage()

    service = StorageService(client=Client())
    assert await service.create_signed_url(path="invoice.pdf") == "/invoice.pdf?ttl=300"
    with pytest.raises(ValueError):
        await service.create_signed_url(path="invoice.pdf", expires_in=301)


@pytest.mark.parametrize("path", [
    f"quarantine/{ORG_A}/blocked.pdf", f"{ORG_A}/%252e%252e/invoice.pdf", "/invoice.pdf",
])
async def test_storage_signer_rejects_unsafe_keys_before_calling_provider(path):
    calls = []

    class Bucket:
        def create_signed_url(self, path, expires_in):
            calls.append((path, expires_in))
            return {"signedURL": "https://storage.example.test/unexpected-capability"}

    service = StorageService(client=SimpleNamespace(storage=SimpleNamespace(from_=lambda _: Bucket())))
    with pytest.raises(ValueError):
        await service.create_signed_url(path=path)
    assert calls == []


@pytest.mark.parametrize("stored_path,status", [
    (f"quarantine/{ORG_A}/blocked.pdf", "quarantined"),
    (f"quarantine/{ORG_A}/blocked.pdf", "pending"),
    (f"{ORG_A}/ordinary.pdf", "quarantined"),
    (f"{ORG_A}/%252e%252e/invoice.pdf", "pending"),
    (f"{ORG_B}/invoice.pdf", "pending"),
])
def test_preview_never_signs_quarantined_or_unsafe_storage_references(
    tenant_client, fake_db, monkeypatch, stored_path, status,
):
    from app.routers import documents as documents_router

    document_id = uuid4()
    seed_document(fake_db, org_id=ORG_A, document_id=document_id, file_url=stored_path, status=status)
    signed = []

    async def sign(*, path):
        signed.append(path)
        return "https://storage.example.test/unexpected-capability"

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(
        storage_service=SimpleNamespace(create_signed_url=sign, MAX_SIGNED_URL_SECONDS=300),
    ))

    response = tenant_client.get(f"/api/v2/documents/{document_id}/intelligence")

    assert response.status_code == 200
    assert response.json()["document"]["status"] == status
    assert response.json()["source_document"] is None
    assert response.json()["document"]["file_url"] is None
    assert signed == []


def test_authorized_preview_response_does_not_cache_the_signed_capability(
    tenant_client, fake_db, monkeypatch,
):
    from app.routers import documents as documents_router

    document_id = uuid4()
    stored_path = f"{ORG_A}/invoice.pdf"
    seed_document(fake_db, org_id=ORG_A, document_id=document_id, file_url=stored_path)
    calls = []

    class Bucket:
        def create_signed_url(self, path, expires_in):
            calls.append((path, expires_in))
            return {"signedURL": "https://storage.example.test/synthetic-signed-capability"}

    def from_bucket(name):
        assert name == "documents"
        return Bucket()

    storage = StorageService(client=SimpleNamespace(storage=SimpleNamespace(from_=from_bucket)))
    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(storage_service=storage))

    response = tenant_client.get(f"/api/v2/documents/{document_id}/intelligence")

    assert response.status_code == 200
    assert response.json()["source_document"]["url"] == f"/documents/{document_id}/file"
    # The response advertises a same-origin authorized file route, not a signed storage capability.
    assert calls == []
    assert response.headers.get("cache-control") == "no-store"


@pytest.mark.parametrize("route,field", [
    ("/api/v2/documents", "file"),
    ("/api/v2/documents/batch", "files"),
    ("/api/v2/ap/reference-documents/upload", "file"),
])
def test_oversized_multipart_reads_only_limit_plus_one(tenant_client, monkeypatch, route, field):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from starlette.datastructures import UploadFile

    from app.core.ocm import get_org_context
    from app.core.permissions import UPLOAD_DOCUMENTS
    from app.routers import ap, documents
    from tests.test_tenant_isolation import make_context

    ctx = make_context(ORG_A)
    ctx.remaining_documents = 10
    ctx.permissions.add(UPLOAD_DOCUMENTS)
    # Exercise the per-file defense without the aggregate request-size middleware.
    app = FastAPI()
    app.include_router(ap.router if route.startswith("/api/v2/ap/") else documents.router, prefix="/api/v2")
    app.dependency_overrides.update(tenant_client.app.dependency_overrides)
    app.dependency_overrides[get_org_context] = lambda: ctx
    monkeypatch.setattr(settings, "max_file_size_mb", 1)
    reads = []
    original_read = UploadFile.read

    async def record_read(upload, size=-1):
        reads.append(size)
        return await original_read(upload, size)

    monkeypatch.setattr(UploadFile, "read", record_read)
    with TestClient(app) as client:
        response = client.post(route, files={
            field: ("too-large.pdf", b"%PDF-" + b"x" * (1024 * 1024), "application/pdf"),
        })

    if field == "files":
        assert response.status_code == 202
        assert response.json()["results"][0]["code"] == "FILE_TOO_LARGE"
    else:
        assert response.status_code == 413
    assert reads == [1024 * 1024 + 1]


def test_executable_content_is_rejected():
    with pytest.raises(UnsupportedFileContentError):
        inspect_upload(
            content=b"MZ" + b"\x00" * 64,
            declared_content_type="application/pdf",
            filename="invoice.pdf",
        )


def test_signature_scanner_flags_eicar_and_pdf_javascript():
    scanner = SignatureScanner()
    assert scanner.scan(content=b"%PDF-" + EICAR_SIGNATURE, filename="x.pdf").status == "infected"
    assert scanner.scan(content=b"%PDF-1.7 /JavaScript (alert(1))", filename="x.pdf").status == "policy_failed"
    assert scanner.scan(content=PDF_BYTES, filename="x.pdf").clean


class FakeDocumentService:
    def __init__(self):
        self.created = []
        self.duplicate = None

    async def find_duplicate(self, *_args, **_kwargs):
        return self.duplicate

    async def get_by_ingestion_identity(self, *_args, **_kwargs):
        return None

    async def create_document(self, document, allow_duplicate=False):
        self.created.append(document)
        return document


class FakeStorageService:
    def __init__(self):
        self.uploads = []
        self.deleted = []

    async def upload_document(self, *, path, content, content_type):
        self.uploads.append({"path": path, "content": content, "content_type": content_type})
        return path

    async def delete_document(self, path):
        self.deleted.append(path)


@pytest.fixture
def upload_service():
    documents = FakeDocumentService()
    storage = FakeStorageService()
    service = DocumentUploadService(
        document_service=documents,
        storage_service=storage,
    )
    return service, documents, storage


async def _upload(service, *, content, declared, filename):
    return await service.upload(
        org_id=uuid4(),
        user_id=uuid4(),
        filename=filename,
        content_type=declared,
        content=content,
        industry="general",
        document_type=DocumentType.INVOICE,
        currency="GBP",
    )


async def test_clean_pdf_is_stored_on_the_private_document_path(upload_service):
    service, documents, storage = upload_service

    document = await _upload(
        service,
        content=PDF_BYTES,
        declared="application/pdf",
        filename="invoice.pdf",
    )

    assert document.status == DocumentStatus.PENDING
    assert document.pipeline_stage == PipelineStage.INTAKE
    assert document.source == DocumentSource.MANUAL
    assert storage.uploads[0]["content_type"] == "application/pdf"
    assert not storage.uploads[0]["path"].startswith(QUARANTINE_PREFIX)
    assert storage.uploads[0]["path"].endswith("invoice.pdf")
    assert document.file_hash == hashlib.sha256(PDF_BYTES).hexdigest()
    assert documents.created == [document]


@pytest.mark.parametrize("filename,display_name", [
    ("Invoice #100%.pdf", "Invoice #100%.pdf"),
    (r"C:\invoices\invoice.pdf", "invoice.pdf"),
])
async def test_upload_keeps_display_name_separate_from_unsafe_key_segments(
    upload_service, filename, display_name,
):
    service, _documents, storage = upload_service

    document = await _upload(service, content=PDF_BYTES, declared="application/pdf", filename=filename)

    assert document.file_name == display_name
    assert storage.uploads[0]["path"] == document.file_url
    assert document_path_belongs_to(document.file_url, document.org_id)
    assert document.file_url.endswith(".pdf")


@pytest.mark.parametrize("environment", ["production", "staging", "unexpected"])
async def test_nonlocal_intake_without_malware_scanner_fails_closed(
    upload_service, monkeypatch, environment,
):
    service, documents, storage = upload_service
    monkeypatch.setattr(settings, "environment", environment)

    with pytest.raises(PlatformError) as error:
        await _upload(service, content=PDF_BYTES, declared="application/pdf", filename="invoice.pdf")

    assert error.value.code == "ATTACHMENT_SCAN_UNAVAILABLE"
    assert error.value.status_code == 503
    assert error.value.retryable
    assert storage.uploads == []
    assert documents.created == []


@pytest.mark.parametrize("verdict", ["clean", "infected", "policy_failed", "bad-result", "outage"])
async def test_external_scanner_verdict_gates_storage(upload_service, monkeypatch, verdict):
    from app.services.document import document_upload_service

    service, documents, storage = upload_service
    monkeypatch.setattr(settings, "environment", "production")
    calls = []

    class SyntheticScanner:
        def scan(self, *, content, filename):
            calls.append((content, filename))
            if verdict == "outage":
                raise TimeoutError("diagnostic with sensitive provider data")
            if verdict == "bad-result":
                return None
            return ScanResult(verdict, reason="diagnostic with sensitive provider data")

    monkeypatch.setattr(document_upload_service, "get_attachment_scanner", SyntheticScanner)
    if verdict in {"bad-result", "outage"}:
        with pytest.raises(PlatformError) as error:
            await _upload(service, content=PDF_BYTES, declared="application/pdf", filename="invoice.pdf")
        assert error.value.code == "ATTACHMENT_SCAN_UNAVAILABLE"
        assert "sensitive provider data" not in str(error.value)
        assert not storage.uploads
        assert not documents.created
    else:
        document = await _upload(service, content=PDF_BYTES, declared="application/pdf", filename="invoice.pdf")
        assert documents.created == [document]
        assert len(storage.uploads) == 1
        assert storage.uploads[0]["content"] == PDF_BYTES
        if verdict == "clean":
            assert document.status == DocumentStatus.PENDING
        else:
            assert document.status == DocumentStatus.QUARANTINED
            assert document.pipeline_stage == PipelineStage.FAILED
            assert document.file_url.startswith(f"quarantine/{document.org_id}/")
            assert document.external_source_data["quarantine"]["status"] == verdict
            assert "sensitive provider data" not in str(document.external_source_data)
    assert calls == [(PDF_BYTES, "invoice.pdf")]


async def test_duplicate_hash_is_reviewable_without_replacing_original(upload_service):
    service, documents, storage = upload_service
    existing = type("ExistingDocument", (), {"id": uuid4(), "file_name": "earlier.pdf"})()
    documents.duplicate = existing

    with pytest.raises(DuplicateDocumentError) as error:
        await _upload(
            service,
            content=PDF_BYTES,
            declared="application/pdf",
            filename="invoice.pdf",
        )

    assert error.value.existing_document_id == existing.id
    assert error.value.existing_file_name == "earlier.pdf"
    assert storage.uploads == []
    assert documents.created == []


@pytest.mark.parametrize("stored_status,content", [
    pytest.param("quarantined", PDF_BYTES, id="existing-quarantine"),
    pytest.param("pending", b"%PDF-1.7\n" + EICAR_SIGNATURE + b"\n%%EOF", id="new-positive-scan"),
])
def test_ap_reference_does_not_reuse_quarantined_duplicates(
    tenant_client, fake_db, monkeypatch, upload_service, stored_status, content,
):
    from app.routers import ap

    upload, documents, storage = upload_service
    stored_id = uuid4()
    documents.duplicate = SimpleNamespace(id=stored_id, file_name="invoice.pdf")
    seed_document(fake_db, org_id=ORG_A, document_id=stored_id,
                  document_type="purchase_order", status=stored_status, external_source_data={})
    monkeypatch.setattr(ap, "get_container", lambda: SimpleNamespace(
        document_upload_service=upload, usage_service=_allowance_double(),
    ))

    response = tenant_client.post("/api/v2/ap/reference-documents/upload", files={
        "file": ("invoice.pdf", content, "application/pdf"),
    })

    assert response.status_code == 422
    assert "quarantined" in response.json()["detail"]["message"].lower()
    assert fake_db.tables["documents"][0]["external_source_data"] == {}
    assert not storage.uploads
    assert not documents.created


async def test_confirmed_duplicate_gets_its_own_immutable_storage_path(upload_service):
    service, documents, storage = upload_service
    documents.duplicate = type("ExistingDocument", (), {"id": uuid4(), "file_name": "earlier.pdf"})()

    document = await service.upload(
        org_id=uuid4(),
        user_id=uuid4(),
        filename="invoice.pdf",
        content_type="application/pdf",
        content=PDF_BYTES,
        industry="general",
        document_type=DocumentType.INVOICE,
        currency="GBP",
        allow_duplicate=True,
    )

    assert document.file_hash == hashlib.sha256(PDF_BYTES).hexdigest()
    assert len(storage.uploads) == 1
    assert storage.uploads[0]["path"] != f"{document.org_id}/earlier.pdf"
    assert documents.created == [document]


async def test_infected_pdf_is_quarantined_and_never_enters_ocr(upload_service):
    service, documents, storage = upload_service
    infected = b"%PDF-1.7\n" + EICAR_SIGNATURE + b"\n%%EOF"

    document = await _upload(
        service,
        content=infected,
        declared="application/pdf",
        filename="invoice.pdf",
    )

    assert document.status == DocumentStatus.QUARANTINED
    assert document.pipeline_stage == PipelineStage.FAILED
    assert storage.uploads[0]["path"].startswith(f"{QUARANTINE_PREFIX}/")
    assert document.external_source_data["quarantine"]["signature"] == "eicar_test_file"
    assert document.validation_warnings
    # A quarantined document is persisted for operator visibility but its
    # status is not one the OCR worker ever picks up.
    assert documents.created == [document]
    assert document.status != DocumentStatus.PENDING


async def test_policy_failed_pdf_is_quarantined(upload_service):
    service, _documents, storage = upload_service

    document = await _upload(
        service,
        content=b"%PDF-1.7 /JavaScript (alert(1)) %%EOF",
        declared="application/pdf",
        filename="invoice.pdf",
    )

    assert document.status == DocumentStatus.QUARANTINED
    assert storage.uploads[0]["path"].startswith(f"{QUARANTINE_PREFIX}/")
    assert (
        document.external_source_data["quarantine"]["signature"]
        == "pdf_active_javascript"
    )


@pytest.mark.parametrize("route,field", [
    ("/api/v2/documents", "file"), ("/api/v2/documents/batch", "files"),
])
def test_manual_upload_quarantine_never_dispatches_ocr(
    tenant_client, monkeypatch, upload_service, route, field,
):
    from app.core.ocm import get_org_context
    from app.core.permissions import UPLOAD_DOCUMENTS
    from app.routers import documents as documents_router
    from tests.test_tenant_isolation import make_context

    ctx = make_context(ORG_A)
    ctx.remaining_documents = 10
    ctx.permissions.add(UPLOAD_DOCUMENTS)
    monkeypatch.setitem(tenant_client.app.dependency_overrides, get_org_context, lambda: ctx)
    upload, documents, storage = upload_service
    usage = _allowance_double()
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(
        document_upload_service=upload, usage_service=usage,
    ))
    dispatches = []
    monkeypatch.setattr(documents_router, "_schedule_ocr", lambda *args, **kwargs: dispatches.append(args))

    response = tenant_client.post(route, files={
        field: ("invoice.pdf", b"%PDF-1.7\n" + EICAR_SIGNATURE + b"\n%%EOF", "application/pdf"),
    })

    assert response.status_code == 202
    document, = documents.created
    assert document.status == DocumentStatus.QUARANTINED
    assert document.pipeline_stage == PipelineStage.FAILED
    assert storage.uploads[0]["path"].startswith(f"quarantine/{ORG_A}/")
    assert dispatches == []


@pytest.mark.parametrize("malware_positive", [True, False])
def test_signed_email_delivery_persists_scan_and_auth_quarantine(
    client, monkeypatch, upload_service, malware_positive,
):
    from app.routers import ap_email
    from app.services.ap import email_intake_service
    from tests.test_ap_email_intake import DB

    upload, documents, storage = upload_service
    db = DB({"ap_email_intake_addresses": [{
        "id": str(uuid4()), "org_id": str(ORG_A), "is_active": True,
        "email_address": "ap+workspace@inbound.invoiai.com",
    }]})
    monkeypatch.setattr(email_intake_service, "get_supabase", lambda: db)
    monkeypatch.setattr(ap_email, "get_container", lambda: SimpleNamespace(
        document_upload_service=upload, usage_service=_allowance_double(),
    ))
    secret = "synthetic-signing-key-only"
    monkeypatch.setattr(settings, "ap_email_webhook_secret", secret)
    content = b"%PDF-1.7\n" + EICAR_SIGNATURE + b"\n%%EOF" if malware_positive else PDF_BYTES
    body = json.dumps({
        "to": "ap+workspace@inbound.invoiai.com", "message_id": str(uuid4()),
        "attachments": [{
            "filename": "invoice.pdf", "content_type": "application/pdf",
            "content_base64": base64.b64encode(content).decode(),
        }],
        "auth_results": {"spf": "pass", "dkim": "pass", "dmarc": "pass" if malware_positive else "fail"},
    }).encode()
    timestamp = str(int(time.time()))
    signature = hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()

    response = client.post("/api/v2/ap/email/inbound", content=body, headers={
        "X-InvoiAI-Email-Timestamp": timestamp, "X-InvoiAI-Email-Signature": signature,
    })

    assert response.status_code == 200
    document, = documents.created
    assert response.json()["documents"] == [str(document.id)]
    assert document.status == DocumentStatus.QUARANTINED
    assert document.pipeline_stage == PipelineStage.FAILED
    assert document.source == DocumentSource.EMAIL_FORWARD
    assert storage.uploads[0]["path"].startswith(f"quarantine/{ORG_A}/")
    assert document.external_source_data["quarantine"]["status"] == (
        "infected" if malware_positive else "email_auth_failed"
    )


async def test_email_auth_failure_is_quarantined_before_processing(upload_service):
    service, documents, storage = upload_service
    document = await service.upload(
        org_id=uuid4(), user_id=None, filename="invoice.pdf", content_type="application/pdf",
        content=PDF_BYTES, industry="general", document_type=DocumentType.INVOICE, currency="GBP",
        source_override="email_forward", email_auth_failure={"dmarc": "fail"},
    )
    assert document.status == DocumentStatus.QUARANTINED
    assert document.pipeline_stage == PipelineStage.FAILED
    assert storage.uploads[0]["path"].startswith(f"{QUARANTINE_PREFIX}/")
    assert document.external_source_data["quarantine"]["email_auth_failure"] == {"dmarc": "fail"}
    assert documents.created == [document]


@pytest.mark.parametrize("declared", ["image/webp", "application/octet-stream"])
async def test_forwarded_webp_uses_shared_attachment_policy(upload_service, declared):
    from app.services.ap.email_intake_service import EmailIntakeService
    from tests.test_ap_email_intake import DB, message

    upload, documents, storage = upload_service
    db = DB({"ap_email_intake_addresses": [{
        "id": str(uuid4()), "org_id": str(ORG_A), "is_active": True,
        "email_address": "ap+workspace@inbound.invoiai.com",
    }]})
    buffer = BytesIO()
    Image.new("RGB", (1, 1)).save(buffer, format="WEBP")
    result = await EmailIntakeService(upload, db).ingest(**message(attachments=[{
        "filename": "invoice.webp", "content_type": declared,
        "content_base64": base64.b64encode(buffer.getvalue()).decode(),
    }]))

    document, = documents.created
    assert result["documents"] == [str(document.id)]
    assert document.org_id == ORG_A
    assert document.source == DocumentSource.EMAIL_FORWARD
    assert document.status == DocumentStatus.PENDING
    assert storage.uploads[0]["content_type"] == "image/webp"


async def test_spoofed_upload_never_reaches_storage(upload_service):
    service, documents, storage = upload_service

    with pytest.raises(SpoofedFileTypeError):
        await _upload(
            service,
            content=PNG_BYTES,
            declared="application/pdf",
            filename="invoice.pdf",
        )

    assert storage.uploads == []
    assert documents.created == []


async def test_storage_failure_cleans_up_the_uploaded_object(upload_service):
    service, documents, storage = upload_service

    class FailingDocuments(FakeDocumentService):
        async def create_document(self, document, allow_duplicate=False):
            raise RuntimeError("database unavailable")

    service.documents = FailingDocuments()

    with pytest.raises(RuntimeError):
        await _upload(
            service,
            content=PDF_BYTES,
            declared="application/pdf",
            filename="invoice.pdf",
        )

    assert len(storage.deleted) == 1


# ── Session 15: preview renewal, revocation and failure handling ───────────


def test_a_foreign_tenant_document_id_is_not_a_preview(
    tenant_client, fake_db, monkeypatch,
):
    """A document of another organization must look exactly like a missing one."""

    from app.routers import documents as documents_router

    foreign_id = uuid4()
    seed_document(fake_db, org_id=ORG_B, document_id=foreign_id,
                  file_url=f"{ORG_B}/invoice.pdf")
    signed = []

    async def sign(*, path):  # noqa: ARG001 - must never be called
        signed.append(path)
        return "https://storage.example.test/leak"

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(
        storage_service=SimpleNamespace(create_signed_url=sign, MAX_SIGNED_URL_SECONDS=300),
    ))

    response = tenant_client.get(f"/api/v2/documents/{foreign_id}/intelligence")
    assert response.status_code == 404, response.text
    assert signed == []


def test_a_revoked_membership_cannot_request_a_new_preview(
    tenant_client, fake_db, monkeypatch,
):
    """Revocation is enforced when the URL is *issued*, before any storage call.

    The signed URL itself is a bearer capability with a fixed lifetime; the storage
    architecture cannot revoke one that has already been handed out. That is why the
    capability is short-lived (300 s) and never cached — the boundary is documented here so
    nobody assumes a revocation invalidates an existing URL.
    """

    from app.core.ocm import get_org_context
    from app.routers import documents as documents_router
    from tests.test_tenant_isolation import make_context

    ctx = make_context(ORG_A)
    ctx.permissions.clear()
    monkeypatch.setitem(
        tenant_client.app.dependency_overrides, get_org_context, lambda: ctx
    )
    document_id = uuid4()
    seed_document(fake_db, org_id=ORG_A, document_id=document_id,
                  file_url=f"{ORG_A}/invoice.pdf")
    signed = []

    async def sign(*, path):  # noqa: ARG001
        signed.append(path)
        return "https://storage.example.test/should-not-exist"

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(
        storage_service=SimpleNamespace(create_signed_url=sign, MAX_SIGNED_URL_SECONDS=300),
    ))

    response = tenant_client.get(f"/api/v2/documents/{document_id}/intelligence")
    assert response.status_code in {401, 403}, response.text
    assert signed == []


def test_a_storage_outage_degrades_the_preview_instead_of_failing_the_request(
    tenant_client, fake_db, monkeypatch,
):
    """The operator still sees the document; only the capability is missing."""

    from app.routers import documents as documents_router

    document_id = uuid4()
    seed_document(fake_db, org_id=ORG_A, document_id=document_id,
                  file_url=f"{ORG_A}/invoice.pdf")
    processed = []

    class FailingStorage:
        MAX_SIGNED_URL_SECONDS = 300

        async def exists(self, path):
            return True

        async def download_document(self, path):
            from app.core.error_handler import PlatformError

            raise PlatformError(
                "Document storage is temporarily unavailable.",
                code="STORAGE_UNAVAILABLE",
                status_code=503,
                retryable=True,
                service="supabase_storage",
            )

    monkeypatch.setattr(documents_router, "get_supabase", lambda: fake_db)
    monkeypatch.setattr(documents_router, "_schedule_ocr", lambda *a, **k: processed.append(a))
    monkeypatch.setattr(documents_router, "get_container", lambda: SimpleNamespace(
        storage_service=FailingStorage(),
    ))

    response = tenant_client.get(f"/api/v2/documents/{document_id}/intelligence")
    assert response.status_code == 200
    assert response.json()["source_document"]["url"] == f"/documents/{document_id}/file"
    assert response.json()["document"]["id"] == str(document_id)
    # A storage outage degrades the preview read with an honest 503, not a missing document.
    preview = tenant_client.get(f"/api/v2/documents/{document_id}/file")
    assert preview.status_code == 503
    assert preview.json()["detail"]["code"] in {"STORAGE_UNAVAILABLE", "PREVIEW_OBJECT_MISSING"}
    # Renewing a preview never schedules processing.
    assert processed == []
