from __future__ import annotations

import asyncio
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi.encoders import jsonable_encoder

from app.core.db import execute
from app.core.error_handler import AppError, DocumentNotFoundError
from app.core.supabase import get_supabase
from app.repositories.audit.audit_repository import AuditRepository
from app.services.audit_service import AuditService

from app.repositories.document.document_repository import DocumentRepository
from app.services.line_item_service import LineItemService


class DocumentCaptureConflictError(Exception):
    """The document has advanced to a state where capture edits are blocked."""


class DocumentCaptureService:
    """Human-in-the-loop correction and master-data lookup for captured documents."""

    def __init__(self, repository: DocumentRepository | None = None, audit: AuditService | None = None, line_items: LineItemService | None = None):
        self.documents = repository or DocumentRepository()
        self.db = get_supabase()
        self.audit = audit or AuditService(repository=AuditRepository())
        self.line_items = line_items or LineItemService(repository=self.documents)

    async def update_capture(self, *, org_id: UUID, user_id: UUID, document_id: UUID, payload: dict[str, Any]) -> dict[str, Any]:
        # Header, replacement lines, state checks and audit share one database
        # transaction. There is deliberately no legacy direct-write fallback.
        try:
            response = await execute(self.db.rpc("ticket4_update_document_capture", {
                "p_org_id": str(org_id), "p_actor_id": str(user_id),
                "p_document_id": str(document_id),
                "p_payload": jsonable_encoder(payload, custom_encoder={Decimal: str}),
            }))
        except Exception as exc:
            code = getattr(exc, "code", None)
            if code in {"42501", "22023", "22P02", "22003", "23514", "23502", "55000"}:
                status = 403 if code == "42501" else 409 if code == "55000" else 422
                raise AppError(
                    "Not authorized" if status == 403 else
                    "Document capture cannot be changed in its current state" if status == 409 else
                    "Invalid document capture change",
                    code="CAPTURE_CHANGE_DENIED", status_code=status, retryable=False,
                ) from exc
            raise
        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if isinstance(result, dict) and "ticket4_update_document_capture" in result:
            result = result["ticket4_update_document_capture"]
        if not isinstance(result, dict):
            raise DocumentNotFoundError("Document not found.")
        return result

    async def options(self, *, org_id: UUID, document_id: UUID, field: str, query: str = "") -> list[dict[str, Any]]:
        # The document row, its OCR capture and the field's suggestion list are
        # independent reads: all three are dispatched in the same round trip.
        q = (query or "").strip()
        suggestion_query = self._suggestion_query(org_id=org_id, field=field, query=q)

        async def _no_suggestions():
            return None

        doc_response, ocr_response, suggestions_response = await asyncio.gather(
            execute(
                self.db.table("documents").select("vendor_id,vendor_name,document_number,purchase_order_id,capture_overrides").eq("id", str(document_id)).eq("org_id", str(org_id)).limit(1)
            ),
            execute(
                self.db.table("ocr_results").select("key_value_pairs").eq("document_id", str(document_id)).eq("org_id", str(org_id)).order("created_at", desc=True).limit(1)
            ),
            execute(suggestion_query) if suggestion_query is not None else _no_suggestions(),
        )
        doc_rows = doc_response.data or []
        if not doc_rows:
            raise DocumentNotFoundError()
        doc = doc_rows[0]
        values: list[dict[str, Any]] = []
        ocr_rows = ocr_response.data or []
        kv = (ocr_rows[0].get("key_value_pairs") or {}) if ocr_rows else {}
        aliases = {
            "document_number": {"invoice_number", "invoice_no", "invoice_number_extracted", "po_number", "document_number"},
            "vendor_name": {"vendor_name", "supplier", "supplier_name"},
            "total_amount": {"total_amount", "total", "amount_due"},
            "currency": {"currency"},
            "document_date": {"document_date", "invoice_date", "date"},
            "due_date": {"due_date"},
        }
        keys = aliases.get(field, {field})
        for key, value in kv.items():
            if key in keys and value not in (None, "", []):
                values.append({"value": str(value), "label": str(value), "source": "captured"})
        overrides = doc.get("capture_overrides") or {}
        if not isinstance(overrides, dict):
            overrides = {}
        current_value = overrides.get(field) if field.startswith("gl_account") else doc.get(field)
        if current_value not in (None, ""):
            values.append({"value": str(current_value), "label": str(current_value), "source": "current"})
        for row in (suggestions_response.data if suggestions_response is not None else []) or []:
            if field == "vendor_name":
                values.append({"value": row["name"], "label": row["name"], "source": "vendor", "id": row["id"]})
            elif field in {"gl_account_name", "gl_account_id"}:
                values.append({"value": row["account_name"], "label": f"{row.get('account_code') or ''} · {row['account_name']}", "source": "chart_of_accounts", "id": row["id"], "code": row.get("account_code")})
            elif field == "document_number":
                values.append({"value": row["po_number"], "label": row["po_number"], "source": "purchase_order", "id": row["id"]})
        dedup: dict[str, dict[str, Any]] = {}
        for item in values:
            key = str(item.get("value") or "").strip().lower()
            if key and key not in dedup:
                dedup[key] = item
        return list(dedup.values())[:50]

    def _suggestion_query(self, *, org_id: UUID, field: str, query: str):
        """Build the field's suggestion query, or None when it has no lookup."""
        if field == "vendor_name":
            query_builder = self.db.table("vendors").select("id,name").eq("org_id", str(org_id)).limit(25)
            return query_builder.ilike("name", f"%{query}%") if query else query_builder
        if field in {"gl_account_name", "gl_account_id"}:
            query_builder = self.db.table("chart_of_accounts").select("id,account_code,account_name,account_type").eq("org_id", str(org_id)).eq("is_active", True).limit(50)
            return query_builder.or_(f"account_name.ilike.%{query}%,account_code.ilike.%{query}%") if query else query_builder
        if field == "document_number":
            query_builder = self.db.table("purchase_orders").select("id,po_number").eq("org_id", str(org_id)).limit(25)
            return query_builder.ilike("po_number", f"%{query}%") if query else query_builder
        return None
