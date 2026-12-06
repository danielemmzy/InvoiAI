"""
============================================================
Accounting Provider Abstraction

AP business logic (BillSyncWorker, PaymentInstructionService,
etc.) should depend on this interface, never on
app.integrations.quickbooks.* directly — that keeps the AP
pipeline provider-independent, per the spec's ERP abstraction
requirement.

QuickBooksAccountingProvider (quickbooks_provider.py) is a real
implementation that delegates to the existing, already-tested
QuickBooks integration code (BillSyncService, the QuickBooks*Sync
classes) — it does not reimplement any of that logic, only wraps
it behind this shared shape.

XeroAccountingProvider (xero_provider.py) is the second real
implementation (Ticket 26). get_provider() raises
NotImplementedError with a clear message for any unconfigured or
unsupported provider (Sage remains deferred) rather than silently
no-op'ing or pretending to sync.
============================================================
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any
from uuid import UUID


from app.core.db import execute

class AccountingProviderError(Exception):
    pass


class NoActiveAccountingProviderError(AccountingProviderError):
    pass


class AmbiguousAccountingProviderError(AccountingProviderError):
    pass


class AccountingProvider(ABC):

    name: str = "abstract"

    @abstractmethod
    async def create_bill(self, *, org_id: UUID, document_id: UUID) -> str:
        """Pushes a coded, approved document to the ERP as a new bill. Returns the ERP's bill id."""
        raise NotImplementedError

    @abstractmethod
    async def update_bill(self, *, org_id: UUID, document_id: UUID) -> str:
        """Re-pushes an already-synced document (e.g. after a correction). Returns the ERP's bill id."""
        raise NotImplementedError

    async def build_bill(self, *, org_id: UUID, document_id: UUID) -> dict[str, Any]:
        """Render the bill payload and reconcile it with the approved invoice.

        Must not perform any external mutation. Implementations that cannot
        validate their payload must raise ``ErpSyncPayloadError`` rather than
        submit an unreconciled financial document.
        """

        raise NotImplementedError

    async def submit_bill(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        built: dict[str, Any],
        idempotency_key: str,
        external_bill_id: str | None = None,
    ) -> str:
        """Perform exactly one external create/update and return the bill id.

        Must not write invoice state. A key that makes a repeat safe belongs in
        the provider request (for example QuickBooks ``requestid``).
        """

        raise NotImplementedError

    async def find_bills(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        built: dict[str, Any],
    ) -> list[str]:
        """Pre-flight reconciliation lookup for an existing external bill."""

        raise NotImplementedError

    @abstractmethod
    async def get_bill(self, *, org_id: UUID, external_bill_id: str) -> dict[str, Any]:
        """Fetches a bill's current state directly from the ERP (not from InvoiAI's cached copy)."""
        raise NotImplementedError

    @abstractmethod
    async def sync_chart_of_accounts(self, *, org_id: UUID) -> dict[str, int]:
        raise NotImplementedError

    @abstractmethod
    async def sync_vendor(self, *, org_id: UUID) -> dict[str, int]:
        raise NotImplementedError

    @abstractmethod
    async def sync_purchase_orders(self, *, org_id: UUID) -> dict[str, int]:
        raise NotImplementedError

    @abstractmethod
    async def sync_payment(self, *, org_id: UUID) -> dict[str, int]:
        raise NotImplementedError


async def get_accounting_provider(org_id: UUID, db=None) -> AccountingProvider:
    """
    Resolves the org's configured, active accounting provider.
    The single active connection is the dispatch key. Unsupported provider
    imports remain unavailable until their provider tickets are proven.
    """
    from app.core.enum.database import IntegrationProvider
    from app.core.supabase import get_supabase
    from app.services.ap.provider.quickbooks_provider import QuickBooksAccountingProvider
    from app.services.ap.provider.xero_provider import XeroAccountingProvider

    database = db or get_supabase()

    connections = (
        (await execute(database.table("integration_connections").select("id,provider")
        .eq("org_id", str(org_id)).eq("is_active", True))).data
        or []
    )
    if not connections:
        raise NoActiveAccountingProviderError(f"No active accounting provider is connected for org {org_id}.")
    if len(connections) != 1:
        raise AmbiguousAccountingProviderError(
            f"Expected one active accounting connection for org {org_id}; found {len(connections)}."
        )

    connection = connections[0]
    provider = connection.get("provider")
    if provider == IntegrationProvider.QUICKBOOKS.value:
        return QuickBooksAccountingProvider(
            org_id=org_id, db=database, connection_id=connection["id"]
        )
    if provider == IntegrationProvider.XERO.value:
        return XeroAccountingProvider(
            org_id=org_id, db=database, connection_id=connection["id"]
        )
    # Sage and any future provider stay explicitly unavailable rather than
    # silently falling back to a provider the organization did not connect.
    raise NotImplementedError(
        f"Approved-bill write-back for {provider} is not implemented in this ticket."
    )
