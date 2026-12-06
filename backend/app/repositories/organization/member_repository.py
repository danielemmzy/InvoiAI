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
        *,
        org_id: UUID | None = None,
    ) -> OrganizationMember | None:
        if org_id is not None:
            response = await execute(self.table().select("*").eq("id", str(membership_id))
                                     .eq("org_id", str(org_id)).limit(1))
            return self._one(response)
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

    async def mutate_membership_with_audit(
        self,
        *,
        org_id: UUID,
        membership_id: UUID,
        actor_id: UUID,
        action: str,
        data: dict,
    ) -> OrganizationMember | None:
        from decimal import Decimal

        payload = {
            key: str(value) if isinstance(value, (UUID, Decimal)) else value
            for key, value in data.items()
        }
        response = await execute(
            self.db.rpc(
                "mutate_org_membership_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_membership_id": str(membership_id),
                    "p_actor_id": str(actor_id),
                    "p_action": action,
                    "p_data": payload,
                },
            )
        )
        return self._one(response)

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
            self.db.rpc("ticket4_lookup_invitation", {"p_token": token})
        )
        data = response.data
        if isinstance(data, dict):
            return self.mapper.to_domain(data)
        return self._one(response)

    async def list_organization_members(
        self,
        org_id: UUID,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table().select("*").eq("org_id", str(org_id)).order("created_at")
        )

        return self._many(response)

    async def list_user_memberships(
        self,
        user_id: UUID,
    ) -> list[OrganizationMember]:

        response = await execute(self.table().select("*").eq("user_id", str(user_id)))

        return self._many(response)

    async def list_role_members(
        self,
        org_id: UUID,
        role: OrgRole,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table().select("*").eq("org_id", str(org_id)).eq("role", role.value)
        )

        return self._many(response)

    async def list_active_members(
        self,
        org_id: UUID,
    ) -> list[OrganizationMember]:

        response = await execute(
            self.table().select("*").eq("org_id", str(org_id)).eq("is_active", True)
        )

        return self._many(response)

    # --------------------------------------------------------

    async def create_invitation_with_capacity(
        self,
        *,
        org_id: UUID,
        seat_limit: int | None,
        role: OrgRole,
        department: str | None,
        spending_limit,
        invited_by: UUID,
        invite_email: str,
        invite_token: str,
        expires_at: datetime,
    ) -> OrganizationMember | None:
        response = await execute(
            self.db.rpc(
                "mutate_org_invitation_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(invited_by),
                    "p_action": "create",
                    "p_membership_id": None,
                    "p_seat_limit": seat_limit,
                    "p_data": {
                        "role": role.value,
                        "department": department,
                        "spending_limit": str(spending_limit)
                        if spending_limit is not None
                        else None,
                        "email": invite_email,
                        "token": invite_token,
                        "expires_at": expires_at.isoformat(),
                    },
                },
            )
        )
        return self._one(response)

    async def accept_invitation_with_capacity(
        self,
        *,
        org_id: UUID,
        membership_id: UUID,
        token: str,
        user_id: UUID,
        seat_limit: int | None,
    ) -> OrganizationMember | None:
        response = await execute(
            self.db.rpc(
                "mutate_org_invitation_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(user_id),
                    "p_action": "accept",
                    "p_membership_id": str(membership_id),
                    "p_seat_limit": seat_limit,
                    "p_data": {"token": token},
                },
            )
        )
        return self._one(response)

    async def resend_invitation_with_capacity(
        self,
        *,
        org_id: UUID,
        actor_id: UUID,
        membership_id: UUID,
        seat_limit: int | None,
        invite_token: str,
        expires_at: datetime,
    ) -> OrganizationMember | None:
        response = await execute(
            self.db.rpc(
                "mutate_org_invitation_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(actor_id),
                    "p_action": "resend",
                    "p_membership_id": str(membership_id),
                    "p_seat_limit": seat_limit,
                    "p_data": {
                        "token": invite_token,
                        "expires_at": expires_at.isoformat(),
                    },
                },
            )
        )
        return self._one(response)

    async def clear_invitation(
        self,
        membership_id: UUID,
        *,
        org_id: UUID,
        actor_id: UUID,
    ) -> OrganizationMember | None:
        response = await execute(
            self.db.rpc(
                "mutate_org_invitation_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(actor_id),
                    "p_action": "cancel",
                    "p_membership_id": str(membership_id),
                    "p_seat_limit": None,
                    "p_data": {},
                },
            )
        )
        return self._one(response)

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
            self.table().select("id", count="exact").eq("org_id", str(org_id))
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
