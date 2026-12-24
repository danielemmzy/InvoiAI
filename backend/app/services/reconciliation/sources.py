"""Authoritative current-source loading and validation for reconciliation.

Only existing organization-scoped source tables are loaded, by caller supplied
IDs, through :class:`ReconciliationStore`. A successful validation proves the
caller saw the current normalized rows at this instant; it is NOT a durable
review, lock, allocation, posting or accounting authority.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.services.reconciliation.canonical import (
    CanonicalSource,
    build_canonical_source,
    canonical_decimal,
    content_digest,
    normalize_timestamp,
)
from app.services.reconciliation.store import ReconciliationStore

CURRENT_SOURCE_KINDS = {
    "invoice": "documents",
    "purchase_order": "purchase_orders",
    "goods_receipt": "goods_receipts",
    "advance": "payments",
    "credit_note": "vendor_credits",
}

_MATERIAL_FIELDS = {
    "invoice": (
        "id", "org_id", "vendor_id", "document_type", "document_number",
        "document_date", "due_date", "currency", "total_amount", "amount_paid",
        "amount_due", "payment_terms", "payment_method", "ap_status",
        "match_status", "purchase_order_id", "goods_receipt_id",
        "purchase_order_ids", "goods_receipt_ids", "is_archived",
        "created_at", "updated_at", "metadata",
    ),
    "purchase_order": (
        "id", "org_id", "vendor_id", "po_number", "description", "amount",
        "currency", "issued_date", "expiry_date", "is_open", "status",
        "matched_amount", "created_at", "updated_at", "metadata",
    ),
    "goods_receipt": (
        "id", "org_id", "vendor_id", "purchase_order_id", "receipt_number",
        "received_at", "status", "source", "external_id", "notes",
        "voided_at", "void_reason", "created_at", "updated_at",
    ),
    "advance": (
        "id", "org_id", "vendor_id", "document_id", "payment_number",
        "external_id", "provider", "payment_method", "amount", "currency",
        "payment_date", "status", "reference", "synced_at", "created_at",
        "updated_at", "metadata",
    ),
    "credit_note": (
        "id", "org_id", "vendor_id", "credit_number", "reason", "amount",
        "remaining_amount", "currency", "issued_at", "expires_at", "status",
        "notes", "cancelled_at", "cancellation_reason", "created_at",
        "updated_at",
    ),
}


class SourceNotFound(LookupError):
    """The source does not exist in the caller's exact organization scope."""


class SourceUnsupported(ValueError):
    """The requested kind has no authoritative current-source table."""


class SourceValidationError(ValueError):
    """A source row exists but cannot be normalized safely."""


def _first(row: dict, *keys: str):
    for key in keys:
        value = row.get(key)
        if value not in (None, ""):
            return value
    return None


def _uuid_or_none(value: Any) -> UUID | None:
    if value in (None, ""):
        return None
    try:
        return UUID(str(value))
    except (ValueError, TypeError, AttributeError) as exc:
        raise SourceValidationError("Source identity is malformed.") from exc


def _document_purchase_order_id(row: dict) -> UUID | None:
    direct = _uuid_or_none(row.get("purchase_order_id"))
    if direct is not None:
        return direct
    values = row.get("purchase_order_ids")
    if isinstance(values, (list, tuple)) and len(values) == 1:
        return _uuid_or_none(values[0])
    return None


def _observed_at(row: dict, *keys: str) -> Any:
    value = _first(row, *keys)
    if value is None:
        raise SourceValidationError("Authoritative source timestamp is missing.")
    return normalize_timestamp(value)


_MONEY_FIELDS = frozenset({
    "total_amount", "amount_paid", "amount_due", "amount",
    "remaining_amount", "matched_amount",
})


def material_content(kind: str, row: dict) -> dict:
    fields = _MATERIAL_FIELDS[kind]
    content = {field: row.get(field) for field in fields if field in row}
    # Decimal-equivalent wire forms ("1250" vs "1250.00") bind the same digest.
    from app.services.reconciliation.canonical import canonical_decimal, normalize_amount
    for field in _MONEY_FIELDS & content.keys():
        value = content[field]
        if value not in (None, ""):
            content[field] = canonical_decimal(normalize_amount(value))
    return content


