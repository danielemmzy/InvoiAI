"""Canonical read-only reconciliation APIs and authoritative ID validation.

Every test uses an in-memory query double; no source DB, provider or payment
transport is used. The double exposes no write methods, so any attempted write
fails the test immediately.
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
SUPPLIER = UUID("00000000-0000-0000-0000-000000000002")
OTHER_SUPPLIER = UUID("00000000-0000-0000-0000-000000000003")
USER = UUID("00000000-0000-0000-0000-000000000008")
PO = UUID("00000000-0000-0000-0000-000000000010")
PO_INVOICE = UUID("00000000-0000-0000-0000-000000000011")
PO_LINE = UUID("00000000-0000-0000-0000-000000000012")
PO_LINE_2 = UUID("00000000-0000-0000-0000-000000000013")
RECEIPT = UUID("00000000-0000-0000-0000-000000000014")
RECEIPT_LINE = UUID("00000000-0000-0000-0000-000000000015")
INVOICE = UUID("00000000-0000-0000-0000-000000000020")
INVOICE_NO_RECEIPT = UUID("00000000-0000-0000-0000-000000000021")
PROFORMA = UUID("00000000-0000-0000-0000-000000000022")
PAYMENT_ADVANCE = UUID("00000000-0000-0000-0000-000000000030")
PAYMENT_INVOICE = UUID("00000000-0000-0000-0000-000000000031")
CREDIT = UUID("00000000-0000-0000-0000-000000000040")
CREDIT_APP = UUID("00000000-0000-0000-0000-000000000041")
REFUND_EVENT = UUID("00000000-0000-0000-0000-000000000042")
AUDIT = UUID("00000000-0000-0000-0000-000000000050")
FOREIGN_INVOICE = UUID("00000000-0000-0000-0000-000000000060")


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
        raise AssertionError("Read-only reconciliation path attempted a database write")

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


def make_rows():
    return {
        "vendors": [
            {"id": str(SUPPLIER), "org_id": str(ORG), "name": "Atlas"},
            {"id": str(OTHER_SUPPLIER), "org_id": str(ORG), "name": "Nova"},
            {"id": str(UUID(int=77)), "org_id": str(OTHER_ORG), "name": "Foreign"},
        ],
        "documents": [
            {
                "id": str(INVOICE), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "document_type": "invoice", "document_number": "INV-1001",
                "document_date": "2026-12-12", "due_date": "2027-01-11",
                "currency": "GBP", "total_amount": "1250.00", "amount_paid": "0.00",
                "amount_due": "1250.00", "payment_terms": "net 30",
                "ap_status": "open", "purchase_order_id": str(PO),
                "is_archived": False, "created_at": "2026-12-12T10:00:00+00:00",
                "updated_at": "2026-12-12T10:00:00+00:00", "metadata": {},
            },
            {
                "id": str(INVOICE_NO_RECEIPT), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "document_type": "invoice", "document_number": "INV-4500",
                "document_date": "2026-12-15", "currency": "GBP",
                "total_amount": "4500.00", "amount_paid": "0.00",
                "amount_due": "4500.00", "payment_terms": "net 30",
                "ap_status": "open", "purchase_order_id": str(PO_INVOICE),
                "is_archived": False, "created_at": "2026-12-15T10:00:00+00:00",
                "updated_at": "2026-12-15T10:00:00+00:00", "metadata": {},
            },
            {
                "id": str(PROFORMA), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "document_type": "invoice", "document_number": "PF-021",
                "document_date": "2026-12-02", "currency": "GBP",
                "total_amount": "3000.00", "amount_paid": None, "amount_due": None,
                "payment_terms": "30% pro forma", "ap_status": "open",
                "purchase_order_id": str(PO), "is_archived": False,
                "created_at": "2026-12-02T10:00:00+00:00",
                "updated_at": "2026-12-02T10:00:00+00:00",
                "metadata": {"reconciliation_source_type": "deposit_request"},
            },
            {
                "id": str(FOREIGN_INVOICE), "org_id": str(OTHER_ORG), "vendor_id": str(UUID(int=77)),
                "document_type": "invoice", "document_number": "FOR-1",
                "currency": "GBP", "total_amount": "100.00",
                "created_at": "2026-12-01T00:00:00+00:00",
            },
        ],
        "purchase_orders": [
            {
                "id": str(PO), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "po_number": "PO-100", "amount": "20000.00", "currency": "GBP",
                "issued_date": "2026-12-01", "is_open": True, "status": "open",
                "created_at": "2026-12-01T09:00:00+00:00",
                "updated_at": "2026-12-01T09:00:00+00:00",
            },
            {
                "id": str(PO_INVOICE), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "po_number": "PO-200", "amount": "5000.00", "currency": "GBP",
                "issued_date": "2026-12-03", "is_open": True, "status": "open",
                "created_at": "2026-12-03T09:00:00+00:00",
                "updated_at": "2026-12-03T09:00:00+00:00",
            },
        ],
        "purchase_order_lines": [
            {
                "id": str(PO_LINE), "org_id": str(ORG), "purchase_order_id": str(PO),
                "line_number": 1, "description": "Widgets", "quantity": "40",
                "unit_price": "200.00", "amount": "8000.00", "currency": "GBP",
                "created_at": "2026-12-01T09:00:00+00:00",
            },
            {
                "id": str(PO_LINE_2), "org_id": str(ORG), "purchase_order_id": str(PO),
                "line_number": 2, "description": "Spares", "quantity": "20",
                "unit_price": "600.00", "amount": "12000.00", "currency": "GBP",
                "created_at": "2026-12-01T09:00:00+00:00",
            },
        ],
        "goods_receipts": [
            {
                "id": str(RECEIPT), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "purchase_order_id": str(PO), "receipt_number": "GRN-03",
                "received_at": "2026-12-05T12:00:00+00:00", "status": "confirmed",
                "created_at": "2026-12-05T12:00:00+00:00",
                "updated_at": "2026-12-05T12:00:00+00:00",
            },
        ],
        "goods_receipt_lines": [
            {
                "id": str(RECEIPT_LINE), "goods_receipt_id": str(RECEIPT),
                "purchase_order_line_id": str(PO_LINE), "description": "Widgets",
                "quantity_ordered": "40", "quantity_received": "40",
                "quantity_accepted": "40", "quantity_rejected": "0",
                "unit_price": "200.00", "created_at": "2026-12-05T12:00:00+00:00",
            },
        ],
        "payments": [
            {
                "id": str(PAYMENT_ADVANCE), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "document_id": None, "payment_number": "ADV-001", "provider": "quickbooks",
                "external_id": "qb-adv-1", "payment_method": "bank_transfer",
                "amount": "6000.00", "currency": "GBP", "payment_date": "2026-12-04",
                "status": "completed", "created_at": "2026-12-04T09:00:00+00:00",
                "updated_at": "2026-12-04T09:00:00+00:00",
            },
            {
                "id": str(PAYMENT_INVOICE), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "document_id": str(INVOICE), "payment_number": "PAY-1001",
                "provider": "quickbooks", "external_id": "qb-pay-1",
                "payment_method": "bank_transfer", "amount": "100.00",
                "currency": "GBP", "payment_date": "2026-12-16",
                "status": "completed", "created_at": "2026-12-16T09:00:00+00:00",
                "updated_at": "2026-12-16T09:00:00+00:00",
            },
        ],
        "vendor_credits": [
            {
                "id": str(CREDIT), "org_id": str(ORG), "vendor_id": str(SUPPLIER),
                "credit_number": "CN-800", "reason": "Returned goods",
                "amount": "800.00", "remaining_amount": "500.00", "currency": "GBP",
                "issued_at": "2026-12-10", "expires_at": "2020-01-01",
                "status": "open", "created_at": "2026-12-10T10:00:00+00:00",
                "updated_at": "2026-12-10T10:00:00+00:00",
            },
        ],
        "vendor_credit_applications": [
            {
                "id": str(CREDIT_APP), "org_id": str(ORG),
                "vendor_credit_id": str(CREDIT), "vendor_id": str(SUPPLIER),
                "document_id": str(INVOICE), "amount": "300.00",
                "currency": "GBP", "created_at": "2026-12-11T10:00:00+00:00",
            },
        ],
        "vendor_credit_events": [
            {
                "id": str(REFUND_EVENT), "org_id": str(ORG),
                "vendor_credit_id": str(CREDIT), "event_type": "refund_requested",
                "details": {"amount": "200.00", "currency": "GBP", "reference": "REF-001"},
                "created_at": "2026-12-12T10:00:00+00:00",
            },
        ],
        "audit_logs": [
            {
                "id": str(AUDIT), "org_id": str(ORG), "user_id": str(USER),
                "action": "vendor_credit.applied", "resource_type": "vendor_credit",
                "resource_id": str(CREDIT), "new_values": {"amount": "300.00"},
                "created_at": "2026-12-11T10:01:00+00:00",
            },
        ],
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


def _set_guards(monkeypatch, *, permissions=frozenset({VIEW_FINANCE}), verified=True, org=ORG):
    from app.main import app

    async def current_user():
        return AuthUser(id=USER, email="synthetic@example.invalid", is_verified=verified)

    async def org_context():
        return SimpleNamespace(org_id=org, user_id=str(USER), permissions=permissions)

    monkeypatch.setitem(app.dependency_overrides, get_current_user, current_user)
    monkeypatch.setitem(app.dependency_overrides, get_org_context, org_context)
    return TestClient(app)


# ---------------------------------------------------------------- source validation


def test_current_source_validation_requires_version_and_is_id_only(env):
    client, _db = env
    row = make_rows()["documents"][0]
    row = {**row, "total_amount": "1250", "amount_due": "1250"}
    base = f"/api/v2/ap/reconciliation/sources/invoice/{INVOICE}"
    read = client.get(base, params={"supplier_id": str(SUPPLIER), "purchase_order_id": str(PO)})
    assert read.status_code == 200
    evidence_version = read.json()["evidence_version"]
    assert read.json()["source"]["source_kind"] == "invoice"
    assert read.headers["cache-control"] == "no-store"

    body = {
        "supplier_id": str(SUPPLIER),
        "purchase_order_id": str(PO),
        "sources": [{"source_kind": "invoice", "source_id": str(INVOICE)}],
    }
    missing = client.post("/api/v2/ap/reconciliation/sources/validate", json=body)
    assert missing.status_code == 400
    assert missing.json()["detail"]["code"] == "RECONCILIATION_VERSION_REQUIRED"

    stale = client.post(
        "/api/v2/ap/reconciliation/sources/validate",
        json=body | {"expected_version": "0" * 64},
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "RECONCILIATION_VERSION_CONFLICT"

    ok = client.post(
        "/api/v2/ap/reconciliation/sources/validate",
        json=body | {"expected_version": evidence_version},
    )
    assert ok.status_code == 200
    result = ok.json()
    assert result["source_authority"] == "authoritative_current_source"
    assert result["read_only"] is True
    assert result["can_apply"] is False
    assert result["can_close"] is False
    assert result["validation_is_not_lock"] is True
    assert result["sources"][0]["amount"] == "1250"
    assert ok.headers["cache-control"] == "no-store"


def test_decimal_equivalent_wire_forms_bind_one_digest():
    from app.services.reconciliation.sources import canonical_from_row, evidence_set_digest

    row = make_rows()["documents"][0]
    first = canonical_from_row("invoice", {**row, "total_amount": "1250"}, ORG)
    second = canonical_from_row("invoice", {**row, "total_amount": "1250.00"}, ORG)
    assert first.content_sha256 == second.content_sha256
    assert evidence_set_digest(
        org_id=ORG, supplier_id=SUPPLIER, purchase_order_id=PO, sources=[first],
    ) == evidence_set_digest(
        org_id=ORG, supplier_id=SUPPLIER, purchase_order_id=PO, sources=[second],
    )


def test_source_validation_rejects_cross_tenant_mismatch_unsupported_and_malformed(env, monkeypatch):
    client, db = env
    body = {
        "supplier_id": str(SUPPLIER),
        "purchase_order_id": str(PO),
        "sources": [{"source_kind": "invoice", "source_id": str(INVOICE)}],
        "expected_version": "0" * 64,
    }
    # Foreign org source ID cannot be seen.
    foreign = body | {"sources": [{"source_kind": "invoice", "source_id": str(FOREIGN_INVOICE)}]}
    assert client.post("/api/v2/ap/reconciliation/sources/validate", json=foreign).status_code == 404
    # Supplier identity mismatch / foreign supplier.
    for supplier in (OTHER_SUPPLIER, UUID(int=77)):
        mismatch = body | {"supplier_id": str(supplier)}
        assert client.post("/api/v2/ap/reconciliation/sources/validate", json=mismatch).status_code == 404
    # PO identity mismatch for the invoice/supplier.
    mismatch_po = body | {"purchase_order_id": str(PO_INVOICE)}
    assert client.post("/api/v2/ap/reconciliation/sources/validate", json=mismatch_po).status_code == 404
    # Tracked evidence kinds have no authoritative current table.
    tracked = body | {"sources": [{"source_kind": "expected_credit", "source_id": str(INVOICE)}]}
    unsupported = client.post("/api/v2/ap/reconciliation/sources/validate", json=tracked)
    assert unsupported.status_code == 422
    assert unsupported.json()["detail"]["code"] == "RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY"
    # Malformed money/currency in an existing source is refused, not zeroed.
    bad_rows = make_rows()
    bad_rows["documents"][0]["total_amount"] = "NaN"
    from app.services.reconciliation import store as store_module
    bad_db = FakeDB(bad_rows)

    async def fake_execute_bad(query):
        return await query.execute()

    monkeypatch.setattr(store_module, "execute", fake_execute_bad)
    from app.main import app
    monkeypatch.setitem(app.dependency_overrides, get_supabase, lambda: bad_db)
    bad = client.post("/api/v2/ap/reconciliation/sources/validate", json=body)
    assert bad.status_code == 422
    assert bad.json()["detail"]["code"] == "RECONCILIATION_SOURCE_INVALID"
    # Only reads happened against existing tables.
    assert "documents" in db.tables_read


def test_source_validation_accepts_all_existing_source_kinds(env):
    client, _db = env
    specs = [
        ("purchase_order", PO, PO),
        ("goods_receipt", RECEIPT, PO),
        ("advance", PAYMENT_ADVANCE, None),
        ("credit_note", CREDIT, None),
    ]
    for kind, source_id, po in specs:
        params = {"supplier_id": str(SUPPLIER)}
        if po:
            params["purchase_order_id"] = str(po)
        read = client.get(
            f"/api/v2/ap/reconciliation/sources/{kind}/{source_id}", params=params,
        )
        assert read.status_code == 200, (kind, read.text)
        body = {
            "supplier_id": str(SUPPLIER),
            "sources": [{"source_kind": kind, "source_id": str(source_id)}],
            "expected_version": read.json()["evidence_version"],
        }
        if po:
            body["purchase_order_id"] = str(po)
        response = client.post("/api/v2/ap/reconciliation/sources/validate", json=body)
        assert response.status_code == 200, (kind, response.text)
        assert response.json()["sources"][0]["source_kind"] == kind
        if kind == "goods_receipt":
            assert response.json()["sources"][0]["amount"] is None


# ------------------------------------------------------------------ read APIs


def test_overview_separates_non_additive_buckets_and_never_zeroes_unavailable(env):
    client, _db = env
    response = client.get("/api/v2/ap/reconciliation/overview", params={"currency": "GBP"})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["read_only"] is True
    assert result["can_apply"] is False
    assert result["can_close"] is False
    assert response.headers["cache-control"] == "no-store"
    buckets = result["buckets"]
    assert buckets["unapplied_advances"]["state"] == "recorded_not_confirmed_available"
    assert buckets["unapplied_advances"]["by_currency"][0]["currency"] == "GBP"
    assert buckets["unapplied_advances"]["by_currency"][0]["amount"] == "6000.00"
    assert buckets["requested_not_paid_advances"]["by_currency"][0]["amount"] == "3000.00"
    assert buckets["expected_credits_refunds"]["state"] == "unavailable"
    assert buckets["expected_credits_refunds"]["case_count"] is None
    assert buckets["expected_credits_refunds"]["by_currency"] == []
    assert buckets["expected_credits_refunds"]["refund_evidence"]["state"] == "unavailable"
    assert buckets["received_not_invoiced"]["state"] == "estimated_not_accrual"
    assert buckets["received_not_invoiced"]["by_currency"][0]["amount"] == "6750.00"
    assert buckets["invoiced_not_received"]["state"] == "estimated_not_accrual"
    # PO-100 open commitment 20000-8000=12000; PO-200 no receipts invoice-only => 5000.
    assert buckets["open_commitments"]["by_currency"][0]["amount"] == "17000.00"
    assert buckets["statement_discrepancies"]["state"] == "unavailable"
    assert buckets["statement_discrepancies"]["case_count"] is None
    assert buckets["statement_discrepancies"]["by_currency"] == []
    assert result["cases_by_area"]["statements_close"] == 0


def test_cases_list_filters_pagination_detail_evidence_history_and_review_validation(env):
    client, _db = env
    listed = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "delivery_vs_invoice", "currency": "GBP", "limit": 1},
    )
    assert listed.status_code == 200, listed.text
    page = listed.json()
    assert page["read_only"] is True
    assert page["can_apply"] is False
    assert page["page_complete"] is False
    assert page["next_offset"] == 1
    assert len(page["cases"]) == 1
    assert page["cases"][0]["workflow"] == "delivery_vs_invoice"
    first_id = page["cases"][0]["id"]
    # Deterministic across repeated reads; no duplicate IDs on full list.
    again = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "delivery_vs_invoice", "currency": "GBP", "limit": 1},
    )
    assert again.json()["cases"][0]["id"] == first_id
    all_cases = client.get("/api/v2/ap/reconciliation/cases", params={"limit": 200}).json()
    ids = [case["id"] for case in all_cases["cases"]]
    assert len(ids) == len(set(ids))
    assert all(case["read_only"] is True for case in all_cases["cases"])

    detail = client.get(f"/api/v2/ap/reconciliation/cases/{first_id}")
    assert detail.status_code == 200
    case = detail.json()["case"]
    assert case["source_authority"] == "authoritative_current_source_read"
    assert case["evidence"]
    evidence = client.get(f"/api/v2/ap/reconciliation/cases/{first_id}/evidence")
    assert evidence.status_code == 200
    assert evidence.json()["evidence_version"] == case["evidence_version"]

    history = client.get(f"/api/v2/ap/reconciliation/cases/{first_id}/history")
    assert history.status_code == 200
    assert history.json()["persisted_case_history"] is False
    assert history.json()["history_source"] == "existing_audit_logs_and_current_source_timestamps_only"

    body = {}
    missing = client.post(f"/api/v2/ap/reconciliation/cases/{first_id}/validate", json=body)
    assert missing.status_code == 400
    assert missing.json()["detail"]["code"] == "RECONCILIATION_VERSION_REQUIRED"
    stale = client.post(
        f"/api/v2/ap/reconciliation/cases/{first_id}/validate",
        json={"expected_version": "0" * 64},
    )
    assert stale.status_code == 409
    ok = client.post(
        f"/api/v2/ap/reconciliation/cases/{first_id}/validate",
        json={
            "expected_version": case["evidence_version"],
            "review_action": "acknowledge_review_only",
            "note": "synthetic review note",
        },
    )
    assert ok.status_code == 200
    review = ok.json()
    assert review["persisted"] is False
    assert review["is_lock"] is False
    assert review["can_apply"] is False
    assert review["can_close"] is False
    assert review["activated_at"]  # compatibility field only, still not persisted


def test_credits_are_booked_not_cash_and_reading_never_expires_credit(env):
    client, db = env
    response = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "credits_and_refunds", "currency": "GBP"},
    )
    assert response.status_code == 200, response.text
    cases = response.json()["cases"]
    booked = [c for c in cases if c["case_type"] == "booked_credit"]
    assert len(booked) == 1
    assert booked[0]["amount"] == "800.00"
    assert booked[0]["amount_state"] == "booked_credit_note"
    assert booked[0]["details"]["recorded_remaining_amount"] == "500.00"
    assert booked[0]["details"]["recorded_applications_total"] == "300.00"
    assert booked[0]["details"]["cash_received_proven"] is False
    assert booked[0]["can_apply"] is False
    refunds = [c for c in cases if c["case_type"] in {"refund_requested", "refund_confirmed"}]
    # Credit events do not invent a refund contract or cash confirmation.
    assert refunds == []
    # Direct read avoided VendorCreditService.list_for_vendor's expiry mutation.
    assert db.rows["vendor_credits"][0]["status"] == "open"
    history = client.get(f"/api/v2/ap/reconciliation/cases/{booked[0]['id']}/history")
    assert history.status_code == 200
    audit_events = [e for e in history.json()["events"] if e["kind"] == "audit_log"]
    assert audit_events and audit_events[0]["action"] == "vendor_credit.applied"


def test_delivery_cases_show_estimated_unknown_accrual_and_missing_receipt(env):
    client, _db = env
    response = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "delivery_vs_invoice", "currency": "GBP"},
    )
    cases = response.json()["cases"]
    grni = [c for c in cases if c["case_type"] == "received_not_invoiced"]
    assert len(grni) == 1
    assert grni[0]["amount"] == "6750.00"
    assert grni[0]["amount_state"] == "estimated_from_accepted_qty_times_po_price"
    assert grni[0]["details"]["existing_accrual"] == {"status": "unknown", "amount": None}
    assert grni[0]["details"]["accepted_quantity"] == "40"
    inr = [c for c in cases if c["case_type"] == "invoiced_not_received"]
    assert len(inr) == 1
    assert inr[0]["amount"] == "4500.00"
    assert inr[0]["amount_state"] == "recorded_invoice_without_receipt"
    assert inr[0]["details"]["existing_accrual"] == {"status": "unknown", "amount": None}


def test_mixed_currency_delivery_withholds_comparison_without_fx_or_usd_fallback(env, monkeypatch):
    client, _db = env
    # Mutate invoice currency to USD while PO is GBP.
    from app.services.reconciliation import store as store_module
    rows = make_rows()
    for row in rows["documents"]:
        if row["id"] == str(INVOICE):
            row["currency"] = "USD"
    db = FakeDB(rows)

    async def fake_execute(query):
        return await query.execute()

    monkeypatch.setattr(store_module, "execute", fake_execute)
    from app.main import app
    monkeypatch.setitem(app.dependency_overrides, get_supabase, lambda: db)
    response = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "delivery_vs_invoice"},
    )
    assert response.status_code == 200
    cases = response.json()["cases"]
    # The USD invoice is never converted; the PO comparison is withheld.
    withheld = [
        c for c in cases
        if c["case_type"] == "delivery_invoice_currency_or_amount_unavailable"
    ]
    assert withheld
    assert withheld[0]["details"]["linked_invoice_total"] is None
    assert all("USD" not in (c["currency"] or "") for c in cases)
    overview = client.get("/api/v2/ap/reconciliation/overview").json()
    for bucket in overview["buckets"].values():
        currencies = [entry["currency"] for entry in bucket.get("by_currency", [])]
        assert len(currencies) == len(set(currencies))


def test_supplier_summary_statements_and_close_export_are_read_only(env):
    client, _db = env
    summary = client.get(
        f"/api/v2/ap/reconciliation/suppliers/{SUPPLIER}/summary",
        params={"currency": "GBP"},
    )
    assert summary.status_code == 200, summary.text
    assert summary.json()["supplier"]["name"] == "Atlas"
    assert summary.json()["can_apply"] is False
    assert summary.json()["can_close"] is False
    foreign = client.get(
        f"/api/v2/ap/reconciliation/suppliers/{OTHER_SUPPLIER}/summary",
        params={"purchase_order_id": str(PO)},
    )
    assert foreign.status_code == 404

    statements = client.get("/api/v2/ap/reconciliation/statements", params={"currency": "GBP"})
    assert statements.status_code == 200
    assert statements.json()["status"] == "unavailable"
    assert statements.json()["discrepancies"]["case_count"] is None
    assert statements.json()["discrepancies"]["no_usd_fallback"] is True

    checklist = client.get("/api/v2/ap/reconciliation/close-checklist", params={"currency": "GBP"})
    assert checklist.status_code == 200
    body = checklist.json()
    assert body["accounting_period_lock"] is False
    assert body["can_close"] is False
    assert body["close_readiness_is_checklist_not_period_lock"] is True
    assert body["checklist"]["statement_differences"]["state"] == "unavailable"
    assert body["checklist"]["statement_differences"]["unresolved_count"] is None
    assert body["checklist"]["accrual_suggestions"]["existing_accrual_status"] == "unknown"
    assert body["checklist"]["accrual_suggestions"]["no_automatic_accrual"] is True

    exported = client.get("/api/v2/ap/reconciliation/close-export", params={"format": "json"})
    assert exported.status_code == 200
    assert exported.json()["accounting_period_lock"] is False
    assert exported.json()["can_close"] is False
    csv_response = client.get("/api/v2/ap/reconciliation/close-export", params={"format": "csv"})
    assert csv_response.status_code == 200
    assert csv_response.headers["content-type"].startswith("text/csv")
    assert csv_response.headers["cache-control"] == "no-store"
    assert csv_response.text.splitlines()[0].startswith("case_id,workflow,case_type")


@pytest.mark.parametrize("permissions,verified", [(set(), True), ({VIEW_FINANCE}, False)])
def test_read_apis_enforce_existing_verified_user_and_finance_view_guards(monkeypatch, permissions, verified):
    from app.main import app
    app.dependency_overrides.clear()
    client = _set_guards(monkeypatch, permissions=permissions, verified=verified)
    assert client.get("/api/v2/ap/reconciliation/overview").status_code == 403


def test_read_apis_require_authentication():
    from app.main import app
    app.dependency_overrides.clear()
    response = TestClient(app).get("/api/v2/ap/reconciliation/overview")
    assert response.status_code == 401


# ------------------------------------------------------------ state matrices


def test_complete_empty_read_reports_known_zero_not_missing(env):
    client, db = env
    db.rows = {"vendors": make_rows()["vendors"]}
    response = client.get("/api/v2/ap/reconciliation/overview", params={"currency": "GBP"})
    assert response.status_code == 200
    buckets = response.json()["buckets"]
    for key in (
        "unapplied_advances", "requested_not_paid_advances",
        "received_not_invoiced", "invoiced_not_received", "open_commitments",
    ):
        bucket = buckets[key]
        assert bucket["state"] == "known_zero", key
        assert bucket["by_currency"] == [
            {"currency": "GBP", "amount": "0.00", "state": "known_zero"}
        ], key
    assert buckets["expected_credits_refunds"]["state"] == "unavailable"
    assert buckets["expected_credits_refunds"]["by_currency"] == []
    assert buckets["statement_discrepancies"]["state"] == "unavailable"
    cases = client.get("/api/v2/ap/reconciliation/cases").json()
    assert cases["total"] == 0
    assert cases["cases"] == []


def test_applied_credit_with_missing_amount_is_awaiting_evidence_not_confirmed(env):
    client, db = env
    credit = db.rows["vendor_credits"][0]
    credit["amount"] = None
    credit["remaining_amount"] = None
    credit["status"] = "applied"
    db.rows["vendor_credit_applications"] = []
    response = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "credits_and_refunds", "currency": "GBP"},
    )
    assert response.status_code == 200
    cases = [c for c in response.json()["cases"] if c["case_type"] == "booked_credit"]
    assert len(cases) == 1
    case = cases[0]
    assert case["amount"] is None
    assert case["amount_state"] == "unknown"
    assert case["status"] == "awaiting_evidence"
    assert case["unresolved"] is True
    codes = {finding["code"] for finding in case["findings"]}
    assert {"missing_amount", "missing_remaining_credit"} <= codes


def test_missing_currency_makes_bucket_partial_without_usd_or_fx_fallback(env):
    import copy

    client, db = env
    db.rows["payments"][0]["currency"] = None
    clean = copy.deepcopy(db.rows["payments"][0])
    clean.update({
        "id": "00000000-0000-0000-0000-000000000032",
        "payment_number": "ADV-002",
        "external_id": "qb-adv-2",
        "currency": "GBP",
        "amount": "500.00",
    })
    db.rows["payments"].append(clean)
    response = client.get("/api/v2/ap/reconciliation/overview")
    assert response.status_code == 200
    bucket = response.json()["buckets"]["unapplied_advances"]
    assert bucket["state"] == "partial"
    assert bucket["reason"] == "some_sources_missing_amount_or_currency"
    assert bucket["missing_currency_source_count"] == 1
    by_currency = {entry["currency"]: entry for entry in bucket["by_currency"]}
    assert by_currency["GBP"]["amount"] == "500.00"
    assert by_currency[None]["amount"] is None
    assert by_currency[None]["state"] == "unavailable"
    assert "USD" not in by_currency


def test_duplicate_advances_are_visible_but_excluded_from_bucket_total(env):
    import copy

    client, db = env
    duplicate = copy.deepcopy(db.rows["payments"][0])
    duplicate["id"] = "00000000-0000-0000-0000-000000000033"
    db.rows["payments"].append(duplicate)
    clean = copy.deepcopy(db.rows["payments"][0])
    clean.update({
        "id": "00000000-0000-0000-0000-000000000034",
        "payment_number": "ADV-003",
        "external_id": "qb-adv-3",
        "amount": "500.00",
    })
    db.rows["payments"].append(clean)
    response = client.get("/api/v2/ap/reconciliation/overview")
    assert response.status_code == 200
    bucket = response.json()["buckets"]["unapplied_advances"]
    assert bucket["state"] == "partial"
    assert bucket["reason"] == "duplicate_advance_amounts_excluded_from_total"
    assert bucket["by_currency"][0]["currency"] == "GBP"
    # Duplicates (2 x 6000) are excluded; only the unambiguous 500 counts.
    assert bucket["by_currency"][0]["amount"] == "500.00"
    cases = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "supplier_advances", "currency": "GBP"},
    ).json()["cases"]
    duplicates = [
        c for c in cases
        if any(f["code"] == "duplicate_advance_evidence" for f in c["findings"])
    ]
    assert len(duplicates) == 2
    assert all(c["status"] == "awaiting_evidence" for c in duplicates)


def test_source_validation_digest_binds_child_purchase_order_lines(env):
    client, db = env
    params = {"supplier_id": str(SUPPLIER), "purchase_order_id": str(PO)}
    first = client.get(
        f"/api/v2/ap/reconciliation/sources/purchase_order/{PO}", params=params,
    )
    assert first.status_code == 200, first.text
    version = first.json()["evidence_version"]
    db.rows["purchase_order_lines"][0]["unit_price"] = "999.00"
    stale = client.post(
        "/api/v2/ap/reconciliation/sources/validate",
        json={
            "supplier_id": str(SUPPLIER),
            "purchase_order_id": str(PO),
            "sources": [{"source_kind": "purchase_order", "source_id": str(PO)}],
            "expected_version": version,
        },
    )
    assert stale.status_code == 409
    second = client.get(
        f"/api/v2/ap/reconciliation/sources/purchase_order/{PO}", params=params,
    )
    assert second.status_code == 200
    changed = second.json()["evidence_version"]
    assert changed != version
    ok = client.post(
        "/api/v2/ap/reconciliation/sources/validate",
        json={
            "supplier_id": str(SUPPLIER),
            "purchase_order_id": str(PO),
            "sources": [{"source_kind": "purchase_order", "source_id": str(PO)}],
            "expected_version": changed,
        },
    )
    assert ok.status_code == 200


def test_foreign_scope_query_and_schema_validation_errors(env):
    client, _db = env
    assert client.get(
        "/api/v2/ap/reconciliation/overview",
        params={"supplier_id": str(OTHER_SUPPLIER), "purchase_order_id": str(PO)},
    ).status_code == 404
    assert client.get(
        "/api/v2/ap/reconciliation/overview",
        params={"supplier_id": str(UUID(int=77))},
    ).status_code == 404
    assert client.get(
        "/api/v2/ap/reconciliation/cases", params={"supplier_id": "not-a-uuid"},
    ).status_code == 422
    assert client.get(
        "/api/v2/ap/reconciliation/close-checklist",
        params={"period_start": "2026-12-31", "period_end": "2026-12-01"},
    ).status_code == 422
    assert client.get(
        "/api/v2/ap/reconciliation/overview", params={"currency": "US"},
    ).status_code == 422
    assert client.get(
        "/api/v2/ap/reconciliation/close-export", params={"format": "xml"},
    ).status_code == 422


def test_malformed_currency_or_precision_refused_not_zeroed(env):
    client, db = env
    db.rows["payments"][0]["currency"] = "GBP1"
    bad_currency = client.get(
        f"/api/v2/ap/reconciliation/sources/advance/{PAYMENT_ADVANCE}",
        params={"supplier_id": str(SUPPLIER)},
    )
    assert bad_currency.status_code == 422
    assert bad_currency.json()["detail"]["code"] == "RECONCILIATION_SOURCE_INVALID"
    db.rows["payments"][0]["currency"] = "GBP"
    db.rows["payments"][0]["amount"] = "123.456"
    bad_precision = client.get(
        f"/api/v2/ap/reconciliation/sources/advance/{PAYMENT_ADVANCE}",
        params={"supplier_id": str(SUPPLIER)},
    )
    assert bad_precision.status_code == 422
    assert bad_precision.json()["detail"]["code"] == "RECONCILIATION_SOURCE_INVALID"


def test_invoice_missing_amount_creates_awaiting_case_not_silent_zero(env):
    client, db = env
    for row in db.rows["documents"]:
        if row["id"] == str(INVOICE_NO_RECEIPT):
            row["total_amount"] = None
            row["amount_due"] = None
    response = client.get(
        "/api/v2/ap/reconciliation/cases",
        params={"workflow": "delivery_vs_invoice", "currency": "GBP"},
    )
    assert response.status_code == 200
    cases = response.json()["cases"]
    incomplete = [c for c in cases if c["case_type"] == "invoice_evidence_incomplete"]
    assert len(incomplete) == 1
    assert incomplete[0]["amount"] is None
    assert incomplete[0]["status"] == "awaiting_evidence"
    assert incomplete[0]["unresolved"] is True
    assert not [
        c for c in cases
        if c["primary_source_id"] == str(INVOICE_NO_RECEIPT)
        and c["case_type"] == "invoiced_not_received"
    ]
