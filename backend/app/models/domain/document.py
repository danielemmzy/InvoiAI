# ============================================================
# Document
# ============================================================

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from pydantic import Field, field_validator

from app.core.enum.database import (
    DocumentSource,
    DocumentStatus,
    DocumentType,
    FileType,
    PipelineStage,
    OCREngineType,
    InvoiceStatus,
)

from app.models.domain.base import DomainModel
from app.services.ap.money import WIRE_QUANTITY_PLACES, wire_decimal


JsonDict = dict[str, Any]

#: Every monetary column on a document. Kept in one place so a new amount field cannot be
#: added without the exact-decimal guard below.
MONEY_FIELDS = (
    "subtotal",
    "tax_amount",
    "tax_rate",
    "discount_amount",
    "total_amount",
    "paid_amount",
    "balance_due",
    "amount_paid",
    "amount_due",
)

#: The same rule for a line item, where a quantity may legitimately carry more places.
LINE_MONEY_FIELDS = ("unit_price", "amount", "tax_rate", "tax_amount", "discount")


# ============================================================
# Document
# ============================================================

class Document(DomainModel):
    """
    Mirrors documents table.
    """

    id: UUID

    org_id: UUID

    created_by: UUID | None = None

    vendor_id: UUID | None = None

    purchase_order_id: UUID | None = None

    source: DocumentSource

    document_type: DocumentType

    industry: str

    external_id: str | None = None

    external_url: str | None = None

    # Both columns are nullable in the authoritative schema; a row written by another
    # writer (or a pre-upload placeholder) must still be readable (INV-F67). A NULL source
    # payload means "no source metadata", which is the same as an empty mapping for every
    # reader, so it is normalised here rather than pushed onto callers.
    external_source_data: JsonDict = Field(default_factory=dict)

    @field_validator("external_source_data", mode="before")
    @classmethod
    def _null_source_data(cls, value: Any) -> Any:
        return {} if value is None else value

    @field_validator(*MONEY_FIELDS, mode="before", check_fields=False)
    @classmethod
    def _exact_money(cls, value: Any) -> Any:
        """Read a money column without letting the JSON decoder quietly change it.

        The values arrive as binary floats (PostgREST serialises `numeric` as a JSON number),
        so a value the decoder could not carry has already lost digits. Reading it as if it
        were the stored amount is how a payable becomes a slightly different number; this
        refuses instead (INV-F104, Workstream C).
        """

        return wire_decimal(value)

    file_url: str | None = None

    file_name: str

    file_type: FileType

    file_size_bytes: int | None = None

    file_hash: str | None = None

    vendor_name: str | None = None

    document_number: str | None = None

    document_date: date | None = None

    due_date: date | None = None

    currency: str | None = None

    subtotal: Decimal | None = None

    tax_amount: Decimal | None = None

    tax_rate: Decimal | None = None

    discount_amount: Decimal | None = None

    total_amount: Decimal | None = None

    # =====================================================
    # Financial
    # =====================================================

    paid_amount: Decimal | None = None

    balance_due: Decimal | None = None

    payment_status: str = "unpaid"

    paid_at: datetime | None = None

    payment_terms: str | None = None

    payment_method: str | None = None

    # =====================================================
    # Processing
    # =====================================================

    pipeline_stage: PipelineStage

    status: DocumentStatus

    validation_warnings: list[str] = Field(default_factory=list)

    error_message: str | None = None

    retry_count: int = 0

    last_retry_at: datetime | None = None

    # Read-only database-owned queue timestamp; invalid samples are ignored by the worker.
    analysis_queued_at: Any = Field(default=None, exclude=True)

    # Durable ingestion operation identity (INV-F38/F44). The database enforces
    # at most one document per (org_id, ingestion_identity).
    ingestion_identity: str | None = None
    ingestion_attempt_id: UUID | None = None

    # =====================================================
    # Columns owned by OCR capture, AP processing, approval and ERP sync
    # =====================================================
    #
    # These are written by the pipeline and by PL/pgSQL, and every document read uses
    # ``select("*")`` with a model that forbids unknown fields. An undeclared column
    # therefore fails *every* document read once the migration that adds it is applied
    # (INV-F61) — the same defect class as INV-F52/F59/F60. They are declared here
    # together so the schema and the model cannot drift again.

    # AP and sync state that lives on the same row as the document and is read with
    # select("*") by get_document / get_document_by_number. Every one of these is a real
    # column of the authoritative table (INV-F61).
    amount_paid: Decimal | None = None
    amount_due: Decimal | None = None
    provider: str | None = None
    last_synced_at: datetime | None = None
    external_updated_at: datetime | None = None
    ap_status: Any = None
    match_status: Any = None
    two_way_match_passed: bool | None = None
    three_way_match_passed: bool | None = None
    match_exception_count: int = 0
    gl_coding_status: Any = None
    erp_bill_id: str | None = None
    erp_synced_at: datetime | None = None
    payment_ready_at: datetime | None = None
    goods_receipt_id: UUID | None = None
    purchase_order_ids: list[UUID] = Field(default_factory=list)
    goods_receipt_ids: list[UUID] = Field(default_factory=list)
    priority: str = "medium"
    tags: list[str] = Field(default_factory=list)
    ap_enabled: bool = False
    ap_match_mode: str = "auto"
    matching_tolerance_override: JsonDict | None = None
    processing_step: str = "queued"
    processing_message: str = "Document received. Preparing analysis."
    processing_progress: int = 0
    capture_status: str = "pending"
    capture_progress: int = 0
    capture_error: str | None = None
    capture_overrides: JsonDict = Field(default_factory=dict)
    capture_version: int = 0
    classification_confidence: float | None = None
    classification_reason: str | None = None
    workflow_route: str | None = None
    classified_at: datetime | None = None
    intelligence_status: str = "not_requested"
    human_review_status: str = "pending"
    ap_processed_by: UUID | None = None
    approved_financial_version: str | None = None
    ap_processing_generation: int = 0
    erp_sync_key: str | None = None
    erp_sync_started_at: datetime | None = None
    erp_sync_error: str | None = None
    erp_sync_attempts: int = 0

    # =====================================================
    # Export
    # =====================================================

    sheets_url: str | None = None

    last_exported_at: datetime | None = None

    last_exported_format: str | None = None

    last_exported_by: UUID | None = None

    # =====================================================
    # Archive
    # =====================================================

    is_archived: bool = False

    archived_at: datetime | None = None

    archived_by: UUID | None = None

    archive_reason: str | None = None

    # =====================================================
    # Misc
    # =====================================================

    notes: str | None = None

    created_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC)
    )

    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC)
    )


