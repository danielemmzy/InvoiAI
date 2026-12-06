from __future__ import annotations

from typing import Any

import httpx

from app.integrations.base.client import BaseAPIClient
from app.core.enum.database import IntegrationProvider
from app.repositories.integration.integration_repository import IntegrationConnectionRepository
from app.core.config import settings
from app.services.token_service import TokenService
from uuid import uuid4


class QuickBooksConfigurationError(RuntimeError):
    """The QuickBooks environment or credentials are not usable."""


def _quote(value: str) -> str:
    """Escape a value for a QuickBooks query string."""

    return value.replace("\\", "\\\\").replace("'", "\\'")


class QuickBooksClient(BaseAPIClient):
    """
    QuickBooks API client.

    Responsibilities
    ----------------
    • Execute authenticated requests
    • Provide QuickBooks endpoints
    • No business logic
    """

    def __init__(
        self,
        *,
        org_id,
        realm_id: str,
        transport: httpx.AsyncBaseTransport | None = None,
        sleep: Any | None = None,
    ):

        super().__init__(transport=transport, sleep=sleep)

        self.org_id = org_id
        self.realm_id = realm_id

        self.tokens = TokenService(
            repository=IntegrationConnectionRepository(),
        )

    #: Documented Intuit hosts. The environment is never inferred from a realm.
    PRODUCTION_HOST = "https://quickbooks.api.intuit.com"
    SANDBOX_HOST = "https://sandbox-quickbooks.api.intuit.com"

    @property
    def environment(self) -> str:
        """Resolve the configured environment, failing closed on a bad value."""

        value = (settings.quickbooks_environment or "").strip().lower()
        if value not in {"sandbox", "production"}:
            raise QuickBooksConfigurationError(
                "QUICKBOOKS_ENVIRONMENT must be 'sandbox' or 'production'."
            )
        return value

    @property
    def base_url(self) -> str:

        host = self.SANDBOX_HOST if self.environment == "sandbox" else self.PRODUCTION_HOST
        return f"{host}/v3/company/{self.realm_id}"

    async def access_token(self) -> str:
        # Pass the OAuth client so an expired access token is refreshed before
        # the request instead of coming back as an unretryable 401.
        from app.integrations.quickbooks.oauth import QuickBooksOAuth

        return await self.tokens.get_access_token(
            org_id=self.org_id,
            provider=IntegrationProvider.QUICKBOOKS,
            oauth=QuickBooksOAuth(),
        )

    async def refresh_credentials(self) -> bool:
        """Force one refresh after a 401 (early revocation / unrecorded expiry)."""

        from app.integrations.quickbooks.oauth import QuickBooksOAuth

        return await self._force_refresh(QuickBooksOAuth(), IntegrationProvider.QUICKBOOKS)

    # ====================================================
    # Chart of Accounts
    # ====================================================

    async def accounts(self, *, start_position: int = 1, max_results: int = 1000):
        """Fetch one page of the QuickBooks Chart of Accounts.

        QuickBooks Query API is paginated. Keeping pagination in the provider
        client prevents provider-specific transport concerns from leaking into
        the accounting domain layer.
        """
        return await self.get(
            "/query",
            params={
                "query": (
                    "SELECT * FROM Account "
                    f"STARTPOSITION {start_position} MAXRESULTS {max_results}"
                ),
            },
        )

    # ====================================================
    # Vendors
    # ====================================================

    async def vendors(self):

        return await self.get(
            "/query",
            params={
                "query": "SELECT * FROM Vendor",
            },
        )

    # ====================================================
    # Customers
    # ====================================================

    async def customers(self):

        return await self.get(
            "/query",
            params={
                "query": "SELECT * FROM Customer",
            },
        )

    # ====================================================
    # Invoices
    # ====================================================

    async def invoices(self):

        return await self.get(
            "/query",
            params={
                "query": "SELECT * FROM Invoice",
            },
        )

    # ====================================================
    # Bills
    # ====================================================

    async def bills(self):

        return await self.get(
            "/query",
            params={
                "query": "SELECT * FROM Bill",
            },
        )

    # ====================================================
    # Purchase Orders
    # ====================================================

    async def purchase_orders(self):

        return await self.get(
            "/query",
            params={
                "query": "SELECT * FROM PurchaseOrder",
            },
        )

    # ====================================================
    # Payments
    # ====================================================

    async def payments(self):

        return await self.get(
            "/query",
            params={
                "query": "SELECT * FROM Payment",
            },
        )
    async def create_bill(self, payload: dict, *, request_id: str | None = None) -> dict:
        """Create one bill.

        ``requestid`` is the documented QuickBooks mutation idempotency query
        parameter: Intuit deduplicates per company file and replays the original
        response. It is bounded in time and per realm, so it supplements — never
        replaces — the durable local ``erp_sync_key``.
        """

        request_id = request_id or str(uuid4())
        return await self.post(
            f"/bill?requestid={request_id}", json=payload, idempotent=True
        )

    async def update_bill(
        self, bill_id: str, payload: dict, *, request_id: str | None = None
    ) -> dict:
        # QuickBooks requires SyncToken for updates. Fetch the current bill first.
        current = await self.get(f"/bill/{bill_id}")
        bill = current.get("Bill") or {}
        payload = {**payload, "Id": bill_id, "SyncToken": bill.get("SyncToken", "0")}
        request_id = request_id or str(uuid4())
        return await self.post(
            f"/bill?operation=update&requestid={request_id}", json=payload, idempotent=True
        )

    async def find_bills_by_number(
        self, *, document_number: str | None, vendor_external_id: str | None
    ) -> list[str]:
        """Pre-flight reconciliation lookup.

        Returns every candidate bill id. The caller decides: zero, exactly one,
        or ambiguous. A missing result is never treated as proof that a timed-out
        create did not happen.
        """

        clauses = []
        if document_number:
            clauses.append(f"DocNumber = '{_quote(document_number)}'")
        if vendor_external_id:
            clauses.append(f"VendorRef = '{_quote(vendor_external_id)}'")
        if not clauses:
            return []
        query = "SELECT * FROM Bill WHERE " + " AND ".join(clauses)
        result = await self.get("/query", params={"query": query})
        rows = ((result.get("QueryResponse") or {}).get("Bill")) or []
        return [str(row["Id"]) for row in rows if row.get("Id")]
