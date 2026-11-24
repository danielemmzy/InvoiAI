from uuid import uuid4

import pytest

from app.repositories.document import document_repository as repository_module
from app.repositories.document.document_repository import DocumentRepository


class FakeResponse:
    def __init__(self, count: int):
        self.data = []
        self.count = count


class FakeQuery:
    def __init__(self):
        self.filters = []

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, field, value):
        self.filters.append((field, value))
        return self

    def in_(self, field, values):
        self.filters.append((field, tuple(values)))
        return self

    def or_(self, expression):
        self.filters.append(("or", expression))
        return self


@pytest.mark.asyncio
async def test_document_summary_counts_share_the_list_filters(monkeypatch):
    queries: list[FakeQuery] = []

    def table():
        query = FakeQuery()
        queries.append(query)
        return query

    async def fake_gather(*built_queries):
        assert len(built_queries) == 5
        return [
            FakeResponse(61),
            FakeResponse(5),
            FakeResponse(21),
            FakeResponse(13),
            FakeResponse(3),
        ]

    monkeypatch.setattr(repository_module, "gather_queries", fake_gather)

    repository = object.__new__(DocumentRepository)
    repository.table = table
    org_id = uuid4()

    summary = await repository.document_summary(
        org_id,
        industry="construction",
        query="INV-2048",
    )

    assert summary == {
        "total": 61,
        "accepted": 5,
        "completed": 21,
        "needs_attention": 13,
        "processing": 3,
    }
    assert len(queries) == 5

    for query in queries:
        assert ("org_id", str(org_id)) in query.filters
        assert ("is_archived", False) in query.filters
        assert ("industry", "construction") in query.filters
        assert (
            "or",
            "document_number.ilike.*INV-2048*,vendor_name.ilike.*INV-2048*",
        ) in query.filters

    assert ("status", "approved") in queries[1].filters
    assert ("status", ("approved", "rejected", "needs_review")) in queries[2].filters
    assert (
        "or",
        "status.in.(needs_review,rejected,failed),processing_step.eq.failed",
    ) in queries[3].filters
    assert (
        "or",
        "capture_status.in.(pending,processing),intelligence_status.in.(queued,processing)",
    ) in queries[4].filters


@pytest.mark.asyncio
async def test_document_summary_rejects_postgrest_search_syntax():
    repository = object.__new__(DocumentRepository)

    with pytest.raises(ValueError, match="unsupported filter syntax"):
        await repository.document_summary(
            uuid4(),
            query="invoice,org_id.eq.other-org",
        )


def test_documents_summary_route_returns_the_same_counts_everywhere(monkeypatch):
    from types import SimpleNamespace

    from fastapi.testclient import TestClient

    from app.context import AuthUser, OrganizationContext
    from app.core.auth import get_current_user
    from app.core.enum.database import OrgRole, PlanType
    from app.core.ocm import get_org_context
    from app.core.permissions import VIEW_DOCUMENTS
    from app.main import app
    import app.routers.documents as documents_router

    org_id = uuid4()
    user = AuthUser(
        id=uuid4(),
        email="reviewer@example.com",
        org_id=org_id,
        role=OrgRole.OWNER,
        is_verified=True,
    )
    context = OrganizationContext(
        user_id=str(user.id),
        org_id=org_id,
        name="Test Org",
        slug="test-org",
        plan=PlanType.FREE,
        role=OrgRole.OWNER,
        permissions={VIEW_DOCUMENTS},
        document_limit=100,
        default_currency="GBP",
        timezone="Europe/London",
    )
    calls: dict = {}

    class FakeRepository:
        async def document_summary(self, scoped_org_id, industry=None, query=None):
            calls.update(org_id=scoped_org_id, industry=industry, query=query)
            return {
                "total": 61,
                "accepted": 5,
                "completed": 21,
                "needs_attention": 13,
                "processing": 3,
            }

    monkeypatch.setattr(
        documents_router,
        "get_container",
        lambda: SimpleNamespace(document_repository=FakeRepository()),
    )
    previous_overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_org_context] = lambda: context

    try:
        with TestClient(app) as client:
            response = client.get(
                "/api/v2/documents/summary?industry=construction&query=INV-2048"
            )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)

    assert response.status_code == 200, response.text
    assert response.json() == {
        "total": 61,
        "accepted": 5,
        "completed": 21,
        "needs_attention": 13,
        "processing": 3,
    }
    assert calls == {
        "org_id": org_id,
        "industry": "construction",
        "query": "INV-2048",
    }
