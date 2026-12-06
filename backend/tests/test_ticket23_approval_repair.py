"""Ticket 23 — an interrupted approval must never stay half-applied.

`approvals.py` commits the workflow decision and then applies the AP side effects
in a second call. Mutation and source review (INV-F32) showed that a failure there
left `approval_workflows.status='approved'` with an unapproved document, no error
to the approver and no recovery. These tests pin the two halves of the fix:

* the worker refuses to submit an invoice that names no approved financial
  version (INV-F35), and
* the repair sweep replays only the interrupted post-decision write, attributed to
  the actor who actually decided the workflow — never inventing an approval.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.workers import bill_sync_worker as module


class Row(dict):
    """Dict with attribute access, matching the supabase row shape."""


class Query:
    def __init__(self, table, db):
        self.table_name = table
        self.db = db
        self.filters = []
        self.ordering = None
        self.max_rows = None

    def select(self, *_a, **_k):
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def is_(self, key, value):
        self.filters.append((key, value))
        return self

    @property
    def not_(self):
        return self

    def order(self, key, desc=False):
        self.ordering = (key, desc)
        return self

    def limit(self, value):
        self.max_rows = value
        return self

    def execute(self):
        rows = [
            Row(row)
            for row in self.db.tables.get(self.table_name, [])
            if all(str(row.get(k)) == str(v) for k, v in self.filters if v is not None)
            and all((k, v) for k, v in self.filters if v is None) is not None
        ]
        if self.ordering:
            rows.sort(key=lambda r: r.get(self.ordering[0]) or "", reverse=self.ordering[1])
        if self.max_rows is not None:
            rows = rows[: self.max_rows]
        return SimpleNamespace(data=rows)


class FakeDb:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return Query(name, self)


def _document(**overrides):
    data = {
        "org_id": str(uuid4()),
        "ap_enabled": True,
        "ap_status": module.InvoiceAPStatus.APPROVED.value,
        "erp_bill_id": None,
        "approved_financial_version": "version-1",
    }
    data.update(overrides)
    return SimpleNamespace(data=[data])


# ---------------------------------------------------------------------------
# INV-F35 — the worker refuses an invoice with no approved financial version
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_worker_refuses_an_invoice_with_no_approved_financial_version(monkeypatch):
    document = _document(approved_financial_version=None)
    worker = module.BillSyncWorker(db=MagicMock())
    provider = SimpleNamespace(name="xero", build_bill=AsyncMock())

    monkeypatch.setattr(module, "execute", AsyncMock(return_value=document))
    monkeypatch.setattr(module, "get_accounting_provider", AsyncMock(return_value=provider))
    monkeypatch.setattr(module, "record_provider_sync", MagicMock())
    worker.sync = MagicMock(enqueue=AsyncMock())

    result = await worker.run(document_id=uuid4())

    assert result == {"status": "not_eligible", "code": "approval_version_missing"}
    provider.build_bill.assert_not_awaited()
    worker.sync.enqueue.assert_not_awaited()


@pytest.mark.asyncio
async def test_worker_refuses_when_the_version_changed(monkeypatch):
    document = _document()
    worker = module.BillSyncWorker(db=MagicMock())
    provider = SimpleNamespace(name="xero", build_bill=AsyncMock())

    monkeypatch.setattr(module, "execute", AsyncMock(return_value=document))
    monkeypatch.setattr(module, "get_accounting_provider", AsyncMock(return_value=provider))
    monkeypatch.setattr(module, "record_provider_sync", MagicMock())
    monkeypatch.setattr(worker, "_current_financial_version", AsyncMock(return_value="other"))
    worker.sync = MagicMock(enqueue=AsyncMock())

    result = await worker.run(document_id=uuid4())

    assert result == {"status": "not_eligible", "code": "payload_reconciliation_failed"}
    worker.sync.enqueue.assert_not_awaited()


# ---------------------------------------------------------------------------
# INV-F32 — the repair sweep
# ---------------------------------------------------------------------------


def _tables(*, ap_status=None, actor="decided", workflow_type="document"):
    org_id, document_id, workflow_id = str(uuid4()), str(uuid4()), str(uuid4())
    tables = {
        "approval_workflows": [
            {
                "id": workflow_id,
                "org_id": org_id,
                "document_id": document_id,
                "status": "approved",
                "workflow_type": workflow_type,
            }
        ],
        "documents": [
            {
                "id": document_id,
                "org_id": org_id,
                "ap_status": ap_status or module.InvoiceAPStatus.AWAITING_APPROVAL.value,
            }
        ],
        "approval_history": (
            [
                {
                    "org_id": org_id,
                    "workflow_id": workflow_id,
                    "actor_id": str(uuid4()),
                    "action": "approved",
                    "created_at": "2026-12-05",
                }
            ]
            if actor
            else []
        ),
    }
    return tables, org_id, document_id, workflow_id


async def _repair(monkeypatch, tables, *, bridge=None, recorded=None):
    worker = module.BillSyncWorker(db=FakeDb(tables))
    calls = []

    class Bridge:
        def __init__(self, *_a, **_k):
            pass

        async def sync_after_decision(self, **kwargs):
            calls.append(kwargs)
            if bridge is not None:
                return await bridge(**kwargs)
            tables["documents"][0]["ap_status"] = module.InvoiceAPStatus.APPROVED.value
            return "approved"

    monkeypatch.setattr(
        module,
        "record_approval_bridge",
        (lambda *, result: recorded.append(result)) if recorded is not None else MagicMock(),
    )
    import app.services.ap.approval_bridge as bridge_module

    monkeypatch.setattr(bridge_module, "APApprovalBridge", Bridge)
    result = await worker.repair_approved_without_ap_state(limit=10)
    return result, calls


@pytest.mark.asyncio
async def test_repair_replays_the_interrupted_ap_write(monkeypatch):
    tables, _org, document_id, workflow_id = _tables()
    recorded: list = []

    result, calls = await _repair(monkeypatch, tables, recorded=recorded)

    assert result == {"repaired": 1, "needs_human": 0, "already": 0}
    assert len(calls) == 1
    assert calls[0]["document_id"] == module.UUID(document_id)
    assert calls[0]["workflow_id"] == module.UUID(workflow_id)
    # The replay must not dispatch a provider call of its own.
    assert calls[0]["enqueue_sync"] is False
    assert "repaired" in recorded


@pytest.mark.asyncio
async def test_repair_skips_an_invoice_that_is_already_approved(monkeypatch):
    tables, *_ = _tables(ap_status=module.InvoiceAPStatus.APPROVED.value)
    result, calls = await _repair(monkeypatch, tables)
    assert result == {"repaired": 0, "needs_human": 0, "already": 1}
    assert calls == []


@pytest.mark.asyncio
async def test_repair_never_invents_an_approver(monkeypatch):
    tables, _org, _doc, _wf = _tables(actor=None)
    recorded: list = []
    result, calls = await _repair(monkeypatch, tables, recorded=recorded)
    assert result == {"repaired": 0, "needs_human": 1, "already": 0}
    assert calls == []
    assert recorded == ["needs_human"]


@pytest.mark.asyncio
async def test_repair_leaves_a_record_that_no_longer_reconciles(monkeypatch):
    from app.services.ap.financial_record import IncompleteFinancialRecord

    tables, *_ = _tables()

    async def incomplete(**_kwargs):
        raise IncompleteFinancialRecord("The invoice subtotal, tax and total do not reconcile.")

    recorded: list = []
    result, _calls = await _repair(monkeypatch, tables, bridge=incomplete, recorded=recorded)
    assert result == {"repaired": 0, "needs_human": 1, "already": 0}
    assert recorded == ["needs_human"]


@pytest.mark.asyncio
async def test_repair_ignores_payment_workflows(monkeypatch):
    tables, *_ = _tables(workflow_type="payment")
    result, calls = await _repair(monkeypatch, tables)
    assert result == {"repaired": 0, "needs_human": 0, "already": 0}
    assert calls == []


@pytest.mark.asyncio
async def test_repair_records_failure_and_keeps_going(monkeypatch):
    tables, *_ = _tables()

    async def boom(**_kwargs):
        raise RuntimeError("database unavailable")

    recorded: list = []
    result, _calls = await _repair(monkeypatch, tables, bridge=boom, recorded=recorded)
    assert result == {"repaired": 0, "needs_human": 0, "already": 0}
    assert recorded == ["failed"]
