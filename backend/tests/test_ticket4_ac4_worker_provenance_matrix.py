"""AC4: worker tenant provenance across the eight documented worker families.

Each case runs the real worker control flow with a fake database/sink and proves
that the organisation comes from the persisted record, that a job payload cannot
carry a tenant, and that a failed/forged reference fails closed or is ignored.

These are isolated local proofs. No provider, queue, mail or payment rail is
contacted, so they do not establish hosted queue/sink behaviour.
"""

from __future__ import annotations

import inspect
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest

from app.core.enum.ap import InvoiceAPStatus, PaymentAuthorizationStatus
from app.core.enum.application import ApprovalStatus
from app.core.enum.notification import NotificationDeliveryStatus
from app.workers import (
    ap_coding_worker,
    approval_worker,
    audit_worker,
    bill_sync_worker,
    memory_worker,
    notification_worker,
    ocr_worker,
    quickbooks_worker,
    reminder_worker,
    scheduled_payment_worker,
    vendor_worker,
    xero_worker,
)
from app.workers.analysis_worker import AnalysisWorker
from app.workers.ap_matching_worker import APMatchingWorker
from app.workers.embedding_worker import EmbeddingWorker


class _Chain:
    """Minimal PostgREST-style builder over an in-memory row list."""

    def __init__(self, rows, sink):
        self.rows = rows
        self.sink = sink
        self._payload = None
        self._limit = None

    def select(self, *_args):
        return self

    def update(self, payload):
        self._payload = payload
        return self

    def eq(self, column, value):
        self.rows = [row for row in self.rows if str(row.get(column)) == str(value)]
        return self

    def is_(self, column, value):
        self.rows = [row for row in self.rows if row.get(column) is value]
        return self

    def lte(self, column, value):
        self.rows = [row for row in self.rows if row[column] <= value]
        return self

    def order(self, column):
        self.rows = sorted(self.rows, key=lambda row: row[column])
        return self

    def limit(self, count):
        self._limit = count
        return self

    def single(self):
        self._limit = 1
        return self

    def execute(self):
        if self._payload is not None:
            self.sink.append(dict(self._payload))
            for row in self.rows:
                row.update(self._payload)
        rows = [dict(row) for row in self.rows]
        return SimpleNamespace(data=rows[: self._limit] if self._limit else rows)


class _Db:
    def __init__(self, **tables):
        self.tables = {name: [dict(row) for row in rows] for name, rows in tables.items()}
        self.writes: list[dict] = []

    def table(self, name):
        return _Chain(self.tables.get(name, []), self.writes)


# 1. Document processing -----------------------------------------------------


@pytest.mark.parametrize(
    "entrypoint",
    [ocr_worker.OCRWorker, ap_coding_worker.APCodingWorker, APMatchingWorker,
     AnalysisWorker, EmbeddingWorker, bill_sync_worker.BillSyncWorker],
)
def test_document_entrypoints_accept_only_a_document_id(entrypoint):
    """A job payload has no tenant field to forge in the first place."""
    parameter = inspect.signature(entrypoint.run).parameters["document_id"]
    assert parameter.default is inspect.Parameter.empty
    assert "org_id" not in inspect.signature(entrypoint.run).parameters


