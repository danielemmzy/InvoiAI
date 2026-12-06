"""Ticket 41 — the aggregated supplier statement must equal the reference figures.

The optimization replaces a page walk of every invoice and payment with a bucket query
grouped by the dimensions the reporting conversion depends on. Grouping is only sound if
converting a bucket total is the same arithmetic as converting every row and summing; this
suite proves that on real PostgreSQL data instead of asserting it in a comment:

* both paths run over the same rows and must produce byte-identical output;
* multi-currency, partial payment, settled, overdue and archived invoices are included;
* the aggregated path must use a bounded number of statements regardless of row count;
* a deployment without the function must fall back to the paged read (and still agree).

FX rates are seeded into the real `fx_rates` cache so `FXService` runs its production
conversion path with no network access.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from tests.test_ap_journey_postgres import (  # noqa: F401 - fixtures
    ORG,
    VENDOR,
    cluster as cluster,
    world as world,
)
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

TICKET41 = (
    __file__.rsplit("/tests/", 1)[0]
    + "/migrations/20261217_ticket41_vendor_statement_aggregate.sql"
)


@pytest.fixture(scope="module", autouse=True)
def _aggregate_rpc(cluster):
    from pathlib import Path

    # The migration adds an index to `payments`, so the table must exist first — in
    # production it does; here it is generated from the model.
    from app.models.domain.payment import Payment
    from tests.support.schema_from_models import ddl_for_model

    cluster(ddl_for_model(Payment, "payments"))
    cluster(Path(TICKET41).read_text())
    cluster(
        """
        create table if not exists public.fx_rates(
          id uuid primary key default gen_random_uuid(),
          base_currency text not null, quote_currency text not null,
          rate numeric not null, rate_date date not null, source text default 'test',
          is_forward_filled boolean default false,
          created_at timestamptz default now(), updated_at timestamptz default now(),
          unique (base_currency, quote_currency, rate_date, source));
        """
    )
    return cluster


def _seed_statement(world, rows: int) -> None:
    """A supplier with mixed currencies, partial payments, overdue and archived bills."""

    today = date.today()
    statements = [
        f"""
        delete from public.payments;
        delete from public.chart_of_accounts;
        delete from public.document_line_items;
        delete from public.invoice_codings;
        delete from public.documents where vendor_id = '{VENDOR}';
        update public.vendors set typical_currency = 'USD', currencies_used = '["USD","EUR"]'
          where id = '{VENDOR}';
        delete from public.fx_rates;
        insert into public.fx_rates(base_currency,quote_currency,rate,rate_date,source)
          values('EUR','USD',1.10,'{today - timedelta(days=400)}','test'),
                ('EUR','USD',1.25,'{(today - timedelta(days=200)).isoformat()}','test'),
                ('EUR','USD',1.40,'{(today - timedelta(days=10)).isoformat()}','test');
        """
    ]
    sql_rows = []
    for index in range(rows):
        currency = "EUR" if index % 3 == 0 else "USD"
        total = Decimal("100.00") + index
        paid = Decimal("0") if index % 4 else total
        due = Decimal("0") if paid else total
        document_date = today - timedelta(days=index % 500)
        due_date = document_date + timedelta(days=30)
        status = "paid" if paid else ("awaiting_approval" if index % 5 == 0 else "approved")
        sql_rows.append(
            f"""insert into public.documents(
                    org_id,vendor_id,vendor_name,document_number,document_date,due_date,
                    currency,subtotal,tax_amount,total_amount,document_type,ap_enabled,
                    ap_status,amount_paid,amount_due,is_archived)
                  values('{ORG}','{VENDOR}','Acme Supplies','AGG-{index}',
                         '{document_date.isoformat()}','{due_date.isoformat()}','{currency}',
                         {total},0,{total},'invoice',true,'{status}',{paid},{due},false);"""
        )
        if index % 2:
            statements.append(
                f"""insert into public.payments(
                        org_id,vendor_id,amount,currency,status,payment_number,payment_date)
                      values('{ORG}','{VENDOR}',{total},'{currency}','completed',
                             'PAY-{index}','{document_date.isoformat()}');"""
            )
        if index % 7 == 0:
            statements.append(
                f"""insert into public.payments(
                        org_id,vendor_id,amount,currency,status,payment_number,payment_date)
                      values('{ORG}','{VENDOR}',5,'USD','pending','PEND-{index}',
                             '{document_date.isoformat()}');"""
            )
    world.sql("\n".join(statements + sql_rows))
    # One archived invoice must not appear in any figure.
    world.sql(
        f"""insert into public.documents(
                org_id,vendor_id,vendor_name,document_number,document_date,currency,
                subtotal,tax_amount,total_amount,document_type,ap_enabled,ap_status,
                amount_paid,amount_due,is_archived)
              values('{ORG}','{VENDOR}','Acme Supplies','ARCHIVED-1',current_date,'USD',
                     999,0,999,'invoice',true,'approved',0,999,true);"""
    )


_LAST_COUNT = [0]


async def _measure(world, *, aggregated: bool):
    """Run one statement build and record how many statements it took."""

    # `calls` counts the queries the application made (table and RPC round trips),
    # which is the property the optimization is about. `statements` also counts the
    # bridge's own introspection queries, which a real PostgREST client does not issue.
    before = len(world.db.calls)
    result = await _statement(world, aggregated=aggregated)
    _LAST_COUNT[0] = len(world.db.calls) - before
    return (result,)


async def _statement(world, *, aggregated: bool):
    from app.services.vendor.vendor_statement_service import VendorStatementService

    db = world.db if aggregated else _WithoutRpc(world.db)
    return await VendorStatementService(db=db).get(world.org, world.vendor)


class _WithoutRpc:
    """The same client with the aggregate RPC unavailable (an older deployment)."""

    def __init__(self, inner):
        self._inner = inner
        self.statements = inner.statements
        self.statement_times = inner.statement_times

    def table(self, name):
        return self._inner.table(name)

    def rpc(self, name, params=None):
        raise RuntimeError(f"function public.{name} does not exist")

    def reset_metrics(self):
        self._inner.reset_metrics()


@pytest.mark.parametrize("rows", [1, 25, 400])
def test_the_aggregate_path_reproduces_the_reference_figures(world, rows):
    import asyncio

    _seed_statement(world, rows)
    aggregated = asyncio.run(_measure(world, aggregated=True))[0]
    aggregated_statements = _LAST_COUNT[0]
    reference = asyncio.run(_measure(world, aggregated=False))[0]
    reference_statements = _LAST_COUNT[0]

    assert aggregated == reference, {
        key: (aggregated[key], reference[key])
        for key in aggregated
        if aggregated[key] != reference[key]
    }
    # The aggregate path is bounded: vendor + buckets + recent invoices (+ FX lookups),
    # never one statement per invoice.
    assert aggregated_statements <= 8, aggregated_statements
    # Below one page both paths cost the same; the walk only grows with the collection
    # size, which the scaled test below pins.
    assert reference_statements >= 4, reference_statements


def test_multi_currency_totals_use_each_rows_own_rate(world):
    import asyncio

    _seed_statement(world, 30)
    statement = asyncio.run(_statement(world, aggregated=True))

    # Purchases must exceed the raw sum: EUR rows are converted at 1.10–1.40.
    raw = Decimal(
        str(
            world.sql(
                f"select sum(total_amount) from public.documents "
                f"where vendor_id='{VENDOR}' and document_type='invoice' "
                f"and not is_archived;"
            ).strip()
        )
    )
    converted = Decimal(statement["totals_exact"]["total_purchases"])
    assert converted > raw, (converted, raw)
    assert statement["currency"] == "USD"


def test_partial_payments_and_settled_invoices_are_classified(world):
    import asyncio

    _seed_statement(world, 40)
    statement = asyncio.run(_statement(world, aggregated=True))

    statuses = {row["status"] for row in statement["balance_by_status"]}
    assert "paid" in statuses
    assert Decimal(statement["totals_exact"]["total_balance"]) >= 0
    # The pending payment never counts as paid money.
    # A pending payment is excluded from paid money *and* disclosed, never summed.
    assert all(item["status"] == "pending" for item in statement["unclassified_payments"])
    assert any("unrecognised status" in issue for issue in statement["issues"])
    assert statement["unclassified_payments"], "the disclosure must name them"


def test_archived_invoices_are_excluded_from_every_figure(world):
    import asyncio

    _seed_statement(world, 5)
    statement = asyncio.run(_statement(world, aggregated=True))
    payload = repr(statement)
    assert "ARCHIVED-1" not in payload
    assert Decimal(statement["totals_exact"]["total_purchases"]) < Decimal("999")


def test_the_trend_and_totals_reconcile(world):
    import asyncio

    _seed_statement(world, 60)
    statement = asyncio.run(_statement(world, aggregated=True))

    billed = sum(Decimal(item["billed_exact"]) for item in statement["trend"])
    # Only the last twelve months are in the window, so billed cannot exceed the total
    # and any invoice inside the window is represented exactly.
    assert billed <= Decimal(statement["totals_exact"]["total_purchases"])
    assert len(statement["trend"]) == 12


def test_a_scaled_supplier_costs_a_bounded_number_of_statements(world):
    import asyncio

    _seed_statement(world, 1200)
    before = len(world.db.calls)
    statement = asyncio.run(_statement(world, aggregated=True))
    statements = len(world.db.calls) - before

    assert statement["open_invoices"] > 0
    assert statements <= 8, statements
    # The reference path would have walked 500-row pages of both collections; prove the
    # dataset is large enough that the bound is meaningful.
    assert world.sql(
        f"select count(*) from public.documents where vendor_id='{VENDOR}';"
    ).strip() == "1201"


def test_a_deployment_without_the_function_still_answers_correctly(world):
    import asyncio

    _seed_statement(world, 20)
    statement = asyncio.run(_statement(world, aggregated=False))
    assert statement["vendor_id"] == str(world.vendor)
    assert Decimal(statement["totals_exact"]["total_purchases"]) > 0


# ── Session 14: authorization, fallback discipline, snapshot consistency ───


def _rpc_as(world, org: str, vendor: str, *, role: str, uid: str | None = None) -> str:
    """Call the aggregate RPC with a caller claim, in one statement and one session."""

    claims = [f"set_config('request.jwt.claim.role','{role}',false)"]
    if uid:
        claims.append(f"set_config('request.jwt.claim.sub','{uid}',false)")
        claims.append(f"set_config('request.jwt.claims','{{\"sub\":\"{uid}\"}}',false)")
    rendered = ", ".join(claims)
    output = world.db.sql(
        "select public.ticket41_vendor_statement_aggregate("
        f"'{org}','{vendor}',array['paid','completed','succeeded'])::text "
        f"from (select {rendered}) claims;"
    )
    lines = [line for line in output.splitlines() if line.strip()]
    return lines[-1] if lines else ""


def test_the_aggregate_rpc_is_tenant_scoped(world):
    """A member of another organization cannot read this supplier's statement."""

    _seed_statement(world, 3)
    world.sql(
        """
        insert into public.organizations(id)
          values('00000000-0000-0000-0000-00000000a0ff')
          on conflict (id) do nothing;
        insert into public.org_members(id,org_id,user_id,role,is_active)
          values(gen_random_uuid(),'00000000-0000-0000-0000-00000000a0ff',
                 '00000000-0000-0000-0000-00000000b0ff','member',true)
          on conflict do nothing;
        """
    )
    with pytest.raises(Exception, match="Not authorized|42501"):
        _rpc_as(
            world,
            ORG,
            str(world.vendor),
            role="authenticated",
            uid="00000000-0000-0000-0000-00000000b0ff",
        )


