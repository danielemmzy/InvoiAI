from __future__ import annotations
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID
from pydantic import Field
from app.models.domain.base import DomainModel, TimestampedEntity
from app.core.enum.ap import (
    APCodingSource, APCodingStatus, APDimensionType, APExceptionStatus, APExceptionType,
    ApprovalRuleScope, ApproverType, PaymentAuthorizationStatus, PaymentInstructionStatus,
    VendorDocumentRequestType, VendorDocumentRequestStatus,
)

class ChartOfAccount(TimestampedEntity):
    org_id: UUID
    external_id: str | None = None
    external_parent_id: str | None = None
    account_code: str
    account_name: str
    account_type: str
    account_subtype: str | None = None
    parent_account_id: UUID | None = None
    is_active: bool = True
    is_postable: bool = True
    source: str = "manual"
    # Added by 20261206_ticket20_coa_tax_reference.sql. Accounts are read with
    # select("*"), so an undeclared column fails every chart-of-accounts read (INV-F61).
    tax_type: str | None = None

class AccountingDimension(TimestampedEntity):
    org_id: UUID
    dimension_type: APDimensionType
    external_id: str | None = None
    code: str
    name: str
    parent_id: UUID | None = None
    is_active: bool = True
    source: str = "manual"

class TaxCode(DomainModel):
    id: UUID
    org_id: UUID
    external_id: str | None = None
    code: str
    name: str
    rate: Decimal = Decimal("0")
    jurisdiction: str | None = None
    is_active: bool = True
    source: str = "manual"
    created_at: datetime

class CodingRule(TimestampedEntity):
    org_id: UUID
    vendor_id: UUID | None = None
    description_pattern: str | None = None
    sku_pattern: str | None = None
    gl_account_id: UUID | None = None
    department_id: UUID | None = None
    cost_center_id: UUID | None = None
    project_id: UUID | None = None
    tax_code_id: UUID | None = None
    priority: int = 100
    is_active: bool = True
    match_count: int = 0
    created_by: UUID | None = None

class InvoiceCoding(TimestampedEntity):
    org_id: UUID
    document_id: UUID
    line_item_id: UUID | None = None
    gl_account_id: UUID | None = None
    department_id: UUID | None = None
    cost_center_id: UUID | None = None
    project_id: UUID | None = None
    location_id: UUID | None = None
    class_id: UUID | None = None
    tax_code_id: UUID | None = None
    amount: Decimal | None = None
    confidence: Decimal = Decimal("0")
    reasoning: str | None = None
    source: APCodingSource = APCodingSource.MANUAL
    coding_rule_id: UUID | None = None
    status: APCodingStatus = APCodingStatus.PENDING
    created_by: UUID | None = None
    approved_by: UUID | None = None

class GoodsReceiptLine(DomainModel):
    id: UUID
    goods_receipt_id: UUID
    purchase_order_line_id: UUID | None = None
    description: str | None = None
    sku: str | None = None
    quantity_ordered: Decimal | None = None
    quantity_received: Decimal
    quantity_accepted: Decimal | None = None
    quantity_rejected: Decimal = Decimal("0")
    unit_of_measure: str | None = None
    unit_price: Decimal | None = None
    warehouse_location: str | None = None
    notes: str | None = None
    created_at: datetime

class GoodsReceipt(TimestampedEntity):
    org_id: UUID
    purchase_order_id: UUID | None = None
    vendor_id: UUID | None = None
    receipt_number: str | None = None
    received_at: datetime
    received_by: UUID | None = None
    location_id: UUID | None = None
    status: str = "draft"
    source: str = "manual"
    external_id: str | None = None
    notes: str | None = None
    # Present in the authoritative staging schema; goods receipts are read with
    # select("*"), so an undeclared column fails every receipt read (INV-F66).
    idempotency_key: str | None = None
    # Added by 20261110_purchase_order_lines_and_atomic_receipts.sql: a receipt can be
    # voided, and the row then carries who voided it, when, and why. Without these the
    # mapper rejects every receipt row the RPC returns.
    voided_at: datetime | None = None
    voided_by: UUID | None = None
    void_reason: str | None = None
    lines: list[GoodsReceiptLine] = Field(default_factory=list)

class MatchingTolerance(TimestampedEntity):
    org_id: UUID
    scope: str = "org"
    vendor_id: UUID | None = None
    department_id: UUID | None = None
    document_type: str | None = None
    quantity_percent: Decimal = Decimal("5.0")
    price_percent: Decimal = Decimal("2.0")
    amount_absolute: Decimal = Decimal("50.0")
    currency: str = "USD"
    auto_approve_within_tol: bool = False