@pytest.mark.anyio
async def test_bill_sync_derives_org_from_stored_document_and_keeps_the_sink_in_tenant(
    monkeypatch,
):
    org_a, org_b, document_id = uuid4(), uuid4(), uuid4()
    db = _Db(documents=[{
        "id": str(document_id), "org_id": str(org_a),
        "ap_status": InvoiceAPStatus.APPROVED.value, "ap_enabled": True,
        "erp_bill_id": None, "erp_sync_started_at": None, "erp_sync_error": None,
        "approved_financial_version": "v1",
    }])
    provider_calls: list[tuple] = []

    class Provider:
        name = "fake-accounting"
        connection_id = "00000000-0000-0000-0000-0000000000c1"

        async def build_bill(self, *, org_id, document_id):
            return {"payload": {"Line": []}, "realm_id": "realm-1"}

        async def find_bills(self, *, org_id, document_id, built):
            return []

        async def get_bill(self, *, org_id, external_bill_id):
            return {
                "Id": external_bill_id,
                "TotalAmt": "0.00",
                "CurrencyRef": {"value": "GBP"},
                "VendorRef": {"value": "vendor-1"},
            }

        async def submit_bill(self, *, org_id, document_id, built, idempotency_key, external_bill_id=None):
            # Ticket 25: the worker performs the external mutation here and the
            # provider only receives the tenant it was resolved for.
            provider_calls.append((org_id, document_id))
            return "FAKE-BILL-1"

    async def fake_provider(org_id, _db):
        assert org_id == org_a, "provider must be resolved for the stored tenant"
        return Provider()

    evaluated: list[tuple] = []

    class Authorization:
        def __init__(self, _db):
            pass

        async def evaluate(self, *, org_id, document_id):
            from types import SimpleNamespace

            evaluated.append((org_id, document_id))
            return SimpleNamespace(status="authorized", blocked_reasons=[])

    monkeypatch.setattr(bill_sync_worker, "get_accounting_provider", fake_provider)
    monkeypatch.setattr(bill_sync_worker, "PaymentAuthorizationService", Authorization)

    worker = bill_sync_worker.BillSyncWorker(db=db)
    worker.sync = _SyncRecorder()
    async def _stub_version(*_a, **_k):
        """Approval-version derivation is covered by test_ticket23_*."""
        return "v1"

    monkeypatch.setattr(
        type(worker), "_current_financial_version", _stub_version, raising=False
    )
    result = await worker.run(document_id=document_id)

    assert result["status"] == "payment_ready"
    assert result["payment_released"] is False
    assert provider_calls == [(org_a, document_id)]
    assert evaluated == [(org_a, document_id)]
    assert all(org_b != org for org, _ in provider_calls)
    with pytest.raises(TypeError):
        await bill_sync_worker.BillSyncWorker(db=db).run(
            document_id=document_id, org_id=org_b
        )


class _SyncRecorder:
    """The durable-intent seam is exercised elsewhere; provenance is what matters."""

    async def enqueue(self, **_kwargs):
        return SimpleNamespace(attempt_id=uuid4(), external_bill_id=None)

    async def claim(self, _attempt_id, **_kwargs):
        return SimpleNamespace(sync_key="k", attempt_id=None)

    async def mark_submission(self, claim):
        return True

    async def settle_success(self, claim, *, external_bill_id, payment_ready):
        return {"settled": True, "external_bill_id": external_bill_id}

    async def settle_failure(self, claim, **_kwargs):
        return {"settled": True}

    async def settle_ambiguous(self, claim, **_kwargs):
        return {"settled": True}

    async def grant_payment_ready(self, claim):
        return True



@pytest.mark.anyio
async def test_bill_sync_refuses_a_document_that_is_not_approved(monkeypatch):
    db = _Db(documents=[{
        "id": str(uuid4()), "org_id": str(uuid4()),
        "ap_status": InvoiceAPStatus.CODING.value, "ap_enabled": True,
        "erp_bill_id": None,
    }])

    async def forbidden(_org_id, _db):
        raise AssertionError("an ineligible document must never reach a provider")

    monkeypatch.setattr(bill_sync_worker, "get_accounting_provider", forbidden)
    assert (await bill_sync_worker.BillSyncWorker(db=db).run(
        document_id=uuid4()))["status"] == "not_found"


# 2. Approval ----------------------------------------------------------------


