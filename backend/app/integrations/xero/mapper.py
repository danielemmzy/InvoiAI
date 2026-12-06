from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

from app.core.enum.database import DocumentStatus, DocumentType, FileType, IntegrationProvider
from app.integrations.base.mapper import BaseIntegrationMapper

from app.models.domain.document import Document
from app.models.domain.payment import Payment
from app.models.domain.purchase_order import PurchaseOrder
from app.models.domain.vendor import Vendor


#: Xero writes its own vocabulary into `Status`. It is not our `document_status`, so it is
#: translated at the boundary rather than written into the column (the INV-F97 rule).
_XERO_DOCUMENT_STATUS = {
    "DRAFT": "pending",
    "SUBMITTED": "needs_review",
    "AUTHORISED": "approved",
    "PAID": "approved",
    "VOIDED": "rejected",
    "DELETED": "rejected",
}


def _document_amount(value):
    """A document total, read through the one guarded conversion (`numeric(15,2)`)."""

    from app.services.ap.money import wire_decimal

    return wire_decimal(value if value is not None else 0)


def _imported_document(provider: str, kind: str, record_id: str, payload: dict) -> dict:
    """The not-null fields an imported record needs.

    `file_name` and `file_type` are NOT NULL with no default and an imported invoice has no
    uploaded file, so the honest values are the provider payload itself, named after the record.
    The timestamps come from the provider when it sends them.
    """

    created = payload.get("DateString") or payload.get("Date") or payload.get("UpdatedDateUTC")
    updated = payload.get("UpdatedDateUTC") or created
    now = datetime.now(UTC)
    return {
        "source": provider,
        "document_type": DocumentType.INVOICE.value,
        "industry": "general",
        "file_name": f"{provider}-{kind}-{record_id}.json",
        "file_type": FileType.JSON.value,
        "pipeline_stage": "complete",
        "created_at": created or now,
        "updated_at": updated or now,
    }


class XeroMapper(BaseIntegrationMapper):
    """
    Xero -> Domain Mapper

    Uses the same domain models as QuickBooks.
    """

    # =====================================================
    # Generic interface
    # =====================================================

    def to_domain(
        self,
        payload: dict,
    ):
        raise NotImplementedError(
            "Use provider-specific mapping methods."
        )

    def to_provider(
        self,
        model,
    ) -> dict:

        raise NotImplementedError()

    @staticmethod
    def _document_status(payload: dict) -> str:
        raw = str(payload.get("Status") or "").upper()
        return _XERO_DOCUMENT_STATUS.get(raw, DocumentStatus.APPROVED.value)

    # =====================================================
    # Contacts
    # =====================================================

    def vendor(
        self,
        *,
        org_id,
        data: dict,
    ) -> Vendor:

        return Vendor(
            id=uuid4(),
            org_id=org_id,
            external_id=self.require(
                data,
                "ContactID",
            ),
            provider=IntegrationProvider.XERO,
            name=self.optional(
                data,
                "Name",
            ),
            normalized_name=(self.optional(data, "Name", "") or "").strip().casefold(),
            email=self.optional(
                data,
                "EmailAddress",
            ),
            phone=(
                data.get("Phones", [{}])[0]
                .get("PhoneNumber")
            ),
            tax_id=self.optional(
                data,
                "TaxNumber",
            ),
            website=self.optional(
                data,
                "Website",
            ),
            is_active=not self.optional(
                data,
                "IsArchived",
                False,
            ),
        )

    customer = vendor

    # =====================================================
    # Bills
    # =====================================================

    def bill(
        self,
        *,
        org_id,
        vendor_id,
        data: dict,
    ) -> Document:

        return Document(
            id=uuid4(),
            org_id=org_id,
            vendor_id=vendor_id,
            external_id=self.require(
                data,
                "InvoiceID",
            ),
            provider=IntegrationProvider.XERO,
            document_number=self.optional(
                data,
                "InvoiceNumber",
            ),
            total_amount=_document_amount(self.optional(data, "Total", 0)),
            currency=self.optional(
                data,
                "CurrencyCode",
                "USD",
            ),
            status=self._document_status(data),
            **_imported_document("xero", "invoice", self.require(data, "InvoiceID"), data),
        )

    invoice = bill

    # =====================================================
    # Purchase Orders
    # =====================================================

    def purchase_order(
        self,
        *,
        org_id,
        vendor_id,
        data: dict,
    ) -> PurchaseOrder:

        return PurchaseOrder(
            id=uuid4(),
            org_id=org_id,
            vendor_id=vendor_id,
            po_number=self.optional(
                data,
                "PurchaseOrderNumber",
            ),
            description=self.optional(
                data,
                "Reference",
            ),
            amount=Decimal(
                str(
                    self.optional(
                        data,
                        "Total",
                        0,
                    )
                )
            ),
            currency=self.optional(
                data,
                "CurrencyCode",
                "USD",
            ),
            issued_date=self.optional(
                data,
                "Date",
            ),
            provider=IntegrationProvider.XERO,
            external_id=self.require(
                data,
                "PurchaseOrderID",
            ),
            status=self.optional(
                data,
                "Status",
            ),
            metadata=data,
        )

    # =====================================================
    # Payments
    # =====================================================

    def payment(
        self,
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
            payment_number=self.optional(
                data,
                "PaymentID",
            ),
            external_id=self.require(
                data,
                "PaymentID",
            ),
            provider=IntegrationProvider.XERO,
            payment_method=(
                data.get("Account", {})
                .get("Name")
            ),
            amount=(
                self.optional(
                    data,
                    "Amount",
                    0,
                )
            ),
            created_at=(
                data.get("DateString") or data.get("Date") or datetime.now(UTC)
            ),
            updated_at=(
                data.get("UpdatedDateUTC")
                or data.get("Date")
                or datetime.now(UTC)
            ),
            currency=self.optional(
                data,
                "CurrencyCode",
                "USD",
            ),
            payment_date=self.optional(
                data,
                "Date",
            ),
            status="completed",
            reference=self.optional(
                data,
                "Reference",
            ),
            metadata=data,
        )
