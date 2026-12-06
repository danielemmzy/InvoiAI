"""End-to-end nonterminal block/hold path through the Python adapters."""

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.core.enum.ap import PaymentInstructionStatus
from app.services.ap.approval_bridge import APApprovalBridge
from app.services.payment.payment_approval_service import PaymentApprovalService


class _Query:
    def __init__(self, db, table_name):
        self.db = db
        self.table_name = table_name
        self.operation = "select"
        self.payload = None
        self.single_result = False

    def select(self, *_args, **_kwargs):
        self.operation = "select"
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def single(self):
        self.single_result = True
        return self

    def update(self, payload):
        self.operation = "update"
        self.payload = payload
        return self

    def execute(self):
        self.db.calls.append((self.table_name, self.operation, self.payload))
        rows = self.db.rows.get(self.table_name, [])
        if self.single_result:
            return SimpleNamespace(data=rows[0] if rows else None)
        return SimpleNamespace(data=rows)


class _DB:
    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    def table(self, table_name):
        return _Query(self, table_name)


@pytest.mark.asyncio
async def test_bridge_persists_only_the_block_hold_and_never_syncs(monkeypatch):
    org, document, analysis, actor = uuid4(), uuid4(), uuid4(), uuid4()
    persist = AsyncMock(return_value={"id": str(uuid4())})
    sync = AsyncMock()
    monkeypatch.setattr(
        "app.services.ap.approval_bridge.BillSyncWorker",
        lambda: SimpleNamespace(execute=sync),
    )
    decision = SimpleNamespace(
        decision="block", reason="Review evidence", rule_id=uuid4()
    )
    db = _DB(
        {
            "approval_workflows": [],
            "documents": [
                {
                    "total_amount": "100",
                    "document_type": "invoice",
                    "vendor_name": "Vendor",
                    "vendor_id": None,
                    "external_source_data": None,
                    "capture_overrides": None,
                }
            ],
            "document_analyses": [{"risk_level": "medium"}],
            "invoice_exceptions": [],
        }
    )
    bridge = object.__new__(APApprovalBridge)
    bridge.db = db
    bridge.routing_engine = SimpleNamespace(
        build_plan=AsyncMock(return_value=([], "sequential", decision))
    )
    bridge.engine = SimpleNamespace(
        workflows=SimpleNamespace(auto_decide_with_audit=persist)
    )

    result = await bridge.create_workflow(
        org_id=org,
        document_id=document,
        analysis_id=analysis,
        initiated_by=actor,
    )

    assert result is None
    persist.assert_awaited_once()
    call = persist.await_args.kwargs
    assert call["org_id"] == org
    assert call["document_id"] == document
    assert call["actor_id"] == actor
    assert call["decision"] == "block"
    assert call["reason"] == "Review evidence"
    assert call["rule_id"] == decision.rule_id
    assert not any(
        table == "documents" and operation == "update"
        for table, operation, _payload in db.calls
    )
    sync.assert_not_awaited()


@pytest.mark.asyncio
async def test_payment_initiate_stops_at_a_review_hold_without_authorizing():
    org, document, actor, instruction_id = uuid4(), uuid4(), uuid4(), uuid4()
    instruction = SimpleNamespace(
        id=instruction_id,
        org_id=org,
        document_id=document,
        status=PaymentInstructionStatus.REQUESTED,
    )
    instructions = SimpleNamespace(
        get_or_create=AsyncMock(return_value=instruction),
        transition=AsyncMock(return_value=instruction),
        execute=AsyncMock(side_effect=AssertionError("must not execute")),
        repository=SimpleNamespace(get=AsyncMock(return_value=instruction)),
    )
    authorization = SimpleNamespace(
        evaluate=AsyncMock(side_effect=AssertionError("must not authorize"))
    )
    decision = SimpleNamespace(
        decision="block", reason="Review evidence", rule_id=uuid4()
    )
    db = _DB(
        {
            "approval_workflows": [],
            "documents": [
                {
                    "total_amount": "100",
                    "document_type": "invoice",
                    "vendor_name": "Vendor",
                    "vendor_id": None,
                    "external_source_data": None,
                    "capture_overrides": None,
                }
            ],
        }
    )
    service = object.__new__(PaymentApprovalService)
    service.db = db
    service.routing_engine = SimpleNamespace(
        build_plan=AsyncMock(return_value=([], "sequential", decision))
    )
    service.instructions = instructions
    service.authorization = authorization

    result = await service.initiate(
        org_id=org,
        document_id=document,
        requested_by=actor,
    )

    assert result is instruction
    instructions.transition.assert_awaited_once()
    assert instructions.transition.await_args.kwargs["to_status"] == (
        PaymentInstructionStatus.BLOCKED
    )
    assert instructions.transition.await_args.kwargs["actor_id"] == actor
    assert instructions.transition.await_args.kwargs["reason"] == "Review evidence"
    instructions.execute.assert_not_awaited()
    authorization.evaluate.assert_not_awaited()
    instructions.repository.get.assert_awaited_once_with(instruction_id)
