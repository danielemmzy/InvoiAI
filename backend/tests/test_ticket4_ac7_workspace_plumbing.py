from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

from app.context import AuthUser
from app.services.organization_service import OrganizationService


async def test_workspace_bootstrap_uses_one_atomic_repository_call_without_compensation():
    user_id, org_id = uuid4(), uuid4()
    organization = SimpleNamespace(
        id=org_id,
        name="Synthetic",
        slug="synthetic",
        plan="free",
        currency="GBP",
        created_at=datetime.now(UTC),
    )
    service = OrganizationService.__new__(OrganizationService)
    service.organizations = SimpleNamespace(
        create_workspace_with_audit=AsyncMock(return_value=organization),
        create_organization=AsyncMock(
            side_effect=AssertionError("nontransactional create")
        ),
        delete_organization=AsyncMock(
            side_effect=AssertionError("compensation forbidden")
        ),
    )
    service.members = SimpleNamespace(
        get_org_member=AsyncMock(return_value=None),
        create_membership=AsyncMock(side_effect=AssertionError("separate grant")),
    )
    service.usage = SimpleNamespace(
        current_month=lambda: datetime.now(UTC).date().replace(day=1)
    )
    service.settings = SimpleNamespace(
        settings_exist=AsyncMock(return_value=False),
        create_settings=AsyncMock(side_effect=AssertionError("separate settings")),
    )
    result = await service.create_workspace(
        user=AuthUser(id=user_id, email="local@example.test"),
        workspace_type="business",
        name="Synthetic",
        currency="GBP",
        country="GB",
    )
    assert result.id == org_id
    call = service.organizations.create_workspace_with_audit.call_args.kwargs
    assert call["actor_id"] == user_id
    assert call["organization"]["plan"] == "free"
    assert call["settings"]["default_currency"] == "GBP"


async def test_workspace_repository_serializes_entire_rpc_payload():
    import json
    from datetime import date
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )

    org, actor = uuid4(), uuid4()

    class Query:
        def execute(self):
            return SimpleNamespace(data=str(org))

    class DB:
        def rpc(self, name, params):
            json.dumps(params)  # UUID settings must not fail inside the HTTP client.
            assert name == "create_workspace_with_audit"
            return Query()

    repo = OrganizationRepository.__new__(OrganizationRepository)
    repo.db = DB()
    repo.get_organization = AsyncMock(return_value=SimpleNamespace(id=org))
    await repo.create_workspace_with_audit(
        actor_id=actor,
        workspace_id=org,
        organization={"id": org},
        settings={"org_id": org},
        month=date(2026, 12, 1),
    )
