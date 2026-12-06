"""Capture edits must use one audited RPC; never table/line/audit fallbacks."""
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.core.error_handler import AppError
from app.services.document.document_capture_service import DocumentCaptureService, DocumentNotFoundError


class RpcCall:
    def __init__(self, database, name, params):
        self.database, self.name, self.params = database, name, params

    def execute(self):
        self.database.calls.append((self.name, self.params))
        if self.database.error:
            raise self.database.error
        return SimpleNamespace(data=self.database.result)


class Database:
    def __init__(self, result=None, error=None):
        self.result, self.error, self.calls = result, error, []

    def rpc(self, name, params):
        return RpcCall(self, name, params)

    def table(self, name):
        raise AssertionError(f"Unaudited table access: {name}")


def service(database):
    instance = DocumentCaptureService.__new__(DocumentCaptureService)
    instance.db = database
    instance.line_items = SimpleNamespace(replace_items=AsyncMock(side_effect=AssertionError("line fallback")))
    instance.audit = SimpleNamespace(log_document_event=AsyncMock(side_effect=AssertionError("audit fallback")))
    return instance


async def test_capture_sends_trusted_scope_and_json_safe_payload_to_one_rpc():
    org, actor, doc, vendor = [uuid4() for _ in range(4)]
    db = Database(result={"id": str(doc), "total_amount": "12.30"})
    instance = service(db)
    payload = {"vendor_id": vendor, "document_date": date(2026, 12, 2),
               "total_amount": Decimal("12.30"), "lines": [{"amount": Decimal("12.30")}],
               "org_id": str(uuid4()), "user_id": str(uuid4()), "ap_status": "approved"}
    result = await instance.update_capture(org_id=org, user_id=actor, document_id=doc, payload=payload)
    assert result == db.result
    assert db.calls == [("ticket4_update_document_capture", {
        "p_org_id": str(org), "p_actor_id": str(actor), "p_document_id": str(doc),
        "p_payload": {"vendor_id": str(vendor), "document_date": "2026-12-02",
                      "total_amount": "12.30", "lines": [{"amount": "12.30"}],
                      "org_id": payload["org_id"], "user_id": payload["user_id"], "ap_status": "approved"},
    })]
    instance.line_items.replace_items.assert_not_awaited()
    instance.audit.log_document_event.assert_not_awaited()


async def test_capture_null_result_is_not_found_without_fallback():
    instance = service(Database())
    with pytest.raises(DocumentNotFoundError):
        await instance.update_capture(org_id=uuid4(), user_id=uuid4(), document_id=uuid4(), payload={"lines": []})


@pytest.mark.parametrize("code,status", [("42501", 403), ("22023", 422), ("22P02", 422), ("55000", 409)])
async def test_capture_rpc_denials_are_safe_and_no_fallback(code, status):
    class Rejection(Exception):
        pass

    exc = Rejection("private persistence details")
    exc.code = code
    instance = service(Database(error=exc))
    with pytest.raises(AppError) as denied:
        await instance.update_capture(org_id=uuid4(), user_id=uuid4(), document_id=uuid4(), payload={"lines": []})
    assert denied.value.status_code == status
    assert denied.value.retryable is False
    assert "private" not in denied.value.message
    instance.line_items.replace_items.assert_not_awaited()
    instance.audit.log_document_event.assert_not_awaited()


async def test_capture_audit_failure_propagates_without_fallback():
    instance = service(Database(error=RuntimeError("audit unavailable")))
    with pytest.raises(RuntimeError, match="audit unavailable"):
        await instance.update_capture(org_id=uuid4(), user_id=uuid4(), document_id=uuid4(), payload={"total_amount": "1"})
    instance.line_items.replace_items.assert_not_awaited()
    instance.audit.log_document_event.assert_not_awaited()


@pytest.fixture
def capture_api(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.core.auth import get_current_user, require_verified_user
    from app.core.error_handler import register_error_handlers
    from app.core.ocm import get_org_context
    from app.routers import documents

    org, actor, doc = uuid4(), uuid4(), uuid4()
    database = Database(result={"id": str(doc)})
    instance = service(database)
    monkeypatch.setattr(documents, "DocumentCaptureService", lambda: instance)
    monkeypatch.setattr(documents.limiter, "enabled", False)
    ctx = SimpleNamespace(org_id=org, permissions={"documents:edit"})
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(documents.router)
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=actor)
    app.dependency_overrides[require_verified_user] = lambda: None
    app.dependency_overrides[get_org_context] = lambda: ctx
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(client=client, db=database, ctx=ctx, actor=actor, doc=doc)


def test_capture_http_ignores_forged_scope_and_forwards_authenticated_context(capture_api):
    api = capture_api
    response = api.client.patch(f"/documents/{api.doc}/capture", json={
        "org_id": str(uuid4()), "user_id": str(uuid4()), "ap_status": "approved",
        "total_amount": "12.30", "lines": [{"amount": "12.30"}],
    })
    assert response.status_code == 200, response.text
    name, payload = api.db.calls[0]
    assert name == "ticket4_update_document_capture"
    assert payload["p_org_id"] == str(api.ctx.org_id)
    assert payload["p_actor_id"] == str(api.actor)
    assert "org_id" not in payload["p_payload"]
    assert "user_id" not in payload["p_payload"]
    assert "ap_status" not in payload["p_payload"]


@pytest.mark.parametrize("code,status", [("42501", 403), ("22023", 422), ("55000", 409)])
def test_capture_http_translates_safe_nonretryable_denials(capture_api, code, status):
    class Rejection(Exception):
        pass

    exc = Rejection("private database details")
    exc.code = code
    capture_api.db.error = exc
    response = capture_api.client.patch(f"/documents/{capture_api.doc}/capture", json={"total_amount": "1"})
    assert response.status_code == status, response.text
    assert response.json()["detail"]["retryable"] is False
    assert "private database" not in response.text


def test_capture_http_missing_and_foreign_rpc_results_are_equal(capture_api):
    capture_api.db.result = None
    bodies = []
    for target in (capture_api.doc, uuid4()):
        response = capture_api.client.patch(f"/documents/{target}/capture", json={"total_amount": "1"})
        assert response.status_code == 404
        body = response.json()
        body["detail"].pop("error_id")
        bodies.append(body)
    assert bodies[0] == bodies[1]


def test_capture_http_permission_denial_never_reaches_persistence(capture_api):
    capture_api.ctx.permissions.clear()
    response = capture_api.client.patch(f"/documents/{capture_api.doc}/capture", json={"lines": []})
    assert response.status_code == 403
    assert not capture_api.db.calls
