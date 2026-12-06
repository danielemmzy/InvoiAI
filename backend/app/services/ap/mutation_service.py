"""Caller-bound transactional adapters for legacy AP mutation routes.

No direct table-write or older-adapter fallback is permitted on these paths.
"""
from uuid import UUID
from decimal import Decimal
from typing import Any
import re

from app.core.db import execute
from app.core.error_handler import AppError
from app.core.supabase import get_supabase


class APMutationService:
    def __init__(self, db=None):
        self.db: Any = db if db is not None else get_supabase()

    async def _rpc(self, name: str, params: dict):
        try:
            response = await execute(self.db.rpc(name, params))
        except Exception as exc:
            code = str(getattr(exc, "code", ""))
            status = {"42501": 403, "P0002": 404, "22023": 422,
                      "22P02": 422, "22003": 422, "23514": 422,
                      "23502": 422, "23505": 409, "55000": 409}.get(code)
            if status:
                raise AppError(
                    {403: "Not authorized", 404: "AP record not found",
                     422: "Invalid AP change", 409: "AP change conflicts with current state"}[status],
                    code="AP_MUTATION_DENIED", status_code=status, retryable=False,
                ) from exc
            raise
        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if isinstance(result, dict) and name in result:
            result = result[name]
        if not isinstance(result, dict):
            raise AppError("AP record not found", code="AP_RECORD_NOT_FOUND", status_code=404, retryable=False)
        return result

    async def mutate_chart_account(self, *, org_id: UUID, actor_id: UUID,
                                   action: str, account_id: UUID | None = None,
                                   payload: dict | None = None):
        try:
            result = await self._rpc("ticket4_mutate_chart_of_account", {
                "p_org_id": str(org_id), "p_actor_id": str(actor_id),
                "p_action": action,
                "p_account_id": str(account_id) if account_id else None,
                "p_payload": payload if payload is not None else {},
            })
        except AppError as exc:
            if exc.status_code == 404:
                raise AppError("Account not found.", code="HTTP_404",
                               status_code=404, retryable=False) from exc
            raise
        try:
            saved_id = UUID(str(result.get("id")))
        except (ValueError, TypeError, AttributeError) as exc:
            raise AppError("Account persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False) from exc
        if (str(result.get("org_id")) != str(org_id)
                or (account_id is not None and saved_id != account_id)
                or (action == "deactivate" and result.get("is_active") is not False)):
            raise AppError("Account persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False)
        return result

    async def seed_chart(self, *, org_id: UUID, actor_id: UUID):
        return await self._rpc("ticket4_seed_chart_of_accounts", {
            "p_org_id": str(org_id), "p_actor_id": str(actor_id),
        })

    async def select_invoice(self, *, org_id: UUID, actor_id: UUID, document_id: UUID):
        result = await self._rpc("ticket4_select_ap_invoice", {
            "p_org_id": str(org_id), "p_actor_id": str(actor_id), "p_document_id": str(document_id),
        })
        if (result.get("document_id") != str(document_id) or result.get("selected") is not True
                or result.get("ap_enabled") is not True or not isinstance(result.get("ap_status"), str)
                or not result["ap_status"]):
            raise AppError("Invoice selection persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False)
        return result

    async def request_processing(self, *, org_id: UUID, actor_id: UUID, document_id: UUID,
                                 request: dict, idempotency_key: str | None):
        try:
            result = await self._rpc("ticket4_request_ap_run", {
                "p_org_id": str(org_id), "p_document_id": str(document_id),
                "p_actor_id": str(actor_id), "p_request": request,
                "p_idempotency_key": idempotency_key,
            })
        except Exception as exc:
            if str(getattr(exc, "code", "")) not in {"PGRST202", "42883"}:
                raise
            raise AppError("AP processing setup is unavailable", code="AP_DISPATCH_UNAVAILABLE",
                           status_code=503, retryable=False) from exc
        try:
            if result.get("org_id") != str(org_id) or result.get("document_id") != str(document_id):
                raise ValueError("Invalid AP request context")
            if result.get("requires_review") is not True:
                UUID(str(result.get("request_id")))
                if result.get("request_status") not in {"queued", "processing", "completed", "failed"}:
                    raise ValueError("Invalid AP request state")
        except (TypeError, ValueError) as exc:
            raise AppError("AP processing setup is unavailable", code="AP_DISPATCH_UNAVAILABLE",
                           status_code=503, retryable=False) from exc
        return result

    async def manage_forwarding_address(self, *, org_id: UUID, actor_id: UUID, address: str, rotate: bool):
        result = await self._rpc("ticket4_manage_ap_email_address", {
            "p_org_id": str(org_id), "p_created_by": str(actor_id),
            "p_email_address": address, "p_rotate": rotate,
        })
        try:
            UUID(str(result.get("id")))
        except (ValueError, TypeError, AttributeError) as exc:
            raise AppError("Forwarding address persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False) from exc
        if (result.get("org_id") != str(org_id) or result.get("is_active") is not True
                or not isinstance(result.get("email_address"), str)
                or re.fullmatch(r"[^@\s]+@[^@\s]+", result["email_address"]) is None):
            raise AppError("Forwarding address persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False)
        return result

    async def create_coding_rule(self, *, org_id: UUID, actor_id: UUID, payload: dict):
        result = await self._rpc("ticket4_create_coding_rule", {
            "p_org_id": str(org_id), "p_actor_id": str(actor_id), "p_payload": payload,
        })
        try:
            UUID(str(result.get("id")))
        except (ValueError, TypeError, AttributeError) as exc:
            raise AppError("Coding rule persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False) from exc
        if (result.get("org_id") != str(org_id) or result.get("created_by") != str(actor_id)
                or result.get("gl_account_id") != payload.get("gl_account_id")
                or result.get("vendor_id") != payload.get("vendor_id")
                or result.get("is_active") is not True):
            raise AppError("Coding rule persistence unavailable", code="AP_MUTATION_FAILED",
                           status_code=500, retryable=False)
        return result

    async def convert_reference(self, *, org_id: UUID, actor_id: UUID,
                                source_document_id: UUID, purchase_order_id: UUID | None = None):
        return await self._rpc("ticket4_convert_ap_reference", {
            "p_org_id": str(org_id), "p_actor_id": str(actor_id),
            "p_source_document_id": str(source_document_id),
            "p_purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
        })

    async def save_line_coding(self, *, org_id: UUID, actor_id: UUID,
                               document_id: UUID, line_item_id: UUID,
                               gl_account_id: UUID, amount: Decimal | None):
        return await self._rpc("ticket4_save_ap_line_coding", {
            "p_org_id": str(org_id), "p_actor_id": str(actor_id),
            "p_document_id": str(document_id), "p_line_item_id": str(line_item_id),
            "p_gl_account_id": str(gl_account_id),
            "p_amount": str(amount) if amount is not None else None,
        })
