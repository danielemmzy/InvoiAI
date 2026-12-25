"""Deterministic, read-only reconciliation workflow calculators.

All four families read existing organization-scoped tables and derive review-only
cases. Nothing in this module calculates a new payable, accrual, journal, refund,
allocation or period close. Missing evidence remains ``None``/unknown, currencies
are never converted, and already-recorded invoice payments are never subtracted
from a second time.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime, time
from decimal import Decimal, localcontext
from typing import Any
from uuid import UUID, uuid5

from app.services.reconciliation.canonical import (
    CanonicalSource,
    canonical_decimal,
    content_digest,
    normalize_amount,
    normalize_currency,
    normalize_timestamp,
    quantize_money,
)
from app.services.reconciliation.sources import (
    SourceLoader,
    SourceNotFound,
    SourceValidationError,
    canonical_from_row,
)
from app.services.reconciliation.store import ReconciliationStore
from app.services.vendor.vendor_statement_service import SUCCESSFUL_PAYMENT_STATUSES

CASE_NAMESPACE = UUID("8d0e2e44-6d47-5b8d-9a15-52b0d0359d6a")
INACTIVE_PAYMENT_STATUSES = frozenset({
    "failed", "cancelled", "canceled", "void", "voided", "reversed",
    "declined", "error",
})
CONFIRMED_RECEIPT_STATUSES = frozenset({"confirmed", "complete"})
PRO_FORMA_MARKERS = frozenset({
    "pro_forma", "proforma", "deposit_request", "advance_request",
})

EMPTY_STATE = "unavailable"
KNOWN_ZERO = "known_zero"


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _money_str(value: Decimal | None, currency: str | None = None) -> str | None:
    if value is None:
        return None
    if currency:
        return format(quantize_money(value, currency), 'f')
    return canonical_decimal(value)


def _quantity_str(value: Decimal | None) -> str | None:
    return canonical_decimal(value)


def _normalize_date_bound(value: str | date | datetime | None, *, end: bool = False) -> datetime | None:
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        parsed = value if value.tzinfo else value.replace(tzinfo=UTC)
        return parsed.astimezone(UTC)
    if isinstance(value, date):
        parsed_date = value
    else:
        text = str(value)
        if len(text) == 10:
            parsed_date = date.fromisoformat(text)
        else:
            return normalize_timestamp(text)
    return datetime.combine(
        parsed_date, time(23, 59, 59, 999999) if end else time(0, 0, 0, tzinfo=UTC),
        tzinfo=UTC,
    )


def _row_observed(row: dict, keys: tuple[str, ...]) -> datetime | None:
    for key in keys:
        value = row.get(key)
        if value not in (None, ""):
            try:
                return normalize_timestamp(value)
            except ValueError:
                return None
    return None


def _row_event_date(row: dict, keys: tuple[str, ...]) -> date | None:
    observed = _row_observed(row, keys)
    return observed.date() if observed else None


def _parse_uuid(value: Any) -> UUID | None:
    if value in (None, ""):
        return None
    try:
        return value if isinstance(value, UUID) else UUID(str(value))
    except (ValueError, TypeError, AttributeError):
        return None


def _safe_currency(value: Any) -> str | None:
    try:
        return normalize_currency(value)
    except ValueError:
        return None


def _safe_amount(value: Any) -> Decimal | None:
    try:
        return normalize_amount(value)
    except ValueError:
        return None


def _finding(code: str, message: str) -> dict:
    return {"code": code, "message": message}


def _csv_safe(value: Any) -> Any:
    if value is None:
        return ""
    text = str(value)
    if text[:1] in {"=", "+", "-", "@", "\t", "\r"}:
        return "'" + text
    return text


def _is_proforma_document(doc: dict) -> bool:
    metadata = doc.get("metadata")
    marker = None
    if isinstance(metadata, dict):
        marker = (
            metadata.get("reconciliation_source_type")
            or metadata.get("evidence_type")
            or metadata.get("document_subtype")
        )
    marker_text = str(marker or "").strip().lower()
    doc_type_text = str(doc.get("document_type") or "").strip().lower()
    return marker_text in PRO_FORMA_MARKERS or doc_type_text in PRO_FORMA_MARKERS


def _case_reference(prefix: str, number: Any, source_id: Any) -> str:
    if number not in (None, ""):
        text = str(number).strip().replace(" ", "-")
        if text:
            return text if text.upper().startswith(f"{prefix}-") else f"{prefix}-{text}"
    suffix = str(source_id).replace("-", "")[:8].upper()
    return f"{prefix}-{suffix}"


def _case_id(
    *, org_id: UUID, workflow: str, primary_kind: str, primary_id: Any, discriminator: str = "",
) -> UUID:
    return uuid5(
        CASE_NAMESPACE,
        f"{org_id}:{workflow}:{primary_kind}:{primary_id}:{discriminator}",
    )


def _source_payload(source: CanonicalSource) -> dict:
    return source.to_evidence().model_dump(mode="json")


def _new_case(
    *,
    org_id: UUID,
    workflow: str,
    case_type: str,
    primary_source: CanonicalSource,
    sources: list[CanonicalSource],
    supplier_id: UUID,
    supplier_name: str | None,
    purchase_order_id: UUID | None,
    reference: str,
    title: str,
    currency: str | None,
    amount: Decimal | None,
    amount_state: str,
    status: str,
    requires_review: bool,
    unresolved: bool,
    findings: list[dict],
    unresolved_items: list[str],
    details: dict,
    primary_date: date | None = None,
    discriminator: str = "",
) -> dict:
    # Deduplicate by (source_kind, source_id), keeping deterministic order.
    unique: dict[tuple[str, str], CanonicalSource] = {}
    for source in [primary_source, *sources]:
        unique[(source.source_kind, str(source.source_id))] = source
    ordered = [unique[key] for key in sorted(unique)]
    digest = content_digest({
        "workflow": workflow,
        "case_type": case_type,
        "org_id": str(org_id),
        "supplier_id": str(supplier_id),
        "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
        "primary_source_kind": primary_source.source_kind,
        "primary_source_id": str(primary_source.source_id),
        "currency": currency,
        "amount": canonical_decimal(amount),
        "amount_state": amount_state,
        "status": status,
        "findings": findings,
        "unresolved_items": unresolved_items,
        "details": details,
        "sources": [
            {
                "source_kind": source.source_kind,
                "source_id": str(source.source_id),
                "content_sha256": source.content_sha256,
                "amount": canonical_decimal(source.amount),
                "currency": source.currency,
                "observed_at": source.observed_at.isoformat(),
            }
            for source in ordered
        ],
    })
    observed_at = max(source.observed_at for source in ordered)
    return {
        "id": str(_case_id(
            org_id=org_id,
            workflow=workflow,
            primary_kind=primary_source.source_kind,
            primary_id=primary_source.source_id,
            discriminator=discriminator or case_type,
        )),
        "org_id": str(org_id),
        "supplier_id": str(supplier_id),
        "supplier_name": supplier_name,
        "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
        "workflow": workflow,
        "case_type": case_type,
        "reference": reference,
        "title": title,
        "currency": currency,
        "amount": _money_str(amount, currency),
        "amount_state": amount_state,
        "status": status,
        "requires_review": requires_review,
        "unresolved": unresolved,
        "evidence_version": digest,
        "source_authority": "authoritative_current_source_read",
        "read_only": True,
        "can_apply": False,
        "can_close": False,
        "allowed_actions": ["inspect_evidence", "validate_review"],
        "findings": findings,
        "unresolved_items": unresolved_items,
        "details": details,
        "primary_source_kind": primary_source.source_kind,
        "primary_source_id": str(primary_source.source_id),
        "primary_date": primary_date.isoformat() if primary_date else None,
        "observed_at": observed_at.isoformat(),
        "evidence": [_source_payload(source) for source in ordered],
    }


def _per_currency_bucket(
    entries: list[tuple[str | None, Decimal | None, str]],
    *,
    bucket_state: str,
    state_reason: str | None = None,
    currency_filter: str | None = None,
    case_count: int | None = 0,
) -> tuple[dict, list[dict]]:
    """Group known amounts by currency; never sum across currencies or coerce None."""

    grouped: dict[str, Decimal] = {}
    known_rows: dict[str, int] = {}
    missing_currency = 0
    for currency, amount, _state in entries:
        if currency is None:
            missing_currency += 1
            continue
        if currency_filter and currency != currency_filter:
            continue
        known_rows[currency] = known_rows.get(currency, 0) + 1
        if amount is None:
            continue
        with localcontext() as ctx:
            ctx.prec = 40
            grouped[currency] = grouped.get(currency, Decimal("0")) + amount

    by_currency: list[dict] = []
    if currency_filter:
        ordered_currencies = [currency_filter]
    else:
        ordered_currencies = sorted(known_rows)
    for currency in ordered_currencies:
        amount = grouped.get(currency)
        rows_for_currency = known_rows.get(currency, 0)
        if amount is not None:
            amount = quantize_money(amount, currency)
            entry_state = bucket_state
        elif rows_for_currency == 0:
            amount = Decimal("0.00")
            amount = quantize_money(amount, currency)
            entry_state = KNOWN_ZERO
        else:
            amount = None
            entry_state = "unknown"
        by_currency.append({
            "currency": currency,
            "amount": _money_str(amount, currency),
            "state": entry_state,
        })
    if missing_currency and currency_filter is None:
        by_currency.append({
            "currency": None,
            "amount": None,
            "state": "unavailable",
            "reason": "missing_or_invalid_currency",
            "source_count": missing_currency,
        })

    scoped_known_rows = sum(known_rows.values())
    relevant_rows = scoped_known_rows + missing_currency
    has_known_amount = bool(grouped)
    missing_amount = scoped_known_rows > successful_known_rows(entries, currency_filter, grouped)
    resulting_state = bucket_state
    resulting_reason = state_reason
    if relevant_rows == 0:
        resulting_state = KNOWN_ZERO
        resulting_reason = "complete_read_no_matching_records"
    elif not has_known_amount:
        resulting_state = "unavailable"
        resulting_reason = "no_confirmed_amount_in_available_records"
    elif missing_amount or missing_currency:
        resulting_state = "partial"
        resulting_reason = "some_sources_missing_amount_or_currency"
    result = {
        "state": resulting_state,
        "reason": resulting_reason,
        "case_count": case_count,
        "by_currency": by_currency,
        "additive_across_currencies": False,
    }
    if missing_currency:
        result["missing_currency_source_count"] = missing_currency
    return result, by_currency


def successful_known_rows(
    entries: list[tuple[str | None, Decimal | None, str]],
    currency_filter: str | None,
    grouped: dict[str, Decimal],
) -> int:
    """Count scoped rows contributing a known amount without double counting."""

    count = 0
    for currency, amount, _state in entries:
        if currency is None:
            continue
        if currency_filter and currency != currency_filter:
            continue
        if amount is not None:
            count += 1
    return count


class DatasetTruncated(RuntimeError):
    pass


class ReconciliationService:
    def __init__(self, db=None):
        self.store = ReconciliationStore(db)
        self.loader = SourceLoader(self.store)

    # ------------------------------------------------------------------ scope
    async def _verify_scope(
        self, org_id: UUID, *, supplier_id: UUID | None, purchase_order_id: UUID | None,
    ) -> None:
        if supplier_id is not None:
            if await self.store.get_vendor(org_id, supplier_id) is None:
                raise SourceNotFound("supplier")
        if purchase_order_id is not None:
            po = await self.store.get_purchase_order(org_id, purchase_order_id)
            if po is None:
                raise SourceNotFound("purchase_order")
            if supplier_id is not None and str(po.get("vendor_id")) != str(supplier_id):
                raise SourceNotFound("purchase_order")

    @staticmethod
    def _in_scope(
        *,
        scope_supplier_id: UUID | None,
        scope_purchase_order_id: UUID | None,
        supplier_id: Any,
        purchase_order_id: Any,
    ) -> bool:
        """True only when a source row belongs to the exact requested scope.

        Case generation already skips out-of-scope rows, so the money entries a
        bucket sums and the cases its count describes always come from the same
        cohort. A row with no supplier/PO identity never matches a supplier/PO
        scope; it stays visible only in the organization-wide read.
        """
        if scope_supplier_id is not None and str(supplier_id) != str(scope_supplier_id):
            return False
        if scope_purchase_order_id is not None:
            if purchase_order_id is None or str(purchase_order_id) != str(scope_purchase_order_id):
                return False
        return True

    async def _load_dataset(self, org_id: UUID) -> dict:
        warnings: list[str] = []
        truncated = False
        docs, t = await self.store.list_documents(org_id)
        truncated |= t
        pos, t = await self.store.list_purchase_orders(org_id)
        truncated |= t
        po_ids = [str(row.get("id")) for row in pos if row.get("id")]
        po_lines, t = await self.store.list_purchase_order_lines(org_id, po_ids)
        truncated |= t
        receipts, t = await self.store.list_goods_receipts(org_id)
        truncated |= t
        receipt_ids = [str(row.get("id")) for row in receipts if row.get("id")]
        receipt_lines, t = await self.store.list_goods_receipt_lines(receipt_ids)
        truncated |= t
        payments, t = await self.store.list_payments(org_id)
        truncated |= t
        payment_allocations, t = await self.store.list_payment_allocations(org_id)
        truncated |= t
        credits, t = await self.store.list_vendor_credits(org_id)
        truncated |= t
        credit_apps, t = await self.store.list_vendor_credit_applications(org_id)
        truncated |= t
        credit_events, t = await self.store.list_vendor_credit_events(org_id)
        truncated |= t
        vendors, t = await self.store.list_vendors(org_id)
        truncated |= t
        if truncated:
            warnings.append("source_collection_truncated_at_read_bound")
        return {
            "org_id": org_id,
            "vendors": vendors,
            "documents": docs,
            "purchase_orders": pos,
            "purchase_order_lines": po_lines,
            "goods_receipts": receipts,
            "goods_receipt_lines": receipt_lines,
            "payments": payments,
            "payment_allocations": payment_allocations,
            "vendor_credits": credits,
            "vendor_credit_applications": credit_apps,
            "vendor_credit_events": credit_events,
            "truncated": truncated,
            "warnings": warnings,
        }

    # --------------------------------------------------------------- sources
    def _document_source(self, doc: dict, org_id: UUID) -> CanonicalSource | None:
        try:
            return canonical_from_row("invoice", doc, org_id)
        except (SourceValidationError, ValueError):
            return None

    def _payment_source(self, row: dict, org_id: UUID) -> CanonicalSource | None:
        try:
            return canonical_from_row("advance", row, org_id)
        except (SourceValidationError, ValueError):
            return None

    def _credit_source(
        self, row: dict, org_id: UUID, applications: list[dict],
    ) -> CanonicalSource | None:
        try:
            return canonical_from_row(
                "credit_note", row, org_id,
                extra_content={"applications": applications},
            )
        except (SourceValidationError, ValueError):
            return None

    def _receipt_source(
        self, row: dict, org_id: UUID, lines: list[dict],
    ) -> CanonicalSource | None:
        try:
            return canonical_from_row(
                "goods_receipt", row, org_id, extra_content={"lines": lines},
            )
        except (SourceValidationError, ValueError):
            return None

    def _po_source(self, row: dict, org_id: UUID) -> CanonicalSource | None:
        try:
            return canonical_from_row("purchase_order", row, org_id)
        except (SourceValidationError, ValueError):
            return None

    # ------------------------------------------------------------- advances
    def _advance_cases(
        self,
        *,
        org_id: UUID,
        dataset: dict,
        vendor_names: dict[str, str],
        currency_filter: str | None,
        period_start: date | None,
        period_end: date | None,
        scope_supplier_id: UUID | None = None,
        scope_purchase_order_id: UUID | None = None,
    ) -> dict:
        warnings: list[str] = []
        cases: list[dict] = []
        bucket_entries: list[tuple[str | None, Decimal | None, str]] = []
        requested_entries: list[tuple[str | None, Decimal | None, str]] = []
        documents = dataset["documents"]
        payments = dataset["payments"]
        invoices = [
            doc for doc in documents
            if str(doc.get("document_type") or "invoice") == "invoice"
            and not doc.get("is_archived")
        ]
        invoices_by_id = {str(doc.get("id")): doc for doc in invoices}
        allocations_by_payment: dict[str, list[dict]] = defaultdict(list)
        for allocation in dataset.get("payment_allocations", []):
            if allocation.get("payment_id"):
                allocations_by_payment[str(allocation.get("payment_id"))].append(allocation)
        candidate_invoices: dict[tuple[str, str], list[dict]] = defaultdict(list)
        for doc in invoices:
            if _is_proforma_document(doc):
                continue
            supplier_key = doc.get("vendor_id")
            doc_currency = _safe_currency(doc.get("currency"))
            if supplier_key and doc_currency:
                candidate_invoices[(str(supplier_key), doc_currency)].append(doc)
        invoice_payment_totals: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
        payment_linked_invoices: set[str] = set()
        for payment in payments:
            doc_id = payment.get("document_id")
            if doc_id and str(doc_id) in invoices_by_id:
                payment_linked_invoices.add(str(payment.get("id")))
                amount = _safe_amount(payment.get("amount"))
                if amount is not None:
                    invoice_payment_totals[str(doc_id)] += amount

        # Explicit pro forma / deposit request classification, never inferred from a name.
        for doc in invoices:
            metadata = doc.get("metadata") or {}
            marker = None
            if isinstance(metadata, dict):
                marker = (
                    metadata.get("reconciliation_source_type")
                    or metadata.get("evidence_type")
                    or metadata.get("document_subtype")
                )
            marker_text = str(marker or "").strip().lower()
            doc_type_text = str(doc.get("document_type") or "").strip().lower()
            is_request = marker_text in PRO_FORMA_MARKERS or doc_type_text in PRO_FORMA_MARKERS
            if not is_request:
                continue
            source = self._document_source(doc, org_id)
            if source is None:
                warnings.append("pro_forma_request_missing_supplier_or_timestamp")
                continue
            supplier_id = source.supplier_id
            currency = source.currency
            if currency_filter and currency != currency_filter:
                continue
            event_date = _row_event_date(doc, ("document_date", "created_at"))
            if not self._within_period(event_date, period_start, period_end):
                continue
            if not self._in_scope(
                scope_supplier_id=scope_supplier_id,
                scope_purchase_order_id=scope_purchase_order_id,
                supplier_id=source.supplier_id,
                purchase_order_id=None,
            ):
                continue
            amount = source.amount
            amount_state = "requested_not_paid" if amount is not None else "unknown"
            status = "review" if currency and amount is not None else "awaiting_evidence"
            findings = [
                _finding("pro_forma_or_deposit_request_not_payment",
                         "A pro forma/deposit request is not recorded cash or a final bill."),
                _finding("no_payment_created_by_classification",
                         "Read-only classification does not create a payment."),
            ]
            if currency is None:
                findings.append(_finding("missing_currency", "Request currency is missing."))
            candidate_advance_rows: list[dict] = []
            for candidate in payments:
                if str(candidate.get("status") or "").strip().lower() in INACTIVE_PAYMENT_STATUSES:
                    continue
                if candidate.get("document_id"):
                    continue
                candidate_source = self._payment_source(candidate, org_id)
                if candidate_source is None:
                    continue
                if candidate_source.supplier_id == supplier_id and candidate_source.currency == currency:
                    candidate_advance_rows.append({
                        "payment_id": str(candidate_source.source_id),
                        "payment_number": candidate.get("payment_number"),
                        "recorded_amount": _money_str(candidate_source.amount, candidate_source.currency),
                        "payment_status": candidate.get("status"),
                    })
            candidate_advance_rows.sort(key=lambda row: row["payment_id"])
            if candidate_advance_rows:
                findings.append(_finding(
                    "candidate_recorded_advances_not_allocated",
                    "Recorded advance candidates are listed for review only; no allocation is proposed.",
                ))
            case = _new_case(
                org_id=org_id,
                workflow="supplier_advances",
                case_type="pro_forma_request",
                primary_source=source,
                sources=[source],
                supplier_id=supplier_id,
                supplier_name=vendor_names.get(str(supplier_id)),
                purchase_order_id=source.purchase_order_id,
                reference=_case_reference("PF", doc.get("document_number"), source.source_id),
                title="Pro forma / deposit request",
                currency=currency,
                amount=amount,
                amount_state=amount_state,
                status=status,
                requires_review=True,
                unresolved=True,
                findings=findings,
                unresolved_items=["requested_deposit_without_recorded_payment"],
                details={
                    "requested_amount": _money_str(amount, currency),
                    "payment_recorded": False,
                    "availability": "requested_not_paid",
                    "accounting_mapping": "unknown",
                    "candidate_recorded_advance_count": len(candidate_advance_rows),
                    "candidate_recorded_advance_ids": [
                        row["payment_id"] for row in candidate_advance_rows
                    ],
                    "multiple_candidate_advances": len(candidate_advance_rows) > 1,
                    "candidate_advances": candidate_advance_rows,
                },
                primary_date=event_date,
            )
            cases.append(case)
            requested_entries.append((currency, amount, amount_state))

        def analyze_allocations(payment: dict, source: CanonicalSource) -> dict | None:
            rows = allocations_by_payment.get(str(payment.get("id")), [])
            if not rows:
                return None
            payment_currency = source.currency
            total = Decimal("0")
            details_rows: list[dict] = []
            finding_codes: set[str] = set()
            missing_amount = False
            currency_mismatch = False
            target_unverified = False
            over_allocated = False
            missing_payment_currency = payment_currency is None
            target_ids: list[str] = []
            for row in sorted(rows, key=lambda item: str(item.get("id") or "")):
                raw_amount = row.get("allocated_amount")
                if raw_amount in (None, ""):
                    raw_amount = row.get("amount")
                allocated = _safe_amount(raw_amount)
                doc_id = row.get("document_id")
                target = invoices_by_id.get(str(doc_id)) if doc_id else None
                row_currency = (
                    _safe_currency(row.get("currency"))
                    if row.get("currency") not in (None, "") else payment_currency
                )
                target_currency = _safe_currency(target.get("currency")) if target else None
                row_issues: list[str] = []
                if allocated is None:
                    missing_amount = True
                    finding_codes.add("allocation_amount_missing")
                    row_issues.append("allocation_amount_missing")
                else:
                    total += allocated
                if row_currency != payment_currency:
                    currency_mismatch = True
                    finding_codes.add("allocation_currency_mismatch")
                    row_issues.append("allocation_currency_differs_from_payment")
                if target is None:
                    target_unverified = True
                    finding_codes.add("allocation_target_invoice_unverified")
                    row_issues.append("allocation_target_invoice_not_visible")
                else:
                    target_ids.append(str(target.get("id")))
                    if str(target.get("vendor_id")) != str(source.supplier_id):
                        target_unverified = True
                        finding_codes.add("allocation_target_invoice_unverified")
                        row_issues.append("allocation_target_supplier_mismatch")
                    if target_currency != payment_currency:
                        currency_mismatch = True
                        finding_codes.add("allocation_currency_mismatch")
                        row_issues.append("allocation_target_currency_mismatch")
                    if _is_proforma_document(target):
                        target_unverified = True
                        finding_codes.add("allocation_target_invoice_unverified")
                        row_issues.append("allocation_target_is_pro_forma_request")
                details_rows.append({
                    "allocation_id": str(row.get("id")) if row.get("id") else None,
                    "document_id": str(doc_id) if doc_id else None,
                    "amount": _money_str(allocated, payment_currency),
                    "currency": row_currency,
                    "target_invoice_verified": bool(target) and (
                        str(target.get("vendor_id")) == str(source.supplier_id)
                    ),
                    "issues": row_issues,
                })
            if source.amount is not None and not missing_amount and total > source.amount:
                over_allocated = True
                finding_codes.add("allocation_total_exceeds_payment_amount")
            remainder = None
            if (
                source.amount is not None
                and not missing_amount
                and not over_allocated
                and not currency_mismatch
                and not target_unverified
                and not missing_payment_currency
            ):
                remainder = source.amount - total
            finding_messages = {
                "allocation_amount_missing": "An allocation row has no usable allocated amount.",
                "allocation_currency_mismatch": "Allocation or target invoice currency differs from the recorded payment currency.",
                "allocation_target_invoice_unverified": "An allocation target cannot be verified as a visible invoice for this supplier and organization.",
                "allocation_total_exceeds_payment_amount": "Recorded allocations exceed the recorded payment amount.",
            }
            findings = [
                _finding(code, finding_messages[code])
                for code in sorted(finding_codes)
            ]
            unresolved = []
            if finding_codes:
                unresolved.append("verify_recorded_payment_allocations")
            details = {
                "allocation_count": len(rows),
                "recorded_allocations_total": (
                    None if missing_amount else _money_str(total, payment_currency)
                ),
                "unapplied_remainder": _money_str(remainder, payment_currency),
                "allocation_target_invoice_ids": sorted(set(target_ids)),
                "allocation_target_invoice_count": len(set(target_ids)),
                "allocations_are_not_settlement_proof": True,
                "payment_allocations": details_rows,
            }
            return {
                "details": details,
                "remainder": remainder,
                "issue_codes": sorted(finding_codes),
                "findings": findings,
                "unresolved": unresolved,
            }

        candidate_payments: list[tuple[dict, CanonicalSource]] = []
        for payment in payments:
            status_text = str(payment.get("status") or "").strip().lower()
            if status_text in INACTIVE_PAYMENT_STATUSES:
                continue
            source = self._payment_source(payment, org_id)
            if source is None:
                warnings.append("advance_payment_missing_supplier_or_timestamp")
                continue
            if currency_filter and source.currency != currency_filter:
                if source.currency is None:
                    warnings.append("advance_payment_missing_currency")
                continue
            event_date = _row_event_date(payment, ("payment_date", "created_at"))
            if not self._within_period(event_date, period_start, period_end):
                continue
            if not self._in_scope(
                scope_supplier_id=scope_supplier_id,
                scope_purchase_order_id=scope_purchase_order_id,
                supplier_id=source.supplier_id,
                purchase_order_id=None,
            ):
                continue
            payment_allocations = allocations_by_payment.get(str(payment.get("id")), [])
            if str(payment.get("id")) in payment_linked_invoices:
                # Already recorded against an existing bill in this organization.
                # Never surface it as unapplied or subtract it a second time.
                if payment_allocations:
                    allocation = analyze_allocations(payment, source)
                    cases.append(_new_case(
                        org_id=org_id,
                        workflow="supplier_advances",
                        case_type="payment_link_allocation_conflict",
                        primary_source=source,
                        sources=[source],
                        supplier_id=source.supplier_id,
                        supplier_name=vendor_names.get(str(source.supplier_id)),
                        purchase_order_id=None,
                        reference=_case_reference(
                            "ADV", payment.get("payment_number"), source.source_id,
                        ),
                        title="Payment link and allocation records conflict",
                        currency=source.currency,
                        amount=None,
                        amount_state="recorded_payment_link_allocation_conflict",
                        status="awaiting_evidence",
                        requires_review=True,
                        unresolved=True,
                        findings=[
                            _finding(
                                "payment_linked_to_invoice_and_allocated",
                                "Payment is linked to a visible invoice and also carries allocation rows.",
                            ),
                            _finding(
                                "conflicting_payment_allocation_records",
                                "Conflicting payment link/allocation evidence is not netted twice; review is required.",
                            ),
                            *(allocation["findings"] if allocation else []),
                        ],
                        unresolved_items=["reconcile_payment_link_and_allocations"],
                        details={
                            "linked_invoice_id": str(payment.get("document_id")),
                            "payment_status": payment.get("status"),
                            "bank_clearance_proven": False,
                            "no_double_netting": True,
                            **(allocation["details"] if allocation else {}),
                        },
                        primary_date=event_date,
                    ))
                continue
            if payment.get("document_id"):
                # Linked to a document not in the visible invoice collection: uncertain.
                amount = source.amount
                findings = [
                    _finding("linked_document_not_visible_as_invoice",
                             "The payment reference cannot be verified as an invoice in this organization scope."),
                    _finding("already_netted_review_required",
                             "Do not subtract this recorded payment again until linkage is reviewed."),
                ]
                allocation = analyze_allocations(payment, source)
                if allocation:
                    findings.extend(allocation["findings"])
                    findings.append(_finding(
                        "allocation_rows_with_unverified_payment_link",
                        "Allocation rows exist while the payment document link is unverified; no netting is calculated.",
                    ))
                case = _new_case(
                    org_id=org_id,
                    workflow="supplier_advances",
                    case_type="advance_link_unverified",
                    primary_source=source,
                    sources=[source],
                    supplier_id=source.supplier_id,
                    supplier_name=vendor_names.get(str(source.supplier_id)),
                    purchase_order_id=None,
                    reference=_case_reference("ADV", payment.get("payment_number"), source.source_id),
                    title="Recorded payment with unverified document link",
                    currency=source.currency,
                    amount=amount,
                    amount_state="recorded_payment_link_unverified",
                    status="awaiting_evidence",
                    requires_review=True,
                    unresolved=True,
                    findings=findings,
                    unresolved_items=["verify_linked_document_identity"],
                    details={
                        "document_id": str(payment.get("document_id")),
                        "payment_status": payment.get("status"),
                        "bank_clearance_proven": False,
                        "unapplied_advance_not_established": True,
                        **(allocation["details"] if allocation else {}),
                    },
                    primary_date=event_date,
                )
                cases.append(case)
                continue
            candidate_payments.append((payment, source))

        # Duplicate detection by provider external id or payment number, same supplier/amount/currency.
        duplicate_groups: dict[tuple, list[tuple[dict, CanonicalSource]]] = defaultdict(list)
        for payment, source in candidate_payments:
            keys = []
            provider = payment.get("provider")
            external_id = payment.get("external_id")
            if external_id:
                keys.append(("external", str(provider or ""), str(external_id)))
            number = payment.get("payment_number")
            if number:
                keys.append(("number", str(number)))
            for key in keys:
                duplicate_groups[(str(source.supplier_id), key, source.currency, _money_str(source.amount, source.currency))].append((payment, source))
        duplicate_ids: set[str] = set()
        for members in duplicate_groups.values():
            if len(members) > 1:
                for _, source in members:
                    duplicate_ids.add(str(source.source_id))

        # Invoice payment presence per supplier/currency/PO helps flag already-netted review.
        invoices_with_payments = [
            invoices_by_id[doc_id] for doc_id in payment_linked_invoices if doc_id in invoices_by_id
        ]

        for payment, source in candidate_payments:
            supplier_id = source.supplier_id
            currency = source.currency
            amount = source.amount
            source_id = str(source.source_id)
            is_duplicate = source_id in duplicate_ids
            status_text = str(payment.get("status") or "").strip().lower()
            cleared_ledger_status = status_text in SUCCESSFUL_PAYMENT_STATUSES
            findings = [
                _finding("recorded_payment_not_bank_clearance",
                         "A payments row is recorded evidence, not proof of bank clearance."),
                _finding("unapplied_advance_requires_review",
                         "No live allocation is performed; actual availability needs human review."),
            ]
            unresolved_items = ["confirm_advance_availability_and_application"]
            amount_state = "recorded_advance"
            case_status = "review"
            if amount is None:
                amount_state = "unknown"
                case_status = "awaiting_evidence"
                findings.append(_finding("missing_amount", "Recorded payment amount is missing."))
                unresolved_items.append("supply_recorded_amount")
            if currency is None:
                amount_state = "recorded_missing_currency"
                case_status = "awaiting_evidence"
                findings.append(_finding("missing_currency", "Recorded payment currency is missing."))
                unresolved_items.append("supply_recorded_currency")
            if not cleared_ledger_status:
                findings.append(_finding(
                    "payment_status_not_in_successful_allowlist",
                    "Payment status is not in the existing successful-payment allow-list.",
                ))
            if is_duplicate:
                findings.append(_finding(
                    "duplicate_advance_evidence",
                    "Another payment row carries the same external/provider or payment number identity.",
                ))
                case_status = "awaiting_evidence"
                unresolved_items.append("resolve_duplicate_payment_record")
            matching_netted = [
                inv for inv in invoices_with_payments
                if str(inv.get("vendor_id")) == str(supplier_id)
                and _safe_currency(inv.get("currency")) == currency
            ]
            if matching_netted:
                findings.append(_finding(
                    "possible_already_netted_invoice_present",
                    "An invoice from this supplier already has recorded payments; no second netting is calculated.",
                ))
                unresolved_items.append("check_already_netted_invoice")

            allocation = analyze_allocations(payment, source)
            case_amount = amount
            bucket_amount = amount
            if allocation is not None:
                findings.extend(allocation["findings"])
                unresolved_items.extend(allocation["unresolved"])
                if allocation["issue_codes"]:
                    amount_state = "allocation_review_required"
                    case_status = "awaiting_evidence"
                    case_amount = None
                    bucket_amount = None
                else:
                    remainder = allocation["remainder"]
                    case_amount = remainder
                    bucket_amount = remainder
                    if remainder == 0:
                        amount_state = "fully_allocated_recorded_payment"
                    else:
                        amount_state = "partially_allocated_recorded_payment"
                    findings.append(_finding(
                        "recorded_allocation_not_settlement_proof",
                        "Recorded payment allocation rows are evidence only, not bank clearance or settlement authority.",
                    ))
            candidate_invoice_rows = (
                candidate_invoices.get((str(supplier_id), currency), []) if currency else []
            )
            candidate_invoice_rows = sorted(
                candidate_invoice_rows, key=lambda doc: str(doc.get("id") or ""),
            )
            if len(candidate_invoice_rows) > 1 and allocation is None:
                findings.append(_finding(
                    "multiple_candidate_invoices_not_allocated",
                    "Multiple visible invoices could match this recorded payment; no allocation is proposed.",
                ))

            details = {
                "recorded_amount": _money_str(amount, currency),
                "payment_status": payment.get("status"),
                "cleared_success_status": cleared_ledger_status,
                "bank_clearance_proven": False,
                "document_id": None,
                "linked_invoice_id": None,
                "proposed_allocation": None,
                "proposed_payable": None,
                "no_double_netting": True,
                "duplicate_of_same_identity": is_duplicate,
                "candidate_invoice_count": len(candidate_invoice_rows),
                "candidate_invoice_ids": [
                    str(doc.get("id")) for doc in candidate_invoice_rows
                ],
                "multiple_candidate_invoices": len(candidate_invoice_rows) > 1,
                "candidate_invoices": [
                    {
                        "invoice_id": str(doc.get("id")),
                        "document_number": doc.get("document_number"),
                        "total_amount": _money_str(_safe_amount(doc.get("total_amount")), currency),
                        "amount_due": _money_str(_safe_amount(doc.get("amount_due")), currency),
                    }
                    for doc in candidate_invoice_rows
                ],
                **(allocation["details"] if allocation else {}),
            }
            case = _new_case(
                org_id=org_id,
                workflow="supplier_advances",
                case_type="recorded_advance",
                primary_source=source,
                sources=[source],
                supplier_id=supplier_id,
                supplier_name=vendor_names.get(str(supplier_id)),
                purchase_order_id=None,
                reference=_case_reference("ADV", payment.get("payment_number"), source.source_id),
                title="Recorded advance candidate",
                currency=currency,
                amount=case_amount,
                amount_state=amount_state,
                status=case_status,
                requires_review=True,
                unresolved=True,
                findings=findings,
                unresolved_items=unresolved_items,
                details=details,
                primary_date=_row_event_date(payment, ("payment_date", "created_at")),
            )
            cases.append(case)
            if is_duplicate:
                # Exclude all members of an ambiguous duplicate group from known totals;
                # the bucket becomes partial and evidence remains visible in cases.
                continue
            if allocation is not None and not allocation["issue_codes"] and bucket_amount == 0:
                # Fully allocated recorded payment: no unapplied balance remains.
                continue
            bucket_entries.append((currency, bucket_amount, amount_state))

        return {
            "cases": cases,
            "warnings": warnings,
            "buckets": {
                "unapplied_advances": (bucket_entries, "recorded_not_confirmed_available",
                                       "recorded_unlinked_payments_not_bank_or_ledger_confirmed"),
                "requested_not_paid_advances": (requested_entries, "requested_not_paid",
                                                "pro_forma_or_deposit_requests_not_payment"),
            },
            "duplicate_amounts_excluded": bool(duplicate_ids),
        }

    # --------------------------------------------------------------- credits
    def _credit_cases(
        self,
        *,
        org_id: UUID,
        dataset: dict,
        vendor_names: dict[str, str],
        currency_filter: str | None,
        period_start: date | None,
        period_end: date | None,
        scope_supplier_id: UUID | None = None,
        scope_purchase_order_id: UUID | None = None,
    ) -> dict:
        warnings: list[str] = []
        cases: list[dict] = []
        apps_by_credit: dict[str, list[dict]] = defaultdict(list)
        for app in dataset["vendor_credit_applications"]:
            apps_by_credit[str(app.get("vendor_credit_id"))].append(app)
        events_by_credit: dict[str, list[dict]] = defaultdict(list)
        for event in dataset.get("vendor_credit_events", []):
            events_by_credit[str(event.get("vendor_credit_id"))].append(event)
        documents_by_id = {
            str(doc.get("id")): doc
            for doc in dataset["documents"]
            if doc.get("id")
        }
        known_recorded_event_types = frozenset({"created", "applied_to_bill", "cancelled"})

        for credit in dataset["vendor_credits"]:
            applications = apps_by_credit.get(str(credit.get("id")), [])
            source = self._credit_source(credit, org_id, applications)
            if source is None:
                warnings.append("credit_note_missing_supplier_or_timestamp")
                continue
            if currency_filter and source.currency != currency_filter:
                if source.currency is None:
                    warnings.append("credit_note_missing_currency")
                continue
            event_date = _row_event_date(credit, ("issued_at", "created_at"))
            if not self._within_period(event_date, period_start, period_end):
                continue
            if not self._in_scope(
                scope_supplier_id=scope_supplier_id,
                scope_purchase_order_id=scope_purchase_order_id,
                supplier_id=source.supplier_id,
                purchase_order_id=None,
            ):
                continue
            amount = source.amount
            currency = source.currency
            remaining = _safe_amount(credit.get("remaining_amount"))
            applied_sum: Decimal | None = Decimal("0")
            app_currency_problem = False
            app_amount_problem = False
            app_target_problem = False
            application_target_ids: list[str] = []
            for app in applications:
                app_amount = _safe_amount(app.get("amount"))
                app_currency = _safe_currency(app.get("currency"))
                if app_amount is None:
                    app_amount_problem = True
                else:
                    applied_sum += app_amount
                if app_currency != currency:
                    app_currency_problem = True
                target_doc = documents_by_id.get(str(app.get("document_id")))
                if target_doc is None:
                    app_target_problem = True
                else:
                    application_target_ids.append(str(target_doc.get("id")))
                    if str(target_doc.get("vendor_id")) != str(source.supplier_id):
                        app_target_problem = True
                    if _safe_currency(target_doc.get("currency")) != currency:
                        app_target_problem = True
                    if str(target_doc.get("document_type") or "invoice") != "invoice":
                        app_target_problem = True
                    if target_doc.get("is_archived"):
                        app_target_problem = True
            if app_amount_problem or app_currency_problem:
                applied_sum = None
            events = sorted(
                events_by_credit.get(str(credit.get("id")), []),
                key=lambda row: (str(row.get("created_at") or ""), str(row.get("id") or "")),
            )
            event_summaries = [
                {
                    "event_id": str(event.get("id")) if event.get("id") else None,
                    "event_type": event.get("event_type"),
                    "observed_at": (
                        normalize_timestamp(event.get("created_at")).isoformat()
                        if event.get("created_at") else None
                    ),
                    "details_sha256": content_digest(event.get("details") or {}),
                    "authority": "recorded_credit_event_not_refund_or_cash_authority",
                }
                for event in events
            ]
            event_types = sorted({
                str(event.get("event_type"))
                for event in events
                if event.get("event_type") not in (None, "")
            })
            non_authoritative_event_types = [
                event_type for event_type in event_types
                if event_type not in known_recorded_event_types
            ]
            status_text = str(credit.get("status") or "").strip().lower()
            findings = [
                _finding("booked_credit_not_cash",
                         "A credit note is booked credit evidence, not expected cash or a refund."),
                _finding("no_ap_netting_calculated",
                         "The reconciliation case does not reduce AP or apply the credit."),
            ]
            unresolved_items = ["review_credit_remaining_or_refund_evidence"]
            case_status = "review"
            amount_state = "booked_credit_note"
            evidence_issue = False
            if amount is None or currency is None:
                evidence_issue = True
                case_status = "awaiting_evidence"
                amount_state = "unknown" if amount is None else "booked_credit_missing_currency"
                if amount is None:
                    findings.append(_finding("missing_amount", "Credit note amount is missing."))
                    unresolved_items.append("supply_credit_amount")
                if currency is None:
                    findings.append(_finding("missing_currency", "Credit note currency is missing."))
                    unresolved_items.append("supply_credit_currency")
            if remaining is None:
                evidence_issue = True
                case_status = "awaiting_evidence"
                findings.append(_finding("missing_remaining_credit",
                                         "Recorded remaining credit is missing, not zero."))
                unresolved_items.append("supply_credit_remaining")
            if app_currency_problem:
                evidence_issue = True
                case_status = "awaiting_evidence"
                findings.append(_finding("credit_application_currency_mismatch_or_missing",
                                         "Application currency differs or is missing; exact sum withheld."))
                unresolved_items.append("verify_application_currency")
            if app_amount_problem:
                evidence_issue = True
                case_status = "awaiting_evidence"
                findings.append(_finding("credit_application_amount_missing",
                                         "At least one application amount is missing."))
                unresolved_items.append("verify_application_amount")
            if app_target_problem:
                evidence_issue = True
                case_status = "awaiting_evidence"
                findings.append(_finding(
                    "credit_application_target_unverified",
                    "A credit application target is missing, archived or does not match this supplier/currency.",
                ))
                unresolved_items.append("verify_credit_application_target_invoice")
            if non_authoritative_event_types:
                findings.append(_finding(
                    "recorded_credit_event_not_refund_authority",
                    "Recorded credit event types outside created/applied_to_bill/cancelled are not authoritative refund or cash evidence.",
                ))
                unresolved_items.append("obtain_authoritative_refund_or_return_evidence")
            if amount is not None and remaining is not None and applied_sum is not None and not app_currency_problem:
                if amount - applied_sum != remaining:
                    evidence_issue = True
                    findings.append(_finding(
                        "credit_balance_evidence_mismatch",
                        "Recorded remaining credit does not equal amount minus recorded applications.",
                    ))
                    case_status = "awaiting_evidence"
                    unresolved_items.append("reconcile_credit_balance_evidence")
            if status_text in {"applied", "cancelled", "expired"}:
                if status_text == "expired":
                    findings.append(_finding("credit_status_expired", "Credit status is recorded as expired."))
                if not evidence_issue:
                    if status_text == "applied":
                        case_status = "confirmed"
                        unresolved_items = []
                    elif status_text == "cancelled":
                        case_status = "resolved"
                    else:
                        case_status = "awaiting_evidence"
            if status_text in {"applied"}:
                credit_lifecycle_state = "applied"
            elif status_text in {"cancelled", "canceled"}:
                credit_lifecycle_state = "cancelled"
            elif status_text in {"expired"}:
                credit_lifecycle_state = "expired"
            elif status_text in {"open", "partially_applied"}:
                credit_lifecycle_state = "booked"
            else:
                credit_lifecycle_state = "unknown"
            details = {
                "recorded_credit_amount": _money_str(amount, currency),
                "recorded_remaining_amount": _money_str(remaining, currency),
                "recorded_applications_total": _money_str(applied_sum, currency),
                "application_count": len(applications),
                "application_target_invoice_ids": sorted(set(application_target_ids)),
                "application_targets_verified": not app_target_problem,
                "credit_number": credit.get("credit_number"),
                "credit_status": credit.get("status"),
                "credit_lifecycle_state": credit_lifecycle_state,
                "refund_lifecycle_state": "unavailable_no_authoritative_refund_source",
                "recorded_credit_event_count": len(events),
                "recorded_credit_event_types": event_types,
                "recorded_credit_events": event_summaries,
                "recorded_credit_events_are_not_refund_authority": True,
                "refund_requested": None,
                "refund_confirmed": None,
                "cash_received_proven": False,
            }
            case = _new_case(
                org_id=org_id,
                workflow="credits_and_refunds",
                case_type="booked_credit",
                primary_source=source,
                sources=[source],
                supplier_id=source.supplier_id,
                supplier_name=vendor_names.get(str(source.supplier_id)),
                purchase_order_id=None,
                reference=_case_reference("CR", credit.get("credit_number"), source.source_id),
                title="Booked credit note",
                currency=currency,
                amount=amount,
                amount_state=amount_state,
                status=case_status,
                requires_review=case_status != "resolved",
                unresolved=bool(unresolved_items),
                findings=findings,
                unresolved_items=unresolved_items,
                details=details,
                primary_date=event_date,
            )
            cases.append(case)

        return {
            "cases": cases,
            "warnings": warnings,
            "buckets": {
                # Authoritative expected-credit/refund claims are absent from the existing schema.
                "expected_credits_refunds": None,
                "tracked_refund_evidence": ([], "unavailable",
                                            "no_authoritative_refund_source_table"),
            },
        }

    # -------------------------------------------------------------- delivery
    def _delivery_cases(
        self,
        *,
        org_id: UUID,
        dataset: dict,
        vendor_names: dict[str, str],
        currency_filter: str | None,
        period_start: date | None,
        period_end: date | None,
        scope_supplier_id: UUID | None = None,
        scope_purchase_order_id: UUID | None = None,
    ) -> dict:
        warnings: list[str] = []
        cases: list[dict] = []
        grni_entries: list[tuple[str | None, Decimal | None, str]] = []
        inr_entries: list[tuple[str | None, Decimal | None, str]] = []
        commitment_entries: list[tuple[str | None, Decimal | None, str]] = []
        unvalued_received = False
        partial_commitments = False

        pos = dataset["purchase_orders"]
        po_lines_by_po: dict[str, list[dict]] = defaultdict(list)
        po_line_by_id: dict[str, dict] = {}
        for line in dataset["purchase_order_lines"]:
            po_id = str(line.get("purchase_order_id"))
            po_lines_by_po[po_id].append(line)
            if line.get("id"):
                po_line_by_id[str(line.get("id"))] = line

        receipts_by_po: dict[str, list[dict]] = defaultdict(list)
        voided_receipts_by_po: dict[str, list[dict]] = defaultdict(list)
        for receipt in dataset["goods_receipts"]:
            po_key = str(receipt.get("purchase_order_id")) if receipt.get("purchase_order_id") else None
            if receipt.get("voided_at"):
                if po_key:
                    voided_receipts_by_po[po_key].append(receipt)
                continue
            if po_key:
                receipts_by_po[po_key].append(receipt)
        receipt_lines_by_receipt: dict[str, list[dict]] = defaultdict(list)
        for line in dataset["goods_receipt_lines"]:
            receipt_lines_by_receipt[str(line.get("goods_receipt_id"))].append(line)

        invoices = [
            doc for doc in dataset["documents"]
            if str(doc.get("document_type") or "invoice") == "invoice"
            and not doc.get("is_archived")
            and not _is_proforma_document(doc)
        ]
        invoices_by_po: dict[str, list[dict]] = defaultdict(list)
        multi_po_invoices: list[tuple[dict, list[str]]] = []
        for invoice in invoices:
            po_ids: list[str] = []
            direct = invoice.get("purchase_order_id")
            if direct:
                po_ids.append(str(direct))
            for extra in invoice.get("purchase_order_ids") or []:
                if extra and str(extra) not in po_ids:
                    po_ids.append(str(extra))
            if len(po_ids) > 1:
                multi_po_invoices.append((invoice, po_ids))
            elif len(po_ids) == 1:
                invoices_by_po[po_ids[0]].append(invoice)

        # Multi-PO invoices cannot be safely attributed to one PO without double counting.
        for invoice, po_ids in multi_po_invoices:
            source = self._document_source(invoice, org_id)
            if source is None:
                warnings.append("invoice_missing_supplier_or_timestamp")
                continue
            currency = source.currency
            if currency_filter and currency != currency_filter:
                continue
            if not self._in_scope(
                scope_supplier_id=scope_supplier_id,
                scope_purchase_order_id=scope_purchase_order_id,
                supplier_id=source.supplier_id,
                purchase_order_id=None,
            ):
                # A multi-PO invoice carries no single PO identity, so it is excluded
                # from a PO-scoped read instead of being attributed to one PO.
                continue
            event_date = _row_event_date(invoice, ("document_date", "created_at"))
            if not self._within_period(event_date, period_start, period_end):
                continue
            case = _new_case(
                org_id=org_id,
                workflow="delivery_vs_invoice",
                case_type="invoice_multi_po_allocation_unavailable",
                primary_source=source,
                sources=[source],
                supplier_id=source.supplier_id,
                supplier_name=vendor_names.get(str(source.supplier_id)),
                purchase_order_id=None,
                reference=_case_reference("INR", invoice.get("document_number"), source.source_id),
                title="Invoice linked to multiple purchase orders",
                currency=currency,
                amount=None,
                amount_state="unknown_unallocated",
                status="awaiting_evidence",
                requires_review=True,
                unresolved=True,
                findings=[
                    _finding("multiple_purchase_orders_on_invoice",
                             "Invoice total is not attributed to one PO without line allocation evidence."),
                    _finding("no_double_accrual_or_ap_authorization",
                             "Read-only case does not create an accrual or payable."),
                ],
                unresolved_items=["allocate_invoice_to_po_lines"],
                details={
                    "purchase_order_ids": po_ids,
                    "invoice_total": _money_str(source.amount, currency),
                    "existing_accrual": {"status": "unknown", "amount": None},
                },
                primary_date=event_date,
            )
            cases.append(case)

        def receipt_valuation(po: dict, po_lines: list[dict]):
            po_receipts = receipts_by_po.get(str(po.get("id")), [])
            accepted_qty_total = Decimal("0")
            value = Decimal("0")
            missing_qty = False
            missing_price = False
            inferred_qty = False
            draft_receipts = 0
            used_receipts: list[tuple[dict, list[dict]]] = []
            for receipt in po_receipts:
                receipt_status = str(receipt.get("status") or "").strip().lower()
                if receipt_status not in CONFIRMED_RECEIPT_STATUSES:
                    draft_receipts += 1
                    continue
                lines = receipt_lines_by_receipt.get(str(receipt.get("id")), [])
                if not lines:
                    missing_qty = True
                    used_receipts.append((receipt, lines))
                    continue
                used_receipts.append((receipt, lines))
                for line in lines:
                    qty = _safe_amount(line.get("quantity_accepted"))
                    if qty is None:
                        received = _safe_amount(line.get("quantity_received"))
                        rejected = _safe_amount(line.get("quantity_rejected")) or Decimal("0")
                        if received is not None:
                            qty = received - rejected
                            inferred_qty = True
                        else:
                            missing_qty = True
                            continue
                    if qty < 0:
                        missing_qty = True
                        continue
                    accepted_qty_total += qty
                    price = _safe_amount(line.get("unit_price"))
                    if price is None:
                        po_line = po_line_by_id.get(str(line.get("purchase_order_line_id")))
                        if po_line is not None:
                            price = _safe_amount(po_line.get("unit_price"))
                    if price is None:
                        missing_price = True
                        continue
                    value += qty * price
            return {
                "receipts": used_receipts,
                "accepted_qty": accepted_qty_total,
                "value": None if (missing_qty or missing_price) else value,
                "known_value": value,
                "missing_qty": missing_qty,
                "missing_price": missing_price,
                "inferred_qty": inferred_qty,
                "draft_receipts": draft_receipts,
                "voided_receipts": len(voided_receipts_by_po.get(str(po.get("id")), [])),
                "has_confirmed_receipts": bool(used_receipts),
            }

        for po in pos:
            po_id = str(po.get("id"))
            source_po = self._po_source(po, org_id)
            if source_po is None:
                warnings.append("purchase_order_missing_supplier_or_timestamp")
                continue
            supplier_id = source_po.supplier_id
            currency = source_po.currency
            if currency_filter and currency != currency_filter:
                if currency is None:
                    warnings.append("purchase_order_missing_currency")
                continue
            if not self._in_scope(
                scope_supplier_id=scope_supplier_id,
                scope_purchase_order_id=scope_purchase_order_id,
                supplier_id=supplier_id,
                purchase_order_id=source_po.purchase_order_id,
            ):
                continue
            po_lines = po_lines_by_po.get(po_id, [])
            valuation = receipt_valuation(po, po_lines)

            linked_invoices = invoices_by_po.get(po_id, [])
            invoice_total = Decimal("0")
            invoice_currency_issue = False
            invoice_amount_issue = False
            invoice_sources: list[tuple[dict, CanonicalSource]] = []
            unreadable_invoices: list[dict] = []
            for invoice in linked_invoices:
                inv_source = self._document_source(invoice, org_id)
                if inv_source is None:
                    unreadable_invoices.append({
                        "invoice_id": str(invoice.get("id")),
                        "document_number": invoice.get("document_number"),
                        "reason": "missing_or_invalid_supplier_amount_currency_or_timestamp",
                    })
                    continue
                if inv_source.supplier_id != supplier_id:
                    unreadable_invoices.append({
                        "invoice_id": str(inv_source.source_id),
                        "document_number": invoice.get("document_number"),
                        "reason": "supplier_does_not_match_purchase_order",
                    })
                    continue
                invoice_sources.append((invoice, inv_source))

            # Duplicate invoice relationships on the same PO must not be summed twice.
            invoice_groups: dict[tuple, list[tuple[dict, CanonicalSource]]] = defaultdict(list)
            for invoice, inv_source in invoice_sources:
                number_key = str(invoice.get("document_number") or "").strip().lower()
                if not number_key:
                    continue
                invoice_groups[(
                    str(inv_source.supplier_id),
                    number_key,
                    inv_source.currency,
                    canonical_decimal(inv_source.amount),
                )].append((invoice, inv_source))
            duplicate_groups = [
                members for members in invoice_groups.values() if len(members) > 1
            ]
            duplicate_invoice_ids = sorted({
                str(inv_source.source_id)
                for members in duplicate_groups
                for _, inv_source in members
            })
            if duplicate_groups:
                invoice_amount_issue = True
                event_date = _row_event_date(po, ("issued_date", "created_at"))
                if self._within_period(event_date, period_start, period_end):
                    duplicate_sources = [
                        inv_source
                        for members in duplicate_groups
                        for _, inv_source in members
                    ]
                    cases.append(_new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="duplicate_invoice_relationship_review",
                        primary_source=source_po,
                        sources=[source_po, *duplicate_sources],
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("INR", po.get("po_number"), po.get("id")),
                        title="Duplicate invoice relationship on purchase order",
                        currency=currency,
                        amount=None,
                        amount_state="duplicate_invoice_evidence_not_summed",
                        status="awaiting_evidence",
                        requires_review=True,
                        unresolved=True,
                        findings=[
                            _finding(
                                "duplicate_invoice_relationship",
                                "Multiple invoice rows share supplier, number, currency and amount on this PO; totals are withheld rather than double counted.",
                            ),
                            _finding(
                                "no_duplicate_liability_created",
                                "Duplicate invoice rows do not create a second payable or accrual.",
                            ),
                        ],
                        unresolved_items=["resolve_duplicate_invoice_relationships"],
                        details={
                            "duplicate_invoice_ids": duplicate_invoice_ids,
                            "duplicate_group_count": len(duplicate_groups),
                            "existing_accrual": {"status": "unknown", "amount": None},
                        },
                        discriminator="duplicate_invoice_relationship_review",
                        primary_date=event_date,
                    ))
            duplicate_source_ids = set(duplicate_invoice_ids)
            for invoice, inv_source in invoice_sources:
                if str(inv_source.source_id) in duplicate_source_ids:
                    continue
                if inv_source.currency != currency:
                    invoice_currency_issue = True
                if inv_source.amount is None:
                    invoice_amount_issue = True
                elif inv_source.currency == currency:
                    invoice_total += inv_source.amount
                else:
                    invoice_amount_issue = True
            if unreadable_invoices:
                warnings.append("linked_invoice_evidence_unavailable")
                event_date = _row_event_date(po, ("issued_date", "created_at"))
                if self._within_period(event_date, period_start, period_end):
                    case = _new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="linked_invoice_evidence_unavailable",
                        primary_source=source_po,
                        sources=[source_po],
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("INR", po.get("po_number"), po.get("id")),
                        title="Linked invoice evidence unavailable",
                        currency=currency,
                        amount=None,
                        amount_state="unknown",
                        status="awaiting_evidence",
                        requires_review=True,
                        unresolved=True,
                        findings=[
                            _finding("linked_invoice_unreadable",
                                     "A linked invoice could not be bound to authoritative current source."),
                            _finding("no_conversion_or_inference",
                                     "No amount or currency is inferred for unreadable invoice evidence."),
                        ],
                        unresolved_items=["supply_authoritative_invoice_source"],
                        details={
                            "unavailable_invoices": unreadable_invoices,
                            "existing_accrual": {"status": "unknown", "amount": None},
                        },
                        primary_date=event_date,
                    )
                    cases.append(case)

            # Open commitments are separate from GRNI/INR and never summed with them.
            po_status = str(po.get("status") or "").strip().lower()
            is_open = bool(po.get("is_open", True)) and po_status not in {
                "closed", "cancelled", "canceled", "void", "voided",
            }
            is_cancelled_or_closed = (
                po_status in {"closed", "cancelled", "canceled", "void", "voided"}
                or not bool(po.get("is_open", True))
            )
            if is_cancelled_or_closed and (
                linked_invoices or valuation["has_confirmed_receipts"] or valuation["voided_receipts"]
            ):
                event_date = _row_event_date(po, ("issued_date", "created_at"))
                if self._within_period(event_date, period_start, period_end):
                    activity_findings = [
                        _finding(
                            "cancelled_or_closed_po_has_activity",
                            "A cancelled/closed purchase order still has linked invoice or receipt evidence.",
                        ),
                        _finding(
                            "no_open_commitment_for_non_open_po",
                            "No open commitment is counted for this non-open purchase order.",
                        ),
                    ]
                    if valuation["voided_receipts"]:
                        activity_findings.append(_finding(
                            "voided_receipts_excluded_from_valuation",
                            "Voided receipt rows are counted but never valued or treated as accepted delivery.",
                        ))
                    cases.append(_new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="cancelled_or_closed_po_activity",
                        primary_source=source_po,
                        sources=[source_po],
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("PO", po.get("po_number"), po.get("id")),
                        title="Cancelled or closed purchase order with activity",
                        currency=currency,
                        amount=None,
                        amount_state="non_open_po_activity_review",
                        status="review",
                        requires_review=True,
                        unresolved=True,
                        findings=activity_findings,
                        unresolved_items=[
                            "review_invoice_and_receipt_evidence_against_non_open_po",
                        ],
                        details={
                            "po_status": po.get("status"),
                            "is_open": bool(po.get("is_open", True)),
                            "linked_invoice_ids": [
                                str(inv.get("id")) for inv in linked_invoices
                            ],
                            "confirmed_receipt_present": valuation["has_confirmed_receipts"],
                            "voided_receipt_count": valuation["voided_receipts"],
                            "open_commitment_excluded": True,
                            "existing_accrual": {"status": "unknown", "amount": None},
                        },
                        primary_date=event_date,
                    ))
            if is_open:
                if source_po.amount is None or currency is None:
                    partial_commitments = True
                    warnings.append("open_commitment_missing_amount_or_currency")
                elif valuation["has_confirmed_receipts"]:
                    if valuation["value"] is None:
                        partial_commitments = True
                    else:
                        remaining = max(source_po.amount - valuation["value"], Decimal("0"))
                        commitment_entries.append((currency, remaining, "estimated_remaining_commitment"))
                else:
                    commitment_entries.append((currency, source_po.amount, "estimated_open_commitment"))

            # All linked invoices with no accepted receipt: invoiced-not-received.
            if linked_invoices and not valuation["has_confirmed_receipts"]:
                for invoice, inv_source in invoice_sources:
                    event_date = _row_event_date(invoice, ("document_date", "created_at"))
                    if not self._within_period(event_date, period_start, period_end):
                        continue
                    if inv_source.amount is None or inv_source.currency is None:
                        findings = [
                            _finding("invoice_evidence_incomplete",
                                     "Linked invoice amount or currency is missing; no zero is substituted."),
                            _finding("no_accepted_goods_receipt_in_available_records",
                                     "No confirmed receipt lines were found for this PO in available records."),
                            _finding("existing_accrual_unknown",
                                     "Existing accrual status is unknown; no accrual is created."),
                        ]
                        case = _new_case(
                            org_id=org_id,
                            workflow="delivery_vs_invoice",
                            case_type="invoice_evidence_incomplete",
                            primary_source=inv_source,
                            sources=[inv_source, source_po],
                            supplier_id=supplier_id,
                            supplier_name=vendor_names.get(str(supplier_id)),
                            purchase_order_id=_parse_uuid(po.get("id")),
                            reference=_case_reference("INR", invoice.get("document_number"), inv_source.source_id),
                            title="Invoiced, not received, with incomplete invoice evidence",
                            currency=inv_source.currency,
                            amount=None,
                            amount_state="unknown",
                            status="awaiting_evidence",
                            requires_review=True,
                            unresolved=True,
                            findings=findings,
                            unresolved_items=["supply_invoice_amount_and_currency", "verify_delivery_or_receipt_missing"],
                            details={
                                "invoice_total": None,
                                "accepted_quantity": _quantity_str(valuation["accepted_qty"]),
                                "receipt_status": "not_found_in_available_records",
                                "existing_accrual": {"status": "unknown", "amount": None},
                                "po_currency": currency,
                            },
                            primary_date=event_date,
                        )
                        cases.append(case)
                        continue
                    findings = [
                        _finding("no_accepted_goods_receipt_in_available_records",
                                 "No confirmed receipt lines were found for this PO in available records."),
                        _finding("existing_accrual_unknown",
                                 "Existing accrual status is unknown; no accrual is created."),
                        _finding("partial_delivery_and_completeness_caveat",
                                 "Absence from available records is a review signal, not proof no goods arrived."),
                    ]
                    if inv_source.currency != currency:
                        findings.append(_finding("invoice_po_currency_mismatch",
                                                 "Invoice and PO currencies differ; no conversion is applied."))
                    if valuation["voided_receipts"]:
                        findings.append(_finding(
                            "voided_receipts_excluded_from_valuation",
                            "Voided receipt rows are not treated as accepted delivery.",
                        ))
                    case = _new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="invoiced_not_received",
                        primary_source=inv_source,
                        sources=[inv_source, source_po],
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("INR", invoice.get("document_number"), inv_source.source_id),
                        title="Invoiced, not received",
                        currency=inv_source.currency,
                        amount=inv_source.amount,
                        amount_state="recorded_invoice_without_receipt",
                        status="review",
                        requires_review=True,
                        unresolved=True,
                        findings=findings,
                        unresolved_items=["verify_delivery_or_receipt_missing"],
                        details={
                            "invoice_total": _money_str(inv_source.amount, inv_source.currency),
                            "accepted_quantity": _quantity_str(valuation["accepted_qty"]),
                            "receipt_status": "not_found_in_available_records",
                            **(
                                {"voided_receipt_count": valuation["voided_receipts"]}
                                if valuation["voided_receipts"] else {}
                            ),
                            "existing_accrual": {"status": "unknown", "amount": None},
                            "po_currency": currency,
                        },
                        primary_date=event_date,
                    )
                    cases.append(case)
                    inr_entries.append((inv_source.currency, inv_source.amount, "recorded_invoice_without_receipt"))
                continue

            if not valuation["has_confirmed_receipts"]:
                continue

            # Compare accepted estimate against linked invoice totals for the same PO/currency.
            if invoice_currency_issue or invoice_amount_issue:
                primary = invoice_sources[0][1] if invoice_sources else source_po
                event_date = _row_event_date(po, ("issued_date", "created_at"))
                if self._within_period(event_date, period_start, period_end):
                    unavailable_findings = [
                        _finding("currency_mismatch_or_missing_amount",
                                 "No FX conversion is supported; comparison is withheld."),
                        _finding("existing_accrual_unknown",
                                 "Existing accrual status is unknown."),
                    ]
                    if duplicate_invoice_ids:
                        unavailable_findings.append(_finding(
                            "duplicate_invoice_relationship_totals_withheld",
                            "Duplicate invoice relationships are withheld from the comparison total.",
                        ))
                    case = _new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="delivery_invoice_currency_or_amount_unavailable",
                        primary_source=primary,
                        sources=[source_po, *[s for _, s in invoice_sources]],
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("INR", po.get("po_number"), po.get("id")),
                        title="Delivery comparison unavailable",
                        currency=currency,
                        amount=None,
                        amount_state="unavailable_mixed_or_missing_currency",
                        status="awaiting_evidence",
                        requires_review=True,
                        unresolved=True,
                        findings=unavailable_findings,
                        unresolved_items=["obtain_matching_currency_invoice_evidence"],
                        details={
                            "accepted_value": _money_str(valuation["value"], currency),
                            "linked_invoice_total": None,
                            "duplicate_invoice_ids": duplicate_invoice_ids,
                            "existing_accrual": {"status": "unknown", "amount": None},
                        },
                        primary_date=event_date,
                    )
                    cases.append(case)
                continue

            comparison_ready = valuation["value"] is not None and currency is not None
            receipt_sources: list[CanonicalSource] = []
            for receipt_row, line_rows in valuation["receipts"]:
                receipt_source = self._receipt_source(receipt_row, org_id, line_rows)
                if receipt_source is not None:
                    receipt_sources.append(receipt_source)
            if not comparison_ready:
                unvalued_received = True
                event_date = _row_event_date(po, ("issued_date", "created_at"))
                if self._within_period(event_date, period_start, period_end):
                    findings = [
                        _finding("receipt_valuation_unavailable",
                                 "Accepted quantity or PO/receipt unit price or currency is missing."),
                        _finding("existing_accrual_unknown",
                                 "Existing accrual status is unknown; estimated value is not an accrual."),
                    ]
                    case = _new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="received_not_invoiced_unvalued",
                        primary_source=source_po,
                        sources=[source_po, *receipt_sources],
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("GRNI", po.get("po_number"), po.get("id")),
                        title="Received quantity with unavailable valuation",
                        currency=currency,
                        amount=None,
                        amount_state="unknown",
                        status="awaiting_evidence",
                        requires_review=True,
                        unresolved=True,
                        findings=findings,
                        unresolved_items=["supply_po_or_receipt_unit_price_and_currency"],
                        details={
                            "accepted_quantity": _quantity_str(valuation["accepted_qty"]),
                            "known_value_subtotal": _money_str(valuation["known_value"], currency),
                            "missing_unit_price": valuation["missing_price"],
                            "missing_quantity": valuation["missing_qty"],
                            "unit_price_source": "receipt_line_else_po_line",
                            "existing_accrual": {"status": "unknown", "amount": None},
                        },
                        primary_date=event_date,
                    )
                    cases.append(case)
                continue

            received_value = quantize_money(valuation["value"], currency)
            invoice_total = quantize_money(invoice_total, currency)
            difference = received_value - invoice_total
            event_date = _row_event_date(po, ("issued_date", "created_at"))
            if self._within_period(event_date, period_start, period_end):
                sources = [
                    source_po,
                    *receipt_sources,
                    *[s for _, s in invoice_sources],
                ]
                if difference > 0:
                    findings = [
                        _finding("estimated_valuation_not_accrual",
                                 "Accepted quantity times PO/receipt price is an estimate, not an accrual."),
                        _finding("existing_accrual_unknown",
                                 "Existing accrual status is unknown."),
                        _finding("po_level_comparison",
                                 "Comparison is PO-level from available records; line-level matching is not claimed."),
                    ]
                    if valuation["inferred_qty"]:
                        findings.append(_finding("accepted_qty_inferred_from_received_minus_rejected",
                                                 "Quantity accepted was inferred where explicit accepted qty was absent."))
                    if valuation["draft_receipts"]:
                        findings.append(_finding("draft_receipts_excluded", "Draft/unconfirmed receipts were excluded."))
                    extra_details = {}
                    if valuation["voided_receipts"]:
                        findings.append(_finding(
                            "voided_receipts_excluded_from_valuation",
                            "Voided receipt rows are excluded from accepted delivery value.",
                        ))
                        extra_details["voided_receipt_count"] = valuation["voided_receipts"]
                    if len(invoice_sources) > 1:
                        findings.append(_finding(
                            "multiple_linked_invoices_po_level_comparison",
                            "Multiple invoices are compared at PO level for the same currency.",
                        ))
                        extra_details["linked_invoice_count"] = len(invoice_sources)
                    case = _new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="received_not_invoiced",
                        primary_source=source_po,
                        sources=sources,
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference("GRNI", po.get("po_number"), po.get("id")),
                        title="Received, not invoiced",
                        currency=currency,
                        amount=quantize_money(difference, currency),
                        amount_state="estimated_from_accepted_qty_times_po_price",
                        status="review",
                        requires_review=True,
                        unresolved=True,
                        findings=findings,
                        unresolved_items=[
                            "verify_missing_supplier_invoice",
                            "review_only_accrual_suggestion_existing_status_unknown",
                        ],
                        details={
                            "received_estimated_value": _money_str(received_value, currency),
                            "linked_invoice_total": _money_str(invoice_total, currency),
                            "uninvoiced_estimated_value": _money_str(difference, currency),
                            "accepted_quantity": _quantity_str(valuation["accepted_qty"]),
                            "unit_price_source": "receipt_line_else_po_line",
                            "existing_accrual": {"status": "unknown", "amount": None},
                            "draft_receipts_excluded": valuation["draft_receipts"],
                            **extra_details,
                        },
                        primary_date=event_date,
                    )
                    cases.append(case)
                    grni_entries.append((currency, quantize_money(difference, currency),
                                         "estimated_from_accepted_qty_times_po_price"))
                elif difference < 0:
                    findings = [
                        _finding("invoiced_value_exceeds_received_estimate",
                                 "Invoice total exceeds estimated received value; difference is not proof of overbilling."),
                        _finding("existing_accrual_unknown",
                                 "Existing accrual status is unknown."),
                        _finding("po_level_comparison",
                                 "Comparison is PO-level from available records; line-level matching is not claimed."),
                    ]
                    if valuation["draft_receipts"]:
                        findings.append(_finding("draft_receipts_excluded", "Draft/unconfirmed receipts were excluded."))
                    excess_extra_details = {}
                    if valuation["voided_receipts"]:
                        findings.append(_finding(
                            "voided_receipts_excluded_from_valuation",
                            "Voided receipt rows are excluded from accepted delivery value.",
                        ))
                        excess_extra_details["voided_receipt_count"] = valuation["voided_receipts"]
                    if len(invoice_sources) > 1:
                        findings.append(_finding(
                            "multiple_linked_invoices_po_level_comparison",
                            "Multiple invoices are compared at PO level for the same currency.",
                        ))
                        excess_extra_details["linked_invoice_count"] = len(invoice_sources)
                    case = _new_case(
                        org_id=org_id,
                        workflow="delivery_vs_invoice",
                        case_type="invoiced_not_received",
                        primary_source=invoice_sources[0][1] if invoice_sources else source_po,
                        sources=sources,
                        supplier_id=supplier_id,
                        supplier_name=vendor_names.get(str(supplier_id)),
                        purchase_order_id=_parse_uuid(po.get("id")),
                        reference=_case_reference(
                            "INR",
                            invoice_sources[0][0].get("document_number") if invoice_sources else po.get("po_number"),
                            invoice_sources[0][1].source_id if invoice_sources else po.get("id"),
                        ),
                        title="Invoiced value exceeds received estimate",
                        currency=currency,
                        amount=quantize_money(-difference, currency),
                        amount_state="estimated_difference_not_accrual",
                        status="review",
                        requires_review=True,
                        unresolved=True,
                        findings=findings,
                        unresolved_items=["verify_missing_delivery_or_invoice_error"],
                        details={
                            "received_estimated_value": _money_str(received_value, currency),
                            "linked_invoice_total": _money_str(invoice_total, currency),
                            "difference": _money_str(-difference, currency),
                            "accepted_quantity": _quantity_str(valuation["accepted_qty"]),
                            "existing_accrual": {"status": "unknown", "amount": None},
                            **excess_extra_details,
                        },
                        primary_date=event_date,
                    )
                    cases.append(case)
                    inr_entries.append((currency, quantize_money(-difference, currency),
                                        "estimated_difference_not_accrual"))

        return {
            "cases": cases,
            "warnings": warnings,
            "buckets": {
                "received_not_invoiced": (grni_entries, "estimated_not_accrual",
                                          "accepted_qty_times_po_price_estimate_not_accrual",
                                          unvalued_received),
                "invoiced_not_received": (inr_entries, "estimated_not_accrual",
                                          "invoiced_value_without_receipt_or_excess_estimate"),
                "open_commitments": (commitment_entries, "estimated_remaining_commitment",
                                     "open_po_amount_minus_accepted_estimate_distinct_from_grni"),
                "commitments_partial": partial_commitments,
            },
        }

    # -------------------------------------------------------------- statements
    def _statement_cases(
        self,
        *,
        org_id: UUID,
        dataset: dict,
        vendor_names: dict[str, str],
    ) -> dict:
        # No authoritative supplier-statement line table exists in the repository schema.
        # Do not infer statement lines from internal invoices/payments or use USD fallback.
        return {
            "cases": [],
            "warnings": ["supplier_statement_line_source_unavailable"],
            "buckets": {},
        }

    # -------------------------------------------------------------- utilities
    @staticmethod
    def _within_period(event_date: date | None, start: date | None, end: date | None) -> bool:
        if start is None and end is None:
            return True
        if event_date is None:
            return False
        if start is not None and event_date < start:
            return False
        if end is not None and event_date > end:
            return False
        return True

    @staticmethod
    def _filter_as_of(rows: list[dict], keys: tuple[str, ...], as_of: datetime | None) -> list[dict]:
        if as_of is None:
            return rows
        kept = []
        for row in rows:
            observed = _row_observed(row, keys)
            if observed is not None and observed <= as_of:
                kept.append(row)
        return kept

    def _filter_dataset_as_of(self, dataset: dict, as_of: datetime | None) -> dict:
        if as_of is None:
            return dataset
        filtered = {
            **dataset,
            "documents": self._filter_as_of(dataset["documents"], ("created_at", "updated_at"), as_of),
            "purchase_orders": self._filter_as_of(dataset["purchase_orders"], ("created_at", "updated_at"), as_of),
            "purchase_order_lines": self._filter_as_of(
                dataset["purchase_order_lines"], ("created_at", "updated_at"), as_of,
            ),
            "goods_receipts": self._filter_as_of(dataset["goods_receipts"], ("created_at", "updated_at"), as_of),
            "goods_receipt_lines": self._filter_as_of(
                dataset["goods_receipt_lines"], ("created_at", "updated_at"), as_of,
            ),
            "payments": self._filter_as_of(dataset["payments"], ("created_at", "updated_at"), as_of),
            "payment_allocations": self._filter_as_of(
                dataset.get("payment_allocations", []), ("created_at", "updated_at"), as_of,
            ),
            "vendor_credits": self._filter_as_of(dataset["vendor_credits"], ("created_at", "updated_at"), as_of),
            "vendor_credit_applications": self._filter_as_of(
                dataset["vendor_credit_applications"], ("created_at", "updated_at"), as_of,
            ),
            "vendor_credit_events": self._filter_as_of(dataset["vendor_credit_events"], ("created_at",), as_of),
        }
        warnings = list(filtered.get("warnings", []))
        note = "as_of_filters_available_current_rows_not_historical_reconstruction"
        if note not in warnings:
            warnings.append(note)
        filtered["warnings"] = warnings
        return filtered

    def _all_cases(
        self,
        *,
        org_id: UUID,
        dataset: dict,
        vendor_names: dict[str, str],
        currency_filter: str | None,
        period_start: date | None,
        period_end: date | None,
        scope_supplier_id: UUID | None = None,
        scope_purchase_order_id: UUID | None = None,
    ) -> dict:
        advances = self._advance_cases(
            org_id=org_id, dataset=dataset, vendor_names=vendor_names,
            currency_filter=currency_filter, period_start=period_start, period_end=period_end,
            scope_supplier_id=scope_supplier_id, scope_purchase_order_id=scope_purchase_order_id,
        )
        credits = self._credit_cases(
            org_id=org_id, dataset=dataset, vendor_names=vendor_names,
            currency_filter=currency_filter, period_start=period_start, period_end=period_end,
            scope_supplier_id=scope_supplier_id, scope_purchase_order_id=scope_purchase_order_id,
        )
        delivery = self._delivery_cases(
            org_id=org_id, dataset=dataset, vendor_names=vendor_names,
            currency_filter=currency_filter, period_start=period_start, period_end=period_end,
            scope_supplier_id=scope_supplier_id, scope_purchase_order_id=scope_purchase_order_id,
        )
        statements = self._statement_cases(
            org_id=org_id, dataset=dataset, vendor_names=vendor_names,
        )
        return {
            "advances": advances,
            "credits": credits,
            "delivery": delivery,
            "statements": statements,
            "cases": [
                *advances["cases"], *credits["cases"],
                *delivery["cases"], *statements["cases"],
            ],
            "warnings": [
                *advances["warnings"], *credits["warnings"],
                *delivery["warnings"], *statements["warnings"],
            ],
        }

    def _scope_filter_cases(
        self,
        cases: list[dict],
        *,
        workflow: str | None,
        status: str | None,
        currency: str | None,
        supplier_id: UUID | None,
        purchase_order_id: UUID | None,
        search: str | None,
    ) -> list[dict]:
        result = []
        needle = search.strip().lower() if search else None
        for case in cases:
            if workflow and case["workflow"] != workflow:
                continue
            if status and case["status"] != status:
                continue
            if currency and case["currency"] != currency:
                continue
            if supplier_id and case["supplier_id"] != str(supplier_id):
                continue
            if purchase_order_id and case["purchase_order_id"] != str(purchase_order_id):
                continue
            if needle:
                haystack = " ".join(str(case.get(key) or "") for key in (
                    "reference", "title", "supplier_name", "supplier_id",
                    "purchase_order_id", "primary_source_id", "case_type",
                )).lower()
                if needle not in haystack:
                    continue
            result.append(case)
        return sorted(
            result,
            key=lambda item: (
                item["workflow"],
                item.get("primary_date") or "",
                item["id"],
            ),
            reverse=False,
        )

    # ---------------------------------------------------------------- public
    async def load_scope_and_cases(
        self,
        org_id: UUID,
        *,
        currency: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        supplier_id: UUID | None = None,
        purchase_order_id: UUID | None = None,
    ) -> dict:
        await self._verify_scope(org_id, supplier_id=supplier_id, purchase_order_id=purchase_order_id)
        normalized_currency = normalize_currency(currency) if currency else None
        start_bound = _normalize_date_bound(period_start) if period_start else None
        end_bound = _normalize_date_bound(period_end, end=True) if period_end else None
        if start_bound and end_bound and start_bound > end_bound:
            raise SourceValidationError("period_start must not be after period_end.")
        as_of_bound = _normalize_date_bound(as_of, end=True) if as_of else _utc_now()
        dataset = await self._load_dataset(org_id)
        dataset = self._filter_dataset_as_of(dataset, as_of_bound)
        vendor_names = {
            str(row.get("id")): row.get("name") for row in dataset["vendors"] if row.get("id")
        }
        computed = self._all_cases(
            org_id=org_id,
            dataset=dataset,
            vendor_names=vendor_names,
            currency_filter=normalized_currency,
            period_start=start_bound.date() if start_bound else None,
            period_end=end_bound.date() if end_bound else None,
            scope_supplier_id=supplier_id,
            scope_purchase_order_id=purchase_order_id,
        )
        return {
            "org_id": org_id,
            "dataset": dataset,
            "vendor_names": vendor_names,
            "computed": computed,
            "filters": {
                "currency": normalized_currency,
                "period_start": start_bound.date().isoformat() if start_bound else None,
                "period_end": end_bound.date().isoformat() if end_bound else None,
                "as_of": as_of_bound.isoformat(),
                "supplier_id": str(supplier_id) if supplier_id else None,
                "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
            },
        }

    @staticmethod
    def _warnings_with_dataset(computed: dict, dataset: dict) -> list[str]:
        seen = []
        for warning in [*dataset.get("warnings", []), *computed.get("warnings", [])]:
            if warning not in seen:
                seen.append(warning)
        return seen

    async def overview(
        self,
        org_id: UUID,
        *,
        currency: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        supplier_id: UUID | None = None,
        purchase_order_id: UUID | None = None,
    ) -> dict:
        scope = await self.load_scope_and_cases(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        computed = scope["computed"]
        dataset = scope["dataset"]
        currency_filter = scope["filters"]["currency"]
        cases = self._scope_filter_cases(
            computed["cases"], workflow=None, status=None, currency=currency_filter,
            supplier_id=supplier_id, purchase_order_id=purchase_order_id, search=None,
        )

        buckets: dict[str, dict] = {}
        advances = computed["advances"]
        entries, state, reason = advances["buckets"]["unapplied_advances"]
        bucket, _ = _per_currency_bucket(
            entries, bucket_state=state, state_reason=reason,
            currency_filter=currency_filter,
            case_count=sum(1 for c in cases if c["workflow"] == "supplier_advances" and c["case_type"] == "recorded_advance"),
        )
        if advances.get("duplicate_amounts_excluded"):
            bucket["state"] = "partial"
            bucket["reason"] = "duplicate_advance_amounts_excluded_from_total"
        if dataset.get("truncated"):
            bucket["state"] = "partial"
            bucket["reason"] = "source_collection_truncated"
        buckets["unapplied_advances"] = bucket

        requested_entries, requested_state, requested_reason = advances["buckets"]["requested_not_paid_advances"]
        requested_bucket, _ = _per_currency_bucket(
            requested_entries, bucket_state=requested_state, state_reason=requested_reason,
            currency_filter=currency_filter,
            case_count=sum(1 for c in cases if c["case_type"] == "pro_forma_request"),
        )
        buckets["requested_not_paid_advances"] = requested_bucket

        expected_bucket = {
            "state": "unavailable",
            "reason": "no_authoritative_expected_credit_claim_or_refund_source_table",
            "case_count": None,
            "by_currency": [],
            "additive_across_currencies": False,
            "related_booked_credit_cases": sum(
                1 for c in cases if c["workflow"] == "credits_and_refunds" and c["case_type"] == "booked_credit"
            ),
            "refund_evidence": {
                "state": "unavailable",
                "reason": "no_authoritative_refund_request_confirmation_or_cash_source_table",
                "case_count": None,
                "by_currency": [],
                "additive_across_currencies": False,
            },
            "note": (
                "Booked credit notes are not expected credits; no refund request, "
                "confirmation or cash evidence is inferred from credit events."
            ),
        }
        buckets["expected_credits_refunds"] = expected_bucket

        delivery = computed["delivery"]
        for key, label in (
            ("received_not_invoiced", "received_not_invoiced"),
            ("invoiced_not_received", "invoiced_not_received"),
            ("open_commitments", "open_commitments"),
        ):
            raw = delivery["buckets"][key]
            if len(raw) == 4:
                entries, state, reason, extra_missing = raw
            else:
                entries, state, reason = raw
                extra_missing = False
            case_types = {
                "received_not_invoiced": {"received_not_invoiced", "received_not_invoiced_unvalued"},
                "invoiced_not_received": {
                    "invoiced_not_received", "invoiced_value_exceeds_received_estimate",
                    "invoice_multi_po_allocation_unavailable", "invoice_evidence_incomplete",
                    "linked_invoice_evidence_unavailable",
                    "delivery_invoice_currency_or_amount_unavailable",
                    "duplicate_invoice_relationship_review",
                },
                "open_commitments": set(),
            }[key]
            case_count = None if key == "open_commitments" else sum(
                1 for c in cases
                if c["workflow"] == "delivery_vs_invoice" and c["case_type"] in case_types
            )
            bucket, _ = _per_currency_bucket(
                entries, bucket_state=state, state_reason=reason,
                currency_filter=currency_filter,
                case_count=case_count,
            )
            if key == "open_commitments":
                bucket["note"] = "Open commitments are purchase-order valuation, not case rows."
            if extra_missing or (key == "open_commitments" and delivery["buckets"].get("commitments_partial")):
                if bucket["state"] in {"known", KNOWN_ZERO, state}:
                    bucket["state"] = "partial"
                    bucket["reason"] = "one_or_more_sources_missing_valuation_or_currency"
            if dataset.get("truncated"):
                bucket["state"] = "partial"
                bucket["reason"] = "source_collection_truncated"
            buckets[key] = bucket

        buckets["statement_discrepancies"] = {
            "state": "unavailable",
            "reason": "no_authoritative_supplier_statement_line_source_table",
            "case_count": None,
            "by_currency": [],
            "additive_across_currencies": False,
            "note": "Internal invoice/payment totals are not substituted for a supplier statement; no USD fallback or FX is applied.",
        }

        # Cases by area is a count, never a summed money balance.
        cases_by_area = {
            workflow: sum(1 for c in cases if c["workflow"] == workflow)
            for workflow in (
                "supplier_advances", "credits_and_refunds", "delivery_vs_invoice", "statements_close",
            )
        }
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "scope": {
                "org_id": str(org_id),
                "supplier_id": str(supplier_id) if supplier_id else None,
                "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
                "currency": currency_filter,
                "period_start": scope["filters"]["period_start"],
                "period_end": scope["filters"]["period_end"],
                "as_of": scope["filters"]["as_of"],
            },
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "accounting_period_lock": False,
            "buckets": buckets,
            "cases_by_area": cases_by_area,
            "cases_requiring_review": sum(1 for c in cases if c.get("requires_review")),
            "awaiting_evidence": sum(1 for c in cases if c.get("status") == "awaiting_evidence"),
            "warnings": self._warnings_with_dataset(computed, dataset),
            "limitations": [
                "metrics are separate and may overlap; no single total is produced",
                "estimated delivery valuation is not an accrual",
                "statement discrepancies unavailable without statement line source",
                "as_of filters available source rows by recorded timestamps; it is not historical reconstruction or a period lock",
                "no automatic journals, allocations, refunds, writeback or close",
            ],
        }

    async def list_cases(
        self,
        org_id: UUID,
        *,
        workflow: str | None = None,
        status: str | None = None,
        currency: str | None = None,
        supplier_id: UUID | None = None,
        purchase_order_id: UUID | None = None,
        search: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict:
        scope = await self.load_scope_and_cases(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        computed = scope["computed"]
        filtered = self._scope_filter_cases(
            computed["cases"], workflow=workflow, status=status,
            currency=scope["filters"]["currency"] or (normalize_currency(currency) if currency else None),
            supplier_id=supplier_id, purchase_order_id=purchase_order_id, search=search,
        )
        total = len(filtered)
        bounded_limit = max(1, min(int(limit), 200))
        bounded_offset = max(0, int(offset))
        page = filtered[bounded_offset:bounded_offset + bounded_limit]
        next_offset = bounded_offset + len(page)
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "scope": {
                "org_id": str(org_id),
                "workflow": workflow,
                "status": status,
                "currency": scope["filters"]["currency"],
                "supplier_id": str(supplier_id) if supplier_id else None,
                "purchase_order_id": str(purchase_order_id) if purchase_order_id else None,
                "period_start": scope["filters"]["period_start"],
                "period_end": scope["filters"]["period_end"],
                "as_of": scope["filters"]["as_of"],
            },
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "total": total,
            "limit": bounded_limit,
            "offset": bounded_offset,
            "next_offset": next_offset if next_offset < total else None,
            "page_complete": next_offset >= total,
            "cases": page,
            "family_states": {
                "supplier_advances": {"state": "available"},
                "credits_and_refunds": {
                    "state": "partial",
                    "reason": "booked_credit_notes_available; expected_claims_and_refund_cash_unavailable",
                },
                "delivery_vs_invoice": {"state": "available_estimated_not_accrual"},
                "statements_close": {
                    "state": "unavailable",
                    "reason": "no_authoritative_supplier_statement_line_source_table",
                },
            },
            "warnings": self._warnings_with_dataset(computed, scope["dataset"]),
        }

    async def _find_case(self, org_id: UUID, case_id: UUID) -> dict:
        scope = await self.load_scope_and_cases(org_id)
        for case in scope["computed"]["cases"]:
            if case["id"] == str(case_id):
                return case
        raise SourceNotFound("case")

    async def get_case(self, org_id: UUID, case_id: UUID) -> dict:
        case = await self._find_case(org_id, case_id)
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "case": case,
        }

    async def validate_case_review(
        self,
        org_id: UUID,
        case_id: UUID,
        *,
        expected_version: str | None,
        review_action: str,
        note: str | None,
    ) -> dict:
        if expected_version is None:
            raise SourceValidationError("expected_version is required.")
        case = await self._find_case(org_id, case_id)
        if case["evidence_version"] != expected_version:
            from app.services.reconciliation.errors import VersionConflict
            raise VersionConflict("The current source evidence version changed.")
        return {
            "contract_version": "v1",
            "case_id": case["id"],
            "evidence_version": case["evidence_version"],
            "validated_evidence_version": expected_version,
            "review_action": review_action,
            "note_sha256": content_digest({"note": note}) if note else None,
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "persisted": False,
            "is_lock": False,
            "can_apply": False,
            "can_close": False,
            "activated_at": _utc_now().isoformat(),
            "allowed_actions": ["inspect_evidence", "validate_review"],
            "message": "Review request validated against current sources; no durable review or financial action was persisted.",
        }

    async def case_evidence(self, org_id: UUID, case_id: UUID) -> dict:
        case = await self._find_case(org_id, case_id)
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "case_id": case["id"],
            "evidence_version": case["evidence_version"],
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "evidence": case["evidence"],
            "unresolved_items": case["unresolved_items"],
            "findings": case["findings"],
        }

    async def case_history(self, org_id: UUID, case_id: UUID) -> dict:
        case = await self._find_case(org_id, case_id)
        source_ids = [item["source_id"] for item in case["evidence"]]
        audit_rows, truncated = await self.store.list_audit_logs_for_resources(org_id, source_ids)
        events = []
        for row in audit_rows:
            events.append({
                "kind": "audit_log",
                "id": str(row.get("id")) if row.get("id") else None,
                "action": row.get("action"),
                "resource_type": row.get("resource_type"),
                "resource_id": str(row.get("resource_id")) if row.get("resource_id") else None,
                "actor_id": str(row.get("user_id")) if row.get("user_id") else None,
                "observed_at": (
                    normalize_timestamp(row.get("created_at")).isoformat()
                    if row.get("created_at") else None
                ),
                "new_values_sha256": content_digest(row.get("new_values") or {}),
            })
        for item in case["evidence"]:
            events.append({
                "kind": "source_observation",
                "source_kind": item["source_kind"],
                "source_id": item["source_id"],
                "observed_at": item["observed_at"],
                "content_sha256": item["content_sha256"],
                "note": "Current source snapshot; this is not a persisted review event.",
            })
        events.sort(key=lambda event: (str(event.get("observed_at") or ""), str(event.get("id") or event.get("source_id") or "")))
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "case_id": case["id"],
            "evidence_version": case["evidence_version"],
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "persisted_case_history": False,
            "history_source": "existing_audit_logs_and_current_source_timestamps_only",
            "truncated": truncated,
            "events": events,
        }

    async def supplier_summary(
        self,
        org_id: UUID,
        supplier_id: UUID,
        *,
        currency: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        purchase_order_id: UUID | None = None,
    ) -> dict:
        await self._verify_scope(org_id, supplier_id=supplier_id, purchase_order_id=purchase_order_id)
        overview = await self.overview(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        cases_response = await self.list_cases(
            org_id, currency=currency, supplier_id=supplier_id,
            purchase_order_id=purchase_order_id, period_start=period_start,
            period_end=period_end, as_of=as_of, limit=200, offset=0,
        )
        vendor = await self.store.get_vendor(org_id, supplier_id)
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "supplier": {
                "id": str(supplier_id),
                "name": vendor.get("name") if vendor else None,
            },
            "scope": overview["scope"],
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "buckets": overview["buckets"],
            "cases_by_area": overview["cases_by_area"],
            "cases_requiring_review": overview["cases_requiring_review"],
            "awaiting_evidence": overview["awaiting_evidence"],
            "cases": cases_response["cases"],
            "cases_total": cases_response["total"],
            "cases_limit": cases_response["limit"],
            "cases_offset": cases_response["offset"],
            "page_complete": cases_response["page_complete"],
            "family_states": cases_response["family_states"],
            "warnings": overview["warnings"],
        }

    async def statements(
        self,
        org_id: UUID,
        *,
        supplier_id: UUID | None = None,
        purchase_order_id: UUID | None = None,
        currency: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict:
        scope = await self.load_scope_and_cases(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "scope": {
                "org_id": str(org_id),
                "supplier_id": str(supplier_id) if supplier_id else None,
                "currency": scope["filters"]["currency"],
                "period_start": scope["filters"]["period_start"],
                "period_end": scope["filters"]["period_end"],
                "as_of": scope["filters"]["as_of"],
            },
            "status": "unavailable",
            "reason": "no_authoritative_supplier_statement_line_source_table",
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "statements": [],
            "this_period": {
                "statement_purchases": {"state": "unavailable", "by_currency": []},
                "payments_recorded": {"state": "unavailable", "by_currency": []},
                "open_balance_statement": {"state": "unavailable", "by_currency": []},
            },
            "discrepancies": {
                "state": "unavailable",
                "case_count": None,
                "reason": "no_authoritative_supplier_statement_line_source_table",
                "no_usd_fallback": True,
                "no_fx_conversion": True,
            },
            "warnings": self._warnings_with_dataset(scope["computed"], scope["dataset"]),
        }

    async def close_checklist(
        self,
        org_id: UUID,
        *,
        supplier_id: UUID | None = None,
        currency: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        purchase_order_id: UUID | None = None,
    ) -> dict:
        overview = await self.overview(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        scope = await self.load_scope_and_cases(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        cases = self._scope_filter_cases(
            scope["computed"]["cases"], workflow=None, status=None,
            currency=scope["filters"]["currency"], supplier_id=supplier_id,
            purchase_order_id=purchase_order_id, search=None,
        )

        def summarize(workflow: str, extra_unavailable: bool = False) -> dict:
            matching = [
                c for c in cases
                if c["workflow"] == workflow and c.get("unresolved")
            ]
            if extra_unavailable and not matching:
                return {
                    "state": "unavailable",
                    "unresolved_count": None,
                    "reason": "no_authoritative_supplier_statement_line_source_table",
                    "case_ids": [],
                    "amount_by_currency": [],
                }
            currencies: dict[str, Decimal] = {}
            for case in matching:
                if case["currency"] and case["amount"] is not None:
                    amount = Decimal(case["amount"])
                    currencies[case["currency"]] = currencies.get(case["currency"], Decimal("0")) + amount
            return {
                "state": "open_review_items" if matching else "no_matching_cases_in_available_records",
                "unresolved_count": len(matching),
                "case_ids": [c["id"] for c in matching],
                "amount_by_currency": [
                    {
                        "currency": cur,
                        "amount": _money_str(amount, cur),
                        "not_additive_across_currencies": True,
                    }
                    for cur, amount in sorted(currencies.items())
                ],
            }

        checklist = {
            "unapplied_advances": summarize("supplier_advances"),
            "expected_credits_refunds": {
                **{
                    key: value
                    for key, value in summarize("credits_and_refunds").items()
                    if key != "amount_by_currency"
                },
                "state": "partial_booked_credits_review_only",
                "authoritative_expected_claims": "unavailable",
                "refund_cash_evidence": "unavailable",
                "reason": (
                    "expected credit claims and refund cash have no authoritative source table; "
                    "listed cases are booked-credit review items only and are not an expected-credit total"
                ),
            },
            "delivery_vs_invoice": summarize("delivery_vs_invoice"),
            "statement_differences": summarize("statements_close", extra_unavailable=True),
            "accrual_suggestions": {
                "state": "review_only",
                "existing_accrual_status": "unknown",
                "no_automatic_accrual": True,
                "case_ids": [
                    c["id"] for c in cases
                    if c["workflow"] == "delivery_vs_invoice"
                    and c["case_type"] in {"received_not_invoiced", "invoiced_not_received"}
                ],
            },
            "evidence_export": {
                "state": "available_read_only",
                "as_of_source_timestamps": True,
                "formats": ["json", "csv"],
                "not_period_close_or_lock": True,
            },
        }
        return {
            "contract_version": "v1",
            "observed_at": _utc_now().isoformat(),
            "scope": overview["scope"],
            "source_authority": "authoritative_current_source_read",
            "read_only": True,
            "can_apply": False,
            "can_close": False,
            "accounting_period_lock": False,
            "close_readiness_is_checklist_not_period_lock": True,
            "checklist": checklist,
            "warnings": overview["warnings"],
        }

    async def export_close_pack(
        self,
        org_id: UUID,
        *,
        fmt: str = "json",
        supplier_id: UUID | None = None,
        currency: str | None = None,
        period_start: str | None = None,
        period_end: str | None = None,
        as_of: str | None = None,
        purchase_order_id: UUID | None = None,
    ) -> tuple[dict | str, str]:
        overview = await self.overview(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        scope = await self.load_scope_and_cases(
            org_id, currency=currency, period_start=period_start, period_end=period_end,
            as_of=as_of, supplier_id=supplier_id, purchase_order_id=purchase_order_id,
        )
        cases = self._scope_filter_cases(
            scope["computed"]["cases"], workflow=None, status=None,
            currency=scope["filters"]["currency"], supplier_id=supplier_id,
            purchase_order_id=purchase_order_id, search=None,
        )
        if fmt == "json":
            return {
                "contract_version": "v1",
                "export_type": "reconciliation_evidence_pack",
                "exported_at": _utc_now().isoformat(),
                "scope": overview["scope"],
                "source_authority": "authoritative_current_source_read",
                "read_only": True,
                "can_close": False,
                "accounting_period_lock": False,
                "cases": cases,
                "case_count": len(cases),
                "buckets": overview["buckets"],
                "warnings": overview["warnings"],
                "limitations": overview["limitations"],
            }, "application/json"
        if fmt == "csv":
            import csv
            import io
            buffer = io.StringIO()
            writer = csv.writer(buffer)
            writer.writerow([
                "case_id", "workflow", "case_type", "reference", "supplier_id",
                "supplier_name", "purchase_order_id", "status", "currency",
                "amount", "amount_state", "source_kind", "source_id",
                "source_content_sha256", "source_observed_at",
            ])
            for case in cases:
                for evidence in case["evidence"]:
                    writer.writerow([
                        _csv_safe(case["id"]), _csv_safe(case["workflow"]),
                        _csv_safe(case["case_type"]), _csv_safe(case["reference"]),
                        _csv_safe(case["supplier_id"]), _csv_safe(case["supplier_name"]),
                        _csv_safe(case["purchase_order_id"]), _csv_safe(case["status"]),
                        _csv_safe(case["currency"]),
                        _csv_safe(case["amount"]),
                        _csv_safe(case["amount_state"]), _csv_safe(evidence["source_kind"]),
                        _csv_safe(evidence["source_id"]), _csv_safe(evidence["content_sha256"]),
                        _csv_safe(evidence["observed_at"]),
                    ])
            return buffer.getvalue(), "text/csv; charset=utf-8"
        raise SourceValidationError("Unsupported export format; use json or csv.")
