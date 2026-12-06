"""Ticket 23 — the approval bridge verifies, and never manufactures, the version.

``approved_financial_version`` is written by the authoritative decision RPC in
the same transaction as the workflow decision (migration
``20261208_ticket23_atomic_approval.sql``). The bridge's post-commit job is to
confirm that the stored authorization names exactly the record that is about to
be synchronized, and to refuse when it does not.

A bridge that recomputed a digest from current data and stored it would present
today's record as historically approved, so these tests pin:

* a matching stored version returns ``approved`` and enqueues the sync;
* a version that changed between validation and the write is refused;
* a legacy approval with no stored version requires reauthorization and writes
  nothing;
* an interrupted post-decision write is completed *without* rewriting the
  version.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services.ap import approval_bridge as bridge_module
from app.services.ap.approval_bridge import APApprovalBridge
from app.services.ap.financial_record import (
    IncompleteFinancialRecord,
    ReauthorizationRequired,
)


class Query:
    def __init__(self, table, db):
        self.table_name = table
        self.db = db
        self.filters = []
        self._single = False
        self._update = None

    def select(self, *_a, **_k):
        return self

    def update(self, values):
        self._update = dict(values)
        self.db.updates.append((self.table_name, dict(values)))
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def single(self, *_a, **_k):
        self._single = True
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        if self._update is not None:
            return SimpleNamespace(data=[self._update])
        rows = [
            row
            for row in self.db.tables.get(self.table_name, [])
            if all(str(row.get(k)) == str(v) for k, v in self.filters)
        ]
        if self._single:
            return SimpleNamespace(data=rows[0] if rows else None)
        return SimpleNamespace(data=rows)


class FakeDb:
    def __init__(self, tables):
        self.tables = tables
        self.updates: list[tuple[str, dict]] = []

    def table(self, name):
        return Query(name, self)


def _db(
    *,
    workflow_status="approved",
    workflow_type="document",
    stored_version="digest-v1",
    ap_status="approved",
):
    workflow_id, document_id, org_id = uuid4(), uuid4(), uuid4()
    db = FakeDb(
        {
            "approval_workflows": [
                {
                    "id": str(workflow_id),
                    "org_id": str(org_id),
                    "document_id": str(document_id),
                    "status": workflow_status,
                    "workflow_type": workflow_type,
                }
            ],
            "documents": [
                {
                    "id": str(document_id),
                    "org_id": str(org_id),
                    "status": "approved",
                    "ap_status": ap_status,
                    "approved_financial_version": stored_version,
                }
            ],
        }
    )
    return db, workflow_id, document_id, org_id


def _stub(monkeypatch, *, current_version="digest-v1", worker_calls=None):
    calls = worker_calls if worker_calls is not None else []

    async def fake_approvable(_db, *, org_id, document_id):
        return {"version": current_version}

    monkeypatch.setattr(bridge_module, "assert_document_is_approvable", fake_approvable)
    monkeypatch.setattr(
        bridge_module,
        "BillSyncWorker",
        lambda: SimpleNamespace(execute=AsyncMock(side_effect=lambda **kw: calls.append(kw))),
    )
    return calls


@pytest.mark.asyncio
async def test_bridge_accepts_a_stored_version_that_matches_and_enqueues(monkeypatch):
    db, workflow_id, document_id, _org = _db()
    worker_calls: list = []
    _stub(monkeypatch, worker_calls=worker_calls)

    outcome = await APApprovalBridge(db).sync_after_decision(
        workflow_id=workflow_id,
        document_id=document_id,
        actor_id=uuid4(),
        expected_financial_version="digest-v1",
    )

    assert outcome == "approved"
    # The RPC already applied the AP state; the bridge must not rewrite it.
    assert [values for table, values in db.updates if table == "documents"] == []
    assert worker_calls == [{"document_id": document_id}]


@pytest.mark.asyncio
async def test_bridge_refuses_a_version_that_changed_before_the_write(monkeypatch):
    db, workflow_id, document_id, _org = _db()
    _stub(monkeypatch, current_version="digest-v2")

    with pytest.raises(IncompleteFinancialRecord):
        await APApprovalBridge(db).sync_after_decision(
            workflow_id=workflow_id,
            document_id=document_id,
            actor_id=uuid4(),
            expected_financial_version="digest-v1",
        )

    assert db.updates == [], "a version mismatch must not write the document"


@pytest.mark.asyncio
async def test_bridge_refuses_a_record_edited_after_approval(monkeypatch):
    db, workflow_id, document_id, _org = _db(stored_version="digest-v1")
    _stub(monkeypatch, current_version="digest-after-edit")

    with pytest.raises(IncompleteFinancialRecord):
        await APApprovalBridge(db).sync_after_decision(
            workflow_id=workflow_id,
            document_id=document_id,
            actor_id=uuid4(),
        )

    assert db.updates == []


@pytest.mark.asyncio
async def test_bridge_never_invents_a_version_for_a_legacy_approval(monkeypatch):
    db, workflow_id, document_id, _org = _db(stored_version=None, ap_status="awaiting_approval")
    worker_calls: list = []
    _stub(monkeypatch, worker_calls=worker_calls)

    with pytest.raises(ReauthorizationRequired):
        await APApprovalBridge(db).sync_after_decision(
            workflow_id=workflow_id,
            document_id=document_id,
            actor_id=uuid4(),
        )

    assert db.updates == [], "no state may be written without approval evidence"
    assert worker_calls == []


@pytest.mark.asyncio
async def test_bridge_completes_an_interrupted_write_without_rewriting_the_version(
    monkeypatch,
):
    db, workflow_id, document_id, _org = _db(ap_status="awaiting_approval")
    worker_calls: list = []
    _stub(monkeypatch, worker_calls=worker_calls)

    outcome = await APApprovalBridge(db).sync_after_decision(
        workflow_id=workflow_id,
        document_id=document_id,
        actor_id=uuid4(),
        enqueue_sync=False,
    )

    assert outcome == "approved"
    updates = [values for table, values in db.updates if table == "documents"]
    assert len(updates) == 1
    assert updates[0]["ap_status"] == "approved"
    assert "approved_financial_version" not in updates[0]
    assert worker_calls == []


@pytest.mark.asyncio
async def test_bridge_does_not_enqueue_when_asked_not_to(monkeypatch):
    db, workflow_id, document_id, _org = _db()
    worker = SimpleNamespace(execute=AsyncMock())
    _stub(monkeypatch)
    monkeypatch.setattr(bridge_module, "BillSyncWorker", lambda: worker)

    await APApprovalBridge(db).sync_after_decision(
        workflow_id=workflow_id,
        document_id=document_id,
        actor_id=uuid4(),
        expected_financial_version="digest-v1",
        enqueue_sync=False,
    )

    worker.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_bridge_marks_a_rejected_workflow(monkeypatch):
    db, workflow_id, document_id, _org = _db(workflow_status="rejected")
    monkeypatch.setattr(bridge_module, "BillSyncWorker", lambda: SimpleNamespace(execute=AsyncMock()))

    outcome = await APApprovalBridge(db).sync_after_decision(
        workflow_id=workflow_id,
        document_id=document_id,
        actor_id=uuid4(),
    )

    assert outcome == "rejected"
    assert [values for table, values in db.updates if table == "documents"] == [
        {"status": "rejected", "ap_status": "rejected"}
    ]