def canonical_from_row(kind: str, row: dict, org_id: UUID, *, extra_content: dict | None = None) -> CanonicalSource:
    if kind not in CURRENT_SOURCE_KINDS:
        raise SourceUnsupported(kind)
    row_org = _uuid_or_none(row.get("org_id"))
    if row_org != org_id:
        raise SourceNotFound(kind)
    source_id = _uuid_or_none(row.get("id"))
    supplier_id = _uuid_or_none(row.get("vendor_id"))
    if source_id is None or supplier_id is None:
        raise SourceValidationError("Source organization, supplier or identity is missing.")

    if kind == "invoice":
        doc_type = row.get("document_type")
        if doc_type not in (None, "", "invoice"):
            raise SourceNotFound(kind)
        po_id = _document_purchase_order_id(row)
        amount = row.get("total_amount")
        currency = row.get("currency")
        observed = _observed_at(row, "created_at", "updated_at", "document_date")
        reference = row.get("document_number")
        status = row.get("ap_status")
    elif kind == "purchase_order":
        po_id = source_id
        amount = row.get("amount")
        currency = row.get("currency")
        observed = _observed_at(row, "created_at", "updated_at", "issued_date")
        reference = row.get("po_number")
        status = row.get("status")
    elif kind == "goods_receipt":
        po_id = _uuid_or_none(row.get("purchase_order_id"))
        amount = None
        currency = row.get("currency")
        observed = _observed_at(row, "created_at", "updated_at", "received_at")
        reference = row.get("receipt_number")
        status = row.get("status")
    elif kind == "advance":
        po_id = None
        amount = row.get("amount")
        currency = row.get("currency")
        observed = _observed_at(row, "created_at", "updated_at", "payment_date")
        reference = row.get("payment_number") or row.get("external_id") or row.get("reference")
        status = row.get("status")
    elif kind == "credit_note":
        po_id = None
        amount = row.get("amount")
        currency = row.get("currency")
        observed = _observed_at(row, "created_at", "updated_at", "issued_at")
        reference = row.get("credit_number")
        status = row.get("status")
    else:  # pragma: no cover - guarded above
        raise SourceUnsupported(kind)

    try:
        content = material_content(kind, row)
        if extra_content:
            content = {**content, **extra_content}
        version_material = {
            "updated_at": row.get("updated_at"),
            "created_at": row.get("created_at"),
            "status": status,
        }
        return build_canonical_source(
            source_kind=kind,
            source_id=source_id,
            org_id=org_id,
            supplier_id=supplier_id,
            purchase_order_id=po_id,
            amount=amount,
            currency=currency,
            observed_at=observed,
            content=content,
            status=status,
            reference=str(reference) if reference not in (None, "") else None,
            version=content_digest(version_material),
            metadata={
                "table": CURRENT_SOURCE_KINDS[kind],
                "row_updated_at": row.get("updated_at"),
                "document_type": row.get("document_type"),
            },
        )
    except ValueError as exc:
        if isinstance(exc, SourceValidationError):
            raise
        raise SourceValidationError(str(exc)) from exc


def evidence_set_digest(
    *,
    org_id: UUID,
    supplier_id: UUID,
    purchase_order_id: UUID | None,
    sources: list[CanonicalSource] | tuple[CanonicalSource, ...],
) -> str:
    ordered = sorted(sources, key=lambda item: (item.source_kind, str(item.source_id)))
    payload = {
        "org_id": str(org_id),
        "supplier_id": str(supplier_id),
        "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
        "sources": [
            {
                "source_kind": item.source_kind,
                "source_id": str(item.source_id),
                "supplier_id": str(item.supplier_id),
                "purchase_order_id": str(item.purchase_order_id) if item.purchase_order_id else None,
                "content_sha256": item.content_sha256,
                "amount": canonical_decimal(item.amount),
                "currency": item.currency,
                "observed_at": item.observed_at.astimezone(UTC).isoformat(),
                "status": item.status,
                "reference": item.reference,
            }
            for item in ordered
        ],
    }
    return content_digest(payload)


