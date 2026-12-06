from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.repositories.document.document_repository import DocumentRepository


@pytest.mark.asyncio
async def test_export_metadata_is_written_through_audited_rpc(monkeypatch):
    captured = {}

    class RPC:
        def execute(self):
            return SimpleNamespace(data=[])

    repository = object.__new__(DocumentRepository)
    repository.db = SimpleNamespace(rpc=lambda name, args: captured.update({"name": name, **args}) or RPC())
    repository._one = lambda response: None

    document_id, actor = uuid4(), uuid4()
    await repository.update_export(document_id, "csv", actor)

    assert captured == {
        "name": "ticket4_record_document_export",
        "p_document_id": str(document_id),
        "p_actor_id": str(actor),
        "p_format": "csv",
    }
