"""Ticket 17/23: an incomplete or unreconciling invoice cannot be approved.

Approval authorizes the stored financial amounts, so a record missing a supplier,
currency, dates, lines or a reconciling subtotal/tax/total must be refused before
any approval decision, sync authorization or payment readiness exists.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.services.ap.financial_record import (
    IncompleteFinancialRecord,
    assert_document_is_approvable,
)


class _Query:
    def __init__(self, db, table):
        self.db, self.table_name = db, table
        self.filters = []

    def select(self, *args):
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def limit(self, value):
        return self

    def execute(self):
        rows = [
            row
            for row in self.db.tables.get(self.table_name, [])
            if all(str(row.get(key)) == str(value) for key, value in self.filters)
        ]
        return SimpleNamespace(data=rows)


class _DB:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return _Query(self, name)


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
        "ap_status": "awaiting_approval",
    }
    data.update(overrides)
    return data


def _db(document, lines):
    return _DB(
        {
            "documents": [document],
            "document_line_items": [
                {"document_id": document["id"], "org_id": document["org_id"], "amount": amount}
                for amount in lines
            ],
        }
    )


@pytest.mark.asyncio
async def test_complete_reconciling_invoice_is_approvable():
    document = _document()
    result = await assert_document_is_approvable(
        _db(document, ["60.00", "40.00"]),
        org_id=document["org_id"],
        document_id=document["id"],
    )
    assert result["totals"] == {
        "line_cents": [6000, 4000],
        "subtotal_cents": 10000,
        "tax_cents": 2000,
        "total_cents": 12000,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides, expected",
    [
        ({"vendor_id": None}, "supplier"),
        ({"currency": ""}, "currency"),
        ({"total_amount": None}, "total"),
        ({"subtotal": None}, "subtotal"),
        ({"document_date": None}, "invoice date"),
        ({"document_number": None}, "invoice number"),
    ],
)
async def test_missing_financial_fields_block_approval(overrides, expected):
    document = _document(**overrides)
    with pytest.raises(IncompleteFinancialRecord) as failure:
        await assert_document_is_approvable(
            _db(document, ["100.00"]),
            org_id=document["org_id"],
            document_id=document["id"],
        )
    assert expected in str(failure.value)


@pytest.mark.asyncio
async def test_invoice_without_lines_cannot_be_approved():
    document = _document()
    with pytest.raises(IncompleteFinancialRecord) as failure:
        await assert_document_is_approvable(
            _db(document, []),
            org_id=document["org_id"],
            document_id=document["id"],
        )
    assert "billable lines" in str(failure.value)


@pytest.mark.asyncio
async def test_unreconciling_amounts_cannot_be_approved():
    document = _document(total_amount="120.01")
    with pytest.raises(IncompleteFinancialRecord) as failure:
        await assert_document_is_approvable(
            _db(document, ["60.00", "40.00"]),
            org_id=document["org_id"],
            document_id=document["id"],
        )
    assert "reconcile" in str(failure.value)


@pytest.mark.asyncio
async def test_lines_must_sum_to_the_stored_subtotal():
    document = _document()
    with pytest.raises(IncompleteFinancialRecord) as failure:
        await assert_document_is_approvable(
            _db(document, ["60.00", "39.99"]),
            org_id=document["org_id"],
            document_id=document["id"],
        )
    assert "subtotal" in str(failure.value)


@pytest.mark.asyncio
async def test_a_foreign_organization_cannot_read_the_invoice():
    document = _document()
    with pytest.raises(IncompleteFinancialRecord) as failure:
        await assert_document_is_approvable(
            _db(document, ["100.00"]),
            org_id=uuid4(),
            document_id=document["id"],
        )
    assert "no longer available" in str(failure.value)


@pytest.mark.asyncio
async def test_unparseable_amounts_are_refused_not_guessed():
    document = _document()
    with pytest.raises(IncompleteFinancialRecord):
        await assert_document_is_approvable(
            _db(document, ["not-a-number"]),
            org_id=document["org_id"],
            document_id=document["id"],
        )


def test_financial_version_is_stable_for_identical_amounts():
    from app.services.ap.financial_record import financial_version

    document = _document()
    first = financial_version(document, ["60.00", "40.00"])
    assert first == financial_version(dict(document), ["60.00", "40.00"])


@pytest.mark.parametrize(
    "field, value",
    [
        ("vendor_id", "99999999-9999-9999-9999-999999999999"),
        ("currency", "EUR"),
        ("document_number", "INV-2"),
        ("document_date", "2026-12-02"),
        ("total_amount", "120.01"),
        ("tax_amount", "19.99"),
        ("due_date", "2027-01-01"),
    ],
)
def test_any_material_change_produces_a_different_version(field, value):
    from app.services.ap.financial_record import financial_version

    document = _document()
    baseline = financial_version(document, ["60.00", "40.00"])
    changed = financial_version({**document, field: value}, ["60.00", "40.00"])
    assert changed != baseline


def test_a_line_amount_change_produces_a_different_version():
    from app.services.ap.financial_record import financial_version

    document = _document()
    assert financial_version(document, ["60.00", "40.00"]) != financial_version(
        document, ["60.00", "40.01"]
    )


@pytest.mark.asyncio
async def test_approvability_result_carries_the_authorized_version():
    document = _document()
    result = await assert_document_is_approvable(
        _db(document, ["100.00"]),
        org_id=document["org_id"],
        document_id=document["id"],
    )
    assert len(result["version"]) == 64