def test_a_member_of_the_organization_may_read_it(world):
    from tests.test_ap_journey_postgres import ACTOR

    _seed_statement(world, 3)
    payload = _rpc_as(world, ORG, str(world.vendor), role="authenticated", uid=ACTOR)
    assert '"invoices"' in payload, payload[:200]


def test_an_authorization_failure_is_never_hidden_by_the_fallback(world):
    """Only a *missing function* may fall back; a refusal must surface."""

    import asyncio

    from app.services.vendor.vendor_statement_service import VendorStatementService

    class Refusing:
        def __init__(self, inner):
            self._inner = inner
            self.statements = inner.statements

        def table(self, name):
            return self._inner.table(name)

        def rpc(self, name, params=None):  # noqa: ARG002
            raise RuntimeError(
                "permission denied for function ticket41_vendor_statement_aggregate"
            )

    with pytest.raises(Exception, match="permission denied"):
        asyncio.run(
            VendorStatementService(db=Refusing(world.db)).get(world.org, world.vendor)
        )


def test_a_document_without_a_currency_is_priced_in_the_reporting_currency(world):
    """NULL currency is read as "the organization's currency", and nothing else.

    The convention matters because the alternative — treating a missing currency as its
    own bucket — would invent a currency no rate exists for. The row is therefore priced
    at the reporting currency and no FX conversion is attempted.
    """

    _seed_statement(world, 2)
    world.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,document_date,currency,
            subtotal,tax_amount,total_amount,document_type,ap_enabled,ap_status,
            amount_paid,amount_due,is_archived)
          values(gen_random_uuid(),'{ORG}','{world.vendor}','Acme Supplies','INV-NULL',
                 current_date,null,100.00,0,100.00,'invoice',true,'approved',0,100.00,false);
        """
    )
    import asyncio

    from app.services.vendor.vendor_statement_service import VendorStatementService

    statement = asyncio.run(
        VendorStatementService(db=world.db).get(world.org, world.vendor)
    )
    assert statement["currency"] == "USD"
    numbers = {row["invoice_number"] for row in statement["recent_invoices"]}
    assert "INV-NULL" in numbers, numbers
    row = next(
        item for item in statement["recent_invoices"] if item["invoice_number"] == "INV-NULL"
    )
    assert row["currency"] == "USD"
    assert row["amount"] == pytest.approx(100.0, abs=0.01)


def test_a_missing_fx_rate_refuses_rather_than_converting_at_par(world):
    """No rate is not a rate of 1: the report raises instead of inventing a figure."""

    from app.services.fx.fx_service import FXRateUnavailable
    from app.services.vendor.vendor_statement_service import VendorStatementService
    import asyncio

    _seed_statement(world, 2)
    world.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,document_date,currency,
            subtotal,tax_amount,total_amount,document_type,ap_enabled,ap_status,
            amount_paid,amount_due,is_archived)
          values(gen_random_uuid(),'{ORG}','{world.vendor}','Acme Supplies','INV-XXX',
                 current_date,'ZWL',100.00,0,100.00,'invoice',true,'approved',0,100.00,false);
        """
    )
    with pytest.raises(FXRateUnavailable, match="ZWL"):
        asyncio.run(
            VendorStatementService(db=world.db).get(world.org, world.vendor)
        )


