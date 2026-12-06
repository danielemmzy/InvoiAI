"""Caller-only document legal holds. No purge or restore capability."""

from uuid import UUID

from app.core.db import execute
from app.core.error_handler import NotFoundError, PlatformError
from app.core.supabase import CallerWriteDenied, get_supabase, request_uses_caller


class DocumentRetentionService:
    async def set_legal_hold(
        self, *, org_id: UUID, document_id: UUID, actor_id: UUID,
        hold_id: UUID, held: bool, reason: str,
    ) -> dict[str, str | bool]:
        """Place or release exactly one hold, with a durable audit event."""
        if not request_uses_caller():
            raise CallerWriteDenied("Legal hold operations require a caller database scope.")
        expected = {
            "org_id": str(org_id), "document_id": str(document_id),
            "hold_id": str(hold_id), "held": held,
        }
        response = await execute(get_supabase().rpc("ticket5_set_document_legal_hold", {
            "p_org_id": str(org_id), "p_document_id": str(document_id),
            "p_actor_id": str(actor_id), "p_hold_id": str(hold_id),
            "p_held": held, "p_reason": reason,
        }))
        result = response.data
        if result is None:
            raise NotFoundError("Document or hold not found.")
        if not isinstance(result, dict) or result.get("held") is not held or result != expected:
            raise PlatformError(
                "Could not verify the legal hold result.", code="LEGAL_HOLD_UNVERIFIED",
                status_code=502, service="supabase",
            )
        return expected
