import logging
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.workers.analysis_worker import AnalysisWorker


@pytest.mark.asyncio
async def test_analysis_failure_logs_do_not_expose_provider_diagnostics(caplog):
    document_id = uuid4()
    service = AsyncMock()
    service.analyze_document.side_effect = RuntimeError("synthetic-private-provider-diagnostic")
    repository = AsyncMock()
    repository.update_processing_state.side_effect = RuntimeError("synthetic-private-persistence-diagnostic")
    repository.list_pending_analysis.return_value = [
        type("Document", (), {"id": document_id, "analysis_queued_at": None})()
    ]
    worker = AnalysisWorker(analysis_service=service, document_repository=repository)
    worker.retries = 1
    with caplog.at_level(logging.INFO):
        assert await worker.run_pending() == {"processed": 0, "failed": 1}
    assert "synthetic-private-provider-diagnostic" not in caplog.text
    assert "synthetic-private-persistence-diagnostic" not in caplog.text
    assert "code=" in caplog.text
    repository.update_processing_state.assert_awaited_once()


@pytest.mark.asyncio
async def test_notification_failure_persists_safe_message():
    from app.workers.notification_worker import NotificationWorker

    queue = AsyncMock()
    delivery_id = uuid4()
    queue.claim.return_value = [{"id": str(delivery_id), "channel": "email"}]
    dispatcher = AsyncMock()
    dispatcher.process.side_effect = RuntimeError("synthetic-private-smtp-payload")
    service = AsyncMock()
    service.recover_stale.return_value = 0
    service.fail.return_value = None
    worker = NotificationWorker(queue=queue, dispatcher=dispatcher, delivery_service=service)
    result = await worker.run()
    assert result["retrying"] == 1
    service.fail.assert_awaited_once()
    assert "synthetic-private-smtp-payload" not in service.fail.await_args.kwargs["error_message"]
    queue.acknowledge.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", ["quickbooks", "xero"])
async def test_accounting_worker_failure_does_not_log_provider_payload(caplog, provider):
    from types import SimpleNamespace
    from app.workers.quickbooks_worker import QuickBooksWorker
    from app.workers.xero_worker import XeroWorker

    repository = AsyncMock()
    repository.list_active_connections.return_value = [
        SimpleNamespace(id=uuid4(), org_id=uuid4(), realm_id="synthetic")
    ]
    worker_class = QuickBooksWorker if provider == "quickbooks" else XeroWorker
    worker = worker_class(integration_repository=repository)
    worker.execute = AsyncMock(side_effect=RuntimeError("synthetic-private-accounting-payload"))
    with caplog.at_level(logging.INFO):
        assert await worker.run_pending() == {"processed": 0, "failed": 1}
    assert "synthetic-private-accounting-payload" not in caplog.text
    assert "sync failed" in caplog.text


@pytest.mark.asyncio
async def test_embedding_failure_does_not_log_raw_document_diagnostics(caplog):
    from types import SimpleNamespace
    from app.workers.embedding_worker import EmbeddingWorker

    document = SimpleNamespace(id=uuid4())
    repository = AsyncMock()
    repository.get_document.return_value = document
    repository.list_documents_for_embedding.return_value = [document]
    service = AsyncMock()
    service.repository.document_embedding_exists.return_value = False
    service.document_embedding.side_effect = RuntimeError("synthetic-private-document-text")
    repository.update.side_effect = RuntimeError("synthetic-private-db-error")
    worker = EmbeddingWorker(repository=repository, embedding_service=service)
    worker.retries = 1
    with caplog.at_level(logging.INFO):
        assert await worker.run_pending() == {"processed": 0, "skipped": 0, "failed": 1}
    assert "synthetic-private-" not in caplog.text
    assert "code=" in caplog.text

