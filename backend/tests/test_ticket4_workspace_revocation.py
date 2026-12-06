"""A creator ID is not a permanent entitlement to regain a removed workspace."""
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.context import AuthUser
from app.services.organization_service import OrganizationService


@pytest.mark.parametrize("membership", [None, SimpleNamespace(role="owner", is_active=False)])
async def test_workspace_retry_cannot_restore_revoked_membership(membership):
    user_id, org_id = uuid4(), uuid4()

    class Organizations:
        async def get_organization(self, _):
            return SimpleNamespace(created_by=user_id)

    class Members:
        async def get_org_member(self, *_):
            return membership

    service = OrganizationService.__new__(OrganizationService)
    service.organizations = Organizations()
    service.members = Members()
    with pytest.raises(HTTPException) as error:
        await service.create_workspace(
            user=AuthUser(id=user_id, email="synthetic@example.test"),
            workspace_type="business", name="Synthetic", currency="GBP",
            country="GB", workspace_id=org_id,
        )
    assert error.value.status_code == 403
