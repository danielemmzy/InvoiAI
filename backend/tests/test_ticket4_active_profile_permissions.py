"""Current access-profile state governs request permissions, not stale grants."""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.permissions import MANAGE_ROLES, get_permissions
from app.services.organization_service import OrganizationService


@pytest.mark.parametrize("permissions", [[MANAGE_ROLES], ["*"]])
async def test_inactive_access_profile_cannot_grant_request_permissions(
    fake_db, permissions
):
    org, user, profile = (uuid4() for _ in range(3))
    fake_db.seed(
        "organization_roles",
        {
            "id": str(profile),
            "org_id": str(org),
            "permissions": permissions,
            "is_active": False,
        },
    )
    service = object.__new__(OrganizationService)
    service.organizations = SimpleNamespace(db=fake_db)
    member = SimpleNamespace(role="member", access_role_id=profile)
    actual = await service.get_permissions(org_id=org, user_id=user, membership=member)
    assert actual == set(get_permissions("member"))


async def test_profile_revocation_takes_effect_on_next_permission_lookup(fake_db):
    org, user, profile, foreign = (uuid4() for _ in range(4))
    fake_db.seed(
        "organization_roles",
        {
            "id": str(profile),
            "org_id": str(org),
            "permissions": [MANAGE_ROLES],
            "is_active": True,
        },
    )
    service = object.__new__(OrganizationService)
    service.organizations = SimpleNamespace(db=fake_db)
    member = SimpleNamespace(role="member", access_role_id=profile)
    assert MANAGE_ROLES in await service.get_permissions(
        org_id=org, user_id=user, membership=member
    )
    fake_db.table("organization_roles").update({"is_active": False}).eq(
        "id", str(profile)
    ).execute()
    assert MANAGE_ROLES not in await service.get_permissions(
        org_id=org, user_id=user, membership=member
    )
    fake_db.table("organization_roles").update(
        {"is_active": True, "org_id": str(foreign)}
    ).eq("id", str(profile)).execute()
    assert MANAGE_ROLES not in await service.get_permissions(
        org_id=org, user_id=user, membership=member
    )
