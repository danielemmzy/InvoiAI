"""Goods receipt persistence with an audited caller boundary.

Production clients expose ``rpc`` and use the transactional PostgreSQL functions
from ``20261202_ticket4_zz_goods_receipt_audit.sql``. Dependency-injected test
doubles without ``rpc`` keep a compatibility path so existing wiring tests do
not need a live database; caller-mode direct writes are denied by the request
database guard and will fail closed rather than silently using service
privilege.
"""

from __future__ import annotations

from uuid import UUID

from app.core.db import execute
from app.core.supabase import get_supabase


class GoodsReceiptService:
    def __init__(self, db=None):
        self.db = db or get_supabase()

    @staticmethod
    def _rpc_data(response):
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if isinstance(data, dict):
            for key in (
                "record_goods_receipt_with_audit",
                "void_goods_receipt_with_audit",
            ):
                if key in data:
                    data = data[key]
                    break
        return data

    async def record(
        self,
        *,
        org_id: UUID,
        purchase_order_id: UUID,
        actor_id: UUID,
        receipt: dict,
        lines: list[dict],
    ) -> dict:
        rpc = getattr(self.db, "rpc", None)
        if callable(rpc):
            response = await execute(
                rpc(
                    "record_goods_receipt_with_audit",
                    {
                        "p_org_id": str(org_id),
                        "p_purchase_order_id": str(purchase_order_id),
                        "p_actor_id": str(actor_id),
                        "p_receipt": receipt,
                        "p_lines": lines,
                    },
                )
            )
            data = self._rpc_data(response)
            if not isinstance(data, dict):
                raise RuntimeError("Failed to record goods receipt.")
            return data

        # Compatibility path for dependency-injected test doubles only.
        payload = {
            **receipt,
            "org_id": str(org_id),
            "purchase_order_id": str(purchase_order_id),
            "received_by": str(actor_id),
        }
        inserted = (
            await execute(self.db.table("goods_receipts").insert(payload))
        ).data[0]
        if lines:
            await execute(
                self.db.table("goods_receipt_lines").insert(
                    [
                        {**line, "goods_receipt_id": inserted["id"]}
                        for line in lines
                    ]
                )
            )
        return (
            await execute(
                self.db.table("goods_receipts")
                .select("*, goods_receipt_lines(*)")
                .eq("id", inserted["id"])
                .single()
            )
        ).data

    async def void(
        self,
        *,
        org_id: UUID,
        receipt_id: UUID,
        actor_id: UUID,
        reason: str,
    ) -> dict | None:
        rpc = getattr(self.db, "rpc", None)
        if callable(rpc):
            response = await execute(
                rpc(
                    "void_goods_receipt_with_audit",
                    {
                        "p_org_id": str(org_id),
                        "p_receipt_id": str(receipt_id),
                        "p_actor_id": str(actor_id),
                        "p_reason": reason,
                    },
                )
            )
            data = self._rpc_data(response)
            return data if isinstance(data, dict) else None

        # Compatibility path for dependency-injected test doubles only.
        response = await execute(
            self.db.table("goods_receipts")
            .update(
                {
                    "status": "voided",
                    "void_reason": reason,
                    "voided_by": str(actor_id),
                }
            )
            .eq("id", str(receipt_id))
            .eq("org_id", str(org_id))
        )
        rows = response.data or []
        return rows[0] if rows else None
