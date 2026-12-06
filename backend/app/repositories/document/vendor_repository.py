"""
============================================================
Vendor Repository

Responsible ONLY for vendor persistence.

No business logic.
No AI.
No OCR.

============================================================
"""

from __future__ import annotations

from uuid import UUID

from app.mappers.vendor_mapper import VendorMapper
from app.models.domain.vendor import Vendor
from app.repositories.base import BaseRepository
from app.repositories.mixins.external_sync import ExternalSyncMixin
from datetime import UTC, datetime
from app.core.db import execute


class VendorRepository(BaseRepository, ExternalSyncMixin):
    """
    Repository for vendors table.
    """

    table_name = "vendors"

    mapper = VendorMapper

    #: Columns PostgreSQL computes itself. `vendors.normalized_name` is
    #: `GENERATED ALWAYS AS (normalize_vendor_name(name))` in the deployed schema, and the
    #: database refuses an explicit value on insert (428C9) and any SET at all ("can only be
    #: updated to DEFAULT"). The domain model still carries the field because reads include
    #: it, so every write payload has to be filtered rather than the model trimmed.
    database_derived_columns = frozenset({"normalized_name"})

    def _writable(self, payload: dict) -> dict:
        return {
            key: value
            for key, value in payload.items()
            if key not in self.database_derived_columns
        }

    async def create(self, data):
        return await super().create(self._writable(self.mapper.to_insert(data)))

    async def update(self, record_id, data):
        return await super().update(record_id, self._writable(self.mapper.to_update(data)))

    # =========================================================
    # Lookups
    # =========================================================

    async def get_by_name(
        self,
        org_id: UUID,
        name: str,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .ilike("name", name)
            .limit(1)
        )

        return self._one(response)

    async def get_by_email(
        self,
        org_id: UUID,
        email: str,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("email", email)
            .limit(1)
        )

        return self._one(response)

    async def get_by_tax_id(
        self,
        org_id: UUID,
        tax_id: str,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("tax_id", tax_id)
            .limit(1)
        )

        return self._one(response)

    # =========================================================
    # External Integrations
    # =========================================================

    async def get_by_external_id(
        self,
        *,
        org_id: UUID,
        provider: str,
        external_id: str,
    ) -> Vendor | None:
        """
        Retrieve a vendor imported from an external system.
        """

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("provider", provider)
            .eq("external_id", external_id)
            .limit(1)
        )

        return self._one(response)

    async def upsert_external(
        self,
        vendor: Vendor,
    ) -> Vendor:

        existing = await self.get_by_external_id(
            org_id=vendor.org_id,
            provider=vendor.provider.value,
            external_id=vendor.external_id,
        )

        if existing is None:
            response = (await execute(
                self.table().select("*")
                .eq("org_id", str(vendor.org_id))
                .eq("normalized_name", vendor.normalized_name)
                .limit(1)
            ))
            existing = self._one(response)

        if existing:

            response = await execute(
                self.table()
                .update(
                    {
                        "name": vendor.name,
                        "email": vendor.email,
                        "phone": vendor.phone,
                        "website": vendor.website,
                        "tax_id": vendor.tax_id,
                        # `normalized_name` is database-derived (INV-F75); never written.
                        "provider": vendor.provider.value,
                        "external_id": vendor.external_id,
                        "metadata": vendor.metadata,
                        "is_active": vendor.is_active,
                        "updated_at": datetime.now(UTC).isoformat(),
                    }
                )
                .eq("org_id", str(vendor.org_id))
                .eq("id", str(existing.id))
            )

            return self._one(response)

        return await self.create(vendor)

    async def create_vendor(self, vendor: Vendor) -> Vendor:
        return await self.create(vendor)

    @staticmethod
    def _rpc_row(response) -> dict | None:
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if isinstance(data, dict):
            for key in (
                "create_vendor_with_audit",
                "update_vendor_with_audit",
                "set_vendor_preferred_with_audit",
            ):
                if key in data:
                    data = data[key]
                    break
        return data if isinstance(data, dict) else None

    async def create_vendor_with_audit(
        self,
        *,
        org_id: UUID,
        actor_id: UUID,
        payload: dict,
    ) -> Vendor | None:
        """Create the vendor and its audit row in one caller-bound transaction."""
        response = await execute(
            self.db.rpc(
                "create_vendor_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_actor_id": str(actor_id),
                    "p_payload": payload,
                },
            )
        )
        row = self._rpc_row(response)
        return self.mapper.to_domain(row) if row else None

    async def update_vendor_with_audit(
        self,
        *,
        org_id: UUID,
        vendor_id: UUID,
        actor_id: UUID,
        changes: dict,
    ) -> Vendor | None:
        """Update the vendor and persist its audit row in one transaction."""
        response = await execute(
            self.db.rpc(
                "update_vendor_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_vendor_id": str(vendor_id),
                    "p_actor_id": str(actor_id),
                    "p_changes": changes,
                },
            )
        )
        row = self._rpc_row(response)
        return self.mapper.to_domain(row) if row else None

    async def set_preferred_with_audit(
        self,
        *,
        org_id: UUID,
        vendor_id: UUID,
        actor_id: UUID,
        preferred: bool,
    ) -> Vendor | None:
        """Set the preferred flag and persist its audit row in one transaction."""
        response = await execute(
            self.db.rpc(
                "set_vendor_preferred_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_vendor_id": str(vendor_id),
                    "p_actor_id": str(actor_id),
                    "p_preferred": preferred,
                },
            )
        )
        row = self._rpc_row(response)
        return self.mapper.to_domain(row) if row else None

    async def create_from_integration(
        self,
        vendor: Vendor,
    ) -> Vendor:

        return await self.create(vendor)

    async def update_from_integration(
        self,
        vendor_id: UUID,
        vendor: Vendor,
    ) -> Vendor | None:

        return await self.update(
            vendor_id,
            vendor,
        )

    async def mark_synced(
        self,
        *,
        vendor_id: UUID,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .update(
                {
                    "last_synced_at": datetime.now(UTC).isoformat(),
                }
            )
            .eq("id", str(vendor_id))
        )

        return self._one(response)

    # =========================================================
    # Search
    # =========================================================

    async def search(
        self,
        org_id: UUID,
        query: str,
        limit: int = 20,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_active", True)
            .ilike("name", f"%{query}%")
            .order(
                "name",
            )
            .limit(limit)
        )

        return self._many(response)

    # =========================================================
    # Preferred
    # =========================================================

    async def list_preferred(
        self,
        org_id: UUID,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_active", True)
            .eq("is_preferred", True)
            .order(
                "name",
            )
        )

        return self._many(response)

    async def mutate_with_audit(
        self,
        *,
        org_id: UUID,
        vendor_id: UUID,
        actor_id: UUID,
        action: str,
        reason: str | None = None,
    ) -> Vendor | None:
        """Deactivate/block/unblock and persist the audit row in one transaction."""
        response = await execute(
            self.db.rpc(
                "mutate_vendor_with_audit",
                {
                    "p_org_id": str(org_id),
                    "p_vendor_id": str(vendor_id),
                    "p_actor_id": str(actor_id),
                    "p_action": action,
                    "p_reason": reason,
                },
            )
        )
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if isinstance(data, dict) and "mutate_vendor_with_audit" in data:
            data = data["mutate_vendor_with_audit"]
        if not isinstance(data, dict):
            return None
        return self.mapper.to_domain(data)

    async def set_preferred(
        self,
        vendor_id: UUID,
        preferred: bool,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .update(
                {
                    "is_preferred": preferred,
                }
            )
            .eq("id", str(vendor_id))
        )

        return self._one(response)

    # =========================================================
    # Blocked
    # =========================================================

    async def list_blocked(
        self,
        org_id: UUID,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_active", True)
            .eq("is_blocked", True)
            .order(
                "name",
            )
        )

        return self._many(response)

    async def block(
        self,
        vendor_id: UUID,
        reason: str,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .update(
                {
                    "is_blocked": True,
                    "blocked_reason": reason,
                }
            )
            .eq("id", str(vendor_id))
        )

        return self._one(response)

    async def unblock(
        self,
        vendor_id: UUID,
    ) -> Vendor | None:

        response = await execute(
            self.table()
            .update(
                {
                    "is_blocked": False,
                    "blocked_reason": None,
                }
            )
            .eq("id", str(vendor_id))
        )

        return self._one(response)

    # =========================================================
    # Statistics
    # =========================================================

    async def get_statistics(
        self,
        vendor_id: UUID,
    ) -> Vendor | None:

        response = await execute(
            self.table().select("""
                invoice_count,
                receipt_count,
                total_document_count,
                total_spend,
                average_spend,
                risk_score,
                risk_level
                """).eq("id", str(vendor_id)).single()
        )

        return self._one(response)

    async def get_financial_summary(
        self,
        vendor_id: UUID,
    ) -> Vendor | None:

        response = await execute(self.table().select("*").eq("id", str(vendor_id)).single())

        return self._one(response)

    # =========================================================
    # Analytics
    # =========================================================

    from datetime import UTC, datetime, timedelta

    async def vendor_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
        )

        return response.count or 0

    async def preferred_vendor_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq("is_preferred", True)
        )

        return response.count or 0

    async def blocked_vendor_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq("is_blocked", True)
        )

        return response.count or 0

    async def new_vendors_this_month(
        self,
        org_id: UUID,
    ) -> int:

        start = (
            datetime.now(UTC)
            .replace(
                day=1,
                hour=0,
                minute=0,
                second=0,
                microsecond=0,
            )
            .isoformat()
        )

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .gte("created_at", start)
        )

        return response.count or 0

    async def top_vendors_by_spend(
        self,
        org_id: UUID,
        limit: int = 10,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order(
                "total_spend",
                desc=True,
            )
            .limit(limit)
        )

        return self._many(response)

    async def top_vendors_by_documents(
        self,
        org_id: UUID,
        limit: int = 10,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order(
                "total_document_count",
                desc=True,
            )
            .limit(limit)
        )

        return self._many(response)

    async def highest_risk_vendors(
        self,
        org_id: UUID,
        limit: int = 10,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order(
                "risk_score",
                desc=True,
            )
            .limit(limit)
        )

        return self._many(response)

    async def vendor_spend_by_month(
        self,
        org_id: UUID,
    ) -> list[Vendor]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .order(
                "total_spend",
                desc=True,
            )
        )

        return self._many(response)


    async def list_for_org(self, org_id: UUID, *, limit: int = 100) -> list[Vendor]:
        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_active", True)
            .order("updated_at", desc=False)
            .limit(limit)
        )
        return self._many(response)

    async def list_all(self, *, limit: int = 100) -> list[Vendor]:
        response = await execute(
            self.table()
            .select("*")
            .order("updated_at", desc=False)
            .limit(limit)
        )
        return self._many(response)
