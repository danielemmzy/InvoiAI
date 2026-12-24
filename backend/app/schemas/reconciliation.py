"""Immutable reconciliation evidence overlay; never a payable or settlement ledger."""

import hashlib
import json
from datetime import UTC
from decimal import Decimal, localcontext
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.ap.money import wire_decimal
from app.services.vendor.vendor_statement_service import currency_exponent

Workflow = Literal[
    'supplier_advances', 'credits_and_refunds', 'delivery_vs_invoice', 'statements_close'
]
SourceKind = Literal[
    'invoice', 'advance', 'advance_application', 'expected_credit', 'credit_note',
    'refund_requested', 'refund_confirmed', 'purchase_order', 'goods_receipt',
    'supplier_statement',
]


class SourceEvidence(BaseModel):
    model_config = ConfigDict(frozen=True, extra='forbid')

    source_id: UUID
    source_kind: SourceKind
    org_id: UUID
    supplier_id: UUID
    purchase_order_id: UUID | None = None
    content_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    observed_at: AwareDatetime
    amount: Decimal | None = Field(default=None, ge=0, max_digits=24)
    currency: str | None = Field(default=None, pattern=r'^[A-Z]{3}$')

    @field_validator('amount', mode='before')
    @classmethod
    def exact_amount(cls, value):
        return wire_decimal(value)

    @model_validator(mode='after')
    def currency_precision(self):
        if self.amount is not None and self.currency is not None:
            quantum = Decimal(1).scaleb(-currency_exponent(self.currency))
            with localcontext() as context:
                context.prec = 32
                if self.amount != self.amount.quantize(quantum):
                    raise ValueError('Amount exceeds currency minor-unit precision.')
        return self


class ReconciliationCase(BaseModel):
    model_config = ConfigDict(frozen=True, extra='forbid')

    id: UUID
    org_id: UUID
    supplier_id: UUID
    purchase_order_id: UUID | None = None
    workflow: Workflow
    revision: int = Field(ge=1, strict=True)
    evidence: tuple[SourceEvidence, ...] = Field(default_factory=tuple, max_length=500)

    @model_validator(mode='after')
    def scoped_unique_evidence(self):
        seen = set()
        for item in self.evidence:
            if item.org_id != self.org_id or item.supplier_id != self.supplier_id:
                raise ValueError('Evidence must belong to this organization and supplier.')
            if self.purchase_order_id and item.purchase_order_id not in (None, self.purchase_order_id):
                raise ValueError('Evidence must belong to this purchase order.')
            key = (item.source_kind, item.source_id)
            if key in seen:
                raise ValueError('A source identity may appear only once in a case.')
            seen.add(key)
        return self

    @property
    def evidence_version(self) -> str:
        payload = self.model_dump(mode='json')
        snapshots = []
        for item in self.evidence:
            data = item.model_dump(mode='json')
            if item.amount is not None:
                text = format(item.amount, 'f')
                data['amount'] = text.rstrip('0').rstrip('.') if '.' in text else text
                if item.amount == 0:
                    data['amount'] = '0'
            data['observed_at'] = item.observed_at.astimezone(UTC).isoformat()
            snapshots.append(data)
        payload['evidence'] = sorted(snapshots, key=lambda x: (x['source_kind'], x['source_id']))
        canonical = json.dumps(payload, sort_keys=True, separators=(',', ':'), allow_nan=False)
        return hashlib.sha256(canonical.encode()).hexdigest()


class ReconciliationPreviewRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    case: ReconciliationCase
    expected_version: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')


class ObservedAmount(BaseModel):
    source_kind: SourceKind
    currency: str
    amount: Decimal


class ReconciliationPreview(BaseModel):
    case_id: UUID
    workflow: Workflow
    evidence_version: str
    source_authority: Literal['client_submitted_unverified'] = 'client_submitted_unverified'
    read_only: Literal[True] = True
    can_apply: Literal[False] = False
    can_close: Literal[False] = False
    observed_amounts: tuple[ObservedAmount, ...]
    evidence_count: int
    missing_amount_count: int
    missing_currency_count: int
    warnings: tuple[str, ...]


class ReconciliationCitation(BaseModel):
    model_config = ConfigDict(frozen=True, extra='forbid')

    source_id: UUID
    source_kind: SourceKind
    content_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')


class ReconciliationSuggestion(BaseModel):
    model_config = ConfigDict(frozen=True, extra='forbid')

    case_id: UUID
    org_id: UUID
    supplier_id: UUID
    evidence_version: str = Field(pattern=r'^[a-f0-9]{64}$')
    summary: str = Field(min_length=1, max_length=2000)
    citations: tuple[ReconciliationCitation, ...] = Field(min_length=1, max_length=50)
    source_authority: Literal['ai_suggestion_unverified'] = 'ai_suggestion_unverified'
    auto_writeback: Literal[False] = False


class SourceReference(BaseModel):
    model_config = ConfigDict(extra='forbid')

    source_kind: SourceKind
    source_id: UUID


class CurrentSourceValidationRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    supplier_id: UUID
    purchase_order_id: UUID | None = None
    sources: tuple[SourceReference, ...] = Field(min_length=1, max_length=500)
    expected_version: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')


class CaseReviewValidationRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    expected_version: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')
    review_action: Literal['inspect', 'acknowledge_review_only', 'request_evidence'] = 'inspect'
    note: str | None = Field(default=None, max_length=2000)
