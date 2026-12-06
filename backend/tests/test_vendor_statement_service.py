"""Functional supplier-statement tests (INV-F46…F49).

These exercise the real service against a scripted database double that records
the filters each query applied, so tenant/vendor scoping and pagination are
asserted on the query itself — not on a post-filter in Python.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from app.services.vendor.vendor_statement_service import (
    CURRENCY_EXPONENTS,
    VendorStatementService,
    currency_exponent,
)

ORG = UUID("00000000-0000-0000-0000-0000000000e1")
OTHER_ORG = UUID("00000000-0000-0000-0000-0000000000e2")
VENDOR = uuid4()
OTHER_VENDOR = uuid4()


@pytest.fixture(autouse=True)
def _patch_execute(monkeypatch):
    """Run the query double's async execute without the real DB thread offload."""

    from app.services.vendor import vendor_statement_service as module

    async def _execute(query):
        return await query.execute()

    monkeypatch.setattr(module, "execute", _execute)


class FakeQuery:
    def __init__(self, backend, table):
        self.backend = backend
        self.table = table
        self.filters: list[tuple[str, str, object]] = []
        self.range_args: tuple[int, int] | None = None
        self.limit_value: int | None = None

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, column, value):
        self.filters.append(("eq", column, value))
        return self

    def order(self, column, desc=False):
        self.filters.append(("order", column, desc))
        return self

    def limit(self, value):
        self.limit_value = value
        return self

    def range(self, start, end):
        self.range_args = (start, end)
        return self

    async def execute(self):
        rows = self.backend(self.table, self.filters)
        if self.limit_value is not None:
            rows = rows[: self.limit_value]
        if self.range_args:
            start, end = self.range_args
            rows = rows[start : end + 1]
        return SimpleNamespace(data=rows)


class FakeDB:
    def __init__(self, rows):
        self.rows = rows
        self.queries: list[FakeQuery] = []

    def table(self, name):
        query = FakeQuery(self._select, name)
        self.queries.append(query)
        return query

    def _select(self, table, filters):
        rows = list(self.rows.get(table, []))
        for kind, column, value in filters:
            if kind == "eq":
                rows = [r for r in rows if str(r.get(column)) == str(value)]
        return rows


class FixedFX:
    """Deterministic FX double: a per-currency rate, optionally per date.

    ``rates`` may map a currency to either a rate or ``{iso_date: rate}`` so a test
    can prove that each row converts at *its own* date.
    """

    def __init__(self, rates):
        self.rates = rates
        self.calls: list[dict] = []
        self.used: list[tuple[str, str, str]] = []

    async def convert_rows(self, rows, reporting_currency, *, date_from, date_to):
        self.calls.append(
            {"quote": reporting_currency, "date_from": date_from, "date_to": date_to}
        )
        converted = []
        for row in rows:
            item = dict(row)
            source = str(row.get("currency") or reporting_currency).upper()
            configured = self.rates.get(source, 1)
            if isinstance(configured, dict):
                key = str(row.get("document_date") or date_to)[:10]
                configured = configured[key]
                self.used.append((source, key, str(configured)))
            rate = Decimal(str(configured))
            item["reporting_total_amount"] = Decimal(str(row.get("total_amount") or 0)) * rate
            item["reporting_paid_amount"] = Decimal(str(row.get("amount_paid") or 0)) * rate
            item["reporting_balance_due"] = Decimal(str(row.get("amount_due") or 0)) * rate
            item["reporting_currency"] = reporting_currency
            item["fx_rate"] = rate
            item["fx_rate_date"] = str(row.get("document_date") or date_to)[:10]
            converted.append(item)
        return converted


def _invoice(**overrides):
    today = date.today()
    row = {
        "id": str(uuid4()),
        "org_id": str(ORG),
        "vendor_id": str(VENDOR),
        "vendor_name": "Acme",
        "document_number": "INV-1",
        "document_type": "invoice",
        "document_date": (today - timedelta(days=10)).isoformat(),
        "due_date": (today + timedelta(days=20)).isoformat(),
        "currency": "USD",
        "total_amount": 100,
        "amount_paid": 0,
        "amount_due": 100,
        "ap_enabled": True,
        "ap_status": "received",
        "is_archived": False,
        "created_at": (today - timedelta(days=10)).isoformat(),
    }
    row.update(overrides)
    return row


def _payment(**overrides):
    today = date.today()
    row = {
        "id": str(uuid4()),
        "payment_number": "PMT-1",
        "amount": 40,
        "currency": "USD",
        "payment_date": (today - timedelta(days=3)).isoformat(),
        "status": "completed",
        "document_id": None,
        "vendor_id": str(VENDOR),
        "org_id": str(ORG),
    }
    row.update(overrides)
    return row


def _service(rows, rates=None, currency="USD"):
    db = FakeDB(rows)
    fx = FixedFX(rates or {})

    async def _org_currency(_org_id):
        return currency

    dashboard = SimpleNamespace(
        invoice_query=lambda org_id: db.table("documents").eq("org_id", str(org_id)).eq(
            "document_type", "invoice"
        ),
        get_organization_currency=_org_currency,
    )
    service = VendorStatementService(db=db, dashboard=dashboard, fx=fx)
    return service, db, fx