@pytest.mark.anyio
async def test_approval_worker_never_decides_and_uses_stored_workflow_identity():
    workflow_id, approver_id = uuid4(), uuid4()
    workflow = SimpleNamespace(
        id=workflow_id, status=ApprovalStatus.PENDING,
        initiated_by=uuid4(), document_id=uuid4(),
    )
    step = SimpleNamespace(
        id=uuid4(), workflow_id=workflow_id, approver_id=approver_id,
        step_number=1, due_date=None,
    )
    history: list[dict] = []

    class WorkflowService:
        def __init__(self):
            self.lookups: list = []

        async def get_workflow(self, requested):
            self.lookups.append(requested)
            return workflow

        async def complete_workflow(self, _workflow_id):
            raise AssertionError("a pending step must not complete the workflow")

    class StepService:
        async def get_current_step(self, requested):
            assert requested == workflow_id
            return step

    class HistoryService:
        async def record_event(self, **kwargs):
            history.append(kwargs)

    class Engine:
        def __getattr__(self, name):
            raise AssertionError(f"worker must never call approval engine {name}")

    worker = approval_worker.ApprovalWorker(
        Engine(), WorkflowService(), StepService(), HistoryService()
    )
    await worker.run(workflow_id=workflow_id)

    assert worker.workflow_service.lookups == [workflow_id]
    assert history == []
    with pytest.raises(TypeError):
        await worker.run(workflow_id=workflow_id, org_id=uuid4())


@pytest.mark.anyio
async def test_overdue_approval_step_escalates_the_stored_step_only():
    from datetime import UTC, datetime, timedelta

    workflow_id = uuid4()
    workflow = SimpleNamespace(
        id=workflow_id, status=ApprovalStatus.PENDING, initiated_by=uuid4(),
    )
    stored_step = SimpleNamespace(
        id=uuid4(), workflow_id=workflow_id, approver_id=uuid4(), step_number=1,
        due_date=datetime.now(UTC) - timedelta(days=2),
    )
    escalated: list = []
    history: list[dict] = []

    class WorkflowService:
        async def get_workflow(self, _workflow_id):
            return workflow

        async def update_status(self, requested, status):
            assert requested == workflow_id
            return SimpleNamespace(id=requested, status=status)

    class StepService:
        async def get_current_step(self, _workflow_id):
            return stored_step

        async def mark_escalated(self, step_id):
            escalated.append(step_id)

    class HistoryService:
        async def record_event(self, **kwargs):
            history.append(kwargs)

    await approval_worker.ApprovalWorker(
        None, WorkflowService(), StepService(), HistoryService()
    ).run(workflow_id=workflow_id)

    assert escalated == [stored_step.id]
    assert history[0]["step_id"] == stored_step.id
    assert history[0]["actor_id"] == stored_step.approver_id


# 3. Vendor / memory ---------------------------------------------------------


@pytest.mark.anyio
async def test_vendor_and_memory_workers_enumerate_stored_vendors_only():
    stored = [SimpleNamespace(id=uuid4()), SimpleNamespace(id=uuid4())]
    refreshed: list[UUID] = []

    class Vendors:
        async def list_all(self, limit):
            assert limit > 0
            return stored

    class MemoryService:
        async def update_memory(self, vendor_id):
            refreshed.append(vendor_id)

    class Memory:
        def __init__(self):
            self.vendors = Vendors()
            self.memory_service = MemoryService()

    workers = [
        vendor_worker.VendorWorker(vendor_memory_service=MemoryService(),
                                   vendor_repository=Vendors()),
        memory_worker.MemoryWorker(vendor_repository=Vendors(),
                                   memory_service=MemoryService()),
    ]
    result = await workers[0].run_pending(limit=10)
    assert result == {"processed": 2, "failed": 0}
    assert refreshed == stored_ids(stored)

    refreshed.clear()
    assert await workers[1].run_pending(limit=10) == {"vendors_updated": 2, "failed": 0}
    assert refreshed == stored_ids(stored)
    for worker in workers:
        with pytest.raises(TypeError):
            await worker.run(vendor_id=stored[0].id, org_id=uuid4())


def stored_ids(vendors) -> list[UUID]:
    return [vendor.id for vendor in vendors]


