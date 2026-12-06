from __future__ import annotations
from decimal import Decimal
from uuid import UUID
from app.core.enum.database import IntegrationProvider
from app.core.supabase import get_supabase
from app.integrations.quickbooks.client import QuickBooksClient
from app.services.ap.erp_sync_service import validate_financial_payload
from app.services.ap.money import parse_money

from app.core.db import execute


def _money(value) -> Decimal:
    """Exact two-decimal money from a stored or wire value (see INV-F49)."""

    return parse_money(value)


def _json_safe(value):
    """Render exact decimals for the wire without losing a cent.

    ``httpx`` serialises the body with ``json.dumps``, which cannot encode
    ``Decimal``. A two-decimal decimal converts to the float with the same
    shortest round-trip repr, so the JSON body carries exactly the approved
    cents (``Decimal("1234567.89") -> 1234567.89``).
    """

    if isinstance(value, Decimal):
        return float(value.quantize(Decimal("0.01")))
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    return value


class BillSyncService:
    def __init__(self, db=None):
        self.db = db or get_supabase()

    async def _load(self, org_id: UUID, document_id: UUID):
        conn = (
            await execute(
                self.db.table("integration_connections")
                .select("id,realm_id,is_active")
                .eq("org_id", str(org_id))
                .eq("provider", IntegrationProvider.QUICKBOOKS.value)
                .eq("is_active", True)
                .limit(1)
            )
        ).data
        if not conn:
            raise ValueError("No active QuickBooks connection for this organization.")
        doc = (
            await execute(
                self.db.table("documents")
                .select("*, document_line_items(*), invoice_codings(*)")
                .eq("org_id", str(org_id))
                .eq("id", str(document_id))
                .single()
            )
        ).data
        vendor = None
        if doc.get("vendor_id"):
            rows = (
                await execute(
                    self.db.table("vendors")
                    .select("*")
                    .eq("org_id", str(org_id))
                    .eq("id", str(doc["vendor_id"]))
                    .limit(1)
                )
            ).data
            vendor = rows[0] if rows else None
        return conn[0], doc, vendor

    async def build_payload(self, *, org_id: UUID, document_id: UUID) -> dict:
        """Render and reconcile the outbound bill without mutating the provider.

        INV-F05: the payload is validated against the approved invoice before any
        external call, so an unreconciled amount can never be submitted.
        """

        conn, doc, vendor = await self._load(org_id, document_id)
        payload = await self._build_payload(doc, vendor)
        lines = payload.get("Line") or []
        approved_lines = [item.get("amount") for item in (doc.get("document_line_items") or [])]
        validate_financial_payload(
            lines=lines,
            approved_subtotal=doc.get("subtotal"),
            approved_tax=doc.get("tax_amount"),
            approved_total=doc.get("total_amount"),
            approved_line_amounts=approved_lines,
        )
        return {
            "realm_id": conn.get("realm_id"),
            "payload": payload,
            "document_number": doc.get("document_number"),
            "vendor_external_id": payload["VendorRef"]["value"],
            "currency": payload.get("CurrencyRef", {}).get("value"),
        }

    async def submit_bill(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        payload: dict,
        request_id: str | None = None,
        external_bill_id: str | None = None,
    ) -> str:
        """Perform the single external mutation. Never writes invoice state."""

        conn, _doc, _vendor = await self._load(org_id, document_id)
        client = QuickBooksClient(org_id=org_id, realm_id=conn["realm_id"])
        result = (
            await client.update_bill(external_bill_id, _json_safe(payload), request_id=request_id)
            if external_bill_id
            else await client.create_bill(_json_safe(payload), request_id=request_id)
        )
        bill = result.get("Bill") or {}
        bill_id = bill.get("Id")
        if not bill_id:
            raise RuntimeError("QuickBooks did not return a Bill ID.")
        return str(bill_id)

    async def find_bill(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        document_number: str | None,
        vendor_external_id: str | None,
    ) -> list[str]:
        """Pre-flight reconciliation: existing bills matching this invoice."""

        conn, _doc, _vendor = await self._load(org_id, document_id)
        client = QuickBooksClient(org_id=org_id, realm_id=conn["realm_id"])
        return await client.find_bills_by_number(
            document_number=document_number, vendor_external_id=vendor_external_id
        )

    async def push_to_quickbooks(self, *, org_id: UUID, document_id: UUID) -> str:
        """Compatibility path: build, submit and report the external bill id."""

        built = await self.build_payload(org_id=org_id, document_id=document_id)
        return await self.submit_bill(
            org_id=org_id, document_id=document_id, payload=built["payload"]
        )

    async def _build_payload(self, doc, vendor):
        lines = []
        codings = doc.get("invoice_codings") or []
        line_items = doc.get("document_line_items") or []
        # Embedded relationships are joined by document ID, not tenant. A
        # malformed child must never be exported through another tenant's ERP
        # connection. Reject rather than silently exporting a partial bill.
        for row in [*line_items, *codings]:
            if (
                str(row.get("org_id")) != str(doc["org_id"])
                or str(row.get("document_id")) != str(doc["id"])
            ):
                raise ValueError("Invoice child does not belong to this organization and document.")
        # Resolve every referenced GL account in one query instead of one query
        # per line item (the previous loop issued N round trips for N lines).
        coded = {}
        for item in line_items:
            coding = next(
                (
                    c
                    for c in codings
                    if str(c.get("line_item_id")) == str(item.get("id"))
                ),
                None,
            )
            if not coding or not coding.get("gl_account_id"):
                raise ValueError(
                    f"Line item {item.get('id')} has no approved GL coding."
                )
            coded[str(item.get("id"))] = str(coding["gl_account_id"])
        accounts_by_id: dict[str, dict] = {}
        if coded:
            account_ids = sorted(set(coded.values()))
            rows = (
                await execute(
                    self.db.table("chart_of_accounts")
                    .select("id,external_id,account_code")
                    .eq("org_id", str(doc["org_id"]))
                    .in_("id", account_ids)
                )
            ).data or []
            accounts_by_id = {str(row["id"]): row for row in rows}
        for item in line_items:
            account = accounts_by_id.get(coded[str(item.get("id"))])
            if not account or not account.get("external_id"):
                raise ValueError(
                    "GL account is not linked to a QuickBooks external account ID."
                )
            lines.append(
                {
                    # Exact decimal, never a binary float: a float such as
                    # 1234567.89 can serialise as 1234567.8899999999 and would
                    # either corrupt the posted amount or fail the payload
                    # reconciliation in validate_financial_payload.
                    "Amount": _money(item.get("amount")),
                    "DetailType": "AccountBasedExpenseLineDetail",
                    "AccountBasedExpenseLineDetail": {
                        "AccountRef": {"value": account["external_id"]},
                        "BillableStatus": "NotBillable",
                    },
                    "Description": item.get("description") or "",
                }
            )
        external_vendor = (vendor or {}).get("external_ids") or {}
        vendor_id = external_vendor.get("quickbooks") or external_vendor.get(
            "QuickBooks"
        )
        if not vendor_id:
            raise ValueError("Vendor is not linked to a QuickBooks vendor ID.")
        return {
            "VendorRef": {"value": vendor_id},
            "TxnDate": str(doc.get("document_date") or ""),
            "DueDate": str(doc.get("due_date") or ""),
            "Line": lines,
            "CurrencyRef": {"value": doc.get("currency") or "USD"},
            "DocNumber": doc.get("document_number"),
        }