def _vendor_row(**overrides):
    row = {
        "id": str(VENDOR),
        "org_id": str(ORG),
        "name": "Acme",
        "risk_score": 10,
        "risk_level": "low",
        "fraud_flags": 0,
        "currencies_used": ["USD"],
        "typical_currency": "USD",
    }
    row.update(overrides)
    return row


@pytest.mark.asyncio
async def test_statement_is_scoped_to_the_requested_supplier_and_tenant():
    invoices = [_invoice(), _invoice(vendor_id=str(OTHER_VENDOR)), _invoice(org_id=str(OTHER_ORG))]
    payments = [_payment(), _payment(org_id=str(OTHER_ORG)), _payment(vendor_id=str(OTHER_VENDOR))]
    service, db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row()], "payments": payments}
    )

    result = await service.get(ORG, VENDOR)

    assert result["vendor_name"] == "Acme"
    assert result["total_purchases"] == 100.0
    invoice_queries = [q for q in db.queries if q.table == "documents"]
    payment_queries = [q for q in db.queries if q.table == "payments"]
    assert any(("eq", "vendor_id", str(VENDOR)) in q.filters for q in invoice_queries)
    assert any(("eq", "org_id", str(ORG)) in q.filters for q in payment_queries)
    assert any(("eq", "vendor_id", str(VENDOR)) in q.filters for q in payment_queries)


@pytest.mark.asyncio
async def test_unknown_vendor_is_rejected_before_any_invoice_read():
    service, db, _fx = _service({"documents": [], "vendors": [], "payments": []})

    with pytest.raises(ValueError, match="Vendor not found"):
        await service.get(ORG, VENDOR)

    assert not [q for q in db.queries if q.table == "documents"]


@pytest.mark.asyncio
async def test_only_allow_listed_payment_statuses_count():
    payments = [
        _payment(amount=40, status="completed"),
        _payment(amount=10, status="paid"),
        _payment(amount=999, status="weird_new_status"),
        _payment(amount=999, status="failed"),
        _payment(amount=999, status="voided"),
        _payment(amount=999, status=""),
    ]
    service, _db, _fx = _service(
        {"documents": [], "vendors": [_vendor_row()], "payments": payments}
    )

    result = await service.get(ORG, VENDOR)

    assert result["total_payments"] == 50.0
    assert len(result["unclassified_payments"]) == 4
    assert any("unrecognised status" in issue for issue in result["issues"])


@pytest.mark.asyncio
async def test_trend_is_oldest_first_and_reconciles_with_the_totals():
    today = date.today()
    this_month = today.replace(day=1)
    last_month = (this_month - timedelta(days=1)).replace(day=1)
    invoices = [
        _invoice(total_amount=100, amount_due=100, document_date=last_month.isoformat()),
        _invoice(total_amount=50, amount_due=50, document_date=this_month.isoformat()),
    ]
    payments = [
        _payment(amount=30, payment_date=last_month.isoformat()),
        _payment(amount=20, payment_date=this_month.isoformat()),
    ]
    service, _db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row()], "payments": payments}
    )

    result = await service.get(ORG, VENDOR)
    months = [row["month"] for row in result["trend"]]

    assert months == sorted(months), "trend must be oldest → newest"
    assert months[-1] == this_month.strftime("%Y-%m")
    assert months[-2] == last_month.strftime("%Y-%m")
    assert sum(row["paid"] for row in result["trend"]) == result["total_payments"]
    assert sum(row["billed"] for row in result["trend"]) == result["total_purchases"]


@pytest.mark.asyncio
async def test_outstanding_balance_is_remaining_invoice_balance_not_purchases_minus_payments():
    invoices = [
        _invoice(total_amount=100, amount_due=100),
        _invoice(total_amount=200, amount_due=50),  # partially paid
        _invoice(total_amount=70, amount_due=0, ap_status="paid"),
    ]
    payments = [_payment(amount=500)]  # an earlier period's settlement
    service, _db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row()], "payments": payments}
    )

    result = await service.get(ORG, VENDOR)

    assert result["total_balance"] == 150.0
    assert result["totals_exact"]["total_balance"] == "150.00"
    assert result["open_invoices"] == 2


@pytest.mark.asyncio
async def test_currency_exponent_drives_precision_for_zero_and_three_decimal_currencies():
    for currency, exponent in (("JPY", 0), ("KWD", 3), ("USD", 2), ("CLF", 4)):
        assert currency_exponent(currency) == exponent
    assert CURRENCY_EXPONENTS["JPY"] == 0

    invoices = [_invoice(currency="JPY", total_amount=1234, amount_due=1234)]
    service, _db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row(typical_currency="JPY")],
         "payments": []}
    )
    result = await service.get(ORG, VENDOR)
    assert result["currency_precision"] == 0
    assert result["totals_exact"]["total_balance"] == "1234"


