"""AP HTTP denial responses and bill-sync idempotency regressions."""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user, require_verified_user
from app.core.error_handler import register_error_handlers
from app.core.enum.ap import InvoiceAPStatus
from app.core.ocm import get_org_context
from app.routers import ap
from tests.test_ticket4_ac4_worker_provenance_matrix import _Db


def _client(monkeypatch, *, permissions=("finance:manage",)):
    org, actor = uuid4(), uuid4()
    ctx = SimpleNamespace(org_id=org, user_id=str(actor), permissions=set(permissions))

    from tests.conftest import FakeDatabase, FakeRpcError
    database = FakeDatabase()
    for rpc in ("ticket4_approve_ap_coding", "ticket4_transition_ap_exception"):
        database.set_rpc(rpc, error=FakeRpcError("P0002"))
    monkeypatch.setattr(ap, "db", lambda: database)

    app = FastAPI()
    register_error_handlers(app)
    app.include_router(ap.router)
    app.dependency_overrides[get_org_context] = lambda: ctx
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    app.dependency_overrides[ap.require_fresh_financial_mfa] = lambda: None
    return TestClient(app, raise_server_exceptions=False), ctx


def _without_error_id(body: dict) -> dict:
    detail = dict(body.get("detail", body))
    detail.pop("error_id", None)
    return detail


def test_coding_foreign_and_missing_are_indistinguishable(monkeypatch):
    client, ctx = _client(monkeypatch)
    with client:
        foreign = client.post(f"/ap/codings/{uuid4()}/approve")
        missing = client.post(f"/ap/codings/{uuid4()}/approve")
        ctx.permissions.clear()
        denied = client.post(f"/ap/codings/{uuid4()}/approve")
    assert foreign.status_code == missing.status_code == 404
    assert _without_error_id(foreign.json()) == _without_error_id(missing.json())
    assert denied.status_code == 403


@pytest.mark.parametrize("operation,permission", [("resolve", "finance:manage"), ("waive", "approvals:approve")])
def test_exception_mutations_require_permission_and_validate_reason(monkeypatch, operation, permission):
    client, ctx = _client(monkeypatch, permissions=())
    path = f"/ap/exceptions/{uuid4()}/{operation}"
    with client:
        assert client.post(path, json={"note": "Correction evidence"}).status_code == 403
        ctx.permissions.add(permission)

        assert client.post(path, json={"note": "short"}).status_code == 422
        assert client.post(path, json={"note": "Correction evidence"}).status_code == 404


@pytest.mark.anyio
async def test_bill_sync_adopts_a_provider_bill_after_an_ambiguous_failure(monkeypatch):
    org, document_id = uuid4(), uuid4()
    db = _Db(documents=[{
        "id": str(document_id), "org_id": str(org),
        "ap_status": InvoiceAPStatus.APPROVED.value, "ap_enabled": True,
        "erp_bill_id": None, "erp_sync_started_at": None, "erp_sync_error": None,
        "approved_financial_version": "v1",
    }])
    created: list = []

    state = {"exists": False}

    class AmbiguousProvider:
        name = "fake-accounting"
        connection_id = "00000000-0000-0000-0000-0000000000c1"

        async def build_bill(self, *, org_id, document_id):
            return {"payload": {"Line": []}, "realm_id": "realm-1"}

        async def find_bills(self, *, org_id, document_id, built):
            return ["FAKE-BILL-1"] if state["exists"] else []

        async def get_bill(self, *, org_id, external_bill_id):
            return {
                "Id": external_bill_id,
                "TotalAmt": "0.00",
                "CurrencyRef": {"value": "GBP"},
                "VendorRef": {"value": "vendor-1"},
            }


        async def submit_bill(self, *, org_id, document_id, built, idempotency_key, external_bill_id=None):
            created.append((org_id, document_id))
            # The provider accepted the bill, then the response was lost.
            state["exists"] = True
            raise RuntimeError("read timeout after provider accepted the bill")

    async def fake_provider(_org_id, _db):
        return AmbiguousProvider()

    class Authorization:
        def __init__(self, _db):
            pass

        async def evaluate(self, **_kwargs):
            return SimpleNamespace(status="authorized")

    from app.workers import bill_sync_worker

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

    assert created == [(org, document_id)], "an ambiguous failure must not create a second bill"
    assert result["status"] == "payment_ready"
    assert result["erp_bill_id"] == "FAKE-BILL-1"
    assert result["payment_released"] is False


class _SyncRecorder:
    async def enqueue(self, **_kwargs):
        from types import SimpleNamespace
        from uuid import uuid4

        return SimpleNamespace(attempt_id=uuid4(), external_bill_id=None)

    async def claim(self, _attempt_id, **_kwargs):
        from types import SimpleNamespace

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