class SourceLoader:
    def __init__(self, store: ReconciliationStore):
        self.store = store

    async def _verify_vendor_and_po(
        self, org_id: UUID, supplier_id: UUID, purchase_order_id: UUID | None,
    ) -> dict:
        vendor = await self.store.get_vendor(org_id, supplier_id)
        if vendor is None:
            raise SourceNotFound("supplier")
        if purchase_order_id is not None:
            po = await self.store.get_purchase_order(org_id, purchase_order_id)
            if po is None or str(po.get("vendor_id")) != str(supplier_id):
                raise SourceNotFound("purchase_order")
        return vendor

    async def load_source(
        self,
        source_kind: str,
        source_id: UUID,
        *,
        org_id: UUID,
        supplier_id: UUID | None = None,
        purchase_order_id: UUID | None = None,
    ) -> CanonicalSource:
        if source_kind not in CURRENT_SOURCE_KINDS:
            raise SourceUnsupported(source_kind)
        table = CURRENT_SOURCE_KINDS[source_kind]
        row = await self.store.get_by_id(table, org_id, source_id)
        if row is None:
            raise SourceNotFound(source_kind)
        try:
            source = canonical_from_row(source_kind, row, org_id)
        except SourceValidationError:
            raise
        if supplier_id is not None and source.supplier_id != supplier_id:
            raise SourceNotFound(source_kind)
        if purchase_order_id is not None and source.purchase_order_id != purchase_order_id:
            raise SourceNotFound(source_kind)
        await self._verify_vendor_and_po(org_id, source.supplier_id, source.purchase_order_id)
        if source_kind == "goods_receipt":
            lines, _ = await self.store.list_goods_receipt_lines([str(source_id)])
            source = canonical_from_row(
                source_kind, row, org_id, extra_content={"lines": lines},
            )
        elif source_kind == "purchase_order":
            lines, _ = await self.store.list_purchase_order_lines(org_id, [str(source_id)])
            source = canonical_from_row(
                source_kind, row, org_id, extra_content={"lines": lines},
            )
        elif source_kind == "credit_note":
            applications, _ = await self.store.list_vendor_credit_applications_for_credit(
                org_id, source_id,
            )
            source = canonical_from_row(
                source_kind, row, org_id, extra_content={"applications": applications},
            )
        return source

    async def validate_sources(
        self,
        *,
        org_id: UUID,
        supplier_id: UUID,
        purchase_order_id: UUID | None,
        references: list[dict],
        expected_version: str | None,
    ) -> dict:
        from app.services.reconciliation.errors import (
            SourceScopeError, VersionConflict,
        )

        if expected_version is None:
            raise SourceValidationError("expected_version is required.")
        await self._verify_vendor_and_po(org_id, supplier_id, purchase_order_id)

        seen: set[tuple[str, str]] = set()
        sources: list[CanonicalSource] = []
        for ref in references:
            kind = ref["source_kind"]
            source_id = ref["source_id"]
            key = (kind, str(source_id))
            if key in seen:
                raise SourceValidationError("Duplicate reconciliation source reference.")
            seen.add(key)
            try:
                source = await self.load_source(
                    kind,
                    source_id,
                    org_id=org_id,
                    supplier_id=supplier_id,
                    purchase_order_id=purchase_order_id,
                )
            except SourceNotFound as exc:
                raise SourceScopeError("Reconciliation source not found.") from exc
            sources.append(source)

        digest = evidence_set_digest(
            org_id=org_id,
            supplier_id=supplier_id,
            purchase_order_id=purchase_order_id,
            sources=sources,
        )
        if digest != expected_version:
            raise VersionConflict("The current source evidence version changed.")
        return {
            "contract_version": "v1",
            "scope": {
                "org_id": str(org_id),
                "supplier_id": str(supplier_id),
                "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
            },
            "evidence_version": digest,
            "source_authority": "authoritative_current_source",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "validation_is_not_lock": True,
            "validation_is_not_review_persistence": True,
            "validated_at": datetime.now(UTC).isoformat(),
            "sources": [
                _source_document(source) for source in sorted(
                    sources, key=lambda item: (item.source_kind, str(item.source_id))
                )
            ],
        }


def _source_document(source: CanonicalSource) -> dict:
    return {
        "source_kind": source.source_kind,
        "source_id": str(source.source_id),
        "supplier_id": str(source.supplier_id),
        "purchase_order_id": str(source.purchase_order_id) if source.purchase_order_id else None,
        "currency": source.currency,
        "amount": canonical_decimal(source.amount),
        "status": source.status,
        "reference": source.reference,
        "observed_at": source.observed_at.astimezone(UTC).isoformat(),
        "content_sha256": source.content_sha256,
        "monetary_authority": source.monetary_authority,
        "evidence": source.to_evidence().model_dump(mode="json"),
    }
