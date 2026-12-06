from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

import pytest

from app.repositories.ap.exception_repository import InvoiceExceptionRepository
from app.core.cursor import cursor_scope, decode_cursor, encode_cursor
from app.core.permissions import MANAGE_FINANCE, VIEW_FINANCE


ORG_ID = UUID("00000000-0000-0000-0000-000000000011")
VENDOR_ID = UUID("00000000-0000-0000-0000-000000000012")
EXCEPTION_ID = UUID("00000000-0000-0000-0000-000000000013")
CREATED_AT = datetime(2026, 11, 25, 10, 30, tzinfo=UTC)


def test_queue_cursor_round_trip_and_rejects_malformed_payload():
    cursor = encode_cursor({"v": 1, "id": str(EXCEPTION_ID)})

    assert decode_cursor(cursor) == {"v": 1, "id": str(EXCEPTION_ID)}
    with pytest.raises(ValueError, match="Invalid pagination cursor"):
        decode_cursor("not-a-cursor")


class RecordingRpc:
    def __init__(self, response):
        self.response = response
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        return self

    def execute(self):
        return self.response


@pytest.mark.asyncio
async def test_exception_queue_sends_tenant_filters_and_cursor_to_sql():
    database = RecordingRpc(SimpleNamespace(data=[{
        "items": [{"id": str(EXCEPTION_ID), "document": {"id": "doc"}}],
        "total": 31,
        "has_more": True,
    }]))
    repository = InvoiceExceptionRepository()
    repository.db = database

    items, total, has_more = await repository.list_open_page(
        ORG_ID,
        limit=10,
        status="in_review",
        exception_type="price_mismatch",
        severity="critical",
        vendor_id=VENDOR_ID,
        cursor_created_at=CREATED_AT,
        cursor_id=EXCEPTION_ID,
    )

    name, params = database.calls[0]
    assert name == "ap_exception_queue_page"
    assert params == {
        "p_org_id": str(ORG_ID),
        "p_limit": 10,
        "p_status": "in_review",
        "p_exception_type": "price_mismatch",
        "p_severity": "critical",
        "p_vendor_id": str(VENDOR_ID),
        "p_cursor_created_at": CREATED_AT.isoformat(),
        "p_cursor_id": str(EXCEPTION_ID),
    }
    assert items == [{"id": str(EXCEPTION_ID), "document": {"id": "doc"}}]
    assert total == 31
    assert has_more is True


@pytest.mark.asyncio
async def test_exception_queue_keeps_exact_total_when_page_is_empty():
    database = RecordingRpc(SimpleNamespace(data=[{"items": [], "total": 31, "has_more": False}]))
    repository = InvoiceExceptionRepository()
    repository.db = database

    items, total, has_more = await repository.list_open_page(ORG_ID, limit=10)

    assert items == []
    assert total == 31
    assert has_more is False


def test_exception_queue_route_returns_scoped_cursor_page_and_keeps_read_permission(ap_api, monkeypatch):
    import app.routers.ap as ap_router

    row = {
        "id": str(EXCEPTION_ID),
        "org_id": str(ap_api.org_id),
        "document_id": str(EXCEPTION_ID),
        "exception_type": "price_mismatch",
        "status": "open",
        "severity": "critical",
        "title": "Mismatch",
        "details": {},
        "created_at": CREATED_AT.isoformat(),
        "updated_at": CREATED_AT.isoformat(),
        "document": {"id": str(EXCEPTION_ID), "total_amount": "10.00", "currency": "GBP"},
    }

    class Service:
        async def list_open_page(self, org_id, **_kwargs):
            assert org_id == ap_api.org_id
            return [row], 4, True

    monkeypatch.setattr(ap_router, "ExceptionService", Service)
    response = ap_api.client.get("/api/v2/ap/exceptions/queue?limit=1")

    assert response.status_code == 200
    body = response.json()
    assert body["page"]["total"] == 4
    assert body["page"]["has_more"] is True
    cursor_data = decode_cursor(body["page"]["next_cursor"])
    assert cursor_data["id"] == str(EXCEPTION_ID)
    assert cursor_data["scope"] == cursor_scope(ap_api.org_id, None, None, None, None)

    ap_api.context.permissions.discard(VIEW_FINANCE)
    denied = ap_api.client.get("/api/v2/ap/exceptions/queue")
    assert denied.status_code == 403

    ap_api.context.permissions.add(VIEW_FINANCE)
    ap_api.context.permissions.discard(MANAGE_FINANCE)
    assert ap_api.client.post(f"/api/v2/ap/exceptions/{EXCEPTION_ID}/resolve", json={"note": "fixed"}).status_code == 403
    assert ap_api.client.post(f"/api/v2/ap/exceptions/{EXCEPTION_ID}/waive", json={"note": "reason"}).status_code == 403


def test_exception_queue_rejects_malformed_and_filter_mismatched_cursors(ap_api):
    malformed = ap_api.client.get("/api/v2/ap/exceptions/queue?cursor=not-a-cursor")
    assert malformed.status_code == 422

    mismatched_cursor = encode_cursor({
        "v": 1,
        "scope": cursor_scope(ap_api.org_id, "in_review", None, None, None),
        "created_at": CREATED_AT.isoformat(),
        "id": str(EXCEPTION_ID),
    })
    response = ap_api.client.get(f"/api/v2/ap/exceptions/queue?cursor={mismatched_cursor}")
    assert response.status_code == 422


@pytest.mark.parametrize("action", ["resolve", "waive"])
def test_exception_mutation_uses_rpc_or_denies_without_writes(ap_api, action):
    from tests.conftest import FakeRpcError

    ap_api.db.set_rpc("ticket4_transition_ap_exception", error=FakeRpcError("P0002"))
    statuses = []
    for exception_id in (EXCEPTION_ID, VENDOR_ID):
        response = ap_api.client.post(
            f"/api/v2/ap/exceptions/{exception_id}/{action}", json={"note": "Correction evidence"},
        )
        detail = response.json()["detail"]
        statuses.append((response.status_code, detail["code"], detail["message"]))
    assert statuses[0] == statuses[1]
    if action == "resolve":
        assert statuses[0][:2] == (404, "AP_MUTATION_DENIED")
        assert [name for name, _ in ap_api.db.rpc_calls] == ["ticket4_transition_ap_exception"] * 2
    else:
        assert statuses[0][:2] == (403, "HTTP_403")
        assert not ap_api.db.rpc_calls
