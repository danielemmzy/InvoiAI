from uuid import UUID
from app.repositories.base import BaseRepository
from app.mappers.ap.workflow_engine_mapper import ApprovalGroupMapper, ApprovalGroupMemberMapper
from app.models.domain.ap import ApprovalGroup
from app.core.db import execute

class ApprovalGroupRepository(BaseRepository):
    table_name = "ap_approval_groups"
    mapper = ApprovalGroupMapper

    async def mutate_with_audit(
        self, *, org_id: UUID, actor_id: UUID, action: str,
        group_id: UUID | None, data: dict, user_id: UUID | None,
    ) -> dict | None:
        response = await execute(self.db.rpc("mutate_approval_group_with_audit", {
            "p_org_id": str(org_id), "p_actor_id": str(actor_id), "p_action": action,
            "p_group_id": str(group_id) if group_id is not None else None,
            "p_data": data, "p_user_id": str(user_id) if user_id is not None else None,
        }))
        rows = response.data
        return (rows[0] if rows else None) if isinstance(rows, list) else rows

    async def list_groups(self, org_id: UUID):
        return self._many(await execute(self.table().select("*").eq("org_id", str(org_id)).order("name")))

    async def create_group(self, group: ApprovalGroup | dict):
        return await self.create(group)

    async def update_group(self, group_id: UUID, data):
        return await self.update(group_id, data)

    async def delete_group(self, group_id: UUID) -> bool:
        return await self.delete(group_id)

    async def get_group(self, group_id: UUID):
        return await self.get(group_id)


class ApprovalGroupMemberRepository(BaseRepository):
    table_name = "ap_approval_group_members"
    mapper = ApprovalGroupMemberMapper

    async def list_members(self, group_id: UUID):
        return self._many(await execute(self.table().select("*").eq("group_id", str(group_id))))

    async def list_member_user_ids(self, group_id: UUID) -> list[str]:
        rows = (await execute(self.raw_many(self.table().select("user_id").eq("group_id", str(group_id)))))
        return [r["user_id"] for r in rows]

    async def is_member(self, group_id: UUID, user_id: UUID) -> bool:
        response = await execute(self.table().select("id").eq("group_id", str(group_id)).eq("user_id", str(user_id)).limit(1))
        return bool(response.data)

    async def add_member(self, group_id: UUID, user_id: UUID):
        return await execute(self.table().insert({"group_id": str(group_id), "user_id": str(user_id)}))

    async def remove_member(self, group_id: UUID, user_id: UUID) -> bool:
        await execute(self.table().delete().eq("group_id", str(group_id)).eq("user_id", str(user_id)))
        return True
