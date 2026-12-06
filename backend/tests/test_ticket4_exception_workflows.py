"""Caller adapter contract for atomic exception correction and waiver."""
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.error_handler import AppError
from app.repositories.ap.exception_repository import InvoiceExceptionRepository
from app.services.ap.exception_service import ExceptionService


@pytest.mark.asyncio
@pytest.mark.parametrize("waive", [False, True])
async def test_resolution_calls_only_atomic_rpc_and_checks_receipt(waive):
    org, exc, actor, doc, request = [uuid4() for _ in range(5)]
    result = dict(updated=True, exception_id=str(exc), document_id=str(doc),
                  org_id=str(org), actor_id=str(actor), status="waived" if waive else "resolved",
                  queued=True, request_id=str(request))
    calls = []

    class DB:
        def rpc(self, name, params):
            calls.append((name, params))
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=result))

        def table(self, name):
            pytest.fail("resolution must never fall back to direct writes")

    repo = InvoiceExceptionRepository.__new__(InvoiceExceptionRepository)
    repo.db = DB()
    service = ExceptionService.__new__(ExceptionService)
    service.repo = repo
    assert await service.resolve(org, exc, actor, "  Invoice reviewed and corrected  ", waive) == result
    assert calls == [("ticket4_transition_ap_exception", {
        "p_org_id": str(org), "p_exception_id": str(exc), "p_actor_id": str(actor),
        "p_note": "Invoice reviewed and corrected", "p_waive": waive,
    })]


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [{}, {"updated": False}, {"queued": False},
                                  {"org_id": str(uuid4())}, {"exception_id": str(uuid4())},
                                  {"actor_id": str(uuid4())}, {"request_id": "invalid"},
                                  {"document_id": None}, {"status": "waived"}])
async def test_invalid_receipt_never_reports_success(change):
    org, exc, actor, doc = [uuid4() for _ in range(4)]
    result = dict(updated=True, org_id=str(org), exception_id=str(exc), actor_id=str(actor),
                  document_id=str(doc), request_id=str(uuid4()), queued=True, status="resolved")
    result = {} if not change else {**result, **change}
    service = ExceptionService.__new__(ExceptionService)

    class Repo:
        async def resolve(self, *args, **kwargs):
            return result
    service.repo = Repo()
    with pytest.raises(AppError) as error:
        await service.resolve(org, exc, actor, "Invoice corrected")
    assert error.value.status_code == 500


@pytest.mark.asyncio
@pytest.mark.parametrize("note", [None, "", "    ", "x", "  ----  "])
async def test_meaningful_reason_required_before_persistence(note):
    service = ExceptionService.__new__(ExceptionService)
    service.repo = None
    with pytest.raises(AppError) as error:
        await service.resolve(uuid4(), uuid4(), uuid4(), note)
    assert error.value.status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize("batch", [False, True])
@pytest.mark.parametrize("generation,actual,expected_writes", [(7, "101", 0), (8, "101", 1), (7, "110", 1)])
async def test_matching_respects_only_waivers_of_the_same_finding(batch, generation, actual, expected_writes):
    from datetime import UTC, datetime
    from app.models.domain.ap import InvoiceException
    org, doc, waived_id = [uuid4() for _ in range(3)]
    now = datetime.now(UTC)
    waived = dict(id=str(waived_id), org_id=str(org), document_id=str(doc),
                  exception_type="price_mismatch", status="waived", title="Price mismatch", severity="warning",
                  expected_value="100", actual_value="101",
                  details={"input_generation": 7}, created_at=now.isoformat(), updated_at=now.isoformat())
    writes = []

    class Query:
        def __init__(self, table):
            self.name = table
            self.statuses = []
            self.payload = None
        def select(self, *args): return self
        def eq(self, *args): return self
        def limit(self, *args): return self
        def in_(self, key, values):
            self.statuses = values
            return self
        def insert(self, payload):
            self.payload = payload
            return self
        def update(self, payload):
            pytest.fail("waiver history must not be overwritten")
        def execute(self):
            if self.payload is not None:
                writes.append(self.payload)
                rows = self.payload if isinstance(self.payload, list) else [self.payload]
                return SimpleNamespace(data=[{**waived, **row, "status": "open"} for row in rows])
            if self.name == "documents":
                return SimpleNamespace(data=[{"ap_processing_generation": generation}])
            return SimpleNamespace(data=[waived] if "waived" in self.statuses else [])

    repo = InvoiceExceptionRepository.__new__(InvoiceExceptionRepository)
    repo.db = SimpleNamespace(table=lambda name: Query(name))
    finding = InvoiceException(id=uuid4(), org_id=org, document_id=doc,
                               exception_type="price_mismatch", title="Price mismatch",
                               expected_value="100", actual_value=actual,
                               created_at=now, updated_at=now)
    result = await repo.upsert_open_many([finding]) if batch else [await repo.upsert_open(finding)]
    assert len(writes) == expected_writes
    assert result[0].status == ("open" if expected_writes else "waived")
