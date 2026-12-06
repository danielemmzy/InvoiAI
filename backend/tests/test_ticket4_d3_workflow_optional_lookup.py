"""D3: workflow lookup is an optional-row read, not a `.single()` assertion.

PostgREST's `.single()` raises when zero rows match, and the central classifier
correctly treats a real database failure as 503. A missing or foreign document
is not a database outage: it must be a typed 404. Genuine database errors must
remain distinguishable as 503.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.auth import get_current_user, require_verified_user
from app.core.error_handler import register_error_handlers
from app.core.ocm import get_org_context
from app.routers import documents


class _Builder:
    def __init__(self):
        self.calls: list[str] = []

    def select(self, *_args, **_kwargs):
        self.calls.append("select")
        return self

    def eq(self, *_args, **_kwargs):
        self.calls.append("eq")
        return self

    def limit(self, *_args, **_kwargs):
        self.calls.append("limit")
        return self

    def single(self):
        self.calls.append("single")
        raise AssertionError("workflow must not use .single()")


class _Database:
    def __init__(self):
        self.builder = _Builder()

    def table(self, _name):
        return self.builder


class _PostgrestError(Exception):
    pass


_PostgrestError.__module__ = "postgrest.exceptions"


@pytest.fixture
def workflow_api(monkeypatch):
    org = uuid4()
    database = _Database()
    state = SimpleNamespace(rows=[], error=None)

    async def execute(_builder):
        if state.error is not None:
            raise state.error
        return SimpleNamespace(data=state.rows)

    monkeypatch.setattr(documents, "get_supabase", lambda: database)
    monkeypatch.setattr(documents, "execute", execute)
    monkeypatch.setattr(documents.limiter, "enabled", False)

    app = FastAPI()
    register_error_handlers(app)
    app.include_router(documents.router)
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=uuid4())
    app.dependency_overrides[require_verified_user] = lambda: None
    app.dependency_overrides[get_org_context] = lambda: SimpleNamespace(
        org_id=org, permissions={"documents:view"}
    )
    with TestClient(app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(client=client, database=database, state=state, org=org)


def test_missing_and_foreign_workflow_rows_are_safe_404(workflow_api):
    document_id = uuid4()
    workflow_api.state.rows = []

    response = workflow_api.client.get(f"/documents/{document_id}/workflow")

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "DOCUMENT_NOT_FOUND"
    assert response.json()["detail"]["message"] == "Document not found."
    assert str(document_id) not in response.text
    assert "single" not in workflow_api.database.builder.calls
    assert "limit" in workflow_api.database.builder.calls


def test_existing_workflow_row_is_returned(workflow_api):
    workflow_api.state.rows = [{"id": str(uuid4()), "status": "complete"}]

    response = workflow_api.client.get(f"/documents/{uuid4()}/workflow")

    assert response.status_code == 200
    assert response.json()["status"] == "complete"


def test_genuine_database_failure_remains_a_503(workflow_api):
    workflow_api.state.error = _PostgrestError("connection reset")

    response = workflow_api.client.get(f"/documents/{uuid4()}/workflow")

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "DATABASE_UNAVAILABLE"
    assert response.json()["detail"]["retryable"] is True
