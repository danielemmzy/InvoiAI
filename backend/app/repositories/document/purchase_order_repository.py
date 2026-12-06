from __future__ import annotations

from datetime import UTC, datetime, date
from uuid import UUID

from app.core.enum.database import IntegrationProvider
from app.mappers.purchase_order_mapper import PurchaseOrderMapper
from app.models.domain.purchase_order import PurchaseOrder
from app.repositories.base import BaseRepository
from app.core.db import execute


class PurchaseOrderRepository(BaseRepository):
    """
    Repository for purchase_orders.

    Owns persistence for Purchase Orders only.

    No business logic.
    """

    table_name = "purchase_orders"

    mapper = PurchaseOrderMapper

    # =====================================================
    # CRUD
    # =====================================================

    async def create_purchase_order(
        self,
        purchase_order: PurchaseOrder | dict,
    ) -> PurchaseOrder | None:

        return await self.create(purchase_order)

    @staticmethod
    def _rpc_row(response) -> dict | None:
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if isinstance(data, dict):
            for key in (
                "create_purchase_order_with_audit",
                "update_purchase_order_with_audit",
            ):
                if key in data:
                    data = data[key]
                    break
        return data if isinstance(data, dict) else None

    async def create_purchase_order_with_audit(
        self,
        *,
        org_id: UUID,
        actor_id: UUID,
        payload: dict,
    ) -> PurchaseOrder | None:
        """Create the PO and its audit row in one caller-bound transaction."""
        response = await execute(
            self.db.rpc(
                "create_purchase_order_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(actor_id),
                    "p_payload": payload,
                },
            )
        )
        row = self._rpc_row(response)
        return self.mapper.to_domain(row) if row else None

    async def update_purchase_order_with_audit(
        self,
        *,
        org_id: UUID,
        purchase_order_id: UUID,
        actor_id: UUID,
        changes: dict,
    ) -> PurchaseOrder | None:
        """Update the PO and persist its audit row in one transaction."""
        response = await execute(
            self.db.rpc(
                "update_purchase_order_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_purchase_order_id": str(purchase_order_id),
                    "p_actor_id": str(actor_id),
                    "p_changes": changes,
                },
            )
        )
        row = self._rpc_row(response)
        return self.mapper.to_domain(row) if row else None

    async def get_purchase_order(
        self,
        purchase_order_id: UUID,
    ) -> PurchaseOrder | None:

        return await self.get(purchase_order_id)

    async def update_purchase_order(
        self,
        purchase_order_id: UUID,
        values,
    ) -> PurchaseOrder | None:

        if isinstance(values, dict):
            values["updated_at"] = datetime.now(UTC)

        return await self.update(
            purchase_order_id,
            values,
        )

    async def delete_purchase_order(
        self,
        purchase_order_id: UUID,
    ) -> bool:

        return await self.delete(purchase_order_id)

    # =====================================================
    # Internal Lookup
    # =====================================================

    async def get_by_number(
        self,
        *,
        org_id: UUID,
        po_number: str,
    ) -> PurchaseOrder | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("po_number", po_number)
            .limit(1)
        )

        return self._one(response)

    # =====================================================
    # External Lookup
    # =====================================================

    async def get_by_external_id(
        self,
        *,
        org_id: UUID,
        provider: IntegrationProvider,
        external_id: str,
    ) -> PurchaseOrder | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("provider", provider.value)
            .eq("external_id", external_id)
            .limit(1)
        )

        return self._one(response)

    # =====================================================
    # Lists
    # =====================================================

    async def list_open(
        self,
        *,
        org_id: UUID,
    ) -> list[PurchaseOrder]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_open", True)
            .order(
                "issued_date",
                desc=True,
            )
        )

        return self._many(response)

    async def list_purchase_orders(
        self,
        org_id: UUID,
        *,
        vendor_id: UUID | None = None,
        is_open: bool | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        limit: int = 25,
        offset: int = 0,
    ):
        query = (
            self.table()
            .select("*, vendors(name)", count="exact")
            .eq("org_id", str(org_id))
        )

        if vendor_id is not None:
            query = query.eq("vendor_id", str(vendor_id))
        if is_open is not None:
            query = query.eq("is_open", is_open)
        if search:
            query = query.ilike("po_number", f"%{search}%")
        if date_from is not None:
            query = query.gte("issued_date", date_from.isoformat())
        if date_to is not None:
            query = query.lte("issued_date", date_to.isoformat())

        response = await execute(
            query.order("issued_date", desc=True)
            .range(offset, offset + limit - 1)
        )

        return response.data or [], response.count or 0

    async def list_vendor_purchase_orders(
        self,
        *,
        org_id: UUID,
        vendor_id: UUID,
    ) -> list[PurchaseOrder]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("vendor_id", str(vendor_id))
            .order(
                "issued_date",
                desc=True,
            )
        )

        return self._many(response)

    # =====================================================
    # Matching
    # =====================================================

    async def match_document(
        self,
        *,
        org_id: UUID,
        po_number: str,
    ) -> PurchaseOrder | None:

        return await self.get_by_number(
            org_id=org_id,
            po_number=po_number,
        )

    # =====================================================
    # External Upsert
    # =====================================================

    async def upsert_external(
        self,
        purchase_order: PurchaseOrder,
    ) -> PurchaseOrder | None:
        """
        Create or update a Purchase Order coming from an
        external provider (QuickBooks, Xero, Sage, etc.).

        Matching priority:

        1. provider + external_id
        2. org_id + po_number
        """

        #
        # Match using provider + external_id
        #

        existing = None

        if purchase_order.external_id and purchase_order.provider:

            existing = await self.get_by_external_id(
                org_id=purchase_order.org_id,
                provider=purchase_order.provider,
                external_id=purchase_order.external_id,
            )

        #
        # Fallback to PO number
        #

        if existing is None and purchase_order.external_id is None:

            existing = await self.get_by_number(
                org_id=purchase_order.org_id,
                po_number=purchase_order.po_number,
            )

        #
        # Update existing
        #

        if existing:

            values = self.mapper.to_update(
                purchase_order,
            )

            values.pop("id", None)
            values.pop("created_at", None)

            values["updated_at"] = datetime.now(UTC)

            return await self.update_purchase_order(
                existing.id,
                values,
            )

        #
        # Create new
        #

        return await self.create_purchase_order(
            purchase_order,
        )
