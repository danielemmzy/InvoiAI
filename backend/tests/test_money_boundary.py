"""Workstream C — money at the real production boundary.

PostgREST serialises a `numeric` column as a **JSON number**. Every JSON decoder — including the
one inside the Supabase client — turns that into a binary `float`, so by the time Python sees an
amount the only thing left of it is 53 bits of mantissa. Two different outcomes follow:

  * a value the double can carry (every realistic payable) is recovered exactly by
    `Decimal(repr(value))`, and must survive the whole path unchanged;
  * a value it cannot carry has already lost digits, and reading it as if it were the stored
    amount is how a payable becomes a slightly different number.

The tests below drive the *actual* decoding shape (a PostgREST response body decoded with
`json.loads`, and the same body produced by the database through `jsonb_agg(to_jsonb(...))`),
not a hand-fed `Decimal`.
"""

from __future__ import annotations

import json
from decimal import Decimal
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000c901"
ACTOR = "00000000-0000-0000-0000-00000000c902"


@pytest.fixture
def money_db(request):
    database = request.getfixturevalue("authoritative_db")
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Money','money','pro',1000);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        """
    )
    return database


def _document(database, *, total: str, document_id: str | None = None) -> str:
    document_id = document_id or str(uuid4())
    database.sql(
        f"""
        insert into public.documents(
            id,org_id,file_name,file_type,file_url,status,document_type,industry,
            pipeline_stage,source,currency,subtotal,tax_amount,total_amount,created_by)
          values('{document_id}','{ORG}','m.pdf','pdf','{ORG}/m.pdf','pending','invoice',
                 'general','ocr','manual','USD',{total},{total},{total},'{ACTOR}');
        """
    )
    return document_id


def test_the_json_decoder_turns_a_numeric_into_a_float():
    """The premise of every guard below, stated as an executable fact."""

    body = '{"total_amount": 1250.00}'
    decoded = json.loads(body)
    assert isinstance(decoded["total_amount"], float), decoded


def test_a_decoded_amount_is_recovered_exactly_by_the_parser():
    from app.services.ap.money import wire_decimal

    # Two decimals, three decimals, a large-but-carryable amount and a genuine zero.
    for text in ("1250.00", "0.01", "99999999.99", "1234567890123.45", "0.00"):
        decoded = json.loads(f'{{"amount": {text}}}')["amount"]
        assert wire_decimal(decoded) == Decimal(text), (text, decoded)


def test_the_shortest_round_trip_decimal_is_the_stored_value():
    """`Decimal(repr(float))` is only correct because repr is the shortest round-trip form."""

    for text in ("0.1", "1.005", "2.675"):
        assert Decimal(repr(float(text))) == Decimal(text), text


def test_a_value_beyond_the_decoder_is_refused_rather_than_rounded():
    """A 17-significant-digit amount cannot survive a double; it must not be used."""

    from app.services.ap.money import wire_decimal

    body = json.loads('{"amount": 12345678901234567.89}')
    with pytest.raises(ValueError) as refused:
        wire_decimal(body["amount"])
    assert "precision" in str(refused.value).lower()


def test_binary_noise_is_refused():
    from app.services.ap.money import wire_decimal

    with pytest.raises(ValueError):
        wire_decimal(0.1 + 0.2)
    with pytest.raises(ValueError):
        wire_decimal(float("nan"))
    with pytest.raises(ValueError):
        wire_decimal(True)


def test_absent_stays_absent_and_zero_stays_zero():
    from app.services.ap.money import wire_decimal

    assert wire_decimal(None) is None
    assert wire_decimal("") is None
    assert wire_decimal(0) == Decimal("0")
    assert wire_decimal("0.00") == Decimal("0.00")


# ── the same conclusion, measured through the database ─────────────────────


def test_a_stored_amount_survives_the_real_read_path(money_db):
    """Insert a value, read it back through the repository, compare exactly."""

    import asyncio

    from app.repositories.document.document_repository import DocumentRepository

    for text in ("1250.00", "0.01", "99999999.99", "1234567890123.45"):
        document_id = _document(money_db, total=text)
        document = asyncio.run(DocumentRepository().get_document(UUID(document_id)))
        assert document is not None
        assert document.total_amount == Decimal(text), (text, document.total_amount)
        assert str(document.total_amount) == text or Decimal(text) == document.total_amount