class InvoiceException(TimestampedEntity):
    org_id: UUID
    document_id: UUID
    exception_type: APExceptionType
    status: APExceptionStatus = APExceptionStatus.OPEN
    severity: str = "warning"
    title: str
    description: str | None = None
    details: dict[str, Any] = Field(default_factory=dict)
    expected_value: str | None = None
    actual_value: str | None = None
    # Presentation-formatted, never arithmetic ("40.00%"): see ticket 42 / INV-F58.
    variance: str | None = None
    resolution_note: str | None = None
    resolved_by: UUID | None = None
    resolved_at: datetime | None = None
    # A waiver is a decision about specific evidence (owner decision 2, ticket 52). The database
    # stamps these when a row becomes waived/resolved; they are read-only here.
    waiver_financial_version: str | None = None
    waiver_processing_generation: int | None = None
    waiver_stamped_at: datetime | None = None
    # An over-receipt resolution covers the excess that was in front of the approver (owner
    # decision 1, ticket 51). Stamped by a trigger; a later, larger excess is not covered.
    over_receipt_scope: dict | None = None
    # INV-F79: session 14 declared a `metadata` field here on the belief that the column
    # existed. The authoritative schema export shows `invoice_exceptions` has no such
    # column — the free-form evidence lives in `details` — so declaring it made every
    # exception *write* fail with 42P01 while adding nothing to reads. The field is gone;
    # `details` carries both the evidence and the waiver's input generation.

# ============================================================
# Approval Groups (pooled approvers)
# ============================================================

class ApprovalGroup(TimestampedEntity):
    org_id: UUID
    name: str
    description: str | None = None
    created_by: UUID | None = None

class ApprovalGroupMember(DomainModel):
    id: UUID
    group_id: UUID
    user_id: UUID
    added_at: datetime
    # Added (NOT NULL) by 20261129_same_org_foreign_keys.sql and filled by its trigger.
    # Membership reads use select("*"), so an undeclared column breaks approval routing
    # (INV-F62).
    org_id: UUID | None = None

# ============================================================
# AP Approval Rules (routing engine)
# ============================================================

class ApprovalRule(TimestampedEntity):
    org_id: UUID
    name: str
    description: str | None = None
    is_active: bool = True
    priority: int = 100
    scope: ApprovalRuleScope = ApprovalRuleScope.BILL
    min_amount: Decimal | None = None
    max_amount: Decimal | None = None
    vendor_id: UUID | None = None
    department: str | None = None
    cost_center: str | None = None
    location: str | None = None
    document_type: str | None = None
    risk_level: str | None = None
    requires_po: bool | None = None
    step_number: int = 1
    step_name: str = "Approval"
    execution_mode: str = "sequential"
    approver_type: ApproverType = ApproverType.ROLE
    approver_id: UUID | None = None
    approver_role: str | None = None
    approver_group_id: UUID | None = None
    conditions: dict[str, Any] | None = None
    actions: list[dict[str, Any]] | None = None
    created_by: UUID | None = None

# ============================================================
# Payment Authorization (the payment-release control gate)
# ============================================================

class PaymentAuthorization(TimestampedEntity):
    org_id: UUID
    document_id: UUID
    status: PaymentAuthorizationStatus = PaymentAuthorizationStatus.NEEDS_REVIEW
    blocked_reasons: list[str] = Field(default_factory=list)
    checks: dict[str, Any] = Field(default_factory=dict)
    authorized_by: UUID | None = None
    authorized_at: datetime | None = None
    override_by: UUID | None = None
    override_at: datetime | None = None
    override_reason: str | None = None
    # Approved financial digest this decision was made against (INV-F46).
    financial_version: str | None = None

# ============================================================
# Invoice Comments (tagging / mentions)
# ============================================================

class InvoiceComment(DomainModel):
    id: UUID
    org_id: UUID
    document_id: UUID
    author_id: UUID
    body: str
    mentioned_user_ids: list[UUID] = Field(default_factory=list)
    created_at: datetime

# ============================================================
# Payment Instruction (the actual payment record — separate
# from PaymentAuthorization, which is the compliance gate)
# ============================================================

class PaymentInstruction(TimestampedEntity):
    org_id: UUID
    document_id: UUID
    vendor_id: UUID | None = None
    amount: Decimal
    currency: str = "USD"
    payment_method: str | None = None
    scheduled_date: date | None = None
    requested_by: UUID | None = None
    approved_by: UUID | None = None
    authorized_by: UUID | None = None
    # Approved financial digest the instruction was created from (INV-F46).
    financial_version: str | None = None
    approval_workflow_id: UUID | None = None
    provider: str | None = None
    provider_payment_id: str | None = None
    idempotency_key: str
    status: PaymentInstructionStatus = PaymentInstructionStatus.REQUESTED
    failure_reason: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)

class PaymentInstructionEvent(DomainModel):
    id: UUID
    org_id: UUID
    payment_instruction_id: UUID
    from_status: str | None = None
    to_status: str
    actor_id: UUID | None = None
    reason: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime

# ============================================================
# Vendor document requests (W-9 / bank-change verification)
# ============================================================

class VendorDocumentRequest(DomainModel):
    id: UUID
    org_id: UUID
    vendor_id: UUID
    request_type: VendorDocumentRequestType
    status: VendorDocumentRequestStatus = VendorDocumentRequestStatus.PENDING
    token: str
    requested_by: UUID | None = None
    requested_at: datetime
    submitted_at: datetime | None = None
    document_url: str | None = None
    submitted_data: dict[str, Any] = Field(default_factory=dict)
    verified_by: UUID | None = None
    verified_at: datetime | None = None
    rejection_reason: str | None = None
    expires_at: datetime
    updated_at: datetime
