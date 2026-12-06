"""INV-F38/F44 — one ingestion operation creates at most one document.

The database enforces this with a unique index on (org_id, ingestion_identity).
These tests pin the application half: a retry of a completed operation is a
duplicate of the same operation (not a refund), a lost unique race adopts the
winner and deletes the losing storage object, and uploads without an identity
keep the previous behaviour.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.enum.database import DocumentType
from app.services.document.document_upload_service import (
    DocumentUploadService,
    DuplicateDocumentError,
)
from app.services.document.ingestion_identity import (
    MAX_IDENTITY_LENGTH,
    ingestion_identity,
)

PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


class _Documents:
    def __init__(self, *, existing=None, conflict=False):
        self.existing = existing
        self.conflict = conflict
        self.created = []
        self.duplicate_queries = []
        self.identity_queries = []

    async def find_duplicate(self, org_id, file_hash):
        self.duplicate_queries.append((org_id, file_hash))
        return None

    async def get_by_ingestion_identity(self, org_id, identity):
        self.identity_queries.append((org_id, identity))
        if self.existing is not None:
            return self.existing
        if self.conflict and len(self.identity_queries) > 1:
            # The winner committed between our first lookup and our insert.
            return SimpleNamespace(id=uuid4(), file_name="winner.pdf")
        return None

    async def create_document(self, document, allow_duplicate=False):
        if self.conflict:
            raise RuntimeError(
                'duplicate key value violates unique constraint '
                '"uq_documents_org_ingestion_identity"'
            )
        self.created.append(document)
        return document


class _Storage:
    def __init__(self):
        self.uploads = []
        self.deleted = []

    async def upload_document(self, *, path, content, content_type):
        self.uploads.append(path)
        return path

    async def delete_document(self, path):
        self.deleted.append(path)


def _service(documents):
    storage = _Storage()
    return (
        DocumentUploadService(document_service=documents, storage_service=storage),
        storage,
    )


async def _upload(service, *, identity=None):
    return await service.upload(
        org_id=uuid4(),
        user_id=uuid4(),
        filename="invoice.pdf",
        content_type="application/pdf",
        content=PDF,
        industry="general",
        document_type=DocumentType.INVOICE,
        currency="GBP",
        ingestion_identity=identity,
    )


def test_identity_is_stable_for_a_key_and_unique_without_one():
    first = ingestion_identity("upload", "retry-me", scope="user-1")
    second = ingestion_identity("upload", "retry-me", scope="user-1")
    other_scope = ingestion_identity("upload", "retry-me", scope="user-2")
    fresh_a = ingestion_identity("upload", None, scope="user-1")
    fresh_b = ingestion_identity("upload", None, scope="user-1")

    assert first == second
    assert first != other_scope
    assert fresh_a != fresh_b
    assert len(ingestion_identity("upload", "x" * 10_000)) <= MAX_IDENTITY_LENGTH


@pytest.mark.asyncio
async def test_a_retried_operation_adopts_its_document_without_storing_again():
    winner = SimpleNamespace(id=uuid4(), file_name="invoice.pdf")
    documents = _Documents(existing=winner)
    service, storage = _service(documents)

    with pytest.raises(DuplicateDocumentError) as failure:
        await _upload(service, identity="upload:retry")

    assert failure.value.same_operation is True
    assert failure.value.existing_document_id == winner.id
    assert storage.uploads == []
    assert documents.created == []
    # The operation was resolved by identity, not by the weaker hash check.
    assert documents.duplicate_queries == []


@pytest.mark.asyncio
async def test_a_lost_unique_race_adopts_the_winner_and_cleans_up_storage():
    documents = _Documents(conflict=True)
    service, storage = _service(documents)

    with pytest.raises(DuplicateDocumentError) as failure:
        await _upload(service, identity="upload:race")

    assert failure.value.same_operation is True
    assert failure.value.existing_document_id is not None
    assert len(storage.uploads) == 1
    assert storage.deleted == storage.uploads, "the losing object must be removed"


@pytest.mark.asyncio
async def test_an_upload_without_an_identity_keeps_the_hash_policy():
    documents = _Documents()
    service, storage = _service(documents)

    document = await _upload(service)

    assert document.ingestion_identity is None
    assert len(documents.duplicate_queries) == 1
    assert documents.identity_queries == []
    assert len(storage.uploads) == 1


@pytest.mark.asyncio
async def test_an_upload_stamps_its_identity_on_the_document():
    documents = _Documents()
    service, _storage = _service(documents)

    document = await _upload(service, identity="upload:stamp")

    assert document.ingestion_identity == "upload:stamp"
    assert documents.created[0].ingestion_identity == "upload:stamp"
