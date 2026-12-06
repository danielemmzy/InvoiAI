from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4


async def test_caller_document_insert_uses_restricted_intake_rpc(monkeypatch):
    from app.repositories.document.document_repository import DocumentRepository
    import app.repositories.document.document_repository as module
    from app.core.supabase import request_database_scope
    calls = []
    repo = DocumentRepository.__new__(DocumentRepository)
    repo.db = SimpleNamespace(rpc=lambda name, data: calls.append((name, data)) or SimpleNamespace(execute=lambda: SimpleNamespace(data={"id": "created"})))
    repo.mapper = SimpleNamespace(to_insert=lambda document: {"id": str(document.id), "org_id": str(document.org_id)})
    repo._one = lambda response: response.data
    monkeypatch.setattr(module, "execute", AsyncMock(return_value=SimpleNamespace(data={"id": "created"})))
    doc = SimpleNamespace(id=uuid4(), org_id=uuid4(), created_by=uuid4())
    with request_database_scope("caller"):
        assert await repo.create_document(doc) == {"id": "created"}
    assert calls[0][0] == "ticket4_intake_document"
    assert calls[0][1]["p_org_id"] == str(doc.org_id)


async def test_export_metadata_is_caller_bound_rpc_not_plain_update(monkeypatch):
    from app.repositories.document.document_repository import DocumentRepository
    import app.repositories.document.document_repository as module
    calls = []
    repo = DocumentRepository.__new__(DocumentRepository)
    repo.db = SimpleNamespace(rpc=lambda name, data: calls.append((name, data)) or object())
    repo._one = lambda response: response.data
    monkeypatch.setattr(module, "execute", AsyncMock(return_value=SimpleNamespace(data={"id": "exported"})))
    document_id, actor = uuid4(), uuid4()
    assert await repo.update_export(document_id, "csv", actor) == {"id": "exported"}
    assert calls == [("ticket4_record_document_export", {"p_document_id": str(document_id), "p_actor_id": str(actor), "p_format": "csv"})]
