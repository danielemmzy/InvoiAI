"""AP run uses only a caller-bound durable request, not an inline worker."""
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app.routers import ap


@pytest.mark.anyio
async def test_run_returns_committed_request_without_inline_dispatch(monkeypatch):
    org, actor, doc, job = map(str, (uuid4(), uuid4(), uuid4(), uuid4()))
    response = {"document_id": doc, "org_id": org, "queued": True,
                "request_id": job, "request_status": "queued", "ap_status": "validating"}
    rpc = AsyncMock(return_value=response)
    monkeypatch.setattr(ap, "db", lambda: object())
    monkeypatch.setattr(ap.APMutationService, "_rpc", rpc)
    case = ap.APRunRequest(match_mode="non_po", idempotency_key="click-1")
    result = await ap.run_ap(doc, case, SimpleNamespace(org_id=org, user_id=actor))
    assert result == response
    rpc.assert_awaited_once_with("ticket4_request_ap_run", {
        "p_org_id": org, "p_document_id": doc, "p_actor_id": actor,
        "p_request": {"match_mode": "non_po", "purchase_order_id": None,
                      "goods_receipt_id": None}, "p_idempotency_key": "click-1",
    })


@pytest.mark.anyio
async def test_worker_starts_only_after_claim_and_finishes_with_claim_token(monkeypatch):
    from app.workers.ap_dispatch_worker import APDispatchWorker

    job = dict(zip(("id", "org_id", "document_id", "lease_token"), map(str, (uuid4(), uuid4(), uuid4(), uuid4()))))
    job.update(kind="run", generation=1)
    worker = APDispatchWorker(db=object())
    events = []

    async def rpc(name, fields):
        events.append(name)
        if name == "ticket4_claim_ap_processing_request":
            return job if len(events) == 1 else None
        assert fields == {"p_request_id": job["id"], "p_lease_token": job["lease_token"], "p_succeeded": True}
        return {"request_id": job["id"], "org_id": job["org_id"], "document_id": job["document_id"], "status": "completed"}

    async def process(claim):
        assert claim == job
        events.append("pipeline")

    monkeypatch.setattr(worker, "_rpc", rpc)
    monkeypatch.setattr(worker, "_process", process)
    assert await worker.run(limit=2) == {"completed": 1, "failed": 0}
    assert events == ["ticket4_claim_ap_processing_request", "pipeline",
                      "ticket4_finish_ap_processing_request", "ticket4_claim_ap_processing_request"]