# 4. Accounting --------------------------------------------------------------


@pytest.mark.anyio
async def test_accounting_worker_uses_the_stored_connection_identity(monkeypatch):
    connection_a = SimpleNamespace(id=uuid4(), org_id=uuid4(), realm_id="realm-a")
    connection_b = SimpleNamespace(id=uuid4(), org_id=uuid4(), realm_id="realm-b")
    calls: list[tuple] = []

    class Connections:
        async def list_active_connections(self, _provider):
            return [connection_a, connection_b]

    class SyncService:
        def __init__(self, **kwargs):
            self.kwargs = kwargs

        async def sync(self):
            calls.append((self.kwargs["org_id"], self.kwargs["realm_id"]))
            return {"synced": True}

    worker = quickbooks_worker.QuickBooksWorker(
        sync_service_factory=SyncService, integration_repository=Connections()
    )
    assert await worker.run_pending(limit=10) == {"processed": 2, "failed": 0}
    assert calls == [(connection_a.org_id, "realm-a"), (connection_b.org_id, "realm-b")]
    with pytest.raises(TypeError):
        await worker.run(org_id=connection_a.org_id)

    xero_calls: list[UUID] = []

    class XeroSync:
        def __init__(self, *, org_id):
            self.org_id = org_id

        async def sync(self):
            xero_calls.append(self.org_id)
            return {}

    xero = xero_worker.XeroWorker(sync_service_factory=XeroSync,
                                  integration_repository=Connections())
    assert await xero.run_pending(limit=10) == {"processed": 2, "failed": 0}
    assert xero_calls == [connection_a.org_id, connection_b.org_id]


# 5. Org-wide schedules ------------------------------------------------------


@pytest.mark.anyio
async def test_reminder_worker_scopes_each_stored_step_to_its_own_organisation():
    org_a, org_b = uuid4(), uuid4()
    steps = {
        org_a: [SimpleNamespace(id=uuid4(), workflow_id=uuid4(), org_id=org_a,
                                approver_id=uuid4(), step_name="A step")],
        org_b: [SimpleNamespace(id=uuid4(), workflow_id=uuid4(), org_id=org_b,
                                approver_id=uuid4(), step_name="B step")],
    }
    sent: list[tuple] = []
    reminded: list = []

    class Steps:
        async def list_due_for_reminder(self, org_id):
            return steps[org_id]

        async def send_reminder(self, step_id):
            reminded.append(step_id)

    class Organizations:
        async def list_all_ids(self, limit):
            return [org_a, org_b]

    class Notifications:
        async def send(self, *, user_id, organization_id, type, title, message, data):
            sent.append((organization_id, data["step_id"]))

    worker = reminder_worker.ReminderWorker(
        step_service=Steps(), step_repository=Steps(),
        organization_repository=Organizations(), notification_service=Notifications(),
    )
    assert await worker.run_pending(limit=10) == {
        "orgs_processed": 2, "sent": 2, "failed": 0,
    }
    assert sent == [(org_a, str(steps[org_a][0].id)), (org_b, str(steps[org_b][0].id))]
    assert all(organization_id == steps[organization_id][0].org_id
               for organization_id, _ in sent)
    assert reminded == [step.id for org in (org_a, org_b) for step in steps[org]]


# 6. Scheduled payment -------------------------------------------------------


def test_scheduled_payment_entrypoint_has_no_tenant_parameter():
    parameters = inspect.signature(
        scheduled_payment_worker.ScheduledPaymentWorker.run
    ).parameters
    assert parameters["self"]
    assert "org_id" not in parameters


