from __future__ import annotations

from typing import Any

import httpx

from app.integrations.base.client import BaseAPIClient
from app.core.enum.database import IntegrationProvider
from app.repositories.integration.integration_repository import IntegrationConnectionRepository
from app.services.token_service import TokenService


def _quote(value: str) -> str:
    """Quote a value for a Xero `where` filter."""

    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'


def _guid(value: str) -> str:
    """Xero accepts a guid literal only in canonical form."""

    import uuid

    return str(uuid.UUID(str(value)))


def _idempotency_key(value: str) -> str:
    """Xero requires a GUID-shaped Idempotency-Key (max 36 chars)."""

    import hashlib
    import uuid

    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, AttributeError):
        digest = hashlib.sha256(str(value).encode("utf-8")).hexdigest()
        return str(uuid.UUID(digest[:32]))


class XeroClient(BaseAPIClient):
    """
    Xero API client.

    Responsibilities
    ----------------
    • Execute authenticated requests
    • Expose Xero endpoints
    • No business logic
    """

    def __init__(
        self,
        *,
        org_id,
        transport: httpx.AsyncBaseTransport | None = None,
        sleep: Any | None = None,
    ) -> None:

        super().__init__(transport=transport, sleep=sleep)

        self.org_id = org_id

        self.tokens = TokenService(
            repository=IntegrationConnectionRepository(),
        )

    @property
    def base_url(self) -> str:

        return "https://api.xero.com/api.xro/2.0"

    async def access_token(self) -> str:
        # Pass the OAuth client so an expired access token is refreshed before
        # the request instead of coming back as an unretryable 401.
        from app.integrations.xero.oauth import XeroOAuth

        return await self.tokens.get_access_token(
            org_id=self.org_id,
            provider=IntegrationProvider.XERO,
            oauth=XeroOAuth(),
        )

    async def refresh_credentials(self) -> bool:
        """Force one refresh after a 401 (early revocation / unrecorded expiry)."""

        from app.integrations.xero.oauth import XeroOAuth

        return await self._force_refresh(XeroOAuth(), IntegrationProvider.XERO)

    async def headers(self) -> dict[str, str]:

        headers = await super().headers()

        connection = await self.tokens.get_org_connection(
            org_id=self.org_id,
            provider=IntegrationProvider.XERO,
        )
        if connection is None or not connection.tenant_id:
            raise ValueError("Xero integration has no tenant id.")

        headers["Xero-tenant-id"] = connection.tenant_id

        return headers

    # =====================================================
    # Contacts
    # =====================================================

    async def contacts(self):

        return await self.get(
            "/Contacts",
        )

    # =====================================================
    # Chart of accounts (Ticket 20)
    # =====================================================

    async def accounts(self, *, page: int = 1):
        """Return one page of the organization's chart of accounts."""

        return await self.get(
            "/Accounts",
            params={"page": page},
        )

    # =====================================================
    # Invoices
    # =====================================================

    async def invoices(self):

        return await self.get(
            "/Invoices",
        )

    # =====================================================
    # Bills — write path (Ticket 26)
    # =====================================================

    async def create_bill(self, payload: dict, *, idempotency_key: str) -> dict:
        """Create one ACCPAY invoice.

        ``Idempotency-Key`` is Xero's documented mutation-idempotency header; the
        same key replays the original response instead of creating a second bill.
        It is time-bounded, so it supplements the durable local sync identity.
        """

        return await self._post_invoices(payload, idempotency_key=idempotency_key)

    async def update_bill(
        self, invoice_id: str, payload: dict, *, idempotency_key: str
    ) -> dict:
        return await self._post_invoices(
            payload, idempotency_key=idempotency_key, invoice_id=invoice_id
        )

    async def _post_invoices(
        self, payload: dict, *, idempotency_key: str, invoice_id: str | None = None
    ) -> dict:
        headers = await self.headers()
        headers["Idempotency-Key"] = _idempotency_key(idempotency_key)
        headers["Accept"] = "application/json"
        endpoint = "/Invoices" if not invoice_id else f"/Invoices/{invoice_id}"
        response = await self.request_json(
            "POST", endpoint, headers=headers, json=payload, idempotent=True
        )
        invoices = response.get("Invoices") or []
        if not invoices or not invoices[0].get("InvoiceID"):
            raise ValueError("Xero did not return an InvoiceID.")
        return invoices[0]

    async def get_bill(self, invoice_id: str) -> dict:
        response = await self.get(f"/Invoices/{invoice_id}")
        invoices = response.get("Invoices") or []
        if not invoices:
            raise ValueError("Xero returned no invoice.")
        return invoices[0]

    async def find_bills_by_reference(
        self, *, reference: str | None, contact_id: str | None
    ) -> list[str]:
        """Pre-flight reconciliation lookup.

        Returns every candidate ACCPAY id. The caller decides zero, one or
        ambiguous; a missing result is never proof that a create did not happen.
        """

        clauses = ['Type=="ACCPAY"']
        if reference:
            clauses.append(f'Reference=={_quote(reference)}')
        if contact_id:
            clauses.append(f'Contact.ContactID==guid("{_guid(contact_id)}")')
        response = await self.get(
            "/Invoices", params={"where": " AND ".join(clauses)}
        )
        return [
            str(invoice["InvoiceID"])
            for invoice in (response.get("Invoices") or [])
            if invoice.get("InvoiceID")
        ]

    @staticmethod
    def _unused() -> None:  # pragma: no cover - keeps the public surface explicit
        return None

    # =====================================================
    # Bills — read path
    # =====================================================

    async def bills(self):

        return await self.get(
            "/Invoices",
            params={
                "where": 'Type=="ACCPAY"',
            },
        )

    # =====================================================
    # Purchase Orders
    # =====================================================

    async def purchase_orders(self):

        return await self.get(
            "/PurchaseOrders",
        )

    # =====================================================
    # Payments
    # =====================================================

    async def payments(self):

        return await self.get(
            "/Payments",
        )