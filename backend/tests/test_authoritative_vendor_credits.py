"""Workstream K — supplier credits: allocation, cancellation and concurrency.

A supplier credit is a liability: applying one twice, or applying two credits that together
exceed the bill, silently pays a vendor twice. The audited RPC `apply_vendor_credit_with_audit`
is the only production writer, and it locks the credit row *and* the bill row before deciding.
This module proves that against the authentic schema, with two OS-level request paths running
at once, rather than trusting the reading.

Evidence is read from committed rows: `vendor_credits`, `vendor_credit_applications`,
`vendor_credit_events`, and `documents.amount_due`.
"""

from __future__ import annotations

import asyncio
from decimal import Decimal
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000c601"
OTHER_ORG = "00000000-0000-0000-0000-00000000c602"
ACTOR = "00000000-0000-0000-0000-00000000c603"
VENDOR = "00000000-0000-0000-0000-00000000c604"
OTHER_VENDOR = "00000000-0000-0000-0000-00000000c605"
BILL = "00000000-0000-0000-0000-00000000c606"


@pytest.fixture
def credits(request):
    database = request.getfixturevalue("authoritative_db")
    _bind(request, database.db)
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit) values
          ('{ORG}','Credits','credits','pro',1000),
          ('{OTHER_ORG}','Elsewhere','elsewhere','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active) values
          ('{ORG}','{ACTOR}','admin',true),
          ('{OTHER_ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name) values
          ('{VENDOR}','{ORG}','Acme Supplies'),
          ('{OTHER_VENDOR}','{ORG}','Other Supplies');
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,total_amount,
            amount_due,ap_enabled,ap_status,match_status)
          values('{BILL}','{ORG}','{VENDOR}','Acme Supplies','INV-1','bill.pdf','pdf',
                 'approved','invoice','general','complete','manual','USD',100.00,100.00,
                 100.00,true,'approved','matched');
        """
    )
    return database


def _bind(request, db) -> None:
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: db)


def _service():
    from app.services.vendor.vendor_credit_service import VendorCreditService

    return VendorCreditService()


def _create(amount: str, *, vendor=VENDOR, org=ORG) -> str:
    created = asyncio.run(
        _service().create(
            UUID(org),
            UUID(vendor),
            UUID(ACTOR),
            {
                "amount": Decimal(amount),
                "currency": "USD",
                "credit_number": f"CR-{uuid4().hex[:8]}",
                "reason": "Damaged goods",
            },
        )
    )
    return str(created["id"])


def _apply(credit_id: str, amount: str, *, document=BILL, org=ORG):
    return _service().apply(
        UUID(org), UUID(credit_id), UUID(ACTOR), UUID(document), Decimal(amount)
    )


def _credit(database, credit_id: str) -> dict:
    import json

    return json.loads(
        database.sql(
            "select to_jsonb(c)::text from public.vendor_credits c "
            f"where id = '{credit_id}';"
        ).strip()
    )


def _amount_due(database, document: str = BILL) -> Decimal:
    return Decimal(database.scalar(f"select amount_due from public.documents where id = '{document}';"))


def _applications(database, document: str = BILL) -> int:
    return int(
        database.scalar(
            "select count(*) from public.vendor_credit_applications "
            f"where document_id = '{document}';"
        )
    )


def test_creating_a_credit_records_it_and_its_audit_event(credits):
    credit_id = _create("40.00")

    credit = _credit(credits, credit_id)
    assert Decimal(credit["amount"]) == Decimal("40.00")
    assert Decimal(credit["remaining_amount"]) == Decimal("40.00")
    assert credit["status"] == "open"
    assert credits.scalar(
        "select count(*) from public.vendor_credit_events "
        f"where vendor_credit_id = '{credit_id}' and event_type = 'created';"
    ).strip() == "1"


def test_an_application_reduces_both_the_credit_and_the_bill(credits):
    credit_id = _create("40.00")

    asyncio.run(_apply(credit_id, "25.00"))

    credit = _credit(credits, credit_id)
    assert Decimal(credit["remaining_amount"]) == Decimal("15.00")
    assert credit["status"] == "partially_applied"
    assert _amount_due(credits) == Decimal("75.00")
    events = credits.sql(
        "select event_type from public.vendor_credit_events "
        f"where vendor_credit_id = '{credit_id}' order by created_at;"
    ).split()
    assert "applied_to_bill" in events


def test_applying_the_whole_credit_marks_it_applied(credits):
    credit_id = _create("100.00")

    asyncio.run(_apply(credit_id, "100.00"))

    assert _credit(credits, credit_id)["status"] == "applied"
    assert _amount_due(credits) == Decimal("0.00")
    # The status vocabulary has no `credited` member, so the bill keeps its status and the
    # outstanding balance lives in `amount_due` (recorded as an owner decision, INV-F89).
    assert credits.scalar(
        f"select ap_status from public.documents where id = '{BILL}';"
    ).strip() == "approved"


def test_more_than_the_credit_holds_is_refused(credits):
    credit_id = _create("40.00")

    with pytest.raises((ValueError, Exception)) as refused:
        asyncio.run(_apply(credit_id, "41.00"))
    assert "available credit balance" in str(refused.value).lower()

    assert _applications(credits) == 0
    assert _amount_due(credits) == Decimal("100.00")


def test_more_than_the_bill_owes_is_refused(credits):
    credit_id = _create("200.00")

    with pytest.raises((ValueError, Exception)) as refused:
        asyncio.run(_apply(credit_id, "150.00"))
    assert "remaining balance" in str(refused.value).lower()

    assert _applications(credits) == 0
    assert Decimal(str(_credit(credits, credit_id)["remaining_amount"])) == Decimal("200.00")


def test_a_credit_from_another_vendor_is_refused(credits):
    credit_id = _create("40.00", vendor=OTHER_VENDOR)

    with pytest.raises((ValueError, Exception)) as refused:
        asyncio.run(_apply(credit_id, "10.00"))
    assert "same vendor" in str(refused.value).lower()


def test_a_credit_in_another_currency_is_refused(credits):
    created = asyncio.run(
        _service().create(
            UUID(ORG),
            UUID(VENDOR),
            UUID(ACTOR),
            {"amount": Decimal("40.00"), "currency": "GBP", "credit_number": "CR-GBP"},
        )
    )
    with pytest.raises((ValueError, Exception)) as refused:
        asyncio.run(_apply(str(created["id"]), "10.00"))
    assert "currenc" in str(refused.value).lower()


def test_a_credit_cannot_be_applied_to_a_paid_bill(credits):
    credits.sql(f"update public.documents set ap_status = 'rejected' where id = '{BILL}';")
    credit_id = _create("40.00")

    with pytest.raises((ValueError, Exception)) as refused:
        asyncio.run(_apply(credit_id, "10.00"))
    assert "inactive" in str(refused.value).lower() or "paid" in str(refused.value).lower()


def test_a_fully_applied_credit_cannot_be_cancelled(credits):
    credit_id = _create("40.00")
    asyncio.run(_apply(credit_id, "40.00"))

    with pytest.raises((ValueError, Exception)) as refused:
        asyncio.run(_service().cancel(UUID(ORG), UUID(credit_id), UUID(ACTOR), "wrong"))
    assert "cancel" in str(refused.value).lower()


def test_cancelling_an_unused_credit_records_the_reason(credits):
    credit_id = _create("40.00")

    asyncio.run(_service().cancel(UUID(ORG), UUID(credit_id), UUID(ACTOR), "issued in error"))

    credit = _credit(credits, credit_id)
    assert credit["status"] == "cancelled"
    events = credits.sql(
        "select event_type from public.vendor_credit_events "
        f"where vendor_credit_id = '{credit_id}';"
    )
    assert "cancelled" in events
    assert _amount_due(credits) == Decimal("100.00"), "cancelling releases nothing on the bill"


def test_a_credit_from_another_tenant_is_not_found(credits):
    """Cross-tenant credit identifiers are invisible, and cross-tenant vendors are refused."""

    other_vendor = str(uuid4())
    credits.sql(
        f"""
        insert into public.vendors(id,org_id,name)
          values('{other_vendor}','{OTHER_ORG}','Elsewhere Supplies');
        """
    )
    # A vendor id from another organization cannot be used to create a credit here.
    with pytest.raises(ValueError) as refused:
        _create("10.00", vendor=other_vendor)
    assert "vendor" in str(refused.value).lower()

    theirs = _create("10.00", vendor=other_vendor, org=OTHER_ORG)
    with pytest.raises((ValueError, Exception)) as invisible:
        asyncio.run(_apply(theirs, "5.00"))
    assert "not found" in str(invisible.value).lower()

    assert _applications(credits) == 0
    assert _amount_due(credits) == Decimal("100.00")


def _concurrently(call_one, call_two):
    """Two OS threads, so the two applications really overlap in the database."""

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=2) as pool:
        return [future.result() for future in [pool.submit(call_one), pool.submit(call_two)]]


def test_two_credits_cannot_together_overpay_one_bill(credits):
    """The expensive race: two different credits, each affordable alone."""

    first = _create("80.00")
    second = _create("80.00")

    def apply(credit_id: str):
        try:
            asyncio.run(_apply(credit_id, "80.00"))
            return "applied"
        except Exception as exc:  # noqa: BLE001 - the refusal is the expected outcome
            return f"refused: {exc}"

    outcomes = _concurrently(lambda: apply(first), lambda: apply(second))

    assert outcomes.count("applied") == 1, outcomes
    applied_total = sum(
        Decimal(row)
        for row in credits.sql(
            "select amount from public.vendor_credit_applications "
            f"where document_id = '{BILL}';"
        ).split()
    )
    assert applied_total <= Decimal("100.00")
    assert _amount_due(credits) >= Decimal("0.00")


def test_one_credit_cannot_be_spent_twice_concurrently(credits):
    """Same credit, two requests, each affordable alone, together more than it holds."""

    credit_id = _create("60.00")

    def apply():
        try:
            asyncio.run(_apply(credit_id, "60.00"))
            return "applied"
        except Exception as exc:  # noqa: BLE001
            return f"refused: {exc}"

    outcomes = _concurrently(apply, apply)

    assert outcomes.count("applied") == 1, outcomes
    credit = _credit(credits, credit_id)
    assert Decimal(str(credit["remaining_amount"])) == Decimal("0.00")
    assert _applications(credits) == 1
