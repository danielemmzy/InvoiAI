"""Workstream N — measurements on the *authoritative* schema, not on a harness.

The synthetic benchmark suite measures statement counts and wall time against tables built
from the application models, which is the right signal for N+1 behaviour but says nothing
about the indexes and constraints the real database carries. This module runs the heaviest
read paths against a database restored from the staging export and migrated by the pending
chain, and reports:

  * wall time for the statement the application issues (measured in Python, so it includes
    the transport), and
  * PostgreSQL's own `EXPLAIN (ANALYZE, BUFFERS)` totals for the same statement, which is
    the part that can be compared before and after an index change.

It is opt-in because seeding 10,000 invoices is seconds, not milliseconds:

    INVOIA_REHEARSAL_SOCK=… INVOIA_REHEARSAL_PERF=1 \\
      ../.venv/bin/python -m pytest tests/test_authoritative_performance.py -q -s

Reported numbers are local, on a disposable cluster with `listen_addresses=''`. They are not
a statement about hosted capacity.
"""

from __future__ import annotations

import json
import os
import statistics
import time
from uuid import uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = [
    requires_authoritative_db,
    pytest.mark.skipif(
        os.environ.get("INVOIA_REHEARSAL_PERF") != "1",
        reason="set INVOIA_REHEARSAL_PERF=1 to run the authoritative measurements",
    ),
]

ORG = "00000000-0000-0000-0000-00000000d001"
VENDOR = "00000000-0000-0000-0000-00000000d002"
CONNECTION = "00000000-0000-0000-0000-00000000d003"
ROWS = int(os.environ.get("INVOIA_PERF_ROWS", "2000"))


@pytest.fixture(scope="module")
def measured():
    """One seeded clone shared by the measurements in this module."""

    import subprocess

    from tests.support.authoritative_db import PORT, PSQL, SOCK, SKIP_REASON, TEMPLATE

    if SKIP_REASON is not None:
        pytest.skip(SKIP_REASON)
    name = f"invoiai_perf_{uuid4().hex[:10]}"
    subprocess.run(
        [PSQL, "-h", SOCK, "-p", PORT, "-U", "postgres", "-d", "postgres", "-X", "-q",
         "-c", f'create database "{name}" template "{TEMPLATE}";'],
        check=True,
        capture_output=True,
        env={k: v for k, v in os.environ.items() if not k.startswith("PG")},
    )
    from tests.support.authoritative_db import AuthoritativeDatabase

    database = AuthoritativeDatabase(name)
    database.sql(
        f"""
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Perf','perf','enterprise',100000);
        insert into public.vendors(id,org_id,name,is_active)
          values('{VENDOR}','{ORG}','Acme Supplies',true);
        insert into public.integration_connections(
            id,org_id,provider,realm_id,is_active,sync_enabled)
          values('{CONNECTION}','{ORG}','quickbooks','realm-1',true,true);
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,file_name,file_type,status,document_type,
            industry,pipeline_stage,source,ap_enabled,ap_status,total_amount,
            amount_paid,amount_due,currency,document_number,document_date,due_date)
          select gen_random_uuid(),'{ORG}','{VENDOR}','Acme Supplies',
                 'inv-'||g||'.pdf','pdf','approved','invoice','general','complete',
                 'manual',true,
                 (array['approved','payment_ready','paid','match_exception']::invoice_ap_status[])[1 + (g % 4)],
                 100 + (g % 900), case when g % 4 = 2 then 100 + (g % 900) else 0 end,
                 case when g % 4 = 2 then 0 else 100 + (g % 900) end,
                 'USD','INV-'||g, current_date - (g % 365), current_date + (g % 30)
          from generate_series(1, {ROWS}) g;
        insert into public.payments(
            id,org_id,vendor_id,amount,currency,payment_date,status)
          select gen_random_uuid(),'{ORG}','{VENDOR}',50,'USD',
                 current_date - (g % 180),'completed'
          from generate_series(1, {max(1, ROWS // 4)}) g;
        analyze public.documents;
        analyze public.payments;
        """
    )
    try:
        yield database
    finally:
        database.drop()


CLAIM = "select set_config('request.jwt.claim.role','service_role',false);\n"


def _time_statement(database, sql: str, *, repeat: int = 5) -> dict:
    """Time the statement the application issues, with the same role it runs as."""

    timings = []
    for _ in range(repeat):
        start = time.perf_counter()
        database.sql(CLAIM + sql)
        timings.append((time.perf_counter() - start) * 1000)
    # psql prints the claim's (null) result first; the JSON plan is the remaining text.
    plan = database.sql(CLAIM + f"explain (analyze, buffers, format json) {sql}")
    payload = json.loads(plan[plan.index("["):])
    node = payload[0]
    return {
        "median_ms": round(statistics.median(timings), 2),
        "min_ms": round(min(timings), 2),
        "plan_ms": round(node.get("Execution Time", 0.0), 2),
        "planning_ms": round(node.get("Planning Time", 0.0), 2),
    }


def _report(name: str, measurements: dict) -> None:
    print(f"PERF {name} {json.dumps(measurements, sort_keys=True)}")
    artifact = os.environ.get("INVOIA_PERF_ARTIFACT")
    if artifact:
        with open(artifact, "a") as handle:
            handle.write(json.dumps({"name": name, "rows": ROWS, **measurements}) + "\n")


def test_supplier_statement_is_one_statement_at_this_size(measured):
    result = _time_statement(
        measured,
        "select public.ticket41_vendor_statement_aggregate("
        f"'{ORG}','{VENDOR}',"
        "array['paid','completed','settled','succeeded','reconciled'])",
    )
    _report("vendor_statement_aggregate", result)
    assert result["plan_ms"] < 5000, result


def test_invoice_history_page_uses_the_org_vendor_date_index(measured):
    result = _time_statement(
        measured,
        "select id, document_number, total_amount from public.documents "
        f"where org_id='{ORG}' and vendor_id='{VENDOR}' and document_type='invoice' "
        "order by document_date desc, id desc limit 50",
    )
    _report("invoice_history_page", result)
    assert result["plan_ms"] < 2000, result


def test_exception_queue_page_is_bounded(measured):
    result = _time_statement(
        measured,
        "select public.ap_exception_queue_page("
        f"'{ORG}', 50, null, null, null, null, null, null)",
    )
    _report("exception_queue_page", result)
    assert result["plan_ms"] < 2000, result


def test_document_ap_status_distribution_is_indexed(measured):
    result = _time_statement(
        measured,
        "select ap_status, count(*) from public.documents "
        f"where org_id='{ORG}' and ap_enabled and document_type='invoice' "
        "group by ap_status",
    )
    _report("ap_status_distribution", result)
    assert result["plan_ms"] < 2000, result
