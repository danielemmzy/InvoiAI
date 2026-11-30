from datetime import datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

import app.repositories.document.document_repository as document_repository
from app.repositories.document.document_repository import DocumentRepository


@pytest.mark.asyncio
async def test_export_update_uses_a_serializable_timestamp(monkeypatch):
    captured = {}

    class Query:
        def update(self, payload):
            captured.update(payload)
            return self

        def eq(self, *_args):
            return self

    async def execute(_query):
        return SimpleNamespace(data=[])

    repository = object.__new__(DocumentRepository)
    repository.table = lambda: Query()
    repository._one = lambda response: None
    monkeypatch.setattr(document_repository, "execute", execute)

    await repository.update_export(uuid4(), "csv", uuid4())

    timestamp = datetime.fromisoformat(captured["last_exported_at"])
    assert timestamp.tzinfo is not None
