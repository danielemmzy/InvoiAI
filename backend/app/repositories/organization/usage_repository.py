"""
============================================================
Organization Usage Repository

Responsibilities:
- Monthly usage
- Plan usage
- Usage metrics
- Usage persistence

No business logic.
No authorization.
No FastAPI.
============================================================
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from app.mappers.organization_mapper import OrganizationUsageMapper
from app.models.domain.organization import OrganizationUsage
from app.repositories.base import BaseRepository
from app.core.db import execute


class UsageRepository(BaseRepository):
    """
    Repository for public.organization_usage.
    """

    table_name = "organization_usage"
    mapper = OrganizationUsageMapper

    # =========================================================
    # CRUD
    # =========================================================

    async def create_usage(
        self,
        usage: OrganizationUsage | dict,
    ) -> OrganizationUsage | None:
        return await self.create(usage)

    async def get_usage(
        self,
        usage_id: UUID,
    ) -> OrganizationUsage | None:
        return await self.get(usage_id)

    async def update_usage(
        self,
        usage_id: UUID,
        data,
    ) -> OrganizationUsage | None:
        return await self.update(
            usage_id,
            data,
        )

    async def delete_usage(
        self,
        usage_id: UUID,
    ) -> bool:
        return await self.delete(usage_id)

    # =========================================================
    # Current Usage
    # =========================================================

    async def get_current_usage(
        self,
        org_id: UUID,
        month: date,
    ) -> OrganizationUsage | None:
        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("month", month.isoformat())
            .limit(1)
        )

        return self._one(response)

    async def usage_exists(
        self,
        org_id: UUID,
        month: date,
    ) -> bool:
        response = await execute(
            self.table()
            .select("id")
            .eq("org_id", str(org_id))
            .eq("month", month.isoformat())
            .limit(1)
        )

        return bool(response.data)

    # =========================================================
    # Usage History
    # =========================================================

    async def list_org_usage(
        self,
        org_id: UUID,
    ) -> list[OrganizationUsage]:
        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order("month", desc=True)
        )

        return self._many(response)

    # =========================================================
    # Usage Metrics
    # =========================================================

    async def update_usage_metrics(
        self,
        *,
        org_id: UUID,
        month: date,
        user_id: UUID | None = None,
        document_increment: int = 0,
        storage_increment: int = 0,
        ai_tokens_increment: int = 0,
        api_calls_increment: int = 0,
        ai_cost_increment: Decimal = Decimal("0"),
    ) -> None:
        await execute(self.db.rpc(
            "usage_update_metrics",
            {
                "p_org_id": str(org_id),
                "p_month": month.isoformat(),
                "p_document_increment": document_increment,
                "p_storage_increment": storage_increment,
                "p_ai_tokens_increment": ai_tokens_increment,
                "p_api_calls_increment": api_calls_increment,
                "p_ai_cost_increment": str(ai_cost_increment),
                "p_user_id": str(user_id) if user_id else None,
            },
        ))

    async def consume_document_allowance(
        self,
        *,
        org_id: UUID,
        month: date,
        user_id: UUID | None = None,
        storage_bytes: int = 0,
    ) -> dict:
        """Check and increment the monthly document allowance atomically."""
        response = await execute(self.db.rpc(
            "usage_consume_document_allowance",
            {
                "p_org_id": str(org_id),
                "p_month": month.isoformat(),
                "p_user_id": str(user_id) if user_id else None,
                "p_storage_bytes": int(storage_bytes),
            },
        ))
        value = response.data
        if isinstance(value, list):
            value = value[0] if value else None
        return value or {}

    async def release_document_allowance(
        self,
        *,
        org_id: UUID,
        month: date,
        storage_bytes: int = 0,
    ) -> None:
        """Return an unused reservation after a failed upload."""
        await execute(self.db.rpc(
            "usage_release_document_allowance",
            {
                "p_org_id": str(org_id),
                "p_month": month.isoformat(),
                "p_storage_bytes": int(storage_bytes),
            },
        ))

    async def reserve_document_allowance(
        self,
        *,
        org_id: UUID,
        month: date,
        identity: str,
        user_id: UUID | None = None,
        storage_bytes: int = 0,
    ) -> dict:
        """Consume one document for this ingestion identity, at most once."""
        response = await execute(self.db.rpc(
            "ticket12_reserve_document_allowance",
            {
                "p_org_id": str(org_id),
                "p_identity": identity,
                "p_month": month.isoformat(),
                "p_user_id": str(user_id) if user_id else None,
                "p_storage_bytes": int(storage_bytes),
            },
        ))
        value = response.data
        if isinstance(value, list):
            value = value[0] if value else None
        return value or {}

    async def settle_document_allowance(
        self,
        *,
        org_id: UUID,
        identity: str,
        document_id: UUID,
        attempt_id: UUID | str,
    ) -> dict:
        """Record the document that consumed this reservation (idempotent).

        The database refuses a document that does not exist in this
        organization, and refuses an attempt that no longer owns the
        reservation.
        """
        response = await execute(self.db.rpc(
            "ticket12_settle_document_allowance",
            {
                "p_org_id": str(org_id),
                "p_identity": identity,
                "p_document_id": str(document_id),
                "p_attempt_id": str(attempt_id),
            },
        ))
        value = response.data
        if isinstance(value, list):
            value = value[0] if value else None
        return value or {}

    async def release_reserved_document_allowance(
        self,
        *,
        org_id: UUID,
        identity: str,
        attempt_id: UUID | str,
    ) -> dict:
        """Refund this reservation at most once, for the owning attempt only."""
        response = await execute(self.db.rpc(
            "ticket12_release_document_allowance",
            {
                "p_org_id": str(org_id),
                "p_identity": identity,
                "p_attempt_id": str(attempt_id),
            },
        ))
        value = response.data
        if isinstance(value, list):
            value = value[0] if value else None
        return value or {}

    async def reconcile_document_allowances(
        self,
        *,
        org_id: UUID | None = None,
        limit: int = 100,
        grace_seconds: int = 3600,
    ) -> dict:
        """Settle provable reservations and refund abandoned ones (bounded)."""
        response = await execute(self.db.rpc(
            "ticket12_reconcile_document_allowances",
            {
                "p_org_id": str(org_id) if org_id else None,
                "p_limit": int(limit),
                "p_grace": f"{int(grace_seconds)} seconds",
            },
        ))
        value = response.data
        if isinstance(value, list):
            value = value[0] if value else None
        return value or {}

    # =========================================================
    # Month
    # =========================================================

    @staticmethod
    def current_month() -> date:
        """
        Return the first day of the current UTC month.

        Example:
            2026-08-21 -> date(2026, 8, 1)

        This matches PostgreSQL:
            organization_usage.month DATE
        """

        now = datetime.now(UTC)

        return date(
            now.year,
            now.month,
            1,
        )
