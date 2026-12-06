"""
============================================================
Vendor Service

Business logic for vendor management.

Responsibilities
----------------
- Vendor CRUD
- Vendor search
- Preferred vendors
- Vendor blocking
- Vendor statistics
- Duplicate prevention

Never talks to Supabase directly.
Never writes SQL.
Repositories handle persistence.
============================================================
"""

from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException

from app.models.domain.vendor import Vendor
from app.repositories.document.vendor_repository import VendorRepository
from app.schemas.vendor import VendorUpdate


class VendorService:
    """
    Business logic for vendors.
    """

    def __init__(
        self,
        repository: VendorRepository,
    ):
        self.repository = repository

    @staticmethod
    async def _audited_mutation(operation, **kwargs):
        try:
            return await operation(**kwargs)
        except Exception as exc:
            code = getattr(exc, "code", None)
            if code == "42501":
                raise HTTPException(status_code=403, detail="Not authorized") from exc
            if code in {"22023", "22P02", "23514", "23502"}:
                raise HTTPException(status_code=422, detail="Invalid vendor change") from exc
            if code in {"23505", "23503"}:
                raise HTTPException(status_code=409, detail="Vendor change conflicts with current state") from exc
            # Never retry audit/RPC failures through an unaudited table write.
            raise

    # =========================================================
    # Create
    # =========================================================

    async def create_vendor(
        self,
        vendor: Vendor,
        *,
        actor_id: UUID | None = None,
    ) -> Vendor:
        """
        Create a vendor after validating duplicates.
        """

        existing = await self.repository.get_by_name(
            vendor.org_id,
            vendor.name,
        )

        if existing:
            raise ValueError("Vendor already exists.")

        if vendor.email:
            existing = await self.repository.get_by_email(
                vendor.org_id,
                vendor.email,
            )

            if existing:
                raise ValueError("Vendor email already exists.")

        if vendor.tax_id:
            existing = await self.repository.get_by_tax_id(
                vendor.org_id,
                vendor.tax_id,
            )

            if existing:
                raise ValueError("Vendor tax ID already exists.")

        audited = getattr(self.repository, "create_vendor_with_audit", None)
        if actor_id is not None and callable(audited):
            created = await self._audited_mutation(
                audited,
                org_id=vendor.org_id,
                actor_id=actor_id,
                payload=vendor.model_dump(mode="json"),
            )
            if created is None:
                raise RuntimeError("Failed to create vendor.")
            return created

        # Dependency-injected test doubles / older adapters.
        return await self.repository.create_vendor(
            vendor,
        )

    # =========================================================
    # Retrieve
    # =========================================================

    async def get_vendor(
        self,
        vendor_id: UUID,
    ) -> Vendor | None:

        return await self.repository.get(
            vendor_id,
        )

    async def list_for_org(
        self,
        org_id: UUID,
        limit: int = 50,
    ) -> list[Vendor]:
        """List vendors for an organization through the repository boundary."""
        return await self.repository.list_for_org(
            org_id,
            limit=limit,
        )

    async def search_vendors(
        self,
        org_id: UUID,
        query: str,
        limit: int = 20,
    ) -> list[Vendor]:

        return await self.repository.search(
            org_id,
            query,
            limit,
        )

    # =========================================================
    # Update
    # =========================================================

    async def update_vendor(
        self,
        vendor_id: UUID,
        update: VendorUpdate,
        *,
        actor_id: UUID | None = None,
    ) -> Vendor:

        vendor = await self.repository.get(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        data = update.model_dump(
            exclude_unset=True,
        )

        if data.get("name") is not None:
            data["name"] = data["name"].strip()
            if not data["name"]:
                raise ValueError("Vendor name is required.")
            # The database derives `normalized_name` from `name`
            # (`GENERATED ALWAYS AS normalize_vendor_name(name)`), so it is never part of a
            # write payload; sending it is refused with 428C9 (INV-F75).
            data.pop("normalized_name", None)

        audited = getattr(self.repository, "update_vendor_with_audit", None)
        if actor_id is not None and callable(audited):
            updated = await self._audited_mutation(
                audited,
                org_id=vendor.org_id,
                vendor_id=vendor_id,
                actor_id=actor_id,
                changes=update.model_dump(mode="json", exclude_unset=True),
            )
            if updated is None:
                raise ValueError("Vendor not found.")
            return updated

        # Dependency-injected test doubles / older adapters.
        return await self.repository.update(
            vendor_id,
            data,
        )

    # =========================================================
    # Delete
    # =========================================================

    async def delete_vendor(
        self,
        vendor_id: UUID,
        actor_id: UUID | None = None,
    ) -> bool:

        vendor = await self.repository.get(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        mutate_with_audit = getattr(self.repository, "mutate_with_audit", None)
        if actor_id is not None and callable(mutate_with_audit):
            result = await mutate_with_audit(
                org_id=vendor.org_id,
                vendor_id=vendor_id,
                actor_id=actor_id,
                action="deactivate",
            )
            return result is not None

        result = await self.repository.update(vendor_id, {"is_active": False})
        return result is not None

    # =========================================================
    # Preferred Vendors
    # =========================================================

    async def list_preferred(
        self,
        org_id: UUID,
    ) -> list[Vendor]:

        return await self.repository.list_preferred(
            org_id,
        )

    async def mark_preferred(
        self,
        vendor_id: UUID,
        *,
        actor_id: UUID | None = None,
    ) -> Vendor:

        vendor = await self.repository.get(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        audited = getattr(self.repository, "set_preferred_with_audit", None)
        if actor_id is not None and callable(audited):
            result = await self._audited_mutation(
                audited,
                org_id=vendor.org_id,
                vendor_id=vendor_id,
                actor_id=actor_id,
                preferred=True,
            )
            if result is None:
                raise ValueError("Vendor not found.")
            return result

        # Dependency-injected test doubles / older adapters.
        return await self.repository.set_preferred(
            vendor_id,
            True,
        )

    async def remove_preferred(
        self,
        vendor_id: UUID,
        *,
        actor_id: UUID | None = None,
    ) -> Vendor:

        vendor = await self.repository.get(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        audited = getattr(self.repository, "set_preferred_with_audit", None)
        if actor_id is not None and callable(audited):
            result = await self._audited_mutation(
                audited,
                org_id=vendor.org_id,
                vendor_id=vendor_id,
                actor_id=actor_id,
                preferred=False,
            )
            if result is None:
                raise ValueError("Vendor not found.")
            return result

        # Dependency-injected test doubles / older adapters.
        return await self.repository.set_preferred(
            vendor_id,
            False,
        )

    # =========================================================
    # Blocking
    # =========================================================

    async def list_blocked(
        self,
        org_id: UUID,
    ) -> list[Vendor]:

        return await self.repository.list_blocked(
            org_id,
        )

    async def block_vendor(
        self,
        vendor_id: UUID,
        reason: str,
        actor_id: UUID | None = None,
    ) -> Vendor:

        vendor = await self.repository.get(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        if vendor.is_blocked:
            raise ValueError("Vendor is already blocked.")

        mutate_with_audit = getattr(self.repository, "mutate_with_audit", None)
        if actor_id is not None and callable(mutate_with_audit):
            result = await mutate_with_audit(
                org_id=vendor.org_id,
                vendor_id=vendor_id,
                actor_id=actor_id,
                action="block",
                reason=reason,
            )
            if result is None:
                raise ValueError("Vendor not found.")
            return result

        return await self.repository.block(
            vendor_id,
            reason,
        )

    async def unblock_vendor(
        self,
        vendor_id: UUID,
        actor_id: UUID | None = None,
    ) -> Vendor:

        vendor = await self.repository.get(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        if not vendor.is_blocked:
            raise ValueError("Vendor is not blocked.")

        mutate_with_audit = getattr(self.repository, "mutate_with_audit", None)
        if actor_id is not None and callable(mutate_with_audit):
            result = await mutate_with_audit(
                org_id=vendor.org_id,
                vendor_id=vendor_id,
                actor_id=actor_id,
                action="unblock",
            )
            if result is None:
                raise ValueError("Vendor not found.")
            return result

        return await self.repository.unblock(
            vendor_id,
        )

    # =========================================================
    # Statistics
    # =========================================================

    async def vendor_statistics(
        self,
        vendor_id: UUID,
    ) -> Vendor:

        vendor = await self.repository.get_statistics(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        return vendor

    async def financial_summary(
        self,
        vendor_id: UUID,
    ) -> Vendor:

        vendor = await self.repository.get_financial_summary(
            vendor_id,
        )

        if vendor is None:
            raise ValueError("Vendor not found.")

        return vendor
