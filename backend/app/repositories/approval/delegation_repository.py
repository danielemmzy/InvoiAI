from __future__ import annotations
from datetime import UTC, datetime
from uuid import UUID
from app.core.supabase import get_supabase
from app.core.db import execute


class ApprovalDelegationRepository:
    table_name = "approval_delegations"

    def __init__(self, db=None):
        self.db = db or get_supabase()

    def _table(self):
        return self.db.table(self.table_name)

    async def list_active(self, org_id: UUID, now: datetime | None = None):
        now = now or datetime.now(UTC)
        rows = (
            await execute(
                self._table()
                .select("*")
                .eq("org_id", str(org_id))
                .is_("revoked_at", "null")
            )
        ).data or []
        return [
            r
            for r in rows
            if datetime.fromisoformat(str(r["starts_at"]).replace("Z", "+00:00"))
            <= now
            <= datetime.fromisoformat(str(r["ends_at"]).replace("Z", "+00:00"))
        ]

    async def create(self, org_id: UUID, data: dict):
        response = await execute(
            self.db.rpc(
                "create_approval_delegation_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(data["created_by"]),
                    "p_delegator_membership_id": str(data["delegator_membership_id"]),
                    "p_delegatee_membership_id": str(data["delegatee_membership_id"]),
                    "p_scope": data["scope"],
                    "p_starts_at": data["starts_at"],
                    "p_ends_at": data["ends_at"],
                    "p_reason": data.get("reason"),
                },
            )
        )
        return response.data

    async def revoke(self, org_id: UUID, delegation_id: UUID, *, actor_id: UUID):
        response = await execute(
            self.db.rpc(
                "revoke_approval_delegation_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_delegation_id": str(delegation_id),
                    "p_actor_id": str(actor_id),
                },
            )
        )
        return response.data
