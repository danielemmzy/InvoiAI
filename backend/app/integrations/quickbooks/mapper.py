from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

from app.models.domain.vendor import Vendor
from app.models.domain.document import Document
from app.core.enum.database import DocumentType, FileType, IntegrationProvider
from app.models.domain.payment import Payment
from app.models.domain.purchase_order import PurchaseOrder


def _document_amount(value):
    """A document total, read through the one guarded conversion.

    `documents.total_amount` is `numeric(15,2)`, so a value with more significant digits than a
    JSON number can carry is refused here with a sentence instead of failing at the insert.
    """

    from app.services.ap.money import wire_decimal

    return wire_decimal(value if value is not None else 0)


def _imported_record(
    provider_source: str,
    record_kind: str,
    record_id: str,
    payload: dict,
) -> dict:
    """The fields a provider record needs to satisfy the `documents` not-null contract.

    An imported bill has no uploaded file: `file_name` and `file_type` are NOT NULL with no
    default, so the honest values are the provider payload itself — JSON — named after the record
    it came from. The timestamps come from the provider's own metadata when it sends them; using
    "now" for an old record would make an old bill look new.
    """

    metadata = payload.get("MetaData") or {}
    created = metadata.get("CreateTime") or payload.get("CreatedDateUTC")
    updated = metadata.get("LastUpdatedTime") or created
    now = datetime.now(UTC)
    return {
        "source": provider_source,
        "document_type": DocumentType.INVOICE.value,
        "industry": "general",
        "file_name": f"{provider_source}-{record_kind}-{record_id}.json",
        "file_type": FileType.JSON.value,
        # A record imported from the ERP has already finished the pipeline it never ran.
        "pipeline_stage": "complete",
        "created_at": created or now,
        "updated_at": updated or now,
    }


class QuickBooksMapper:
    """
    Maps QuickBooks objects into InvoiAI domain models.

    Responsibilities
    ----------------
    • QuickBooks JSON -> Vendor
    • QuickBooks JSON -> Document

    No database.

    No HTTP.

    No business logic.
    """

    # =====================================================
    # Vendor
    # =====================================================

    @staticmethod
    def vendor(
        *,
        org_id,
        data: dict,
    ) -> Vendor:

        return Vendor(
            id=uuid4(),
            org_id=org_id,
            external_id=str(data["Id"]),
            provider="quickbooks",
            name=data.get("DisplayName"),
            normalized_name=(data.get("DisplayName") or "").strip().casefold(),
            email=(
                data.get("PrimaryEmailAddr", {})
                .get("Address")
            ),
            phone=(
                data.get("PrimaryPhone", {})
                .get("FreeFormNumber")
            ),
            tax_id=data.get("TaxIdentifier"),
            website=data.get("WebAddr", {}).get("URI"),
            is_active=data.get("Active", True),
        )

    # =====================================================
    # Customer
    # =====================================================

    @staticmethod
    def customer(
        *,
        org_id,
        data: dict,
    ) -> Vendor:

        return Vendor(
            id=uuid4(),
            org_id=org_id,
            external_id=str(data["Id"]),
            provider="quickbooks",
            name=data.get("DisplayName"),
            normalized_name=(data.get("DisplayName") or "").strip().casefold(),
            email=(
                data.get("PrimaryEmailAddr", {})
                .get("Address")
            ),
            phone=(
                data.get("PrimaryPhone", {})
                .get("FreeFormNumber")
            ),
            website=data.get("WebAddr", {}).get("URI"),
            is_active=data.get("Active", True),
        )

    # =====================================================
    # Bill
    # =====================================================

    @staticmethod
    def bill(
        *,
        org_id,
        vendor_id,
        data: dict,
    ) -> Document:

        return Document(
            id=uuid4(),
            org_id=org_id,
            vendor_id=vendor_id,
            external_id=str(data["Id"]),
            provider="quickbooks",
            document_number=data.get("DocNumber"),
            **_imported_record("quickbooks", "bill", str(data["Id"]), data),
            total_amount=_document_amount(data.get("TotalAmt", 0)),
            currency=data.get(
                "CurrencyRef",
                {},
            ).get(
                "value",
                "USD",
            ),
            status="approved",
        )

    # =====================================================
    # Invoice
    # =====================================================

    @staticmethod
    def invoice(
        *,
        org_id,
        vendor_id,
        data: dict,
    ) -> Document:

        return Document(
            id=uuid4(),
            org_id=org_id,
            vendor_id=vendor_id,
            external_id=str(data["Id"]),
            provider="quickbooks",
            document_number=data.get("DocNumber"),
            **_imported_record("quickbooks", "invoice", str(data["Id"]), data),
            total_amount=_document_amount(data.get("TotalAmt", 0)),
            currency=data.get(
                "CurrencyRef",
                {},
            ).get(
                "value",
                "USD",
            ),
            status="approved",
        )

    # =====================================================
    # Purchase Order
    # =====================================================

    @staticmethod
    def purchase_order(
        *,
        org_id,
        vendor_id,
        data: dict,
    ) -> PurchaseOrder:

        return PurchaseOrder(
            id=uuid4(),
            org_id=org_id,
            vendor_id=vendor_id,
            po_number=data.get("DocNumber", ""),
            description=data.get("PrivateNote"),
            amount=Decimal(str(data.get("TotalAmt", 0))),
            currency=data.get("CurrencyRef", {}).get("value", "USD"),
            issued_date=data.get("TxnDate"),
            provider=IntegrationProvider.QUICKBOOKS,
            external_id=str(data["Id"]),
            status=data.get("POStatus"),
            metadata=data,
        )


    # =====================================================
    # Payment
    # =====================================================

    @staticmethod
    def payment(
        *,
        org_id,
        vendor_id,
        document_id,
        data: dict,
    ) -> Payment:

        return Payment(
            id=uuid4(),
            org_id=org_id,
            vendor_id=vendor_id,
            document_id=document_id,
            payment_number=data.get("PaymentRefNum"),
            external_id=str(data["Id"]),
            provider=IntegrationProvider.QUICKBOOKS,
            payment_method=data.get("PaymentMethodRef", {}).get("name"),
            amount=data.get("TotalAmt", 0),
            created_at=(data.get("MetaData") or {}).get("CreateTime") or datetime.now(UTC),
            updated_at=(data.get("MetaData") or {}).get("LastUpdatedTime")
            or (data.get("MetaData") or {}).get("CreateTime")
            or datetime.now(UTC),
            currency=data.get("CurrencyRef", {}).get("value", "USD"),
            payment_date=data.get("TxnDate"),
            status="completed",
            reference=data.get("PrivateNote"),
            metadata=data,
        )