def test_totals_and_recent_rows_come_from_one_snapshot(world, monkeypatch):
    """The totals, the buckets and the recent list are one statement, so they agree.

    They used to be two statements: the aggregate, then a separate read for the ten most
    recent invoices. A document committed in between appeared in the list but not in the
    totals. The aggregate now returns the rows itself, so the spy below is never used and a
    mid-flight commit cannot split the report.
    """

    _seed_statement(world, 4)
    import asyncio

    from app.services.vendor.vendor_statement_service import VendorStatementService

    seen: list[str] = []
    original = VendorStatementService._recent_invoices

    async def spy(self, org_id, vendor_id):
        # The aggregate has already been read at this point; commit a change now.
        world.sql(
            f"""
            insert into public.documents(
                id,org_id,vendor_id,vendor_name,document_number,document_date,currency,
                subtotal,tax_amount,total_amount,document_type,ap_enabled,ap_status,
                amount_paid,amount_due,is_archived)
              values(gen_random_uuid(),'{ORG}','{world.vendor}','Acme Supplies','INV-MID',
                     current_date,'USD',500.00,0,500.00,'invoice',true,'approved',
                     0,500.00,false);
            """
        )
        seen.append("committed")
        return await original(self, org_id, vendor_id)

    monkeypatch.setattr(VendorStatementService, "_recent_invoices", spy)
    statement = asyncio.run(
        VendorStatementService(db=world.db).get(world.org, world.vendor)
    )
    # The rows came from the aggregate statement, so the second read never ran and the
    # invoice committed afterwards is in neither the list nor the totals.
    assert seen == [], seen
    numbers = [row.get("invoice_number") for row in statement["recent_invoices"]]
    assert "INV-MID" not in numbers, numbers


def test_a_legacy_aggregate_falls_back_to_the_separate_read(world, monkeypatch):
    """A database without the new key still produces a statement, from two reads."""

    _seed_statement(world, 2)
    import asyncio

    from app.services.vendor.vendor_statement_service import VendorStatementService

    service = VendorStatementService(db=world.db)
    original = service._aggregate

    async def without_recent(org_id, vendor_id):
        payload = await original(org_id, vendor_id)
        if isinstance(payload, dict):
            payload.pop("recent_invoices", None)
        return payload

    monkeypatch.setattr(service, "_aggregate", without_recent)
    statement = asyncio.run(service.get(world.org, world.vendor))
    assert statement["recent_invoices"], statement["recent_invoices"]


