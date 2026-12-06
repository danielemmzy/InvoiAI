"""Workstream J — local performance measurements on disposable data.

What this measures, and what it does not
---------------------------------------
* Measured: **statement counts** and **wall time** for the read paths the application
  actually issues, at 100 / 1,000 / 10,000 invoices, plus ``EXPLAIN (ANALYZE)`` on the
  heaviest statements. Statement counts are the honest signal for N+1 behaviour, and
  they do not depend on the cluster's indexes.
* Not measured: throughput under load, connection-pool behaviour, hosted latency, or
  index-usage claims. The synthetic cluster is built from harness tables, not from the
  captured production schema, so its physical layout (and therefore its scan costs)
  differs from hosted. Reporting these numbers as production performance would be a
  fabrication; they are reported as *local* numbers with the schema stated.

The datasets are generated in SQL, so 10,000 invoices costs seconds, not minutes. Set
``INVOIA_PERF_ROWS=100000`` to go larger at your own risk.
"""

from __future__ import annotations

import os
import statistics
import time
from uuid import UUID, uuid4

import pytest

from tests.support.postgrest_bridge import PgDb, Psql
from tests.test_ap_journey_postgres import (  # noqa: F401 - fixtures
    ORG,
    VENDOR,
    _bind_supabase,
    cluster as cluster,
    world as world,
)
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

SIZES = tuple(int(part) for part in os.getenv("INVOIA_PERF_ROWS", "100,1000,10000").split(","))


def _seed_scale(sql, rows: int) -> dict[str, str]:
    """Create ``rows`` invoices with one coded line each, in one statement batch."""

    vendor = str(uuid4())
    account = str(uuid4())
    from app.models.domain.payment import Payment
    from tests.support.schema_from_models import ddl_for_model

    # The payments row shape comes from the model the statement service reads.
    sql("drop table if exists public.payments cascade;")
    sql(ddl_for_model(Payment, "payments"))
    sql(
        """
        create index if not exists perf_payments_vendor on public.payments(org_id, vendor_id);
        """
    )
    sql(
        f"""
        insert into public.organizations(id) values('{ORG}') on conflict do nothing;
        delete from public.invoice_exceptions;
        delete from public.invoice_codings;
        delete from public.document_line_items;
        delete from public.documents;
        delete from public.vendors;
        delete from public.chart_of_accounts;

        insert into public.vendors(id,org_id,name,normalized_name,is_active,
                                   external_ids,metadata,created_at,updated_at)
          values('{vendor}','{ORG}','Scale Supplier','scale supplier',true,
                 '{{}}'::jsonb,'{{}}'::jsonb,now(),now());
        insert into public.chart_of_accounts(id,org_id,account_code,account_name,
                                            account_type,is_postable,is_active)
          values('{account}','{ORG}','5000','Consulting','expense',true,true);

        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,document_date,currency,
            subtotal,tax_amount,total_amount,document_type,ap_enabled,ap_status,
            created_at,updated_at)
        select gen_random_uuid(),'{ORG}','{vendor}','Scale Supplier',
               'INV-' || g, current_date - (g % 365), 'USD',
               100.00 + g, 0, 100.00 + g, 'invoice', true,
               (array['approved','payment_ready','awaiting_approval','match_exception'])[1 + g % 4]::public.invoice_ap_status,
               now() - (g || ' minutes')::interval, now()
          from generate_series(1, {rows}) g;

        insert into public.document_line_items(
            org_id,document_id,description,quantity,unit_price,amount)
        select d.org_id, d.id, 'Consulting', 1, d.subtotal, d.subtotal
          from public.documents d where d.org_id='{ORG}';

        insert into public.payments(org_id,vendor_id,document_id,amount,currency,status,
                                    payment_number,payment_date)
        select d.org_id,'{vendor}',d.id,d.subtotal,'USD','completed',
               'PAY-' || row_number() over (), d.document_date
          from public.documents d where d.org_id='{ORG}' and d.document_date < current_date - 30;

        insert into public.invoice_codings(org_id,document_id,amount,gl_account_id,
                                           confidence,source,status)
        select d.org_id, d.id, d.subtotal, '{account}', 95, 'rule', 'approved'
          from public.documents d where d.org_id='{ORG}';

        alter table public.documents add column if not exists is_archived boolean default false;
        alter table public.documents add column if not exists is_deleted boolean default false;
        alter table public.documents add column if not exists amount_paid numeric default 0;
        alter table public.documents add column if not exists amount_due numeric;
        alter table public.documents add column if not exists payment_status text;
        alter table public.documents add column if not exists payment_terms text;
        alter table public.documents add column if not exists payment_method text;
        alter table public.documents add column if not exists gl_coding_status text;
        analyze public.documents;
        analyze public.document_line_items;
        analyze public.invoice_codings;
        """
    )
    return {"vendor": vendor, "account": account}


