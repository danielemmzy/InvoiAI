"""INV-F58 — the matcher's variance must survive any schema it meets.

`MatchingService` writes formatted variances (`"40.00%"`, an absolute difference) and
`InvoiceException.variance` is a string. A schema with a `numeric` column silently makes
every matching exception unwritable, and only when an invoice actually mismatches.

These tests apply the forward-only migration to both shapes and then run the real matcher
so the producer, the column and the model are proven together.
"""

from __future__ import annotations

from pathlib import Path
from uuid import UUID, uuid4

import pytest

from tests.test_ap_journey_postgres import (  # noqa: F401 - fixtures
    ORG,
    VENDOR,
    _insert_invoice,
    _lines,
    _purchase_order,
    cluster as cluster,
    world as world,
)
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261218_ticket42_exception_variance_text.sql"
)

NUMERIC_VARIANCE_SCHEMA = """
drop table if exists public.invoice_exceptions cascade;
create table public.invoice_exceptions(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid, exception_type text, title text, description text,
  expected_value text, actual_value text, variance numeric(18,4),
  severity text default 'warning', status text default 'open',
  resolved_by uuid, resolution_note text, resolved_at timestamptz,
  -- The deployed table has no `metadata` column (INV-F79): the free-form evidence lives in
  -- `details`, so this legacy shape carries it here too.
  details jsonb default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
"""


@pytest.fixture(scope="module")
def numeric_cluster(postgres):
    postgres(NUMERIC_VARIANCE_SCHEMA)
    postgres(MIGRATION.read_text())
    return postgres


def test_a_numeric_variance_column_is_widened_losslessly(numeric_cluster):
    column_type = numeric_cluster(
        "select data_type from information_schema.columns where table_schema='public' "
        "and table_name='invoice_exceptions' and column_name='variance';"
    ).strip()
    assert column_type == "text"

    # The matcher's own value now fits, and `details` — which it also writes — exists.
    numeric_cluster(
        f"""insert into public.invoice_exceptions(
                org_id, document_id, exception_type, title, variance, details)
            values('{ORG}',gen_random_uuid(),'price_mismatch','Price','40.00%','{{}}');"""
    )
    stored = numeric_cluster(
        "select variance, details::text from public.invoice_exceptions;"
    ).strip()
    assert stored.startswith("40.00%|")


def test_the_migration_is_idempotent(numeric_cluster):
    numeric_cluster(MIGRATION.read_text())
    assert (
        numeric_cluster(
            "select data_type from information_schema.columns where table_schema='public' "
            "and table_name='invoice_exceptions' and column_name='variance';"
        ).strip()
        == "text"
    )


def test_the_real_matcher_records_every_variance_kind(world):
    """Price, quantity, percentage and currency variance all persist verbatim."""

    import asyncio

    from app.services.ap.matching_service import MatchingService

    po, po_line = _purchase_order(world, quantity="10", price="10.00")
    world.sql(
        f"""
        insert into public.goods_receipts(id,org_id,purchase_order_id,receipt_number,status,received_at,created_at,updated_at)
          values('{uuid4()}','{ORG}','{po}','GR-V','confirmed',now(),now(),now());
        """
    )
    receipt = world.sql(
        f"select id from public.goods_receipts where purchase_order_id='{po}';"
    ).strip()
    world.sql(
        f"""
        insert into public.goods_receipt_lines(
            id,goods_receipt_id,purchase_order_line_id,description,quantity_received,
            quantity_ordered,quantity_accepted,quantity_rejected)
          values(gen_random_uuid(),'{receipt}','{po_line}','Consulting',3,10,3,0);
        """
    )
    document_id = _insert_invoice(
        world,
        subtotal="140.00",
        lines=[("Consulting", "140.00")],
        po_id=po,
        quantity="10",
        unit_price="14.00",
    )
    world.sql(f"update public.purchase_orders set currency='EUR' where id='{po}';")

    purchase_order = (
        world.db.table("purchase_orders")
        .select("*,purchase_order_lines(*)")
        .eq("id", po)
        .single()
        .execute()
        .data
    )
    asyncio.run(
        MatchingService(db=world.db).run(
            org_id=world.org,
            document_id=UUID(document_id),
            document=world.db.table("documents").select("*").eq("id", document_id).single().execute().data,
            line_items=_lines(world, document_id),
            purchase_order=purchase_order,
        )
    )

    rows = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data
    kinds = {row["exception_type"] for row in rows}
    assert {"price_mismatch", "currency_mismatch", "quantity_mismatch"} <= kinds, kinds
    for row in rows:
        variance = row["variance"]
        if variance is not None:
            # Presentation strings, stored verbatim — never coerced to a number.
            assert isinstance(variance, str)