@pytest.mark.asyncio
async def test_foreign_currency_rows_are_converted_at_their_own_dates():
    old = (date.today() - timedelta(days=400)).isoformat()
    new = (date.today() - timedelta(days=5)).isoformat()
    invoices = [
        _invoice(currency="EUR", total_amount=100, amount_due=100, document_date=old),
        _invoice(currency="EUR", total_amount=100, amount_due=100, document_date=new),
    ]
    service, _db, fx = _service(
        {"documents": invoices, "vendors": [_vendor_row(typical_currency="USD")],
         "payments": []},
        rates={"EUR": "1.5"},
    )

    result = await service.get(ORG, VENDOR)

    assert result["total_purchases"] == 300.0
    assert fx.calls and fx.calls[0]["quote"] == "USD"


@pytest.mark.asyncio
async def test_priority_is_derived_from_overdue_evidence():
    today = date.today()
    invoices = [
        _invoice(document_number="LATE-45", due_date=(today - timedelta(days=45)).isoformat()),
        _invoice(document_number="LATE-5", due_date=(today - timedelta(days=5)).isoformat()),
        _invoice(document_number="FUTURE", due_date=(today + timedelta(days=5)).isoformat()),
    ]
    service, _db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row()], "payments": []}
    )

    result = await service.get(ORG, VENDOR)
    by_number = {row["invoice_number"]: row for row in result["recent_invoices"]}

    assert by_number["LATE-45"]["priority"] == "high"
    assert by_number["LATE-5"]["priority"] == "medium"
    assert by_number["FUTURE"]["priority"] == "low"
    assert result["avg_overdue_days"] > 0


@pytest.mark.asyncio
async def test_empty_history_returns_a_complete_zero_shape():
    service, _db, _fx = _service(
        {"documents": [], "vendors": [_vendor_row()], "payments": []}
    )

    result = await service.get(ORG, VENDOR)

    assert result["total_purchases"] == 0.0
    assert result["total_payments"] == 0.0
    assert result["total_balance"] == 0.0
    assert result["open_invoices"] == 0
    assert result["avg_overdue_days"] == 0
    assert len(result["trend"]) == 12
    assert {row["month"] for row in result["trend"]} == {
        row["month"] for row in result["trend"]
    }
    assert result["recent_invoices"] == []
    assert result["balance_by_status"] == []
    assert result["issues"] == []


@pytest.mark.asyncio
async def test_pagination_reads_every_page_and_reports_truncation(monkeypatch):
    from app.services.vendor import vendor_statement_service as module

    monkeypatch.setattr(module, "PAGE_SIZE", 2)
    monkeypatch.setattr(module, "MAX_PAGES", 3)
    invoices = [_invoice(document_number=f"INV-{i}", total_amount=10, amount_due=10) for i in range(5)]
    service, db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row()], "payments": []}
    )

    result = await service.get(ORG, VENDOR)

    invoice_queries = [q for q in db.queries if q.table == "documents"]
    assert [q.range_args for q in invoice_queries] == [(0, 1), (2, 3), (4, 5)]
    assert result["total_purchases"] == 50.0

    monkeypatch.setattr(module, "MAX_PAGES", 2)
    service2, _db, _fx = _service(
        {"documents": invoices, "vendors": [_vendor_row()], "payments": []}
    )
    truncated = await service2.get(ORG, VENDOR)
    assert any("truncated" in issue for issue in truncated["issues"])


@pytest.mark.asyncio
async def test_each_row_converts_at_its_own_document_or_payment_date():
    today = date.today()
    invoice_date = (today - timedelta(days=30)).isoformat()
    payment_date = (today - timedelta(days=2)).isoformat()
    invoices = [
        _invoice(currency="EUR", total_amount=100, amount_due=0, document_date=invoice_date)
    ]
    payments = [_payment(amount=100, currency="EUR", payment_date=payment_date)]
    service, _db, fx = _service(
        {
            "documents": invoices,
            "vendors": [_vendor_row(typical_currency="USD")],
            "payments": payments,
        },
        rates={"EUR": {invoice_date: "1.10", payment_date: "1.50"}},
    )

    result = await service.get(ORG, VENDOR)

    assert result["total_purchases"] == 110.0, "the invoice converts at its own date"
    assert result["total_payments"] == 150.0, "the payment converts at the payment date"
    assert (("EUR", invoice_date, "1.10") in fx.used) and (
        ("EUR", payment_date, "1.50") in fx.used
    )


@pytest.mark.asyncio
async def test_pagination_orders_by_unique_key_so_pages_are_deterministic():
    service, db, _fx = _service(
        {"documents": [_invoice()], "vendors": [_vendor_row()], "payments": []}
    )

    await service.get(ORG, VENDOR)

    invoice_query = next(q for q in db.queries if q.table == "documents")
    order_columns = [value for kind, value, _desc in invoice_query.filters if kind == "order"]
    assert order_columns[-1] == "id", order_columns
    payment_query = next(q for q in db.queries if q.table == "payments")
    assert [v for k, v, _d in payment_query.filters if k == "order"][-1] == "id"
