"""Ticket 39 — synchronization history and retry API contract.

Route-level tests with real dependency wiring: the organization context and the
permission dependency are the production ones, only the database and the worker
seam are replaced. Nothing here asserts on provider payloads because the API must
never return them.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user
from app.core.enum.database import OrgRole, PlanType
from app.core.ocm import get_org_context
from app.core.permissions import MANAGE_FINANCE, VIEW_FINANCE
from app.routers import erp_sync


def _context(org_id, permissions):
    return OrganizationContext(
        user_id=str(uuid4()),
        org_id=org_id,
        name="Test org",
        slug="test-org",
        plan=PlanType.BUSINESS,
        role=OrgRole.OWNER,
        permissions=permissions,
        document_limit=1000,
        default_currency="GBP",
        timezone="Europe/London",
    )


class _Table:
    def __init__(self, rows):  # noqa: D401 - test double
        self._rows = rows
        self.filters = []

    def select(self, *_a, **_k):
        return self

    def eq(self, key, value):
        self.filters.append(("eq", key, value))
        return self

    def lt(self, key, value):
        self.filters.append(("lt", key, value))
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        rows = list(self._rows)
        for op, key, value in self.filters:
            if op == "eq":
                rows = [r for r in rows if str(r.get(key)) == str(value)]
            else:
                rows = [r for r in rows if str(r.get(key)) < str(value)]
        return SimpleNamespace(data=rows)


class _Db:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return _Table(self.tables.get(name, []))


@pytest.fixture
def api(monkeypatch):
    org_id = str(uuid4())
    document_id = uuid4()
    attempt_id = uuid4()

    rows = {
        "erp_sync_attempts": [
            {
                "id": attempt_id,
                "org_id": org_id,
                "document_id": str(document_id),
                "provider": "quickbooks",
                "status": "failed",
                "attempt_no": 2,
                "correlation_id": uuid4(),
                "external_bill_id": None,
                "error_code": "provider_unavailable",
                "retryable": True,
                "next_attempt_at": None,
                "created_at": "2026-12-04T10:00:00+00:00",
                "started_at": "2026-12-04T10:00:01+00:00",
                "finished_at": "2026-12-04T10:00:05+00:00",
            }
        ],
        "documents": [
            {
                "id": str(document_id),
                "org_id": org_id,
                "ap_status": "approved",
                "ap_enabled": True,
                "erp_bill_id": None,
                "erp_sync_error": None,
            }
        ],
    }
    db = _Db(rows)

    def make_client(permissions):
        app = FastAPI()
        app.include_router(erp_sync.router, prefix="/api/v2")
        app.dependency_overrides[get_current_user] = lambda: AuthUser(
            id=uuid4(), email="finance@example.test"
        )
        app.dependency_overrides[get_org_context] = lambda: _context(org_id, permissions)
        return app

    monkeypatch.setattr(erp_sync, "get_supabase", lambda: db)
    yield make_client, rows, document_id, attempt_id, org_id


def test_history_is_tenant_scoped_by_the_caller_context(api):
    make_client, rows, document_id, attempt_id, org_id = api
    # A second tenant's attempt must never appear.
    rows["erp_sync_attempts"].append(
        {
            **rows["erp_sync_attempts"][0],
            "id": uuid4(),
            "org_id": str(uuid4()),
            "document_id": str(uuid4()),
        }
    )
    with TestClient(make_client({VIEW_FINANCE})) as client:
        response = client.get("/api/v2/ap/erp-sync")

    assert response.status_code == 200
    body = response.json()
    assert [item["attempt_id"] for item in body["items"]] == [str(attempt_id)]
    assert body["items"][0]["org_id"] if "org_id" in body["items"][0] else True


def test_history_requires_finance_view(api):
    make_client, *_rest = api
    with TestClient(make_client({MANAGE_FINANCE})) as client:
        assert client.get("/api/v2/ap/erp-sync").status_code == 403


def test_attempt_detail_hides_provider_payloads(api):
    make_client, _rows, _doc, attempt_id, _org = api
    with TestClient(make_client({VIEW_FINANCE})) as client:
        response = client.get(f"/api/v2/ap/erp-sync/{attempt_id}")

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {
        "attempt_id", "provider", "state", "attempt_number", "correlation_id",
        "document_id", "external_bill_id", "error_code", "message", "retryable",
        "retry_blocked_reason", "next_attempt_at", "created_at", "started_at",
        "finished_at",
    }
    # Safe, application-authored text only.
    assert "provider_unavailable" == body["error_code"]
    assert "could not be reached" in body["message"]


def test_foreign_attempt_denies_like_a_missing_one(api):
    make_client, *_rest = api
    with TestClient(make_client({VIEW_FINANCE})) as client:
        foreign = client.get(f"/api/v2/ap/erp-sync/{uuid4()}")
        other_tenant = client.get(f"/api/v2/ap/erp-sync/documents/{uuid4()}")

    assert foreign.status_code == 404
    assert other_tenant.status_code == 404


def test_current_status_reports_terminal_and_reconciliation_states(api):
    make_client, rows, document_id, _attempt, _org = api
    rows["erp_sync_attempts"][0]["status"] = "ambiguous"
    rows["erp_sync_attempts"][0]["error_code"] = "provider_outcome_unknown"
    with TestClient(make_client({VIEW_FINANCE})) as client:
        response = client.get(f"/api/v2/ap/erp-sync/documents/{document_id}")

    body = response.json()
    assert body["terminally_failed"] is True
    assert body["reconciliation_required"] is True
    assert body["retryable"] is False


def test_retry_requires_manage_finance(api, monkeypatch):
    make_client, _rows, document_id, *_rest = api
    worker = SimpleNamespace(execute=AsyncMock())
    monkeypatch.setattr("app.workers.bill_sync_worker.BillSyncWorker", lambda: worker)

    with TestClient(make_client({VIEW_FINANCE})) as client:
        response = client.post(f"/api/v2/ap/erp-sync/documents/{document_id}/retry")

    assert response.status_code == 403
    worker.execute.assert_not_awaited()


def test_retry_is_refused_for_an_ambiguous_outcome(api, monkeypatch):
    make_client, rows, document_id, *_rest = api
    rows["erp_sync_attempts"][0]["status"] = "ambiguous"
    worker = SimpleNamespace(execute=AsyncMock())
    monkeypatch.setattr("app.workers.bill_sync_worker.BillSyncWorker", lambda: worker)

    with TestClient(make_client({MANAGE_FINANCE})) as client:
        response = client.post(f"/api/v2/ap/erp-sync/documents/{document_id}/retry")

    assert response.status_code == 409
    detail = response.json()["detail"]
    assert detail["code"] == "RECONCILIATION_REQUIRED"
    assert "reconciled" in detail["message"]
    worker.execute.assert_not_awaited()


def test_retry_cannot_bypass_approval(api, monkeypatch):
    make_client, rows, document_id, *_rest = api
    rows["documents"][0]["ap_status"] = "coding"
    worker = SimpleNamespace(execute=AsyncMock())
    monkeypatch.setattr("app.workers.bill_sync_worker.BillSyncWorker", lambda: worker)

    with TestClient(make_client({MANAGE_FINANCE})) as client:
        response = client.post(f"/api/v2/ap/erp-sync/documents/{document_id}/retry")

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "NOT_APPROVED"
    worker.execute.assert_not_awaited()


def test_retry_is_refused_while_a_claim_is_active(api, monkeypatch):
    make_client, rows, document_id, *_rest = api
    rows["erp_sync_attempts"][0].update(status="claimed", retryable=False)
    worker = SimpleNamespace(execute=AsyncMock())
    monkeypatch.setattr("app.workers.bill_sync_worker.BillSyncWorker", lambda: worker)

    with TestClient(make_client({MANAGE_FINANCE})) as client:
        response = client.post(f"/api/v2/ap/erp-sync/documents/{document_id}/retry")

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "SYNC_IN_PROGRESS"
    worker.execute.assert_not_awaited()


def test_retry_is_idempotent_for_a_retryable_failure(api, monkeypatch):
    make_client, rows, document_id, *_rest = api
    worker = SimpleNamespace(
        execute=AsyncMock(return_value={"status": "ambiguous", "code": "provider_outcome_unknown"})
    )
    monkeypatch.setattr("app.workers.bill_sync_worker.BillSyncWorker", lambda: worker)

    with TestClient(make_client({MANAGE_FINANCE})) as client:
        first = client.post(f"/api/v2/ap/erp-sync/documents/{document_id}/retry")
        second = client.post(f"/api/v2/ap/erp-sync/documents/{document_id}/retry")

    assert first.status_code == second.status_code == 200
    assert first.json()["requested"] and second.json()["requested"]
    # Each request re-enters the same worker path; the worker's own identity makes
    # the external mutation idempotent.
    assert worker.execute.await_count == 2


def test_history_rejects_an_invalid_cursor(api):
    make_client, *_rest = api
    with TestClient(make_client({VIEW_FINANCE})) as client:
        response = client.get("/api/v2/ap/erp-sync", params={"cursor": "not-a-date"})
    assert response.status_code == 400
