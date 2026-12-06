"""Ticket 6 — test the billing poller through the real PostgREST query client."""

from datetime import UTC, datetime
from uuid import UUID

import httpx
import pytest
from supabase import ClientOptions, create_client

from app.core.config import settings
from app.core.supabase import request_database_scope
from app.services.billing.observability import collect_billing_gauges

NOW = datetime(2026, 12, 4, 12, tzinfo=UTC)


@pytest.fixture
def billing_db():
    transports = []

    def connect(*, fail_table=None, max_page_size=10_000, **tables):
        def read(request):
            assert request.method == "GET"
            assert len(request.url.raw_path) <= 4096
            table = request.url.path.rsplit("/", 1)[-1]
            if table == fail_table:
                return httpx.Response(400, json={
                    "code": "P0001", "message": "private-synthetic-payload", "hint": None, "details": None,
                })
            rows = tables.get(table, [])
            params = request.url.params
            for key, expression in params.multi_items():
                if key in {"select", "order", "limit"}:
                    continue
                op, value = expression.split(".", 1)
                if op == "eq":
                    rows = [r for r in rows if str(r[key]).lower() == value.lower()]
                elif op == "in":
                    rows = [r for r in rows if r[key] in value[1:-1].split(",")]
                elif op == "gt":
                    rows = [r for r in rows if r[key] > value]
                else:
                    pytest.fail(f"Unexpected filter: {key} {expression}")
            assert params["order"] == "id.asc"
            columns = params["select"].split(",")
            page = sorted(rows, key=lambda row: row["id"])[:min(int(params["limit"]), max_page_size)]
            return httpx.Response(200, json=[{k: row[k] for k in columns} for row in page])

        http = httpx.Client(transport=httpx.MockTransport(read))
        transports.append(http)
        return create_client("http://billing.test", "synthetic", options=ClientOptions(httpx_client=http))

    yield connect
    for http in transports:
        http.close()


@pytest.mark.asyncio
async def test_poll_sums_unique_active_seats_across_workspaces_instead_of_overwriting(billing_db):
    db = billing_db(
        organizations=[
            {"id": "org-a", "plan": "starter", "document_limit": 12},
            {"id": "org-b", "plan": "starter", "document_limit": 24},
        ],
        org_members=[
            {"id": "member-1", "org_id": "org-a", "is_active": True, "user_id": "shared-user"},
            {"id": "member-2", "org_id": "org-a", "is_active": True, "user_id": "shared-user"},
            {"id": "member-3", "org_id": "org-a", "is_active": False, "user_id": "disabled-user"},
            {"id": "member-4", "org_id": "org-b", "is_active": True, "user_id": "shared-user"},
            {"id": "member-5", "org_id": "org-b", "is_active": False, "user_id": None},
        ],
    )

    gauges = await collect_billing_gauges(db, now=NOW)

    assert gauges["billing_seats{plan=starter}"] == 2
    assert gauges["billing_seat_capacity{plan=starter}"] == 6
    assert not any("org-a" in key or "shared-user" in key or "member-" in key for key in gauges)


@pytest.mark.asyncio
async def test_poll_groups_recorded_calendar_usage_and_effective_limits_by_trial_state(billing_db):
    db = billing_db(
        organizations=[
            {"id": "org-a", "plan": "starter", "document_limit": 12},
            {"id": "org-b", "plan": "starter", "document_limit": 24},
            {"id": "org-c", "plan": "starter", "document_limit": 10},
            {"id": "org-d", "plan": "starter", "document_limit": 5},
            {"id": "org-e", "plan": "starter", "document_limit": 3},
        ],
        subscriptions=[
            {"id": "sub-a", "org_id": "org-a", "status": "trialing", "trial_end": "2026-12-05T00:00:00Z"},
            {"id": "sub-b", "org_id": "org-b", "status": "trialing", "trial_end": None},
            {"id": "sub-c", "org_id": "org-c", "status": "trialing", "trial_end": NOW.isoformat()},
            {"id": "sub-d", "org_id": "org-d", "status": "active", "trial_end": "2026-12-03T00:00:00Z"},
        ],
        organization_usage=[
            {"id": "usage-a", "org_id": "org-a", "month": "2026-12-01", "documents_processed": 13},
            {"id": "usage-b", "org_id": "org-b", "month": "2026-12-01", "documents_processed": 7},
            {"id": "usage-c", "org_id": "org-c", "month": "2026-11-01", "documents_processed": 50},
        ],
    )

    gauges = await collect_billing_gauges(db, now=NOW)

    assert gauges["billing_workspaces{plan=starter,trial=trialing}"] == 2
    assert gauges["billing_allowance{plan=starter,trial=trialing}"] == 17
    assert gauges["billing_allowance_used{plan=starter,trial=trialing}"] == 20
    assert gauges["billing_allowance_limit{plan=starter,trial=trialing}"] == 36
    assert gauges["billing_allowance{plan=starter,trial=expired}"] == 10
    assert gauges["billing_allowance{plan=starter,trial=not_trialing}"] == 5
    assert gauges["billing_allowance{plan=starter,trial=none}"] == 3


