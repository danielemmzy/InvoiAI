from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
import pytest
from fastapi import HTTPException
from app.context import AuthUser
from app.services.organization_service import OrganizationService


@pytest.mark.parametrize("state", ["foreign", "missing", "inactive"])
async def test_explicit_context_denial_finishes_before_resource_reads(state):
    user, org = uuid4(), uuid4()
    service = OrganizationService.__new__(OrganizationService)
    service.members = SimpleNamespace(
        get_org_member=AsyncMock(
            return_value=SimpleNamespace(is_active=False)
            if state == "inactive"
            else None
        )
    )
    service._get_organization = AsyncMock(
        side_effect=AssertionError("organization existence leak")
    )
    service._get_settings = AsyncMock(
        side_effect=AssertionError("settings existence leak")
    )
    service._get_usage = AsyncMock(side_effect=AssertionError("usage existence leak"))
    with pytest.raises(HTTPException) as exc:
        await service.build_context(
            user=AuthUser(id=user, email="local@example.test"), org_id=str(org)
        )
    assert exc.value.status_code == 403
    service._get_organization.assert_not_awaited()
    service._get_settings.assert_not_awaited()
    service._get_usage.assert_not_awaited()