# ============================================================
# Document Line Item
# ============================================================

class DocumentLineItem(DomainModel):
    """
    Mirrors document_line_items table.
    """

    id: UUID

    document_id: UUID

    org_id: UUID

    description: str

    quantity: Decimal

    unit_price: Decimal

    amount: Decimal

    tax_rate: Decimal | None = None

    tax_amount: Decimal | None = None

    discount: Decimal | None = None

    @field_validator("quantity", mode="before")
    @classmethod
    def _exact_quantity(cls, value: Any) -> Any:
        # A quantity may carry more places than money, and may never be absent.
        parsed = wire_decimal(value, max_places=WIRE_QUANTITY_PLACES)
        if parsed is None:
            raise ValueError("A line item must have a quantity.")
        return parsed

    @field_validator(*LINE_MONEY_FIELDS, mode="before", check_fields=False)
    @classmethod
    def _exact_line_money(cls, value: Any) -> Any:
        return wire_decimal(value)

    sku: str | None = None

    product_code: str | None = None

    unit_type: str | None = None

    category: str | None = None

    sub_category: str | None = None

    gl_account: str | None = None

    cost_center: str | None = None

    project_code: str | None = None

    metadata: JsonDict = Field(default_factory=dict)

    line_order: int

    created_at: datetime


# ============================================================
# OCR Result
# ============================================================

class OCRResult(DomainModel):
    """
    Mirrors ocr_results table.
    """

    id: UUID = Field(default_factory=uuid4)

    document_id: UUID

    org_id: UUID

    raw_text: str

    page_count: int

    pages: list[dict[str, Any]] = Field(default_factory=list)

    tables_detected: list[dict[str, Any]] = Field(default_factory=list)

    key_value_pairs: JsonDict = Field(default_factory=dict)

    language_detected: str | None = None

    is_handwritten: bool

    is_scanned: bool

    has_tables: bool

    has_signatures: bool

    image_quality: int

    engine: OCREngineType

    engine_version: str | None = None

    confidence_score: Decimal

    processing_ms: int

    tokens_used: int

    created_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC)
    )


# ============================================================
# Purchase Order
# ============================================================

class PurchaseOrder(DomainModel):
    """
    Mirrors purchase_orders table.
    """

    id: UUID

    org_id: UUID

    vendor_id: UUID

    po_number: str

    description: str | None = None

    amount: Decimal

    currency: str

    issued_date: date | None = None

    expiry_date: date | None = None

    is_open: bool

    matched_amount: Decimal

    created_by: UUID | None = None

    external_id: str | None = None

    metadata: JsonDict = Field(default_factory=dict)

    created_at: datetime

    updated_at: datetime


# ============================================================
# Invoice (Legacy)
# ============================================================

class Invoice(DomainModel):
    """
    Mirrors invoices table.

    Legacy table retained for backwards compatibility.
    """

    id: UUID

    user_id: UUID

    file_url: str

    file_name: str

    industry: str

    document_type: str

    structured_data: JsonDict = Field(default_factory=dict)

    status: InvoiceStatus

    validation_warnings: list[str] = Field(default_factory=list)

    sheets_url: str | None = None

    created_at: datetime

    raw_text: str | None = None


# ============================================================
# Invoice Raw Text (Legacy)
# ============================================================

class InvoiceRawText(DomainModel):
    """
    Mirrors invoice_raw_text table.

    Legacy OCR text storage.
    """

    invoice_id: UUID

    raw_text: str

    created_at: datetime
