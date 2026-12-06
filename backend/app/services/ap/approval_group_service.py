from uuid import UUID

from fastapi import HTTPException

from app.core.enum.database import ApprovalDecision
from app.models.domain.approval import ApprovalStep
from app.mappers.ap.workflow_engine_mapper import ApprovalGroupMapper
from app.repositories.ap.groups_repository import (
    ApprovalGroupMemberRepository,
    ApprovalGroupRepository,
)
from app.repositories.approval.step_repository import ApprovalStepRepository


class ApprovalGroupService:
    """
    CRUD for approval groups/membership, plus the "first to act
    claims it" semantics the video calls a processing group: any
    member of the group assigned to a step can claim it, which
    assigns them as the individual approver so the normal
    approve/reject flow (approvals router -> ApprovalEngine) then
    applies unchanged.
    """

    def __init__(
        self,
        groups: ApprovalGroupRepository | None = None,
        members: ApprovalGroupMemberRepository | None = None,
        steps: ApprovalStepRepository | None = None,
    ) -> None:
        self.groups = groups or ApprovalGroupRepository()
        self.members = members or ApprovalGroupMemberRepository()
        self.steps = steps or ApprovalStepRepository()

    async def _mutate(self, **kwargs):
        try:
            return await self.groups.mutate_with_audit(**kwargs)
        except Exception as exc:
            code = getattr(exc, "code", None)
            if code == "42501":
                raise HTTPException(status_code=403, detail="Not authorized") from exc
            if code == "22023":
                raise HTTPException(status_code=422, detail="Invalid approval group change") from exc
            if code in {"23505", "23503"}:
                raise HTTPException(status_code=409, detail="Approval group change conflicts with current state") from exc
            # Audit/storage failures are never converted into success or retried
            # through the legacy unaudited persistence methods.
            raise

    # =========================================================
    # Groups
    # =========================================================

    async def list_groups(self, org_id: UUID):
        return await self.groups.list_groups(org_id)

    async def create_group(self, org_id: UUID, name: str, description: str | None, created_by: UUID):
        if not name or not name.strip():
            raise ValueError("Group name cannot be empty.")
        created = await self._mutate(
            org_id=org_id, actor_id=created_by, action="create", group_id=None,
            data={"name": name.strip(), "description": description}, user_id=None,
        )
        if created is None:
            raise RuntimeError("Failed to create approval group.")
        return ApprovalGroupMapper.to_domain(created)

    async def delete_group(self, org_id: UUID, group_id: UUID, *, actor_id: UUID) -> bool:
        deleted = await self._mutate(
            org_id=org_id, actor_id=actor_id, action="delete", group_id=group_id,
            data={}, user_id=None,
        )
        if deleted is None:
            raise ValueError("Approval group not found.")
        return True

    # =========================================================
    # Membership
    # =========================================================

    async def list_members(self, org_id: UUID, group_id: UUID):
        group = await self.groups.get_group(group_id)
        if group is None or str(group.org_id) != str(org_id):
            raise ValueError("Approval group not found.")
        return await self.members.list_members(group_id)

    async def add_member(self, org_id: UUID, group_id: UUID, user_id: UUID, *, actor_id: UUID):
        added = await self._mutate(
            org_id=org_id, actor_id=actor_id, action="add_member", group_id=group_id,
            data={}, user_id=user_id,
        )
        if added is None:
            raise ValueError("Approval group or active member not found.")
        return added

    async def remove_member(self, org_id: UUID, group_id: UUID, user_id: UUID, *, actor_id: UUID) -> bool:
        removed = await self._mutate(
            org_id=org_id, actor_id=actor_id, action="remove_member", group_id=group_id,
            data={}, user_id=user_id,
        )
        if removed is None:
            raise ValueError("Approval group not found.")
        return True

    # =========================================================
    # Claiming a pooled step
    # =========================================================

    async def claim_step(self, *, org_id: UUID, step_id: UUID, user_id: UUID) -> ApprovalStep:
        step = await self.steps.get_step(step_id)

        if step is None or str(step.org_id) != str(org_id):
            raise ValueError("Approval step not found.")

        if step.approver_group_id is None:
            raise ValueError("This step is not assigned to an approval group.")

        if step.decision != ApprovalDecision.PENDING:
            raise ValueError("Only pending steps can be claimed.")

        if step.claimed_by is not None:
            raise ValueError("This step has already been claimed by another approver.")

        if not await self.members.is_member(step.approver_group_id, user_id):
            raise ValueError("You are not a member of the approval group assigned to this step.")

        updated = await self.steps.claim_group_step(step_id, user_id)

        if updated is None:
            raise ValueError("This step was claimed by another approver before your claim was saved.")

        return updated
