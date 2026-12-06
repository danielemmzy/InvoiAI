"""Supplier credits and payment preparation — the approved behaviour (owner decision 4).

The bill keeps its gross total and every credit application stays an individual record. What the
payment workflow prepares is the **remaining payable**: `documents.amount_due` once a credit has
touched the bill, otherwise the approved gross total. Enforced by the database
(`ticket31_guard_payment_instruction`, `ticket50_guard_payment_balance`, migration #34), not by a
service-level check:

* a new instruction records the payable, and none may exist when nothing is owed;
* an instruction may only be released while its amount still equals the payable — a credit that
  lands after preparation makes the instruction stale, and the fix is an authorized cancellation and
  a replacement, never a silent rewrite;
* existing rows are never amended, so the financial history stays exactly what was issued.

These tests replace the session-20 module that pinned the *gross* behaviour: that module was correct
about the code as it stood and is now superseded by the approved decision.
"""

from __future__ import annotations

import asyncio
from decimal import Decimal
from uuid import UUID

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000c701"
ACTOR = "00000000-0000-0000-0000-00000000c702"
VENDOR = "00000000-0000-0000-0000-00000000c703"
BILL = "00000000-0000-0000-0000-00000000c704"


@pytest.fixture
def world(request):
    database = request.getfixturevalue("authoritative_db")
    _bind(request, database.db)
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Credit Payment','credit-payment','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        insert into public.vendors(id,org_id,name)
          values('{VENDOR}','{ORG}','Acme Supplies');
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