@pytest.mark.asyncio
async def test_poll_counts_each_workspace_at_its_own_quota_threshold(billing_db):
    db = billing_db(
        organizations=[
            {"id": "org-a", "plan": "pro", "document_limit": 10},
            {"id": "org-b", "plan": "pro", "document_limit": 10},
            {"id": "org-c", "plan": "pro", "document_limit": 10},
            {"id": "org-d", "plan": "pro", "document_limit": 0},
            {"id": "org-e", "plan": "pro", "document_limit": None},
            {"id": "org-f", "plan": "enterprise", "document_limit": 999_999},
        ],
        organization_usage=[
            {"id": "usage-a", "org_id": "org-a", "month": "2026-12-01", "documents_processed": 7},
            {"id": "usage-b", "org_id": "org-b", "month": "2026-12-01", "documents_processed": 8},
            {"id": "usage-c", "org_id": "org-c", "month": "2026-12-01", "documents_processed": 10},
            {"id": "usage-e", "org_id": "org-e", "month": "2026-12-01", "documents_processed": 6},
        ],
    )

    gauges = await collect_billing_gauges(db, now=NOW)

    assert {k: v for k, v in gauges.items() if k.startswith("billing_quota_workspaces")} == {
        "billing_quota_workspaces{plan=pro,state=available}": 1,
        "billing_quota_workspaces{plan=pro,state=warning}": 1,
        "billing_quota_workspaces{plan=pro,state=exhausted}": 2,
        "billing_quota_workspaces{plan=pro,state=unknown}": 1,
        "billing_quota_workspaces{plan=enterprise,state=available}": 1,
    }
    assert gauges["billing_allowance_used{plan=pro,trial=none}"] == 25
    assert "billing_seat_capacity{plan=enterprise}" not in gauges


@pytest.mark.asyncio
@pytest.mark.parametrize("caller_scope", [False, True])
async def test_poll_cannot_report_tenant_scoped_or_public_api_results_as_fleet_state(
    billing_db, monkeypatch, caller_scope,
):
    db = billing_db()
    monkeypatch.setattr(settings, "process_role", "worker" if caller_scope else "api")
    with pytest.raises(RuntimeError, match="requires a private worker"):
        if caller_scope:
            with request_database_scope(None):
                await collect_billing_gauges(db, now=NOW)
        else:
            await collect_billing_gauges(db, now=NOW)


@pytest.mark.asyncio
async def test_poll_aborts_on_db_failure_without_exposing_provider_error_payload(billing_db):
    db = billing_db(
        fail_table="organization_usage",
        organizations=[{"id": "org-a", "plan": "starter", "document_limit": 12}],
    )

    with pytest.raises(RuntimeError, match="Billing metrics database read failed") as exc:
        await collect_billing_gauges(db, now=NOW)

    assert "private-synthetic-payload" not in str(exc.value)
    assert exc.value.__suppress_context__


@pytest.mark.asyncio
@pytest.mark.parametrize("table,values", [
    ("subscriptions", {"status": "trialing", "trial_end": None}),
    ("organization_usage", {"month": "2026-12-01", "documents_processed": 6}),
])
async def test_poll_rejects_ambiguous_source_rows_instead_of_using_the_last_one(billing_db, table, values):
    db = billing_db(
        organizations=[{"id": "org-a", "plan": "starter", "document_limit": 12}],
        **{table: [{"id": pk, "org_id": "org-a", **values} for pk in ("row-a", "row-b")]},
    )

    with pytest.raises(RuntimeError, match="multiple billing source rows for a workspace"):
        await collect_billing_gauges(db, now=NOW)


@pytest.mark.asyncio
@pytest.mark.parametrize("server_cap", [120, 70])
async def test_poll_reads_all_orgs_and_member_pages_under_a_bounded_query_size(billing_db, server_cap):
    org_ids = [str(UUID(int=n)) for n in range(1, 126)]
    organizations = [{"id": pk, "plan": "pro", "document_limit": 12} for pk in reversed(org_ids)]
    members = [
        {"id": str(UUID(int=n)), "org_id": org_ids[n % 125], "is_active": True, "user_id": str(UUID(int=n))}
        for n in range(250)
    ]
    db = billing_db(max_page_size=server_cap, organizations=organizations, org_members=members)

    gauges = await collect_billing_gauges(db, now=NOW)

    assert gauges["billing_workspaces{plan=pro,trial=none}"] == 125
    assert gauges["billing_quota_workspaces{plan=pro,state=available}"] == 125
    assert gauges["billing_seats{plan=pro}"] == 250
