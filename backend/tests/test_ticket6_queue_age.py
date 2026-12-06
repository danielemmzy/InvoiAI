"""Queue-age gauges from the registered consumers, with persisted timestamp values."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import UUID, uuid4

import pytest

from app.core.observability import MetricsRegistry
from app.repositories.document.document_repository import DocumentRepository
from app.scheduler import periodic_jobs
from app.services.analysis.analysis_service import AnalysisService
from app.services.notification.notification_delivery_service import NotificationDeliveryService
from app.services.notification.notification_dispatcher import NotificationDispatcher
from app.services.notification.queue.database_queue import DatabaseNotificationQueue
from app.services.ocr.ocr_service import OCRService
from app.workers.analysis_worker import AnalysisWorker
from app.workers.ap_dispatch_worker import APDispatchWorker
from app.workers.notification_worker import NotificationWorker
from app.workers.ocr_worker import OCRWorker


@pytest.fixture
def queue_gauges(monkeypatch):
    registry = MetricsRegistry()
    monkeypatch.setattr("app.core.observability.metrics", registry)
    return lambda: registry.snapshot()["gauges"]


def _scheduled(name):
    return next(job.worker for job in periodic_jobs.cron.jobs if job.name == name)


def _response(data):
    return SimpleNamespace(execute=lambda: SimpleNamespace(data=data))


def _ap_claim(**timestamps):
    return {
        **{key: str(uuid4()) for key in ("id", "org_id", "document_id", "lease_token")},
        "kind": "run",
        "generation": 1,
        **timestamps,
    }


@pytest.mark.asyncio
async def test_ap_dispatch_reports_oldest_observed_queue_wait(monkeypatch, queue_gauges):
    older = _ap_claim(created_at="2026-07-01T10:00:00.500+01:00", started_at="2026-07-01T09:02:00Z")
    newer = _ap_claim(created_at="2026-07-01T09:02:25Z", started_at="2026-07-01T09:02:30Z")
    claims = iter([older, newer, None])
    finished = []

    class DB:
        def rpc(self, name, args):
            if name == "ticket4_claim_ap_processing_request":
                assert not args
                return _response(next(claims))
            assert name == "ticket4_finish_ap_processing_request"
            job = {row["id"]: row for row in (older, newer)}[args["p_request_id"]]
            assert args == {
                "p_request_id": job["id"], "p_lease_token": job["lease_token"], "p_succeeded": True,
            }
            finished.append(job["id"])
            return _response({
                "request_id": job["id"], "org_id": job["org_id"],
                "document_id": job["document_id"], "status": "completed",
            })

    monkeypatch.setattr("app.workers.ap_dispatch_worker.get_supabase", DB)
    process = AsyncMock()
    monkeypatch.setattr(APDispatchWorker, "_process", process)

    await _scheduled("ap-dispatch")()

    assert finished == [older["id"], newer["id"]]
    assert process.await_count == 2
    assert queue_gauges() == {"queue_age_seconds{queue=ap_outbox}": 119.5}


@pytest.mark.asyncio
@pytest.mark.parametrize("queued_at, expected_age", [
    ("2026-07-01T09:00:00Z", 69.0),
    (None, None),
    ("invalid", None),
    ("2026-07-01T09:00:00", None),
    ("2026-07-01T09:01:10Z", None),
])
async def test_notification_wait_uses_only_valid_enqueue_time(monkeypatch, queue_gauges, queued_at, expected_age):
    delivery_id = uuid4()
    claimed = {
        "id": str(delivery_id),
        "channel": "email",
        "status": "processing",
        "attempt_count": 2,
        "created_at": "2026-07-01T08:13:00Z",
        "next_retry_at": "2026-07-01T09:01:00Z",
        "processing_started_at": "2026-07-01T09:01:09Z",
    }
    if queued_at is not None:
        claimed["queued_at"] = queued_at

    class DB:
        def rpc(self, name, args):
            assert (name, args) == ("claim_notification_deliveries", {"p_limit": 10})
            return _response([claimed])

    queue = DatabaseNotificationQueue(DB())
    acknowledge = AsyncMock(return_value=True)
    monkeypatch.setattr(queue, "acknowledge", acknowledge)
    worker = NotificationWorker(
        queue=queue,
        dispatcher=Mock(spec=NotificationDispatcher, process=AsyncMock(return_value=True)),
        delivery_service=Mock(spec=NotificationDeliveryService, recover_stale=AsyncMock(return_value=1)),
    )
    monkeypatch.setattr(periodic_jobs, "get_container", lambda: SimpleNamespace(notification_worker=worker))

    assert await _scheduled("notification-delivery")() == {
        "recovered": 1, "processed": 1, "sent": 1, "retrying": 0, "failed": 0,
    }
    acknowledge.assert_awaited_once_with(delivery_id=delivery_id)
    assert queue_gauges() == (
        {"queue_age_seconds{queue=notifications}": expected_age} if expected_age is not None else {}
    )


def _document_scan(monkeypatch, *rows):
    db = Mock()
    select = db.table.return_value.select.return_value
    response = select.eq.return_value.order.return_value.limit.return_value
    response.execute.return_value = SimpleNamespace(data=list(rows))
    monkeypatch.setattr("app.repositories.base.get_supabase", lambda: db)
    return db, response


def _pending_ocr(monkeypatch, *rows):
    db, response = _document_scan(monkeypatch, *rows)
    run_ocr = AsyncMock()
    worker = OCRWorker(
        ocr_service=Mock(spec=OCRService, run_ocr=run_ocr),
        document_repository=DocumentRepository(),
    )
    monkeypatch.setattr(periodic_jobs, "get_container", lambda: SimpleNamespace(ocr_worker=worker))
    return db, response, run_ocr


def _document(**fields):
    return {
        "id": str(uuid4()), "org_id": str(uuid4()), "source": "manual", "document_type": "invoice",
        "industry": "general", "file_url": "private.pdf", "file_name": "private.pdf", "file_type": "pdf",
        "status": "pending", "pipeline_stage": "intake", **fields,
    }


@pytest.mark.asyncio
async def test_ocr_reports_pending_intake_age_at_scan(monkeypatch, queue_gauges):
    now = datetime.now(UTC)
    created = now - timedelta(seconds=90)
    document = _document(created_at=created.isoformat(), updated_at=now.isoformat())
    db, _, run_ocr = _pending_ocr(monkeypatch, document)

    assert await _scheduled("ocr-processing")() == {"processed": 1, "failed": 0}

    db.table.assert_called_once_with("documents")
    db.table.return_value.select.return_value.eq.assert_called_once_with("status", "pending")
    run_ocr.assert_awaited_once_with(document_id=UUID(document["id"]), trigger_analysis=True)
    assert 90 <= queue_gauges()["queue_age_seconds{queue=ocr}"] <= (datetime.now(UTC) - created).total_seconds()


@pytest.mark.asyncio
@pytest.mark.parametrize("next_scan", ["empty", "missing_timestamp", "probe_error"])
async def test_ocr_scan_without_a_sample_keeps_last_measured_age(monkeypatch, queue_gauges, next_scan):
    created = datetime.now(UTC) - timedelta(minutes=5)
    _, response, run_ocr = _pending_ocr(monkeypatch, _document(created_at=created.isoformat()))
    scheduled = _scheduled("ocr-processing")
    await scheduled()
    last_sample = queue_gauges()
    assert last_sample["queue_age_seconds{queue=ocr}"] >= 300

    if next_scan == "probe_error":
        response.execute.side_effect = RuntimeError("scan unavailable")
        with pytest.raises(RuntimeError, match="scan unavailable"):
            await scheduled()
    else:
        rows = [] if next_scan == "empty" else [_document(updated_at=created.isoformat())]
        response.execute.return_value = SimpleNamespace(data=rows)
        assert await scheduled() == {"processed": len(rows), "failed": 0}
        assert run_ocr.await_count == 1 + len(rows)

    assert queue_gauges() == last_sample


@pytest.mark.asyncio
@pytest.mark.parametrize("next_scan", ["empty", "missing", "invalid", "naive", "future", "probe_error"])
async def test_analysis_reports_durable_wait_and_keeps_last_measured_age(monkeypatch, queue_gauges, next_scan):
    now = datetime.now(UTC)
    queued_at = now - timedelta(seconds=90)
    document = _document(
        status="ocr_complete", pipeline_stage="ocr", created_at="2026-07-01T08:00:00Z",
        classified_at="2026-07-01T09:00:00Z", updated_at=now.isoformat(),
    )
    db, response = _document_scan(
        monkeypatch, {**document, "analysis_queued_at": queued_at.isoformat()},
        _document(status="ocr_complete", analysis_queued_at=now.isoformat()),
    )
    db.table.return_value.update.return_value.eq.return_value.execute.return_value = SimpleNamespace(data=[])
    analyze = AsyncMock()
    worker = AnalysisWorker(
        analysis_service=Mock(spec=AnalysisService, analyze_document=analyze),
        document_repository=DocumentRepository(),
    )
    monkeypatch.setattr(periodic_jobs, "get_container", lambda: SimpleNamespace(analysis_worker=worker))
    scheduled = _scheduled("analysis")

    assert await scheduled() == {"processed": 2, "failed": 0}

    select = db.table.return_value.select.return_value
    select.eq.assert_called_once_with("status", "ocr_complete")
    select.eq.return_value.order.assert_called_once_with("updated_at")
    assert analyze.await_args_list[0].kwargs == {"document_id": UUID(document["id"])}
    last_sample = queue_gauges()
    assert 90 <= last_sample["queue_age_seconds{queue=analysis}"] <= (datetime.now(UTC) - queued_at).total_seconds()

    if next_scan == "probe_error":
        response.execute.side_effect = RuntimeError("scan unavailable")
        with pytest.raises(RuntimeError, match="scan unavailable"):
            await scheduled()
    else:
        timestamps = {
            "missing": None, "invalid": "not a timestamp", "naive": queued_at.replace(tzinfo=None).isoformat(),
            "future": (now + timedelta(days=1)).isoformat(),
        }
        rows = [] if next_scan == "empty" else [{**document, "analysis_queued_at": timestamps[next_scan]}]
        response.execute.return_value = SimpleNamespace(data=rows)
        assert await scheduled() == {"processed": len(rows), "failed": 0}
        assert analyze.await_count == 2 + len(rows)
    assert queue_gauges() == last_sample
