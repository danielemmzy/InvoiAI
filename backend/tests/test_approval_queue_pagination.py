from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

import pytest

from app.repositories.approval.workflow_repository import ApprovalWorkflowRepository
from app.core.cursor import cursor_scope, decode_cursor
from app.core.permissions import APPROVE_DOCUMENTS, VIEW_APPROVALS


ORG_ID = UUID("00000000-0000-0000-0000-000000000021")
USER_ID = UUID("00000000-0000-0000-0000-000000000022")
STEP_ID = UUID("00000000-0000-0000-0000-000000000023")
DUE_AT = datetime(2026, 11, 26, 9, 0, tzinfo=UTC)
INITIATED_AT = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)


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
async def test_approval_queue_sends_user_org_due_filter_and_keyset_cursor_to_sql():
    database = RecordingRpc(SimpleNamespace(data=[{
        "items": [{"step_id": str(STEP_ID), "org_id": str(ORG_ID)}],
        "total": 12,
        "has_more": True,
    }]))
    repository = ApprovalWorkflowRepository()
    repository.db = database

    items, total, has_more = await repository.approval_queue_page(
        ORG_ID,
        USER_ID,
        limit=8,
        due="overdue",
        now=datetime(2026, 11, 25, 12, 0, tzinfo=UTC),
        cursor_due_date=DUE_AT,
        cursor_initiated_at=INITIATED_AT,
        cursor_step_id=STEP_ID,
    )

    name, params = database.calls[0]
    assert name == "approval_queue_page_for_user"
    assert params == {
        "p_org_id": str(ORG_ID),
        "p_user_id": str(USER_ID),
        "p_limit": 8,
        "p_due": "overdue",
        "p_now": "2026-11-25T12:00:00+00:00",
        "p_cursor_due_is_null": False,
        "p_cursor_due": DUE_AT.isoformat(),
        "p_cursor_initiated_at": INITIATED_AT.isoformat(),
        "p_cursor_step_id": str(STEP_ID),
    }
    assert items == [{"step_id": str(STEP_ID), "org_id": str(ORG_ID)}]
    assert total == 12
    assert has_more is True


@pytest.mark.asyncio
async def test_approval_queue_returns_exact_total_for_empty_page():
    database = RecordingRpc(SimpleNamespace(data=[{"items": [], "total": 12, "has_more": False}]))
    repository = ApprovalWorkflowRepository()
    repository.db = database

    items, total, has_more = await repository.approval_queue_page(
        ORG_ID,
        USER_ID,
        limit=8,
        due="all",
        now=datetime(2026, 11, 25, 12, 0, tzinfo=UTC),
    )

    assert items == []
    assert total == 12
    assert has_more is False


def test_approval_queue_route_preserves_visibility_permissions_and_decision_gate(ap_api, monkeypatch):
    import app.routers.approvals as approvals_router

    ap_api.context.permissions.add(VIEW_APPROVALS)
    row = {
        "approver_id": str(ap_api.user_id),
        "approver_group_id": None,
        "claimed_by": None,
        "org_id": str(ap_api.org_id),
        "workflow_id": str(STEP_ID),
        "step_id": str(STEP_ID),
        "step_name": "Approval",
        "step_number": 1,
        "due_date": DUE_AT.isoformat(),
        "document_id": str(STEP_ID),
        "document_number": "INV-1",
        "vendor_name": "Supplier",
        "total_amount": "10.00",
        "currency": "GBP",
        "document_type": "invoice",
        "health_score": None,
        "risk_level": None,
        "recommendation": None,
        "is_urgent": False,
        "initiated_at": INITIATED_AT.isoformat(),
    }

    class Repository:
        async def approval_queue_page(self, org_id, user_id, **kwargs):
            assert org_id == ap_api.org_id
            assert str(user_id) == str(ap_api.user_id)
            return [row], 3, True

    monkeypatch.setattr(approvals_router, "_workflow_repository", lambda: Repository())
    response = ap_api.client.get("/api/v2/approvals/queue?limit=1")

    assert response.status_code == 200
    body = response.json()
    assert body["page"]["total"] == 3
    cursor_data = decode_cursor(body["page"]["next_cursor"])
    assert cursor_data["step_id"] == str(STEP_ID)
    assert cursor_data["scope"] == cursor_scope(ap_api.org_id, ap_api.user_id, "all")

    # Existing overdue and decision paths remain more strongly permissioned.
    assert ap_api.client.get("/api/v2/approvals/queue?due=overdue").status_code == 403
    assert ap_api.client.post(f"/api/v2/approvals/{STEP_ID}/decide", json={"decision": "approved"}).status_code == 403
    assert ap_api.client.get("/api/v2/approvals/queue?cursor=invalid").status_code == 422

    ap_api.context.permissions.add(APPROVE_DOCUMENTS)
    overdue = ap_api.client.get("/api/v2/approvals/queue?due=overdue")
    assert overdue.status_code == 200
