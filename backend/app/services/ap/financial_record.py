"""Canonical financial-record gate for approving an invoice.

An invoice may only become approved — and therefore eligible for accounting
synchronization and payment readiness — when the stored financial record is
complete and reconciles. This reuses the exact reconciliation rules the outbound
ERP payload uses, so approval and synchronization can never disagree about what
"the approved amounts" are.
"""

from __future__ import annotations

import hashlib
import json
from decimal import Decimal, InvalidOperation
from uuid import UUID

from app.core.db import execute
from app.services.ap.erp_sync_service import (
    ErpSyncPayloadError,
    validate_financial_payload,
)


MATERIAL_FIELDS = (
    "vendor_id",
    "currency",
    "document_number",
    "document_date",
    "due_date",
)

MONEY_FIELDS = (
    "subtotal",
    "tax_rate",
    "tax_amount",
    "discount_amount",
    "total_amount",
)

# Every line field that changes what the approver authorized. Account coding,
# tax treatment, quantity and unit price are financially material even when the
# line amount is unchanged, so they belong in the approval identity.
LINE_MATERIAL_FIELDS = (
    "quantity",
    "unit_price",
    "amount",
    "tax_rate",
    "tax_amount",
    "discount",
    "gl_account_id",
    "gl_account_code",
    "gl_account_name",
    "tax_code_id",
    "department_id",
    "cost_center_id",
    "project_id",
)

LINE_MONEY_FIELDS = frozenset(
    {"quantity", "unit_price", "amount", "tax_rate", "tax_amount", "discount"}
)

# ``invoice_codings`` is what the outbound provider payload actually posts, and
# the allocation tables are what the match decision actually reserved.
CODING_MATERIAL_FIELDS = ("line_item_id", "gl_account_id", "tax_code_id", "amount")
ALLOCATION_MATERIAL_FIELDS = (
    "line_item_id",
    "purchase_order_line_id",
    "goods_receipt_line_id",
    "allocated_quantity",
    "allocated_amount",
    "currency",
    "status",
)
ALLOCATION_MONEY_FIELDS = frozenset({"allocated_quantity", "allocated_amount"})


def _canonical(value) -> str:
    """Stable text for identity/date fields (never reinterpreted as a number)."""

    if value is None:
        return ""
    return str(value).strip()


def _canonical_money(value) -> str:
    """Canonical decimal text, independent of the reader's numeric type.

    ``Decimal("100.00")``, ``100``, ``100.0`` and the string ``"100.00"`` all
    describe the same amount, so they must produce the same identity. Values are
    normalised, never re-quantised: an amount with excess precision keeps its
    digits instead of being silently rounded into a different number.
    """

    if value is None:
        return ""
    if isinstance(value, bool):
        raise ValueError("A financial amount is not a boolean.")
    text = str(value).strip()
    if not text:
        return ""
    try:
        amount = Decimal(text)
    except (InvalidOperation, ValueError):
        return text
    if not amount.is_finite():
        # NaN/Infinity are not financial values; keep them literal so a caller
        # that somehow stores one cannot collide with a real amount.
        return text
    return format(amount.normalize(), "f")


def _canonical_row(row: dict, fields, money_fields) -> dict:
    return {
        field: (
            _canonical_money(row.get(field))
            if field in money_fields
            else _canonical(row.get(field))
        )
        for field in fields
    }


def _canonical_line(line) -> dict:
    """A line's full financial identity; a bare amount stays supported."""

    if isinstance(line, dict):
        return _canonical_row(line, LINE_MATERIAL_FIELDS, LINE_MONEY_FIELDS)
    return {"amount": _canonical_money(line)}


def _sorted_rows(rows, canonicaliser) -> list[str]:
    """Order-independent (multiset) digest input."""

    return sorted(
        json.dumps(canonicaliser(row), sort_keys=True, separators=(",", ":"))
        for row in rows
    )


def financial_version(
    document: dict,
    line_amounts: list,
    *,
    codings: list | None = None,
    allocations: list | None = None,
) -> str:
    """Digest of the material financial fields an approval authorizes.

    Two invoices with the same supplier, currency, dates, totals, line identity
    (quantity, unit price, amount, GL coding, tax treatment) and matching
    allocations share a version; any material change produces a different one.

    Child rows are digested as *multisets*: the database returns them in an
    unspecified order, so a digest that depended on row order would silently
    change for an unchanged invoice after any unrelated row rewrite.

    ``line_amounts`` accepts bare amounts for backwards compatibility; the
    approval and sync paths pass the full stored line rows.
    """

    material = {field: _canonical(document.get(field)) for field in MATERIAL_FIELDS}
    material.update(
        {field: _canonical_money(document.get(field)) for field in MONEY_FIELDS}
    )
    material["lines"] = _sorted_rows(line_amounts, _canonical_line)
    material["codings"] = _sorted_rows(
        codings or [],
        lambda row: _canonical_row(
            row, CODING_MATERIAL_FIELDS, frozenset({"amount"})
        ),
    )
    material["allocations"] = _sorted_rows(
        allocations or [],
        lambda row: _canonical_row(
            row, ALLOCATION_MATERIAL_FIELDS, ALLOCATION_MONEY_FIELDS
        ),
    )
    encoded = json.dumps(material, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode()).hexdigest()