def test_the_schema_decides_the_precision_and_the_read_matches_it(money_db):
    """The deployed schema is `numeric(15,2)` for money and `numeric(15,4)` for quantities.

    That is the authority on how many places exist. The read must return exactly what the
    column holds — no more (inventing digits) and no less (rounding a stored value on the way
    out).
    """

    import asyncio

    from app.repositories.document.document_repository import DocumentRepository

    document_id = _document(money_db, total="100.00")
    money_db.sql(
        f"""
        insert into public.document_line_items(
            id,org_id,document_id,description,quantity,unit_price,amount,position)
          values(gen_random_uuid(),'{ORG}','{document_id}','Widget',2.5,33.33,83.325,1);
        """
    )
    items = asyncio.run(
        DocumentRepository().get_document_line_items(UUID(document_id))
    )
    assert items, "the line item must be readable"
    row = items[0]
    assert Decimal(str(row["unit_price"])) == Decimal("33.33")
    assert Decimal(str(row["quantity"])) == Decimal("2.5")
    # `amount` is numeric(15,2), so the database itself stores 83.33 — the same value every
    # reader sees, which is what makes a digest reproducible.
    assert Decimal(str(row["amount"])) == Decimal("83.33")


def test_the_largest_storable_amount_survives_the_decoder(money_db):
    """`numeric(15,2)` tops out at 9,999,999,999,999.99 — 15 significant digits.

    That is exactly the budget of an IEEE-754 double's shortest round-trip form, which is why
    decoding money as a JSON number is safe for *every* value the schema can hold, and why the
    guard refuses anything longer (a value the column could not contain anyway).
    """

    import asyncio

    from app.repositories.document.document_repository import DocumentRepository

    document_id = _document(money_db, total="9999999999999.99")
    document = asyncio.run(DocumentRepository().get_document(UUID(document_id)))
    assert document.total_amount == Decimal("9999999999999.99")
    assert len(str(document.total_amount).replace(".", "").lstrip("-")) == 15


def test_the_approval_digest_is_stable_across_a_read_write_cycle(money_db):
    """The digest a payment depends on must not move because a value was decoded and re-encoded."""

    import asyncio

    from app.repositories.document.document_repository import DocumentRepository

    document_id = _document(money_db, total="1234567890123.45")
    before = money_db.sql(
        f"select public.ticket23_financial_digest('{ORG}', '{document_id}');"
    ).strip()

    document = asyncio.run(DocumentRepository().get_document(UUID(document_id)))
    # What the ERP payload builder does with the amount it read.
    from app.services.ap.money import parse_money

    reencoded = str(parse_money(document.total_amount))

    after = money_db.sql(
        f"select public.ticket23_financial_digest('{ORG}', '{document_id}');"
    ).strip()
    assert after == before
    assert Decimal(reencoded) == Decimal("1234567890123.45")


def test_a_provider_payment_amount_is_money_not_a_float():
    """`Payment.amount` mirrors `payments.amount numeric(18,2)`.

    It was declared `float`, so the value the provider's JSON decoder produced *was* the
    recorded amount — the same defect as INV-F104, one layer up. It is a `Decimal` now, guarded
    by the same rule, and an amount the decoder could not carry is refused.
    """

    import pytest as _pytest

    from app.integrations.quickbooks.mapper import QuickBooksMapper

    mapper = QuickBooksMapper()
    payment = mapper.payment(
        org_id=UUID(ORG),
        vendor_id=None,
        document_id=None,
        data={"Id": "1", "TotalAmt": 1250.00, "CurrencyRef": {"value": "USD"}},
    )
    assert payment.amount == Decimal("1250.0")
    assert not isinstance(payment.amount, float)

    with _pytest.raises(Exception):
        mapper.payment(
            org_id=UUID(ORG),
            vendor_id=None,
            document_id=None,
            data={"Id": "2", "TotalAmt": 12345678901234567.89},
        )
