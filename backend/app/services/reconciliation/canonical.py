"""Canonical source identity, exact money and deterministic digest helpers.

This module is the single authority for normalization across all four
reconciliation workflow families. It never reads or writes the database and
never treats missing evidence as zero.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation, localcontext
from typing import Any
from uuid import UUID

from app.services.ap.money import wire_decimal
from app.services.vendor.vendor_statement_service import currency_exponent

TRACKED_SOURCE_KINDS = frozenset({
    'expected_credit',
    'refund_requested',
    'refund_confirmed',
    'advance_application',
    'supplier_statement',
    'accrual_evidence',
})

EXISTING_SOURCE_TABLES = {
    'invoice': 'documents',
    'purchase_order': 'purchase_orders',
    'goods_receipt': 'goods_receipts',
    'advance': 'payments',
    'credit_note': 'vendor_credits',
}


def normalize_amount(value: Any) -> Decimal | None:
    """Exact wire decimal, preserving None/empty as missing rather than zero."""

    if value is None or value == '':
        return None
    amount = wire_decimal(value)
    if amount is None:
        return None
    if not amount.is_finite():
        raise ValueError('Reconciliation amount must be finite.')
    if amount < 0:
        raise ValueError('Reconciliation amount cannot be negative.')
    return amount


def canonical_decimal(value: Decimal | None) -> str | None:
    if value is None:
        return None
    with localcontext() as context:
        context.prec = 32
        if value == 0:
            return '0'
        text = format(value.normalize(), 'f')
    return text


def validate_currency_precision(amount: Decimal | None, currency: str | None) -> None:
    if amount is None or currency is None:
        return
    quantum = Decimal(1).scaleb(-currency_exponent(currency))
    with localcontext() as context:
        context.prec = 32
        if amount != amount.quantize(quantum):
            raise ValueError('Amount exceeds currency minor-unit precision.')


def normalize_currency(value: Any) -> str | None:
    if value is None or value == '':
        return None
    currency = str(value).strip().upper()
    if len(currency) != 3 or not currency.isalpha():
        raise ValueError('Reconciliation currency must be a three-letter ISO code.')
    return currency


def normalize_timestamp(value: Any) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, date):
        parsed = datetime(value.year, value.month, value.day, tzinfo=UTC)
    elif isinstance(value, str) and value:
        text = value.strip()
        if text.endswith('Z'):
            text = text[:-1] + '+00:00'
        parsed = datetime.fromisoformat(text)
    else:
        raise ValueError('Authoritative source timestamp is missing.')
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def normalize_date(value: Any) -> str | None:
    if value is None or value == '':
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)[:10]


def normalize_scalar(value: Any) -> Any:
    """Make nested source content deterministic and JSON-safe."""

    if value is None or isinstance(value, (bool, str, int)):
        return value
    if isinstance(value, Decimal):
        return canonical_decimal(value)
    if isinstance(value, float):
        # PostgREST serialises numeric as JSON number. Preserve exact decimal meaning.
        return canonical_decimal(normalize_amount(value))
    if isinstance(value, (datetime, date)):
        return normalize_timestamp(value).isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, dict):
        return {
            str(key): normalize_scalar(item)
            for key, item in sorted(value.items(), key=lambda pair: str(pair[0]))
        }
    if isinstance(value, (list, tuple)):
        return [normalize_scalar(item) for item in value]
    return str(value)


def content_digest(payload: dict[str, Any]) -> str:
    canonical = json.dumps(
        normalize_scalar(payload), sort_keys=True, separators=(',', ':'), allow_nan=False,
    )
    return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


@dataclass(frozen=True)
class CanonicalSource:
    """Immutable normalized view of an authoritative or tracked source row."""

    source_kind: str
    source_id: UUID
    org_id: UUID
    supplier_id: UUID
    purchase_order_id: UUID | None
    amount: Decimal | None
    currency: str | None
    observed_at: datetime
    content_sha256: str
    status: str | None = None
    reference: str | None = None
    version: str | None = None
    content: dict[str, Any] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_evidence(self):
        from app.schemas.reconciliation import SourceEvidence

        return SourceEvidence(
            source_id=self.source_id,
            source_kind=self.source_kind,
            org_id=self.org_id,
            supplier_id=self.supplier_id,
            purchase_order_id=self.purchase_order_id,
            content_sha256=self.content_sha256,
            observed_at=self.observed_at,
            amount=self.amount,
            currency=self.currency,
        )

    @property
    def monetary_authority(self) -> str:
        if self.source_kind in TRACKED_SOURCE_KINDS:
            return 'tracked_evidence_not_financial_authority'
        return 'authoritative_current_source'

    def metadata_value(self, key: str, default=None):
        value = self.metadata.get(key, default)
        return value


def build_canonical_source(
    *,
    source_kind: str,
    source_id: UUID,
    org_id: UUID,
    supplier_id: UUID,
    purchase_order_id: UUID | None,
    amount: Any,
    currency: Any,
    observed_at: Any,
    content: dict[str, Any],
    status: str | None = None,
    reference: str | None = None,
    version: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> CanonicalSource:
    parsed_amount = normalize_amount(amount)
    parsed_currency = normalize_currency(currency)
    validate_currency_precision(parsed_amount, parsed_currency)
    parsed_observed = normalize_timestamp(observed_at)
    normalized_content = normalize_scalar(content)
    digest_payload = {
        'source_kind': source_kind,
        'source_id': str(source_id),
        'org_id': str(org_id),
        'supplier_id': str(supplier_id),
        'purchase_order_id': str(purchase_order_id) if purchase_order_id else None,
        'amount': canonical_decimal(parsed_amount),
        'currency': parsed_currency,
        'observed_at': parsed_observed.isoformat(),
        'status': status,
        'reference': reference,
        'content': normalized_content,
    }
    return CanonicalSource(
        source_kind=source_kind,
        source_id=source_id,
        org_id=org_id,
        supplier_id=supplier_id,
        purchase_order_id=purchase_order_id,
        amount=parsed_amount,
        currency=parsed_currency,
        observed_at=parsed_observed,
        content_sha256=content_digest(digest_payload),
        status=status,
        reference=reference,
        version=version,
        content=normalized_content,
        metadata=normalize_scalar(metadata or {}),
    )


def as_decimal(value: Any, *, default: Decimal | None = None) -> Decimal | None:
    if value is None or value == '':
        return default
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError('Invalid decimal value in source content.') from exc
    if not amount.is_finite():
        raise ValueError('Invalid decimal value in source content.')
    return amount


def quantize_money(value: Decimal, currency: str | None) -> Decimal:
    quantum = Decimal(1).scaleb(-currency_exponent(currency))
    with localcontext() as context:
        context.prec = 40
        return value.quantize(quantum)


def parse_uuid(value: Any, label: str) -> UUID:
    try:
        return value if isinstance(value, UUID) else UUID(str(value))
    except (ValueError, TypeError, AttributeError) as exc:
        raise ValueError(f'Invalid {label}.') from exc
