"""Supplier/PO-scoped reconciliation totals must use the scoped cohort only.

Kevin's Batch V3-2 review found that a supplier- or PO-scoped overview could
report organization-wide money: case rows were filtered by scope, but the
bucket amounts were summed from the organization-wide entry lists, so a scoped
money total and its case count described different cohorts.

These tests use an in-memory query double (no source DB, no provider) with two
synthetic suppliers, two purchase orders, an unknown-supplier payment and a
second currency. They assert that scoped money, scoped counts and scoped case
rows all come from the same eligible cohort, and that organization-wide totals
are unchanged.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.context.auth import AuthUser
from app.core.auth import get_current_user
from app.core.ocm import get_org_context
from app.core.permissions import VIEW_FINANCE
from app.core.supabase import get_supabase

ORG = UUID("00000000-0000-0000-0000-000000000001")
OTHER_ORG = UUID("00000000-0000-0000-0000-000000000099")
SUPPLIER_A = UUID("00000000-0000-0000-0000-000000000002")
SUPPLIER_B = UUID("00000000-0000-0000-0000-000000000003")
FOREIGN_SUPPLIER = UUID("00000000-0000-0000-0000-000000000004")
USER = UUID("00000000-0000-0000-0000-000000000008")
PO_A = UUID("00000000-0000-0000-0000-000000000010")
PO_B = UUID("00000000-0000-0000-0000-000000000011")
PAY_A = UUID("00000000-0000-0000-0000-000000000030")
PAY_B = UUID("00000000-0000-0000-0000-000000000031")
PAY_B_USD = UUID("00000000-0000-0000-0000-000000000032")
PAY_UNKNOWN_SUPPLIER = UUID("00000000-0000-0000-0000-000000000033")

OVERVIEW = "/api/v2/ap/reconciliation/overview"
CASES = "/api/v2/ap/reconciliation/cases"


class FakeQuery:
    def __init__(self, backend, table):
        self.backend = backend
        self.table = table
        self.filters = []
        self.orders = []
        self.range_args = None
        self.limit_value = None

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, column, value):
        self.filters.append(("eq", column, value))
        return self

    def in_(self, column, values):
        self.filters.append(("in", column, list(values)))
        return self

    def order(self, column, desc=False):
        self.orders.append((column, desc))
        return self

    def limit(self, value):
        self.limit_value = value
        return self

    def range(self, start, end):
        self.range_args = (start, end)
        return self

    def _forbidden(self, *_args, **_kwargs):
        raise AssertionError("Scoped reconciliation read attempted a database write")

    insert = update = delete = upsert = _forbidden

    async def execute(self):
        rows = self.backend._select(self.table, self.filters)
        for column, desc in reversed(self.orders):
            rows.sort(key=lambda row: str(row.get(column) or ""), reverse=desc)
        if self.range_args is not None:
            start, end = self.range_args
            rows = rows[start:end + 1]
        if self.limit_value is not None:
            rows = rows[: self.limit_value]
        return SimpleNamespace(data=rows)


class FakeDB:
    def __init__(self, rows):
        self.rows = rows
        self.tables_read: list[str] = []

    def table(self, name):
        self.tables_read.append(name)
        return FakeQuery(self, name)

    def _select(self, table, filters):
        rows = list(self.rows.get(table, []))
        for kind, column, value in filters:
            if kind == "eq":
                rows = [r for r in rows if str(r.get(column)) == str(value)]
            elif kind == "in":
                wanted = {str(item) for item in value}
                rows = [r for r in rows if str(r.get(column)) in wanted]
        return rows


def _payment(payment_id, supplier_id, amount, currency="GBP", number="ADV"):
    return {
        "id": str(payment_id), "org_id": str(ORG), "vendor_id": supplier_id,
        "document_id": None, "payment_number": number, "provider": "quickbooks",
        "external_id": None, "payment_method": "bank_transfer",
        "amount": amount, "currency": currency, "payment_date": "2026-12-04",
        "status": "completed", "created_at": "2026-12-04T09:00:00+00:00",
        "updated_at": "2026-12-04T09:00:00+00:00",
    }


def make_rows():
    return {
        "vendors": [
            {"id": str(SUPPLIER_A), "org_id": str(ORG), "name": "Atlas"},
            {"id": str(SUPPLIER_B), "org_id": str(ORG), "name": "Nova"},
            {"id": str(FOREIGN_SUPPLIER), "org_id": str(OTHER_ORG), "name": "Foreign"},
        ],
        "documents": [],
        "purchase_orders": [
            {
                "id": str(PO_A), "org_id": str(ORG), "vendor_id": str(SUPPLIER_A),
                "po_number": "PO-A", "amount": "20000.00", "currency": "GBP",
                "issued_date": "2026-12-01", "is_open": True, "status": "open",
                "created_at": "2026-12-01T09:00:00+00:00",
                "updated_at": "2026-12-01T09:00:00+00:00",
            },
            {
                "id": str(PO_B), "org_id": str(ORG), "vendor_id": str(SUPPLIER_B),
                "po_number": "PO-B", "amount": "5000.00", "currency": "GBP",
                "issued_date": "2026-12-03", "is_open": True, "status": "open",
                "created_at": "2026-12-03T09:00:00+00:00",
                "updated_at": "2026-12-03T09:00:00+00:00",
            },
        ],
        "purchase_order_lines": [],
        "goods_receipts": [],
        "goods_receipt_lines": [],
        "payments": [
            _payment(PAY_A, str(SUPPLIER_A), "6000.00", number="ADV-A"),
            _payment(PAY_B, str(SUPPLIER_B), "2500.00", number="ADV-B"),
            _payment(PAY_B_USD, str(SUPPLIER_B), "1000.00", currency="USD", number="ADV-B-USD"),
            _payment(PAY_UNKNOWN_SUPPLIER, None, "700.00", number="ADV-NO-SUPPLIER"),
        ],
        "vendor_credits": [],
        "vendor_credit_applications": [],
        "vendor_credit_events": [],
        "payment_allocations": [],
        "audit_logs": [],
    }


@pytest.fixture
def env(monkeypatch):
    from app.main import app
    from app.services.reconciliation import store as store_module

    db = FakeDB(make_rows())

    async def fake_execute(query):
        return await query.execute()

    monkeypatch.setattr(store_module, "execute", fake_execute)

    async def current_user():
        return AuthUser(id=USER, email="synthetic@example.invalid", is_verified=True)

    async def org_context():
        return SimpleNamespace(
            org_id=ORG, user_id=str(USER), permissions=frozenset({VIEW_FINANCE}),
        )

    async def fake_supabase():
        return db

    monkeypatch.setitem(app.dependency_overrides, get_current_user, current_user)
    monkeypatch.setitem(app.dependency_overrides, get_org_context, org_context)
    monkeypatch.setitem(app.dependency_overrides, get_supabase, fake_supabase)
    return TestClient(app), db


def _by_currency(bucket):
    return {row["currency"]: row for row in bucket["by_currency"]}


def _advance_cohort(cases_response):
    return [
        case for case in cases_response["cases"]
        if case["case_type"] == "recorded_advance"
    ]


def test_organization_scope_totals_are_unchanged(env):
    client, _db = env
    body = client.get(OVERVIEW).json()
    advances = _by_currency(body["buckets"]["unapplied_advances"])
    commitments = _by_currency(body["buckets"]["open_commitments"])

    # Two suppliers, two currencies, no silent conversion.
    assert advances["GBP"]["amount"] == "8500.00"
    assert advances["USD"]["amount"] == "1000.00"
    assert body["buckets"]["unapplied_advances"]["additive_across_currencies"] is False
    assert commitments["GBP"]["amount"] == "25000.00"

    cases = client.get(CASES, params={"workflow": "supplier_advances"}).json()
    assert cases["total"] == 3
    assert body["buckets"]["unapplied_advances"]["case_count"] == 3


def test_supplier_scope_excludes_other_supplier_money(env):
    client, _db = env
    for supplier, expected_gbp, expected_usd, case_count in (
        (SUPPLIER_A, "6000.00", None, 1),
        (SUPPLIER_B, "2500.00", "1000.00", 2),
    ):
        body = client.get(OVERVIEW, params={"supplier_id": str(supplier)}).json()
        bucket = body["buckets"]["unapplied_advances"]
        by_currency = _by_currency(bucket)
        assert by_currency["GBP"]["amount"] == expected_gbp
        if expected_usd is None:
            assert "USD" not in by_currency
        else:
            assert by_currency["USD"]["amount"] == expected_usd
        assert bucket["case_count"] == case_count

        cases = client.get(
            CASES, params={"workflow": "supplier_advances", "supplier_id": str(supplier)},
        ).json()
        cohort = _advance_cohort(cases)
        assert len(cohort) == case_count
        assert {case["supplier_id"] for case in cohort} == {str(supplier)}
        # The bucket money equals the scoped case money: same cohort, no conversion.
        for currency, row in by_currency.items():
            scoped = [c for c in cohort if c["currency"] == currency]
            assert row["amount"] == f"{sum(float(c['amount']) for c in scoped):.2f}"


def test_supplier_scope_open_commitments_only_include_that_supplier(env):
    client, _db = env
    body_a = client.get(OVERVIEW, params={"supplier_id": str(SUPPLIER_A)}).json()
    body_b = client.get(OVERVIEW, params={"supplier_id": str(SUPPLIER_B)}).json()
    assert _by_currency(body_a["buckets"]["open_commitments"])["GBP"]["amount"] == "20000.00"
    assert _by_currency(body_b["buckets"]["open_commitments"])["GBP"]["amount"] == "5000.00"


def test_purchase_order_scope_excludes_other_po_and_organization_money(env):
    client, _db = env
    body = client.get(OVERVIEW, params={"purchase_order_id": str(PO_A)}).json()
    bucket = body["buckets"]["unapplied_advances"]

    # No advance case carries this PO identity, so the complete scoped read
    # reports known zero instead of leaking the organization-wide 8500. With no
    # currency filter there is no authoritative currency to report a zero in.
    assert bucket["state"] == "known_zero"
    assert bucket["reason"] == "complete_read_no_matching_records"
    assert bucket["case_count"] == 0
    assert bucket["by_currency"] == []
    assert _by_currency(body["buckets"]["open_commitments"])["GBP"]["amount"] == "20000.00"

    with_currency = client.get(
        OVERVIEW, params={"purchase_order_id": str(PO_A), "currency": "GBP"},
    ).json()
    assert _by_currency(with_currency["buckets"]["unapplied_advances"])["GBP"]["amount"] == "0.00"

    other = client.get(OVERVIEW, params={"purchase_order_id": str(PO_B)}).json()
    assert _by_currency(other["buckets"]["open_commitments"])["GBP"]["amount"] == "5000.00"
    assert other["buckets"]["unapplied_advances"]["state"] == "known_zero"


def test_supplier_and_po_scope_agree_on_cases_and_totals(env):
    client, _db = env
    body = client.get(
        OVERVIEW,
        params={"supplier_id": str(SUPPLIER_B), "purchase_order_id": str(PO_B)},
    ).json()
    assert body["scope"]["supplier_id"] == str(SUPPLIER_B)
    assert body["scope"]["purchase_order_id"] == str(PO_B)
    assert _by_currency(body["buckets"]["open_commitments"])["GBP"]["amount"] == "5000.00"
    assert body["buckets"]["unapplied_advances"]["case_count"] == 0

    cases = client.get(
        CASES,
        params={"supplier_id": str(SUPPLIER_B), "purchase_order_id": str(PO_B)},
    ).json()
    assert all(case["purchase_order_id"] == str(PO_B) for case in cases["cases"])

    supplier_summary = client.get(
        f"/api/v2/ap/reconciliation/suppliers/{SUPPLIER_B}/summary",
        params={"purchase_order_id": str(PO_B)},
    ).json()
    assert _by_currency(supplier_summary["buckets"]["open_commitments"])["GBP"]["amount"] == "5000.00"


def test_unknown_supplier_payment_stays_explicit_and_out_of_scoped_totals(env):
    client, _db = env
    body = client.get(OVERVIEW).json()
    # The payment without a supplier identity is not assigned to any supplier:
    # it contributes no case, and the read says so instead of treating it as zero.
    assert "advance_payment_missing_supplier_or_timestamp" in body["warnings"]
    assert _by_currency(body["buckets"]["unapplied_advances"])["GBP"]["amount"] == "8500.00"
    for supplier in (SUPPLIER_A, SUPPLIER_B):
        scoped = client.get(OVERVIEW, params={"supplier_id": str(supplier)}).json()
        assert "ADV-NO-SUPPLIER" not in str(scoped["cases_by_area"])


def test_foreign_supplier_and_po_scope_are_refused(env):
    client, _db = env
    foreign = client.get(OVERVIEW, params={"supplier_id": str(FOREIGN_SUPPLIER)})
    assert foreign.status_code == 404

    # PO_B belongs to supplier B, so pairing it with supplier A is not a scope.
    mismatch = client.get(
        OVERVIEW, params={"supplier_id": str(SUPPLIER_A), "purchase_order_id": str(PO_B)},
    )
    assert mismatch.status_code == 404

    unknown_po = client.get(
        OVERVIEW, params={"purchase_order_id": str(UUID(int=900))},
    )
    assert unknown_po.status_code == 404
