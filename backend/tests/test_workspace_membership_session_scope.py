from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import HTTPException

from app.context.auth import AuthUser
from app.core.enum.database import OrgRole, PlanType
from app.models.domain.organization import OrganizationMember
from app.services.member_service import MemberService
from app.services.organization_service import OrganizationService


OWNER_ID = UUID("00000000-0000-0000-0000-000000000001")
MEMBER_ID = UUID("00000000-0000-0000-0000-000000000002")
REMOVED_WORKSPACE = UUID("00000000-0000-0000-0000-000000000011")
OTHER_WORKSPACE = UUID("00000000-0000-0000-0000-000000000022")
OWNER_MEMBERSHIP = UUID("00000000-0000-0000-0000-000000000101")
REMOVED_MEMBERSHIP = UUID("00000000-0000-0000-0000-000000000102")
OTHER_MEMBERSHIP = UUID("00000000-0000-0000-0000-000000000103")


def _membership(membership_id: UUID, user_id: UUID, org_id: UUID, role: OrgRole):
    return OrganizationMember(
        id=membership_id,
        org_id=org_id,
        user_id=user_id,
        role=role,
        is_active=True,
        created_at="2026-01-01T00:00:00Z",
        updated_at="2026-01-01T00:00:00Z",
    )


@pytest.mark.asyncio
async def test_removing_workspace_membership_preserves_other_workspace_access():
    memberships = {
        OWNER_MEMBERSHIP: _membership(
            OWNER_MEMBERSHIP, OWNER_ID, REMOVED_WORKSPACE, OrgRole.OWNER
        ),
        REMOVED_MEMBERSHIP: _membership(
            REMOVED_MEMBERSHIP, MEMBER_ID, REMOVED_WORKSPACE, OrgRole.MEMBER
        ),
        OTHER_MEMBERSHIP: _membership(
            OTHER_MEMBERSHIP, MEMBER_ID, OTHER_WORKSPACE, OrgRole.MEMBER
        ),
    }

    class MembershipRepository:
        async def get_membership(self, membership_id):
            return memberships.get(membership_id)

        async def get_org_member(self, org_id, user_id):
            return next(
                (
                    member
                    for member in memberships.values()
                    if member.org_id == org_id and member.user_id == user_id
                ),
                None,
            )

        async def remove_membership_with_audit(self, *, membership_id, org_id, actor_id):
            assert memberships[membership_id].org_id == org_id
            assert actor_id == OWNER_ID
            return memberships.pop(membership_id, None) is not None

    member_service = MemberService.__new__(MemberService)
    member_service.members = MembershipRepository()
    await member_service.remove_member(
        AuthUser(id=OWNER_ID, email="owner@example.test"), REMOVED_MEMBERSHIP
    )

    organization_service = OrganizationService.__new__(OrganizationService)
    organization_service.members = member_service.members

    class Organizations:
        async def get_organization(self, org_id):
            return _organization(org_id)

    class Settings:
        async def get_settings(self, org_id):
            return await _settings(org_id)

    class Usage:
        def current_month(self):
            return "2026-11-01"

        async def get_current_usage(self, org_id, month):
            return await _usage(org_id, month)

    organization_service.organizations = Organizations()
    organization_service.settings = Settings()
    organization_service.usage = Usage()

    member = AuthUser(id=MEMBER_ID, email="member@example.test")
    other_context = await organization_service.build_context(
        user=member, org_id=str(OTHER_WORKSPACE)
    )

    assert other_context.org_id == OTHER_WORKSPACE
    assert other_context.role == OrgRole.MEMBER
    with pytest.raises(HTTPException) as error:
        await organization_service.build_context(
            user=member, org_id=str(REMOVED_WORKSPACE)
        )
    assert error.value.status_code == 403


def _organization(org_id):
    return SimpleNamespace(
        id=org_id,
        name="Workspace",
        slug=f"workspace-{str(org_id)[-2:]}",
        plan=PlanType.PRO,
        document_limit=100,
        features={},
    )


async def _settings(_org_id):
    return SimpleNamespace(default_currency="GBP", timezone="Europe/London")


async def _usage(_org_id, _month):
    return None
