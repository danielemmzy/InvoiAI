"""Ticket 23 — the approved financial version must be canonically deterministic.

An approval authorizes one specific financial state. Two reads of the *same*
financial state must produce the same version, whatever order the database
returns the line rows in and whatever numeric type the client hands back
(``Decimal``, ``int`` or the string PostgREST returns). If the digest depends on
row order or on the Python type, then either

* a material change is invisible, or
* an unchanged invoice stops being synchronizable after an unrelated row rewrite.

Both are release blockers, so the canonicalisation itself is tested here.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

from app.services.ap.financial_record import financial_version


def _document(**overrides):
    data = {
        "id": str(uuid4()),
        "org_id": str(uuid4()),
        "vendor_id": str(uuid4()),
        "currency": "GBP",
        "document_date": "2026-12-01",
        "document_number": "INV-1",
        "subtotal": "100.00",
        "tax_amount": "20.00",
        "total_amount": "120.00",
    }
    data.update(overrides)
    return data


def test_line_order_does_not_change_the_financial_version():
    document = _document()
    first = financial_version(document, ["60.00", "40.00"])
    second = financial_version(document, ["40.00", "60.00"])
    assert first == second


def test_equivalent_decimal_representations_share_a_version():
    base = _document()
    document = {**base, "subtotal": "100", "tax_amount": "20.0", "total_amount": Decimal("120.000")}
    same = {**base, "subtotal": "100.00", "tax_amount": "20.00", "total_amount": "120"}
    assert financial_version(document, ["100", "0"]) == financial_version(
        same, ["100.00", "0.00"]
    )


def test_integer_typed_amounts_match_string_amounts():
    base = _document()
    integer_typed = {**base, "subtotal": 100, "tax_amount": 20, "total_amount": 120}

    assert financial_version(integer_typed, [60, 40]) == financial_version(
        base, ["60.00", "40.00"]
    )


def test_material_changes_still_change_the_version():
    document = _document()
    baseline = financial_version(document, ["60.00", "40.00"])

    # Same subtotal, different line distribution.
    assert financial_version(document, ["75.00", "25.00"]) != baseline
    # Same line amounts, changed header total.
    assert financial_version(_document(total_amount="120.01"), ["60.00", "40.00"]) != baseline
    # Same total, different currency.
    assert financial_version(_document(currency="USD"), ["60.00", "40.00"]) != baseline
