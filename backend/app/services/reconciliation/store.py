"""Bounded, read-only, caller-scoped reads of existing reconciliation source tables.

This module never updates, inserts or deletes a row. It only wraps existing
Supabase/PostgREST read queries and keeps pagination explicit so a truncated
read can be reported instead of silently treated as complete.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

from app.core.db import execute
from app.core.supabase import get_supabase

PAGE_SIZE = 500
MAX_PAGES = 20  # hard bound: 10 000 rows per collection per request


class ReadResult(tuple):
    """Tuple of (rows, truncated) with a truthful partial flag."""

    def __new__(cls, rows: list[dict], truncated: bool):
        return super().__new__(cls, (rows, truncated))


async def _execute(query):
    return await execute(query)


class ReconciliationStore:
    def __init__(self, db=None):
        self.db = db or get_supabase()

    async def _paged(self, build: Callable[[], Any]) -> tuple[list[dict], bool]:
        rows: list[dict] = []
        for page in range(MAX_PAGES):
            start = page * PAGE_SIZE
            response = await _execute(
                build().range(start, start + PAGE_SIZE - 1)
            )
            batch = list(response.data or [])
            rows.extend(batch)
            if len(batch) < PAGE_SIZE:
                return rows, False
        return rows, True

    async def _one(self, build: Callable[[], Any]) -> dict | None:
        response = await _execute(build().limit(1))
        rows = response.data or []
        if isinstance(rows, dict):
            return rows
        return rows[0] if rows else None

    # -------------------------------------------------------------- identity
    async def get_vendor(self, org_id: UUID, vendor_id: UUID) -> dict | None:
        return await self._one(
            lambda: self.db.table("vendors")
            .select("id,name")
            .eq("org_id", str(org_id))
            .eq("id", str(vendor_id))
        )

    async def list_vendors(self, org_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("vendors")
            .select("id,name")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def get_purchase_order(self, org_id: UUID, po_id: UUID) -> dict | None:
        return await self._one(
            lambda: self.db.table("purchase_orders")
            .select("*")
            .eq("org_id", str(org_id))
            .eq("id", str(po_id))
        )

    async def get_by_id(self, table: str, org_id: UUID, row_id: UUID) -> dict | None:
        return await self._one(
            lambda: self.db.table(table)
            .select("*")
            .eq("org_id", str(org_id))
            .eq("id", str(row_id))
        )

    # ----------------------------------------------------------- source reads
    async def list_documents(self, org_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("documents")
            .select("*")
            .eq("org_id", str(org_id))
            .eq("document_type", "invoice")
            .order("id", desc=False)
        )

    async def list_purchase_orders(self, org_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("purchase_orders")
            .select("*")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def list_purchase_order_lines(
        self, org_id: UUID, po_ids: list[str],
    ) -> tuple[list[dict], bool]:
        if not po_ids:
            return [], False
        return await self._paged(
            lambda: self.db.table("purchase_order_lines")
            .select("*")
            .eq("org_id", str(org_id))
            .in_("purchase_order_id", po_ids)
            .order("id", desc=False)
        )

    async def list_goods_receipts(self, org_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("goods_receipts")
            .select("*")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def list_goods_receipt_lines(
        self, receipt_ids: list[str],
    ) -> tuple[list[dict], bool]:
        if not receipt_ids:
            return [], False
        # Parent receipts were already read in the caller's organization scope.
        return await self._paged(
            lambda: self.db.table("goods_receipt_lines")
            .select("*")
            .in_("goods_receipt_id", receipt_ids)
            .order("id", desc=False)
        )

    async def list_payments(self, org_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("payments")
            .select("*")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def list_payment_allocations(self, org_id: UUID) -> tuple[list[dict], bool]:
        # Existing runtime table (present in the hosted catalog and
        # PaymentAllocationRepository) with no migration DDL in this repository.
        # Tenant-scoped read only; absent rows mean no allocation evidence, not
        # that a payment is unapplied beyond what the payments row records.
        return await self._paged(
            lambda: self.db.table("payment_allocations")
            .select("*")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def list_vendor_credits(self, org_id: UUID) -> tuple[list[dict], bool]:
        # Direct side-effect-free read; deliberately not VendorCreditService.list_for_vendor,
        # which expires credits while reading.
        return await self._paged(
            lambda: self.db.table("vendor_credits")
            .select("*")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def list_vendor_credit_applications(
        self, org_id: UUID,
    ) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("vendor_credit_applications")
            .select("*")
            .eq("org_id", str(org_id))
            .order("id", desc=False)
        )

    async def list_vendor_credit_applications_for_credit(
        self, org_id: UUID, credit_id: UUID,
    ) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("vendor_credit_applications")
            .select("*")
            .eq("org_id", str(org_id))
            .eq("vendor_credit_id", str(credit_id))
            .order("id", desc=False)
        )

    async def list_vendor_credit_events(self, org_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("vendor_credit_events")
            .select("*")
            .eq("org_id", str(org_id))
            .order("created_at", desc=False)
            .order("id", desc=False)
        )

    async def list_audit_logs_for_resources(
        self, org_id: UUID, resource_ids: list[str],
    ) -> tuple[list[dict], bool]:
        if not resource_ids:
            return [], False
        return await self._paged(
            lambda: self.db.table("audit_logs")
            .select("*")
            .eq("org_id", str(org_id))
            .in_("resource_id", resource_ids)
            .order("created_at", desc=False)
            .order("id", desc=False)
        )
