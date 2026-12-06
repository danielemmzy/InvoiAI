"""Caller-bound document intake actions; no direct-write fallback."""
from uuid import UUID

from fastapi import HTTPException

from app.core.db import execute
from app.core.supabase import get_supabase


class DocumentActionService:
    async def perform(self, *, org_id: UUID, document_id: UUID, actor_id: UUID,
                      action: str, reason: str | None = None) -> dict:
        try:
            response = await execute(get_supabase().rpc("ticket4_document_action", {
                "p_org_id": str(org_id), "p_document_id": str(document_id),
                "p_actor_id": str(actor_id), "p_action": action, "p_reason": reason,
            }))
        except Exception as exc:
            code = getattr(exc, "code", None)
            if code == "42501":
                raise HTTPException(403, "Not authorized") from exc
            if code == "55000":
                # The refusal text is this platform's own, so a client can act on it: "already
                # running", "only a failed document can be retried", or a financial-state refusal.
                detail = str(exc).strip()
                if "dispatch contract" in detail.lower() or not detail:
                    detail = "Document action is blocked in its current state."
                raise HTTPException(409, detail) from exc
            if code in {"22023", "22P02"}:
                raise HTTPException(422, "Invalid document action") from exc
            raise
        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if isinstance(result, dict) and "ticket4_document_action" in result:
            result = result["ticket4_document_action"]
        if not isinstance(result, dict):
            raise HTTPException(404, "Document not found")
        return result
