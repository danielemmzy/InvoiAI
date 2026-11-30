"""
============================================================
Member Repository

Persistence layer for organization memberships.

Owns the org_members table.

Responsibilities
----------------
- Membership CRUD
- Organization member lookups
- Invitation persistence
- Member activation/deactivation

No business logic.
No authorization.
============================================================
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from app.core.enum.database import OrgRole
from app.mappers.organization_mapper import OrganizationMemberMapper
from app.models.domain.organization import OrganizationMember
from app.repositories.base import BaseRepository
from app.core.db import execute


class MemberRepository(BaseRepository):
    """
    Repository for org_members.
    """

    table_name = "org_members"
    mapper = OrganizationMemberMapper

    async def create_membership(
        self,
        member: OrganizationMember | dict,
    ) -> OrganizationMember | None:
        return await self.create(member)

    async def get_membership(
        self,
        membership_id: UUID,
    ) -> OrganizationMember | None:
        return await self.get(membership_id)

    async def update_membership(
        self,
        membership_id: UUID,
        data,
    ) -> OrganizationMember | None:

        if isinstance(data, dict):
            data["updated_at"] = datetime.now(UTC)

        return await self.update(
            membership_id,
            data,
        )

    async def delete_membership(
        self,
        membership_id: UUID,
    ) -> bool:
        return await self.delete(membership_id)

    async def remove_membership_with_audit(
        self,
        *,
        membership_id: UUID,
        org_id: UUID,
        actor_id: UUID,
    ) -> bool:
        response = await execute(
            self.db.rpc(
                "remove_org_member_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_membership_id": str(membership_id),
                    "p_actor_id": str(actor_id),
                },
            )
        )
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else False
        if isinstance(data, dict):
            data = data.get("remove_org_member_with_audit", False)
        return bool(data)

    # --------------------------------------------------------

    async def get_org_member(
        self,
        org_id: UUID,
        user_id: UUID,
    ) -> OrganizationMember | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("user_id", str(user_id))
            .limit(1)
        )

        return self._one(response)

    async def get_by_invite_token(
        self,
        token: str,
    ) -> OrganizationMember | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("invite_token", token)
            .limit(1)
        )

        return self._one(response)

    async def list_organization_members(
        self,
        org_id: UUID,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order("created_at")
        )

        return self._many(response)

    async def list_user_memberships(
        self,
        user_id: UUID,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table()
            .select("*")
            .eq("user_id", str(user_id))
        )

        return self._many(response)

    async def list_role_members(
        self,
        org_id: UUID,
        role: OrgRole,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("role", role.value)
        )

        return self._many(response)

    async def list_active_members(
        self,
        org_id: UUID,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_active", True)
        )

        return self._many(response)

    # --------------------------------------------------------

    async def store_invitation(
        self,
        membership_id: UUID,
        invite_email: str,
        invite_token: str,
        expires_at: datetime,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "invite_email": invite_email,
                "invite_token": invite_token,
                "invite_expires_at": expires_at,
            },
        )

    async def create_invitation_with_capacity(
        self, *, org_id: UUID, seat_limit: int | None, role: OrgRole,
        department: str | None, spending_limit, invited_by: UUID,
        invite_email: str, invite_token: str, expires_at: datetime,
    ) -> OrganizationMember | None:
        response = await execute(self.db.rpc("create_org_member_invitation", {
            "p_org_id": str(org_id), "p_seat_limit": seat_limit,
            "p_role": role.value, "p_department": department,
            "p_spending_limit": spending_limit, "p_invited_by": str(invited_by),
            "p_invite_email": invite_email, "p_invite_token": invite_token,
            "p_expires_at": expires_at.isoformat(),
        }))
        return self._one(response)

    async def accept_invitation_with_capacity(
        self, *, token: str, user_id: UUID, seat_limit: int | None,
    ) -> OrganizationMember | None:
        response = await execute(self.db.rpc("accept_org_member_invitation", {
            "p_invite_token": token, "p_user_id": str(user_id),
            "p_seat_limit": seat_limit,
        }))
        return self._one(response)

    async def resend_invitation_with_capacity(
        self, *, membership_id: UUID, seat_limit: int | None,
        invite_token: str, expires_at: datetime,
    ) -> OrganizationMember | None:
        response = await execute(self.db.rpc("resend_org_member_invitation", {
            "p_membership_id": str(membership_id), "p_seat_limit": seat_limit,
            "p_invite_token": invite_token, "p_expires_at": expires_at.isoformat(),
        }))
        return self._one(response)

    async def clear_invitation(
        self,
        membership_id: UUID,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "invite_email": None,
                "invite_token": None,
                "invite_expires_at": None,
            },
        )

    async def mark_invitation_accepted(
        self,
        membership_id: UUID,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "joined_at": datetime.now(UTC),
                "is_active": True,
                "invite_email": None,
                "invite_token": None,
                "invite_expires_at": None,
            },
        )

    # --------------------------------------------------------

    async def count_active_members(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select("id", count="exact")
            .eq("org_id", str(org_id))
            .eq("is_active", True)
        )

        return response.count or 0

    async def count_members(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select("id", count="exact")
            .eq("org_id", str(org_id))
        )

        return response.count or 0

    async def role_exists(
        self,
        org_id: UUID,
        role: OrgRole,
    ) -> bool:

        response = await execute(
            self.table()
            .select("id")
            .eq("org_id", str(org_id))
            .eq("role", role.value)
            .limit(1)
        )

        return bool(response.data)

    # ========================================================
    # Member State
    # ========================================================

    async def activate_member(
        self,
        membership_id: UUID,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "is_active": True,
                "deactivated_at": None,
                "deactivated_by": None,
            },
        )


    async def deactivate_member(
        self,
        membership_id: UUID,
        deactivated_by: UUID,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "is_active": False,
                "deactivated_at": datetime.now(UTC),
                "deactivated_by": str(deactivated_by),
            },
        )


    # ========================================================
    # Role
    # ========================================================

    async def change_role(
        self,
        membership_id: UUID,
        role: OrgRole,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "role": role.value,
            },
        )


    # ========================================================
    # Profile
    # ========================================================

    async def change_department(
        self,
        membership_id: UUID,
        department: str | None,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "department": department,
            },
        )


    async def change_cost_center(
        self,
        membership_id: UUID,
        cost_center: str | None,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "cost_center": cost_center,
            },
        )


    async def change_spending_limit(
        self,
        membership_id: UUID,
        spending_limit,
    ) -> OrganizationMember | None:

        return await self.update_membership(
            membership_id,
            {
                "spending_limit": spending_limit,
            },
        )


    # ========================================================
    # Ownership
    # ========================================================

    async def owner_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select("id", count="exact")
            .eq("org_id", str(org_id))
            .eq("role", OrgRole.OWNER.value)
            .eq("is_active", True)
        )

        return response.count or 0


    async def get_owner(
        self,
        org_id: UUID,
    ) -> OrganizationMember | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("role", OrgRole.OWNER.value)
            .eq("is_active", True)
            .limit(1)
        )

        return self._one(response)
