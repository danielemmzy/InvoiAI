"""Onboarding completion recovery contract (Batch V3-2).

FreePi 3 persists an immutable completion attempt before dispatch and reconciles
it against `GET /onboarding/draft`. These checks pin the two server-side facts
that reconciliation relies on:

* a draft save never clears `completed` / `workspace_id`, so a late save cannot
  erase the evidence of a committed completion;
* the draft response reports `completed` and `workspace_id` verbatim, and an
  absent draft row is the only "nothing recorded" answer.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID, uuid4

from app.repositories.organization import onboarding_draft_repository as draft_module
from app.repositories.organization.onboarding_draft_repository import (
    OnboardingDraftRepository,
)
from app.routers import onboarding as onboarding_router

USER = UUID("00000000-0000-0000-0000-0000000000aa")
WORKSPACE = UUID("00000000-0000-0000-0000-0000000000bb")


class FakeQuery:
    def __init__(self, backend, table):
        self.backend = backend
        self.table = table
        self.operation = None
        self.payload = None
        self.filters = []

    def select(self, *_args, **_kwargs):
        self.operation = "select"
        return self

    def update(self, payload):
        self.operation = "update"
        self.payload = payload
        return self

    def insert(self, payload):
        self.operation = "insert"
        self.payload = payload
        return self

    def eq(self, column, value):
        self.filters.append((column, value))
        return self

    def limit(self, _value):
        return self

    async def execute(self):
        self.backend.executed.append((self.table, self.operation, self.payload))
        if self.operation == "select":
            return SimpleNamespace(data=[self.backend.row] if self.backend.row else [])
        if self.operation == "update":
            return SimpleNamespace(data=[{**self.backend.row, **self.payload}])
        return SimpleNamespace(data=[])


class FakeDB:
    def __init__(self, row):
        self.row = row
        self.executed = []

    def table(self, name):
        return FakeQuery(self, name)


async def _execute(query):
    return await query.execute()


def test_draft_save_never_touches_completion_state(monkeypatch):
    completed_row = {
        "user_id": str(USER),
        "step": 6,
        "data": {"name": "Northstar"},
        "completed": True,
        "workspace_id": str(WORKSPACE),
    }
    db = FakeDB(completed_row)
    monkeypatch.setattr(draft_module, "get_supabase", lambda: db)
    monkeypatch.setattr(draft_module, "execute", _execute)

    import asyncio

    saved = asyncio.run(
        OnboardingDraftRepository().save(USER, step=3, data={"name": "Northstar"})
    )

    updates = [payload for _table, operation, payload in db.executed if operation == "update"]
    assert updates, db.executed
    for payload in updates:
        assert set(payload) == {"step", "data", "updated_at"}
        assert "completed" not in payload
        assert "workspace_id" not in payload
    # The completed record keeps its marker after the save.
    assert saved["completed"] is True
    assert saved["workspace_id"] == str(WORKSPACE)


def test_draft_response_reports_completion_state_verbatim(monkeypatch):
    async def completed(_self, _user_id):
        return {
            "step": 6,
            "data": {"name": "Northstar"},
            "completed": True,
            "workspace_id": str(WORKSPACE),
        }

    async def absent(_self, _user_id):
        return None

    from fastapi.testclient import TestClient

    from app.context.auth import AuthUser
    from app.core.auth import get_current_user
    from app.main import app

    async def current_user():
        return AuthUser(id=USER, email="owner@example.test", is_verified=True)

    monkeypatch.setitem(app.dependency_overrides, get_current_user, current_user)

    monkeypatch.setattr(onboarding_router.OnboardingDraftRepository, "get", completed)
    with TestClient(app) as client:
        body = client.get("/api/v2/onboarding/draft")
    assert body.status_code == 200, body.text
    assert body.json()["completed"] is True
    assert body.json()["workspace_id"] == str(WORKSPACE)

    monkeypatch.setattr(onboarding_router.OnboardingDraftRepository, "get", absent)
    with TestClient(app) as client:
        empty = client.get("/api/v2/onboarding/draft")
    assert empty.status_code == 200, empty.text
    # No draft row means nothing recorded, not "no workspace exists".
    assert empty.json()["completed"] is False
    assert empty.json()["workspace_id"] is None
    assert empty.json()["step"] == 1


def test_create_attempt_identity_is_the_authenticated_user(monkeypatch):
    """Completion is bound to the caller: the workspace owner is the principal."""
    from app.services.organization_service import OrganizationService

    user_id, workspace_id = uuid4(), uuid4()
    captured: dict = {}

    class Drafts:
        async def get(self, _user_id):
            return None

    class Organizations:
        async def complete_onboarding_workspace(self, **kwargs):
            captured.update(kwargs)
            return workspace_id

        async def get_organization(self, _workspace_id):
            return SimpleNamespace(
                id=workspace_id, name="Northstar", slug="northstar",
                created_by=user_id, plan="free", currency="GBP",
                created_at="2026-12-01T00:00:00+00:00",
            )

    service = OrganizationService.__new__(OrganizationService)
    service.onboarding_drafts = Drafts()
    service.organizations = Organizations()
    service.usage = SimpleNamespace(current_month=lambda: __import__("datetime").date(2026, 12, 1))

    from app.context import AuthUser
    from app.schemas.onboarding import OnboardingComplete

    data = OnboardingComplete(
        name="Northstar", country="GB", currency="GBP",
        business_type="registered_company", industry="consulting",
        company_size="2-10", monthly_invoice_volume="1-10",
        accounting_software="none",
    )
    import asyncio

    asyncio.run(service.complete_onboarding(user=AuthUser(id=user_id, email="o@example.test"), data=data))
    assert captured["user_id"] == user_id