def _missing_relation(exc: Exception) -> bool:
    """True only when the database reports that the relation does not exist.

    The allocation tables are deployment-dependent (the repo and the hosted
    design use different names), exactly like the capture RPC's optional
    relations. Every other read failure must propagate rather than silently
    authorize an invoice without inspecting its allocations.
    """

    code = getattr(exc, "code", None)
    if code in {"42P01", "PGRST205"}:
        return True
    text = str(exc).lower()
    return "does not exist" in text and "relation" in text


class IncompleteFinancialRecord(ValueError):
    """The stored invoice cannot be approved as a financial record."""


class ReauthorizationRequired(IncompleteFinancialRecord):
    """An existing approval has no verifiable financial version.

    A version derived from the current record is not evidence that the record was
    approved, so legacy approvals fail closed and must be authorized again.
    """


def _missing_fields(document: dict) -> list[str]:
    missing: list[str] = []
    if not document.get("vendor_id"):
        missing.append("supplier")
    if not (document.get("currency") or "").strip():
        missing.append("currency")
    if document.get("total_amount") is None:
        missing.append("total")
    if document.get("subtotal") is None:
        missing.append("subtotal")
    if not (document.get("document_date") or document.get("invoice_date")):
        missing.append("invoice date")
    if not document.get("document_number"):
        missing.append("invoice number")
    return missing


# The repo and the deployed schema name the allocation relations differently;
# the capture RPC treats every one of them as optional too.
ALLOCATION_RELATIONS = (
    "document_match_allocations",
    "document_po_line_allocations",
    "document_receipt_line_allocations",
    "document_purchase_order_allocations",
)


async def _allocation_rows(db, *, org_id: UUID, document_id: UUID) -> list[dict]:
    """All matching allocations under whichever deployment relation exists."""

    rows: list[dict] = []
    for relation in ALLOCATION_RELATIONS:
        try:
            response = await execute(
                db.table(relation)
                .select("*")
                .eq("document_id", str(document_id))
                .eq("org_id", str(org_id))
            )
        except Exception as exc:
            if _missing_relation(exc):
                continue
            raise
        rows.extend(response.data or [])
    return rows


async def assert_document_is_approvable(
    db,
    *,
    org_id: UUID,
    document_id: UUID,
) -> dict:
    """Raise unless the invoice is a complete, reconciling financial record."""

    rows = (
        await execute(
            db.table("documents")
            .select("*")
            .eq("id", str(document_id))
            .eq("org_id", str(org_id))
            .limit(1)
        )
    ).data or []
    if not rows:
        raise IncompleteFinancialRecord("The invoice is no longer available.")

    document = rows[0]
    missing = _missing_fields(document)
    if missing:
        raise IncompleteFinancialRecord(
            "The invoice cannot be approved until "
            + ", ".join(missing)
            + " is present."
        )

    line_rows = (
        await execute(
            db.table("document_line_items")
            .select("*")
            .eq("document_id", str(document_id))
            .eq("org_id", str(org_id))
        )
    ).data or []
    if not line_rows:
        raise IncompleteFinancialRecord(
            "The invoice cannot be approved until it has billable lines."
        )

    amounts = [item.get("amount") for item in line_rows]
    if any(amount is None for amount in amounts):
        raise IncompleteFinancialRecord(
            "The invoice cannot be approved until every line has an amount."
        )

    coding_rows = (
        await execute(
            db.table("invoice_codings")
            .select("*")
            .eq("document_id", str(document_id))
            .eq("org_id", str(org_id))
        )
    ).data or []
    allocation_rows = await _allocation_rows(
        db, org_id=org_id, document_id=document_id
    )

    try:
        totals = validate_financial_payload(
            lines=[{"Amount": amount} for amount in amounts],
            approved_subtotal=document.get("subtotal"),
            approved_tax=document.get("tax_amount"),
            approved_total=document.get("total_amount"),
            approved_line_amounts=amounts,
        )
    except ErpSyncPayloadError as exc:
        raise IncompleteFinancialRecord(str(exc)) from exc
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise IncompleteFinancialRecord(
            "The invoice cannot be approved while its amounts are not valid "
            "decimal values."
        ) from exc

    return {
        "document": document,
        "line_items": line_rows,
        "totals": totals,
        "codings": coding_rows,
        "allocations": allocation_rows,
        "version": financial_version(
            document,
            line_rows,
            codings=coding_rows,
            allocations=allocation_rows,
        ),
    }
