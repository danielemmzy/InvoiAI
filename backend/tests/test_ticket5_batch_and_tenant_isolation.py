"""Ticket 5 — batch upload, direct upload and email intake quarantine parity.

One shared intake policy must hold for every path: content-based validation,
malware gating, tenant-scoped keys, quarantine for positives, and no public or
cross-tenant access to a quarantined object. These tests drive the real
``DocumentUploadService`` (the seam shared by the direct, batch and email
routes) with filesystem-free doubles, so no hosted service is contacted.
"""

from __future__ import annotations

import hashlib
from uuid import uuid4

import pytest

from app.core.enum.database import DocumentStatus, PipelineStage
from app.core.error_handler import PlatformError
from app.services.storage.attachment_scanner import QUARANTINE_PREFIX
from app.services.storage.storage import document_path_belongs_to
from tests.test_storage_intake_security import (
    FakeDocumentService,
    FakeStorageService,
    PDF_BYTES,
)

# Re-export the shared intake fixture so pytest still registers it if a future
# test in this module needs the full service/fixture wiring.
from tests.test_storage_intake_security import upload_service as upload_service  # noqa: F401

EICAR_PDF = PDF_BYTES + b"\nX5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
JS_PDF = b"%PDF-1.4\n1 0 obj<</OpenAction 2 0 R>>endobj\n/JavaScript\n%%EOF\n"


def _service():
    documents = FakeDocumentService()
    storage = FakeStorageService()
    from app.services.document.document_upload_service import DocumentUploadService

    return DocumentUploadService(
        document_service=documents, storage_service=storage
    ), documents, storage


async def _upload(service, *, content, declared="application/pdf", filename="invoice.pdf", **extra):
    from app.core.enum.database import DocumentType

    return await service.upload(
        org_id=extra.pop("org_id", uuid4()),
        user_id=uuid4(),
        filename=filename,
        content_type=declared,
        content=content,
        industry="general",
        document_type=DocumentType.INVOICE,
        currency="GBP",
        **extra,
    )


async def test_batch_upload_isolates_each_file_outcome():
    """One rejected or infected file must not abort its siblings."""

    service, documents, storage = _service()
    org_id = uuid4()
    batch = [
        ("clean.pdf", PDF_BYTES, "application/pdf"),
        ("infected.pdf", EICAR_PDF, "application/pdf"),
        ("policy.pdf", JS_PDF, "application/pdf"),
        ("spoofed.pdf", b"MZ\x90\x00", "application/pdf"),
    ]
    accepted, rejected = [], []

    for name, content, declared in batch:
        try:
            accepted.append(await _upload(service, content=content, filename=name, org_id=org_id))
        except Exception as exc:  # per-file failure is expected to be isolated
            rejected.append((name, type(exc).__name__))

    # A spoofed executable is a validation rejection, not a quarantine: it is
    # refused before storage, exactly like the direct-upload path.
    assert [name for name, _ in rejected] == ["spoofed.pdf"]
    assert [doc.status for doc in accepted] == [
        DocumentStatus.PENDING,
        DocumentStatus.QUARANTINED,
        DocumentStatus.QUARANTINED,
    ]

    clean, infected, policy = accepted
    for bad in (infected, policy):
        assert bad.pipeline_stage == PipelineStage.FAILED
        assert bad.file_url.startswith(f"{QUARANTINE_PREFIX}/{org_id}/")
        assert bad.external_source_data["quarantine"]["status"] != "clean"

    assert clean.file_url.startswith(f"{org_id}/")
    assert not clean.file_url.startswith(QUARANTINE_PREFIX)

    # Every stored object belongs to this tenant and every hash is content-based.
    for doc, (_name, content, _ctype) in zip(accepted, batch):
        assert document_path_belongs_to(doc.file_url, org_id, allow_quarantine=True)
        assert doc.file_hash == hashlib.sha256(content).hexdigest()
    # The rejected file never reached storage.
    assert len(storage.uploads) == len(accepted)


async def test_quarantined_object_is_never_treated_as_a_document_path():
    service, _documents, _storage = _service()
    org_id = uuid4()
    quarantined = await _upload(service, content=EICAR_PDF, filename="infected.pdf", org_id=org_id)

    assert quarantined.file_url.startswith(QUARANTINE_PREFIX)
    # Normal document operations (signing, preview, download, reference) must
    # not accept a quarantine key.
    assert not document_path_belongs_to(quarantined.file_url, org_id)
    assert document_path_belongs_to(quarantined.file_url, org_id, allow_quarantine=True)


async def test_quarantine_prefix_does_not_cross_tenants():
    service, _documents, _storage = _service()
    tenant_a, tenant_b = uuid4(), uuid4()
    quarantined = await _upload(
        service, content=EICAR_PDF, filename="infected.pdf", org_id=tenant_a
    )

    assert document_path_belongs_to(quarantined.file_url, tenant_a, allow_quarantine=True)
    assert not document_path_belongs_to(quarantined.file_url, tenant_b, allow_quarantine=True)
    assert str(tenant_b) not in quarantined.file_url


async def test_email_path_uses_the_same_quarantine_policy_for_malware():
    """The email intake seam is the same upload service with auth metadata."""

    service, documents, storage = _service()
    document = await _upload(
        service,
        content=EICAR_PDF,
        filename="vendor-invoice.pdf",
        source_override="email_forward",
        email_auth_failure=None,
    )

    assert document.status == DocumentStatus.QUARANTINED
    assert document.pipeline_stage == PipelineStage.FAILED
    assert document.external_source_data["quarantine"]["status"] == "infected"
    # Application-authored reason only: no scanner provider detail.
    assert "EICAR" in " ".join(document.validation_warnings)
    assert storage.uploads[0]["content"] == EICAR_PDF
    assert documents.created == [document]


async def test_email_auth_failure_and_malware_both_quarantine_without_leaking():
    service, _documents, _storage = _service()
    document = await _upload(
        service,
        content=EICAR_PDF,
        filename="vendor-invoice.pdf",
        source_override="email_forward",
        email_auth_failure={"spf": "fail", "dmarc": "fail"},
    )

    quarantine = document.external_source_data["quarantine"]
    assert document.status == DocumentStatus.QUARANTINED
    assert quarantine["email_auth_failure"] == {"spf": "fail", "dmarc": "fail"}
    assert quarantine["status"] == "infected"
    assert "signature" in quarantine


async def test_direct_and_batch_paths_produce_identical_policy_decisions():
    service, _documents, _storage = _service()
    org_id = uuid4()
    direct = await _upload(service, content=PDF_BYTES, filename="one.pdf", org_id=org_id)
    batch = await _upload(service, content=PDF_BYTES, filename="one.pdf", org_id=org_id, allow_duplicate=True)

    assert direct.file_hash == batch.file_hash
    assert direct.status == batch.status == DocumentStatus.PENDING
    assert direct.pipeline_stage == batch.pipeline_stage == PipelineStage.INTAKE


@pytest.mark.parametrize("environment", ["production", "staging"])
async def test_batch_path_cannot_bypass_a_missing_scanner(monkeypatch, environment):
    """A batch is not a way around the fail-closed scanner requirement."""

    from app.core.config import settings

    service, documents, storage = _service()
    monkeypatch.setattr(settings, "attachment_clamd_socket", "", raising=False)
    monkeypatch.setattr(settings, "environment", environment)

    with pytest.raises(PlatformError) as error:
        await _upload(service, content=PDF_BYTES, filename="invoice.pdf")
    assert error.value.code == "ATTACHMENT_SCAN_UNAVAILABLE"
    assert storage.uploads == []
    assert documents.created == []
