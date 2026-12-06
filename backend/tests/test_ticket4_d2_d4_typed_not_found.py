"""D2/D4: document reads and exports raise one typed not-found error.

Domain/service code must not build HTTP responses. Missing documents raise
``DocumentNotFoundError``, which the central handler maps to a 404 with a
stable ``DOCUMENT_NOT_FOUND`` code. Every export path uses the same error.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.error_handler import (
    DocumentNotFoundError,
    ValidationError,
    classify_exception,
)
from app.services.document.document_service import DocumentService
from app.services.export.exporter_service import ExportService


class _DocumentRepository:
    def __init__(self, document):
        self._document = document

    async def get_document(self, _document_id):
        return self._document


@pytest.mark.asyncio
async def test_document_service_raises_typed_not_found():
    service = DocumentService(repository=_DocumentRepository(None))

    with pytest.raises(DocumentNotFoundError) as error:
        await service.get_document(uuid4())

    assert error.value.status_code == 404
    assert error.value.code == "DOCUMENT_NOT_FOUND"
    assert error.value.retryable is False


@pytest.mark.asyncio
async def test_document_service_returns_owned_document():
    document = SimpleNamespace(org_id=uuid4())
    service = DocumentService(repository=_DocumentRepository(document))

    assert await service.get_document(uuid4()) is document


def _export_service(document):
    service = ExportService.__new__(ExportService)
    service.documents = SimpleNamespace(
        get_document=_async_return(document),
        get_document_line_items=_async_return([]),
        update_export=_async_return(None),
    )
    service.excel = service.csv = service.sheets = None
    return service


def _async_return(value):
    async def call(*_args, **_kwargs):
        return value

    return call


@pytest.mark.asyncio
@pytest.mark.parametrize("format_name", ["excel", "csv", "google_sheets"])
async def test_every_export_format_raises_typed_not_found(format_name):
    service = _export_service(None)

    with pytest.raises(DocumentNotFoundError) as error:
        await service.export(
            document_id=uuid4(), exported_by=uuid4(), export_format=format_name
        )

    assert error.value.code == "DOCUMENT_NOT_FOUND"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "method", ["export_excel", "export_csv", "export_google_sheets"]
)
async def test_direct_export_methods_raise_typed_not_found(method):
    service = _export_service(None)

    with pytest.raises(DocumentNotFoundError):
        await getattr(service, method)(document_id=uuid4())


@pytest.mark.asyncio
async def test_unsupported_export_format_is_a_safe_client_error():
    service = _export_service(SimpleNamespace())

    with pytest.raises(ValidationError) as error:
        await service.export(
            document_id=uuid4(), exported_by=uuid4(), export_format="pdf"
        )

    assert error.value.status_code == 422
    assert error.value.code == "UNSUPPORTED_EXPORT_FORMAT"


def test_typed_not_found_classifies_to_the_public_contract():
    descriptor = classify_exception(DocumentNotFoundError())

    assert descriptor.status_code == 404
    assert descriptor.code == "DOCUMENT_NOT_FOUND"
    assert descriptor.message == "Document not found."
    assert descriptor.retryable is False