def _bill(database, *, total="100.00", ap_status="payment_ready") -> str:
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,file_name,file_type,status,
            document_type,industry,pipeline_stage,source,currency,subtotal,tax_amount,
            total_amount,amount_due,ap_enabled,ap_status,match_status)
          values('{BILL}','{ORG}','{VENDOR}','Acme Supplies','INV-1','bill.pdf','pdf',
                 'approved','invoice','general','complete','manual','USD',{total},0.00,
                 {total},{total},true,'{ap_status}','matched')
          on conflict (id) do nothing;
        """
    )
    database.sql(
        f"""
        update public.documents d
           set approved_financial_version = public.ticket23_financial_digest(d.org_id, d.id)
         where d.id = '{BILL}';
        insert into public.payment_authorizations(org_id,document_id,status)
          values('{ORG}','{BILL}','authorized');
        """
    )
    return BILL


def _credit(amount="40.00") -> str:
    from app.services.vendor.vendor_credit_service import VendorCreditService

    created = asyncio.run(
        VendorCreditService().create(
            org_id=UUID(ORG),
            vendor_id=UUID(VENDOR),
            actor_id=UUID(ACTOR),
            payload={"amount": amount, "currency": "USD", "reason": "Short delivery"},
        )
    )
    return str(created["id"])


def _apply(credit_id: str, amount="40.00") -> None:
    from app.services.vendor.vendor_credit_service import VendorCreditService

    asyncio.run(
        VendorCreditService().apply(
            org_id=UUID(ORG),
            credit_id=UUID(credit_id),
            actor_id=UUID(ACTOR),
            document_id=UUID(BILL),
            amount=Decimal(amount),
        )
    )


def _instruction(key="instruction-1") -> str:
    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    created = asyncio.run(
        PaymentInstructionService().get_or_create(
            org_id=UUID(ORG),
            document_id=UUID(BILL),
            requested_by=UUID(ACTOR),
            idempotency_key=key,
        )
    )
    return str(created.id)


def _release(database, instruction: str) -> None:
    database.sql(
        f"update public.payment_instructions set status='approved_for_payment' where id='{instruction}';"
    )


def _amount(database, instruction: str) -> str:
    return database.sql(
        f"select amount from public.payment_instructions where id='{instruction}';"
    ).strip()


# ── preparation ────────────────────────────────────────────────────────────


def test_a_partial_credit_before_an_instruction_is_prepared_net(world):
    _bill(world)
    credit = _credit("40.00")
    _apply(credit, "40.00")

    instruction = _instruction()
    assert _amount(world, instruction) == "60.00"
    # The bill keeps its gross total and the credit stays an individual record.
    assert world.sql(f"select total_amount from public.documents where id='{BILL}';").strip() == "100.00"
    assert world.sql(
        "select coalesce(sum(amount),0) from public.vendor_credit_applications;"
    ).strip() == "40.00"


def test_a_bill_with_no_credit_is_prepared_at_its_gross_total(world):
    _bill(world)
    instruction = _instruction()
    assert _amount(world, instruction) == "100.00"


def test_a_fully_credited_bill_cannot_start_payment(world):
    _bill(world)
    credit = _credit("100.00")
    _apply(credit, "100.00")

    with pytest.raises(ValueError) as refused:
        _instruction()
    assert "fully credited" in str(refused.value)
    assert world.sql("select count(*) from public.payment_instructions;").strip() == "0"


# ── release ────────────────────────────────────────────────────────────────


def test_a_credit_after_preparation_makes_the_instruction_stale(world):
    """The instruction records what was owed when it was prepared; a later credit changes that."""

    _bill(world)
    instruction = _instruction()
    credit = _credit("40.00")
    _apply(credit, "40.00")

    with pytest.raises(Exception) as refused:
        _release(world, instruction)
    assert "no longer matches the outstanding balance" in str(refused.value)
    # Nothing was rewritten: the instruction still carries the amount it was issued for.
    assert _amount(world, instruction) == "100.00"
    assert world.sql(f"select status from public.payment_instructions where id='{instruction}';").strip() == "requested"


def test_a_credit_that_clears_the_balance_before_release_blocks_the_release(world):
    _bill(world)
    instruction = _instruction()
    credit = _credit("100.00")
    _apply(credit, "100.00")

    with pytest.raises(Exception) as refused:
        _release(world, instruction)
    assert "no outstanding balance" in str(refused.value) or "no longer matches" in str(refused.value)


def test_a_credit_after_release_cannot_rewrite_the_instruction(world):
    """Once released, the instruction is financial history: it keeps its amount and status."""

    _bill(world)
    instruction = _instruction()
    _release(world, instruction)
    credit = _credit("40.00")
    _apply(credit, "40.00")

    assert _amount(world, instruction) == "100.00"
    assert world.sql(
        f"select status from public.payment_instructions where id='{instruction}';"
    ).strip() == "approved_for_payment"
    assert world.sql(f"select amount_due from public.documents where id='{BILL}';").strip() == "60.00"


def test_cancellation_and_replacement_prepare_the_new_balance(world):
    """The supported correction: cancel the stale instruction, prepare a new one for what is owed."""

    _bill(world)
    stale = _instruction()
    credit = _credit("40.00")
    _apply(credit, "40.00")

    world.sql(
        f"update public.payment_instructions set status='cancelled' where id='{stale}';"
    )
    replacement = _instruction(key="instruction-2")

    assert replacement != stale
    assert _amount(world, replacement) == "60.00"
    assert _amount(world, stale) == "100.00"
    assert world.sql(
        f"select status from public.payment_instructions where id='{stale}';"
    ).strip() == "cancelled"


def test_a_cancelled_instruction_no_longer_blocks_a_new_one(world):
    _bill(world)
    first = _instruction()
    world.sql(f"update public.payment_instructions set status='cancelled' where id='{first}';")
    second = _instruction(key="instruction-2")
    assert second != first


# ── limits that still hold ─────────────────────────────────────────────────


def test_a_credit_cannot_exceed_the_remaining_balance(world):
    _bill(world)
    _instruction()
    credit = _credit("120.00")

    with pytest.raises(ValueError) as refused:
        _apply(credit, "120.00")
    assert "remaining balance" in str(refused.value)
    assert world.sql(f"select amount_due from public.documents where id='{BILL}';").strip() == "100.00"


def test_two_credits_cannot_together_exceed_the_bill(world):
    _bill(world)
    first = _credit("70.00")
    second = _credit("70.00")
    _apply(first, "70.00")

    with pytest.raises(ValueError) as refused:
        _apply(second, "70.00")
    assert "remaining balance" in str(refused.value)
    assert world.sql(f"select amount_due from public.documents where id='{BILL}';").strip() == "30.00"


def test_credit_cancellation_of_an_unused_credit_does_not_change_the_bill(world):
    from app.services.vendor.vendor_credit_service import VendorCreditService

    _bill(world)
    instruction = _instruction()
    credit = _credit("40.00")

    asyncio.run(
        VendorCreditService().cancel(
            org_id=UUID(ORG),
            credit_id=UUID(credit),
            actor_id=UUID(ACTOR),
            reason="Credit issued in error",
        )
    )
    assert world.sql(f"select status from public.vendor_credits where id='{credit}';").strip() == "cancelled"
    assert world.sql(f"select amount_due from public.documents where id='{BILL}';").strip() == "100.00"
    assert _amount(world, instruction) == "100.00"
    assert world.sql(
        f"select count(*) from public.vendor_credit_events where vendor_credit_id='{credit}';"
    ).strip() != "0"


# ── concurrency ────────────────────────────────────────────────────────────


def test_a_credit_and_a_payment_instruction_prepared_at_once_agree(world):
    """Both paths lock the bill row, so the instruction cannot record a balance that never existed."""

    _bill(world)
    credit = _credit("40.00")

    async def _race():
        from app.services.payment.payment_instruction_service import (
            PaymentInstructionService,
        )
        from app.services.vendor.vendor_credit_service import VendorCreditService

        return await asyncio.gather(
            VendorCreditService().apply(
                org_id=UUID(ORG),
                credit_id=UUID(credit),
                actor_id=UUID(ACTOR),
                document_id=UUID(BILL),
                amount=Decimal("40.00"),
            ),
            PaymentInstructionService().get_or_create(
                org_id=UUID(ORG),
                document_id=UUID(BILL),
                requested_by=UUID(ACTOR),
                idempotency_key="raced",
            ),
            return_exceptions=True,
        )

    results = asyncio.run(_race())
    balance = Decimal(world.sql(f"select amount_due from public.documents where id='{BILL}';").strip())
    instructions = world.sql(
        "select coalesce(jsonb_agg(jsonb_build_object('amount',amount,'status',status)),'[]')::text "
        "from public.payment_instructions;"
    ).strip()

    assert balance >= 0, (balance, instructions)
    # Either the credit landed first (instruction 60) or the instruction was prepared first (100).
    amounts = world.sql("select coalesce(string_agg(amount::text, ','), '') from public.payment_instructions;").strip()
    assert amounts in {"", "60.00", "100.00"}, (amounts, instructions)
    for result in results:
        if isinstance(result, BaseException):
            assert "balance" in str(result).lower() or "concurrent" in str(result).lower(), result
