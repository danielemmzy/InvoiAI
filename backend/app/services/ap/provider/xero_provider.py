"""Xero accounting provider (Ticket 26).

Implements the provider-neutral contract against Xero's ACCPAY invoices. All
financial work is decimal-exact and reconciled against the approved invoice before
any POST; the provider performs no persistence and reports no success.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from app.core.db import execute
from app.core.enum.database import IntegrationProvider
from app.core.supabase import get_supabase
from app.integrations.xero.client import XeroClient
from app.services.ap.money import parse_money
from app.services.ap.erp_sync_service import (
    ErpSyncPayloadError,
    validate_financial_payload,
)
from app.services.ap.provider.accounting_provider import (
    AccountingProvider,
    NoActiveAccountingProviderError,
)


class XeroMappingError(ErpSyncPayloadError):
    """A supplier, account or tax reference cannot be resolved."""


def money(value: Any) -> Decimal:
    """Exact decimal money from a stored or wire value (see INV-F49)."""

    try:
        return parse_money(value)
    except ValueError as exc:
        raise ErpSyncPayloadError(str(exc)) from exc


class XeroAccountingProvider(AccountingProvider):
    name = "xero"

    def __init__(self, org_id: UUID, db=None, connection_id: str | None = None) -> None:
        self.org_id = org_id
        self.db = db or get_supabase()
        self.connection_id = connection_id

    # ---------------------------------------------------------------
    # Connection
    # ---------------------------------------------------------------

    async def _connection(self) -> dict[str, Any]:
        query = (
            self.db.table("integration_connections")
            .select("id,tenant_id,is_active,provider")
            .eq("org_id", str(self.org_id))
            .eq("provider", IntegrationProvider.XERO.value)
            .eq("is_active", True)
        )
        if self.connection_id:
            query = query.eq("id", self.connection_id)
        rows = (await execute(query.limit(1))).data or []
        if not rows or not rows[0].get("tenant_id"):
            raise NoActiveAccountingProviderError(
                "No active Xero connection with a selected organization for this workspace."
            )
        return rows[0]

    # ---------------------------------------------------------------
    # Payload
    # ---------------------------------------------------------------

    async def build_bill(self, *, org_id: UUID, document_id: UUID) -> dict[str, Any]:
        connection = await self._connection()
        doc_rows = (
            await execute(
                self.db.table("documents")
                .select("*, document_line_items(*), invoice_codings(*)")
                .eq("org_id", str(org_id))
                .eq("id", str(document_id))
                .single()
            )
        ).data
        if not doc_rows:
            raise ErpSyncPayloadError("The invoice could not be loaded.")
        doc = doc_rows

        line_items = doc.get("document_line_items") or []
        codings = doc.get("invoice_codings") or []
        if not line_items:
            raise ErpSyncPayloadError("The invoice has no billable lines.")

        # Tenant integrity: a child row must belong to this org and document.
        for row in [*line_items, *codings]:
            if (
                str(row.get("org_id")) != str(doc["org_id"])
                or str(row.get("document_id")) != str(doc["id"])
            ):
                raise ErpSyncPayloadError(
                    "An invoice line does not belong to this organization and document."
                )

        contact_id = await self._contact_id(doc)
        account_codes = await self._account_codes(org_id, line_items, codings)
        tax_type = await self._tax_type(org_id, doc)

        lines = []
        approved_amounts = []
        for item in line_items:
            amount = money(item.get("amount"))
            code = account_codes.get(str(item.get("id")))
            if not code:
                raise XeroMappingError(
                    f"Invoice line {item.get('id')} has no linked Xero account code."
                )
            # Xero computes LineAmount = Quantity * UnitAmount (ACCPAY invoices
            # support no line discount), so the approved line total can only be
            # preserved by sending it as a single unit. Sending the invoice
            # quantity alongside the whole-line amount multiplies the approved
            # total (3 x 100.00 posted 300.00), and dividing the amount by a
            # fractional quantity cannot survive Xero's default two-decimal
            # unit-amount rounding. One unit of the exact approved amount is the
            # only representation that reconciles to the penny.
            lines.append(
                {
                    "Description": (item.get("description") or "")[:4000],
                    "Quantity": "1",
                    "UnitAmount": str(amount),
                    "AccountCode": code,
                    "TaxType": tax_type,
                }
            )
            approved_amounts.append(item.get("amount"))

        payload = {
            "Type": "ACCPAY",
            "Contact": {"ContactID": contact_id},
            "Date": str(doc.get("document_date") or "")[:10],
            "DueDate": str(doc.get("due_date") or "")[:10],
            "Reference": (doc.get("document_number") or "")[:255],
            "CurrencyCode": (doc.get("currency") or "")[:3],
            "LineAmountTypes": "Exclusive",
            "Status": "AUTHORISED",
            "LineItems": lines,
        }

        reconciled = validate_financial_payload(
            lines=[{"Amount": line["UnitAmount"]} for line in lines],
            approved_subtotal=doc.get("subtotal"),
            approved_tax=doc.get("tax_amount"),
            approved_total=doc.get("total_amount"),
            approved_line_amounts=approved_amounts,
        )

        return {
            "realm_id": connection.get("tenant_id"),
            "payload": payload,
            "document_number": payload["Reference"],
            "vendor_external_id": contact_id,
            "currency": payload["CurrencyCode"],
            "reconciled": reconciled,
        }

    async def _contact_id(self, doc: dict[str, Any]) -> str:
        vendor_id = doc.get("vendor_id")
        if not vendor_id:
            raise XeroMappingError("The invoice has no supplier, so no Xero contact.")
        rows = (
            await execute(
                self.db.table("vendors")
                .select("id,external_ids")
                .eq("org_id", str(doc["org_id"]))
                .eq("id", str(vendor_id))
                .limit(1)
            )
        ).data or []
        if not rows:
            raise XeroMappingError("The invoice supplier no longer exists.")
        external = rows[0].get("external_ids") or {}
        contact_id = external.get("xero") or external.get("Xero")
        if not contact_id:
            raise XeroMappingError("The supplier is not linked to a Xero contact.")
        return str(contact_id)

    async def _account_codes(
        self, org_id: UUID, line_items: list[dict], codings: list[dict]
    ) -> dict[str, str]:
        by_line: dict[str, str] = {}
        account_ids: set[str] = set()
        for item in line_items:
            coding = next(
                (c for c in codings if str(c.get("line_item_id")) == str(item.get("id"))),
                None,
            )
            if not coding or not coding.get("gl_account_id"):
                raise XeroMappingError(
                    f"Invoice line {item.get('id')} has no approved accounting coding."
                )
            account_ids.add(str(coding["gl_account_id"]))
            by_line[str(item.get("id"))] = str(coding["gl_account_id"])

        rows = (
            await execute(
                self.db.table("chart_of_accounts")
                .select("id,external_id,account_code,is_active")
                .eq("org_id", str(org_id))
                .in_("id", sorted(account_ids))
            )
        ).data or []
        accounts = {str(row["id"]): row for row in rows}

        codes: dict[str, str] = {}
        for line_id, account_id in by_line.items():
            account = accounts.get(account_id)
            if not account:
                raise XeroMappingError("A coded account is not available for the invoice.")
            if account.get("is_active") is False:
                raise XeroMappingError("A coded account is inactive in Xero.")
            code = account.get("account_code") or account.get("external_id")
            if not code:
                raise XeroMappingError("A coded account has no Xero account code.")
            codes[line_id] = str(code)
        return codes

    async def _tax_type(self, org_id: UUID, doc: dict[str, Any]) -> str:
        """Resolve the Xero TaxType from the approved tax mapping.

        No default is invented: an unmapped tax code blocks auto-post and keeps
        the invoice approved and exportable.
        """

        rate = doc.get("tax_rate")
        if rate is None and doc.get("subtotal") and doc.get("tax_amount"):
            subtotal = money(doc["subtotal"])
            if subtotal > 0:
                rate = (money(doc["tax_amount"]) / subtotal * 100).quantize(
                    Decimal("0.000001")
                )
        if rate is None:
            raise XeroMappingError(
                "The invoice has no tax rate, so no Xero tax type can be resolved."
            )

        query = (
            self.db.table("accounting_tax_code_mappings")
            .select("external_tax_code_id,source_tax_rate,is_active")
            .eq("org_id", str(org_id))
            .eq("provider", IntegrationProvider.XERO.value)
            .eq("source_tax_rate", str(Decimal(str(rate)).quantize(Decimal("0.000001"))))
            .eq("is_active", True)
        )
        if doc.get("tax_code"):
            query = query.eq("source_tax_code", str(doc["tax_code"]))
        rows = (await execute(query.limit(1))).data or []
        if not rows or not rows[0].get("external_tax_code_id"):
            raise XeroMappingError(
                "The invoice tax rate has no approved Xero tax type mapping."
            )
        return str(rows[0]["external_tax_code_id"])

    # ---------------------------------------------------------------
    # Submission and reconciliation
    # ---------------------------------------------------------------

    def _client(self, tenant_id: str | None) -> XeroClient:
        if not tenant_id:
            raise NoActiveAccountingProviderError("The Xero connection has no tenant.")
        return XeroClient(org_id=self.org_id)

    async def submit_bill(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        built: dict[str, Any],
        idempotency_key: str,
        external_bill_id: str | None = None,
    ) -> str:
        client = self._client(built.get("realm_id"))
        if external_bill_id:
            invoice = await client.update_bill(
                external_bill_id, built["payload"], idempotency_key=idempotency_key
            )
        else:
            invoice = await client.create_bill(
                built["payload"], idempotency_key=idempotency_key
            )
        invoice_id = invoice.get("InvoiceID")
        if not invoice_id:
            raise ValueError("Xero did not return an InvoiceID.")
        return str(invoice_id)

    async def find_bills(
        self, *, org_id: UUID, document_id: UUID, built: dict[str, Any]
    ) -> list[str]:
        client = self._client(built.get("realm_id"))
        return await client.find_bills_by_reference(
            reference=built.get("document_number"),
            contact_id=built.get("vendor_external_id"),
        )

    async def get_bill(self, *, org_id: UUID, external_bill_id: str) -> dict[str, Any]:
        connection = await self._connection()
        client = self._client(connection.get("tenant_id"))
        return await client.get_bill(external_bill_id)

    # ---------------------------------------------------------------
    # Remaining provider-neutral surface
    # ---------------------------------------------------------------

    async def create_bill(self, *, org_id: UUID, document_id: UUID) -> str:
        built = await self.build_bill(org_id=org_id, document_id=document_id)
        return await self.submit_bill(
            org_id=org_id, document_id=document_id, built=built, idempotency_key=document_id.hex
        )

    async def update_bill(self, *, org_id: UUID, document_id: UUID) -> str:
        return await self.create_bill(org_id=org_id, document_id=document_id)

    async def sync_chart_of_accounts(self, *, org_id: UUID) -> dict[str, int]:
        from app.integrations.xero.sync.chart_of_accounts_sync import (
            XeroChartOfAccountsSync,
        )

        return await XeroChartOfAccountsSync(org_id=org_id).sync()

    async def sync_vendor(self, *, org_id: UUID) -> dict[str, int]:
        from app.integrations.xero.sync.vendor_sync import XeroVendorSync

        return await XeroVendorSync(org_id=org_id).sync()

    async def sync_purchase_orders(self, *, org_id: UUID) -> dict[str, int]:
        from app.integrations.xero.sync.purchase_order_sync import (
            XeroPurchaseOrderSync,
        )

        return await XeroPurchaseOrderSync(org_id=org_id).sync()

    async def sync_payment(self, *, org_id: UUID) -> dict[str, int]:
        from app.integrations.xero.sync.payment_sync import XeroPaymentSync

        return await XeroPaymentSync(org_id=org_id).sync()