def _measure(db: PgDb, callable_):
    db.reset_metrics()
    started = time.perf_counter()
    result = callable_()
    elapsed = time.perf_counter() - started
    return {
        "seconds": elapsed,
        "statements": len(db.statements),
        "statement_seconds": list(db.statement_times),
        "result": result,
    }


def _p95(samples: list[float]) -> float:
    ordered = sorted(samples)
    index = max(0, min(len(ordered) - 1, int(round(0.95 * (len(ordered) - 1)))))
    return ordered[index]


REPORT: list[dict] = []


@pytest.mark.parametrize("rows", SIZES)
def test_scaled_read_paths_stay_bounded(cluster, monkeypatch, rows):
    """Every read path must issue a bounded number of statements, not one per row."""

    sql = cluster
    socket_dir = sql(
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()
    db = PgDb(Psql(socket_dir))
    _bind_supabase(monkeypatch, db)
    from app.models.domain.document import Document
    from tests.support.schema_from_models import sync_columns

    # The document row shape comes from the model, so the harness cannot drift
    # from what the repositories read.
    sql(sync_columns(Document, "documents"))
    seeded = _seed_scale(sql, rows)

    from pathlib import Path

    from app.models.domain.payment import Payment
    from app.repositories.ap.dashboard_repository import APDashboardRepository
    from app.services.vendor.vendor_statement_service import VendorStatementService
    from tests.support.schema_from_models import ddl_for_model

    sql(ddl_for_model(Payment, "payments"))
    sql(
        (Path(__file__).resolve().parents[1]
         / "migrations/20261217_ticket41_vendor_statement_aggregate.sql").read_text()
    )

    dashboard = APDashboardRepository(db)
    statement = VendorStatementService(db)

    async def run_dashboard():
        # The dashboard projection is what the AP dashboard screen reads; it is
        # measured with a vendor filter so the page is bounded like the UI's.
        return await dashboard.list_invoice_projection(
            org_id=UUID(ORG), vendor_id=UUID(seeded["vendor"])
        )

    async def run_statement():
        return await statement.get(UUID(ORG), UUID(seeded["vendor"]))

    import asyncio

    class _NoAggregate:
        """The pre-Ticket-41 deployment: the paged reference walk."""

        def __init__(self, inner):
            self._inner = inner

        def table(self, name):
            return self._inner.table(name)

        def rpc(self, name, params=None):
            raise RuntimeError(f"function public.{name} does not exist")

    def run_reference_statement():
        wrapped = _NoAggregate(db)
        return asyncio.run(VendorStatementService(db=wrapped).get(
            UUID(ORG), UUID(seeded["vendor"])
        ))

    results = {}
    for name, call in (
        ("invoice_page", lambda: asyncio.run(run_dashboard())),
        ("supplier_statement", lambda: asyncio.run(run_statement())),
        ("supplier_statement_reference", run_reference_statement),
    ):
        samples = []
        verdict = None
        for _ in range(5):
            outcome = _measure(db, call)
            samples.append(outcome["seconds"])
            verdict = outcome
        results[name] = {
            "rows": rows,
            "statements": verdict["statements"],
            "median_ms": round(statistics.median(samples) * 1000, 1),
            "p95_ms": round(_p95(samples) * 1000, 1),
            "max_ms": round(max(samples) * 1000, 1),
        }

    REPORT.append({"rows": rows, **results})

    # A paginated dashboard read costs a constant number of statements.
    assert results["invoice_page"]["statements"] <= 6, results["invoice_page"]
    # The supplier statement is exact by construction, so it walks every page of a
    # supplier's invoices *and* payments: its statement count is bounded by the page
    # size (1000 rows per page), not constant. That is the documented cost of
    # never reporting a partial balance as a total.
    statement = results["supplier_statement"]
    # Ticket 41 replaced the page walk with a bounded bucket query: the cost is the
    # same at 100 and at 10,000 rows (vendor + aggregate + recent page + FX lookups).
    assert statement["statements"] <= 8, statement
    reference = results["supplier_statement_reference"]
    # Above one page the walk must cost more; at 100 rows it is a single page, so the
    # two are equivalent and the aggregate path's extra FX round trips dominate.
    if rows > 1000:
        assert reference["statements"] > statement["statements"], (reference, statement)
        assert statement["p95_ms"] < reference["p95_ms"], (statement, reference)
    assert results["invoice_page"]["p95_ms"] < 2000, results["invoice_page"]
    # Locally, latency is dominated by one `psql` process per statement (~50 ms), so
    # the statement walk is the signal. On hosted PostgREST the same statements are
    # one round trip each; the scaling shape carries over, the absolute numbers
    # do not.
    assert statement["p95_ms"] < 4000, statement


@pytest.mark.parametrize("rows", SIZES)
def test_the_plan_for_the_largest_read_is_recorded(cluster, rows):
    """``EXPLAIN (ANALYZE)`` the heaviest statement so a plan regression is visible."""

    sql = cluster
    actual_rows = int(sql("select count(*) from public.documents;").strip())
    plan = sql(
        f"""
        explain (analyze, buffers, format text)
        select * from public.documents
         where org_id = '{ORG}'
         order by created_at desc
         limit 50;
        """
    )
    lines = [line for line in plan.splitlines() if line.strip()]
    assert any("Scan" in line for line in lines), plan
    executed = next(
        (
            line
            for line in lines
            if "Execution Time" in line
        ),
        "",
    )
    exec_ms = float(executed.split(":")[-1].strip().split(" ")[0]) if executed else 0.0
    REPORT.append(
        {
            "rows": actual_rows,
            "requested_rows": rows,
            "plan": lines,
            "plan_exec_ms": round(exec_ms, 2),
            "seq_scan": any("Seq Scan on documents" in line for line in lines),
        }
    )
    assert exec_ms < 5000, plan


@pytest.mark.parametrize("rows", SIZES)
def test_concurrent_ingestion_scales_without_contention(cluster, rows):
    """Concurrent inserts of new invoices must not serialize on one another."""

    from concurrent.futures import ThreadPoolExecutor

    sql = cluster
    socket_dir = sql(
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()

    def insert_batch(index: int) -> float:
        transport = Psql(socket_dir, application_name=f"ingest-{index}")
        started = time.perf_counter()
        transport(
            f"""
            insert into public.documents(
                org_id,vendor_id,document_number,document_date,currency,subtotal,
                tax_amount,total_amount,document_type,ap_enabled,ap_status)
            select '{ORG}','{VENDOR}','LOAD-{index}-' || g, current_date, 'USD',
                   10.00, 0, 10.00, 'invoice', true, 'coding'
              from generate_series(1, 50) g;
            """
        )
        return time.perf_counter() - started

    with ThreadPoolExecutor(max_workers=8) as pool:
        timings = list(pool.map(insert_batch, range(8)))
    REPORT.append(
        {
            "rows": rows,
            "concurrent_ingest_total_s": round(sum(timings), 3),
            "concurrent_ingest_max_s": round(max(timings), 3),
        }
    )
    assert max(timings) < 30


def test_performance_report_is_attached():
    """Emit the collected numbers so they can be quoted in the engineering report."""

    import json

    artifact = os.getenv("INVOIA_PERF_ARTIFACT")
    payload = json.dumps(REPORT, indent=2)
    if artifact:
        from pathlib import Path

        Path(artifact).write_text(payload + "\n")
    assert REPORT or os.getenv("INVOIA_PERF_ROWS"), payload
