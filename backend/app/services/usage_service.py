"""
============================================================
Usage Service

Business logic for organization usage.

Responsibilities
----------------
- Check usage limits
- Record usage
- Return usage summaries

No SQL.
No Supabase.
============================================================
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from app.repositories.organization.organization_repository import (
    OrganizationRepository,
)
from app.repositories.organization.usage_repository import (
    UsageRepository,
)


class DocumentAllowanceExhausted(ValueError):
    """The organization's monthly document allowance is spent."""


class UsageService:
    """
    Organization usage business logic.
    """

    def __init__(
        self,
        usage_repository: UsageRepository,
        organization_repository: OrganizationRepository,
    ):
        self.usage_repository = usage_repository
        self.organization_repository = organization_repository

    # =====================================================
    # Helpers
    # =====================================================

    @staticmethod
    def current_month() -> date:
        """First day of the current UTC month, matching organization_usage.month."""
        return datetime.now(UTC).date().replace(day=1)

    # =====================================================
    # Usage Retrieval
    # =====================================================

    async def get_current_usage(
        self,
        org_id: UUID,
    ):
        return await self.usage_repository.get_current_usage(
            org_id,
            self.current_month(),
        )

    async def get_usage_summary(
        self,
        org_id: UUID,
    ) -> dict:

        organization = await (
            self.organization_repository.get_organization(
                org_id,
            )
        )

        if organization is None:
            raise ValueError(
                "Organization not found."
            )

        usage = await self.get_current_usage(
            org_id,
        )

        used = (
            usage.documents_processed
            if usage
            else 0
        )

        limit = organization.document_limit

        return {
            "month": self.current_month().isoformat(),
            "plan": organization.plan,
            "used": used,
            "limit": limit,
            "remaining": max(
                limit - used,
                0,
            ),
            "limit_reached": used >= limit,
        }

    # =====================================================
    # Limits
    # =====================================================

    async def check_document_limit(
        self,
        org_id: UUID,
    ) -> None:

        summary = await self.get_usage_summary(
            org_id,
        )

        if summary["limit_reached"]:
            raise ValueError(
                "Monthly document limit reached."
            )

    async def consume_document_allowance(
        self,
        *,
        org_id: UUID,
        user_id: UUID | None = None,
        storage_bytes: int = 0,
    ) -> dict:
        """Reserve one document against the current month's allowance.

        The check and the increment happen in one database transaction, so
        concurrent uploads cannot both pass the same stale limit.
        """
        try:
            return await self.usage_repository.consume_document_allowance(
                org_id=org_id,
                month=self.current_month(),
                user_id=user_id,
                storage_bytes=storage_bytes,
            )
        except Exception as exc:
            if "DOCUMENT_ALLOWANCE_EXHAUSTED" in str(exc):
                raise DocumentAllowanceExhausted(
                    "Monthly document limit reached."
                ) from exc
            raise

    async def release_document_allowance(
        self,
        *,
        org_id: UUID,
        storage_bytes: int = 0,
    ) -> None:
        """Release a reservation whose upload did not create a document."""
        await self.usage_repository.release_document_allowance(
            org_id=org_id,
            month=self.current_month(),
            storage_bytes=storage_bytes,
        )

    async def reserve_document_allowance_for(
        self,
        *,
        org_id: UUID,
        identity: str,
        user_id: UUID | None = None,
        storage_bytes: int = 0,
    ) -> dict:
        """Reserve the allowance for one ingestion operation, at most once.

        The identity makes a retry after a crash replay-safe: the same operation
        never consumes twice, and a release can only refund what it reserved.
        """
        try:
            return await self.usage_repository.reserve_document_allowance(
                org_id=org_id,
                month=self.current_month(),
                identity=identity,
                user_id=user_id,
                storage_bytes=storage_bytes,
            )
        except Exception as exc:
            if "DOCUMENT_ALLOWANCE_EXHAUSTED" in str(exc):
                raise DocumentAllowanceExhausted(
                    "Monthly document limit reached."
                ) from exc
            raise

    async def settle_document_allowance_for(
        self,
        *,
        org_id: UUID,
        identity: str,
        document_id: UUID,
        attempt_id: UUID | str,
    ) -> dict:
        """Bind the reservation to the document it paid for (idempotent)."""
        return await self.usage_repository.settle_document_allowance(
            org_id=org_id,
            identity=identity,
            document_id=document_id,
            attempt_id=attempt_id,
        )

    async def release_document_allowance_for(
        self,
        *,
        org_id: UUID,
        identity: str,
        attempt_id: UUID | str,
    ) -> dict:
        """Refund this operation's reservation at most once."""
        return await self.usage_repository.release_reserved_document_allowance(
            org_id=org_id,
            identity=identity,
            attempt_id=attempt_id,
        )

    async def reconcile_document_allowances(
        self,
        *,
        org_id: UUID | None = None,
        limit: int = 100,
        grace_seconds: int = 3600,
    ) -> dict:
        """Settle reservations whose document exists and refund abandoned ones.

        Bounded and idempotent: an operation is refunded only when its lease
        expired and its document provably does not exist.
        """
        return await self.usage_repository.reconcile_document_allowances(
            org_id=org_id,
            limit=limit,
            grace_seconds=grace_seconds,
        )

    # =====================================================
    # Recording Usage
    # =====================================================

    async def record_document_processed(
        self,
        *,
        org_id: UUID,
        user_id: UUID | None = None,
        storage_bytes: int = 0,
        ai_tokens: int = 0,
        ai_cost: Decimal = Decimal("0"),
    ) -> None:

        await self.usage_repository.update_usage_metrics(
            org_id=org_id,
            month=self.current_month(),
            user_id=user_id,
            document_increment=1,
            storage_increment=storage_bytes,
            ai_tokens_increment=ai_tokens,
            api_calls_increment=0,
            ai_cost_increment=ai_cost,
        )

    async def record_api_call(
        self,
        *,
        org_id: UUID,
        user_id: UUID | None = None,
    ) -> None:

        await self.usage_repository.update_usage_metrics(
            org_id=org_id,
            month=self.current_month(),
            user_id=user_id,
            api_calls_increment=1,
        )

    async def record_ai_request(
        self,
        *,
        org_id: UUID,
        user_id: UUID | None = None,
        tokens: int = 0,
        cost: Decimal = Decimal("0"),
    ) -> None:

        await self.usage_repository.update_usage_metrics(
            org_id=org_id,
            month=self.current_month(),
            user_id=user_id,
            ai_tokens_increment=tokens,
            ai_cost_increment=cost,
        )

    # =====================================================
    # Utilities
    # =====================================================

    async def usage_exists(
        self,
        org_id: UUID,
    ) -> bool:

        return await self.usage_repository.usage_exists(
            org_id,
            self.current_month(),
        )