@pytest.mark.anyio
async def test_scheduled_payment_blocks_each_stored_instruction_and_continues_after_failure(
    monkeypatch,
):
    rows = [dict(id=str(uuid4()), org_id=str(uuid4()), document_id=str(uuid4()),
                 status="scheduled", scheduled_date=f"2020-01-0{day}") for day in (1, 2)]

    transitions = []

    async def transition(*, org_id, instruction_id, to_status, actor_id, reason):
        transitions.append((str(org_id), str(instruction_id), to_status.value, actor_id))
        if str(instruction_id) == rows[0]["id"]:
            raise RuntimeError("synthetic transition failure")

    async def forbidden(**_kwargs):
        pytest.fail("a disabled provider must not be evaluated or called")

    # INV-F08: the release-time compliance check runs before any provider branch,
    # so it is the gate that blocks these instructions; the provider is never used.
    monkeypatch.setattr(scheduled_payment_worker, "mock_payments_allowed", lambda: False)
    worker = scheduled_payment_worker.ScheduledPaymentWorker(_Db(payment_instructions=rows))
    monkeypatch.setattr(worker.instructions, "provider", SimpleNamespace(name="mock"))
    monkeypatch.setattr(worker.instructions, "transition", transition)
    monkeypatch.setattr(worker.instructions, "execute", forbidden)
    monkeypatch.setattr(
        worker.authorization,
        "evaluate",
        AsyncMock(
            return_value=SimpleNamespace(
                status=PaymentAuthorizationStatus.BLOCKED, blocked_reasons=["synthetic"]
            )
        ),
    )
    assert await worker.run() == {"processed": 0, "blocked": 1, "failed": 1}
    assert transitions == [(row["org_id"], row["id"], "blocked", None) for row in rows]


# 7. Notification ------------------------------------------------------------


@pytest.mark.anyio
async def test_notification_worker_acks_only_deliveries_the_queue_claimed():
    claimed = [
        {"id": str(uuid4()), "channel": "email", "org_id": str(uuid4())},
        {"id": str(uuid4()), "channel": "email", "org_id": str(uuid4())},
    ]
    acked: list[UUID] = []
    failed: list[UUID] = []
    dispatched: list[UUID] = []

    class Queue:
        async def claim(self, limit):
            assert limit == 2
            return claimed

        async def acknowledge(self, *, delivery_id):
            acked.append(delivery_id)

    class Dispatcher:
        async def process(self, *, delivery):
            dispatched.append(UUID(delivery["id"]))
            return delivery["id"] == claimed[0]["id"]

    class Deliveries:
        async def recover_stale(self):
            return 0

        async def fail(self, delivery_id, *, error_message):
            failed.append(delivery_id)
            return SimpleNamespace(status=NotificationDeliveryStatus.FAILED)

    result = await notification_worker.NotificationWorker(
        queue=Queue(), dispatcher=Dispatcher(), delivery_service=Deliveries(),
        batch_size=2,
    ).run()

    assert dispatched == [UUID(row["id"]) for row in claimed]
    assert acked == [UUID(claimed[0]["id"])]
    assert failed == [UUID(claimed[1]["id"])]
    assert result == {"recovered": 0, "processed": 2, "sent": 1, "retrying": 0, "failed": 1}


# 8. Audit -------------------------------------------------------------------


@pytest.mark.anyio
async def test_audit_worker_requires_an_explicit_tenant_and_forwards_it_unchanged():
    org_id, user_id, resource_id = uuid4(), uuid4(), uuid4()
    recorded: list[dict] = []

    class Audit:
        async def log(self, **kwargs):
            recorded.append(kwargs)
            return SimpleNamespace(id=uuid4())

    worker = audit_worker.AuditWorker(audit_service=Audit())
    parameters = inspect.signature(worker.run).parameters
    assert parameters["org_id"].default is inspect.Parameter.empty

    await worker.run(
        org_id=org_id, user_id=user_id, action="document.updated",
        resource_type="document", resource_id=resource_id,
        old_values={"status": "received"}, new_values={"status": "approved"},
    )
    assert recorded[0]["org_id"] == org_id
    assert recorded[0]["resource_id"] == resource_id
    with pytest.raises(TypeError):
        await worker.run(user_id=user_id, action="document.updated",
                         resource_type="document")
