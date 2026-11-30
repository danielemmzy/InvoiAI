from datetime import date
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import pytest

from app.repositories.ap.dashboard_repository import APDashboardRepository
from app.schemas.ap_dashboard import APDashboardFilters
from app.services.ap.dashboard_service import APDashboardService


ORG_ID = UUID("00000000-0000-0000-0000-000000000001")
VENDOR_ID = UUID("00000000-0000-0000-0000-000000000002")


class RecordingRpcQuery:
    def __init__(self, calls, response):
        self.calls = calls
        self.response = response

    def execute(self):
        return self.response


class RecordingDatabase:
    def __init__(self, response):
        self.calls = []
        self.response = response

    def rpc(self, name, params, count=None):
        self.calls.append(("rpc", name, params, count))
        return RecordingRpcQuery(self.calls, self.response)


@pytest.mark.asyncio
async def test_invoice_query_applies_filters_in_postgres_and_returns_exact_page_count():
    database = RecordingDatabase(SimpleNamespace(data=[{"items": [{"id": "invoice-1"}], "total": 217}]))
    repository = APDashboardRepository(db=database)
    filters = APDashboardFilters(
        date_from=date(2026, 1, 1),
        date_to=date(2026, 2, 1),
        vendor_id=VENDOR_ID,
        status="partially_paid",
        ap_status="coding",
        priority="high",
        currency="gbp",
        search="INV 10%",
    )

    rows, total = await repository.list_invoices(
        ORG_ID,
        filters=filters,
        as_of_date=date(2026, 2, 2),
        limit=25,
        offset=50,
        sort_by="issue_date",
        sort_order="desc",
    )

    rpc_call = database.calls[0]
    assert rpc_call[0:2] == ("rpc", "ap_dashboard_invoice_query")
    assert rpc_call[3] is None
    assert rpc_call[2] == {
        "p_org_id": str(ORG_ID),
        "p_date_from": "2026-01-01",
        "p_date_to": "2026-02-01",
        "p_vendor_id": str(VENDOR_ID),
        "p_currency": "GBP",
        "p_today": "2026-02-02",
        "p_status": "partially_paid",
        "p_ap_status": "coding",
        "p_priority": "high",
        "p_search": "INV 10%",
        "p_limit": 25,
        "p_offset": 50,
        "p_sort_by": "issue_date",
        "p_sort_order": "desc",
    }
    assert len(database.calls) == 1
    assert rows == [{"id": "invoice-1"}]
    assert total == 217


class PageRepository:
    def __init__(self, page):
        self.page = page
        self.request = None
        self.enriched_ids = []

    async def get_organization_currency(self, _org_id):
        return "GBP"

    async def list_invoices(self, org_id, **kwargs):
        self.request = (org_id, kwargs)
        return self.page, 1001

    async def get_analyses(self, _org_id, ids):
        self.enriched_ids = [str(value) for value in ids]
        return []

    async def get_vendors(self, _org_id, _vendor_ids):
        return []


class NoFx:
    async def convert_rows(self, rows, *_args, **_kwargs):
        return rows


@pytest.mark.asyncio
async def test_invoice_service_enriches_only_database_page_and_keeps_projected_status():
    repository = PageRepository(
        [
            {
                "id": "00000000-0000-0000-0000-000000000010",
                "org_id": str(ORG_ID),
                "vendor_id": str(VENDOR_ID),
                "vendor_name": "Supplier",
                "document_number": "INV-10",
                "total_amount": "100",
                "amount_paid": "0",
                "amount_due": "100",
                "currency": "GBP",
                "computed_status": "partially_paid",
                "computed_priority": "high",
                "ap_status": "coding",
            }
        ]
    )
    service = APDashboardService(repository=repository, fx_service=NoFx())
    filters = APDashboardFilters(status="partially_paid", ap_status="coding", priority="high", search="INV-10")

    result = await service.list_invoices(ORG_ID, filters, limit=25, offset=50)

    assert repository.request == (
        ORG_ID,
        {
            "filters": filters,
            "as_of_date": date.today(),
            "limit": 25,
            "offset": 50,
            "sort_by": "issue_date",
            "sort_order": "desc",
        },
    )
    assert repository.enriched_ids == ["00000000-0000-0000-0000-000000000010"]
    assert result["total"] == 1001
    assert result["items"][0]["status"] == "partially_paid"
    assert result["items"][0]["priority"] == "high"
    assert result["items"][0]["ap_status"] == "coding"


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        ({}, "open"),
        ({"amount_due": "10", "due_date": "2026-11-24"}, "overdue"),
        ({"amount_paid": "1", "amount_due": "9", "total_amount": "10"}, "partially_paid"),
        ({"amount_paid": "10", "amount_due": "0", "total_amount": "10"}, "paid"),
        ({"ap_status": "coding_exception"}, "coding_exception"),
        ({"ap_status": "reconciled"}, "paid"),
    ],
)
def test_python_display_status_reference_cases(row, expected):
    from app.services.ap.dashboard_service import APDashboardService

    assert APDashboardService._status(row, today=date(2026, 11, 25)) == expected


def test_invoice_filter_validator_accepts_computed_and_legacy_statuses():
    from app.routers.ap import _dashboard_filters
    from app.core.enum.ap import InvoiceAPStatus

    for value in (
        "open", "overdue", "partially_paid", "paid", "rejected",
        "match_exception", "coding_exception", "awaiting_approval",
        "approved", "payment_ready", "received", "reconciled", "on_hold",
    ):
        assert _dashboard_filters(status=value).status == value
    for value in InvoiceAPStatus:
        assert _dashboard_filters(ap_status=value.value).ap_status == value.value


@pytest.mark.parametrize(
    ("days_overdue", "expected"),
    [(1, "medium"), (29, "medium"), (30, "high"), (59, "high"), (60, "urgent")],
)
def test_invoice_priority_matches_existing_overdue_thresholds(days_overdue, expected):
    from datetime import timedelta

    from app.services.ap.dashboard_service import APDashboardService

    row = {
        "amount_due": "10",
        "due_date": (date(2026, 11, 25) - timedelta(days=days_overdue)).isoformat(),
    }

    assert APDashboardService._priority(row, today=date(2026, 11, 25)) == expected


def test_invoice_endpoint_preserves_finance_view_permission(ap_api):
    ap_api.context.permissions.clear()

    response = ap_api.client.get("/api/v2/ap/dashboard/invoices")

    assert response.status_code == 403


def test_invoice_rpc_sql_owns_count_order_and_page_selection():
    migration = (Path(__file__).parents[1] / "migrations" / "20261125_ap_dashboard_invoice_query.sql").read_text()
    sql = " ".join(migration.lower().split())

    assert "returns table (items jsonb, total bigint)" in sql
    assert "select count(*)" in sql
    assert "limit $11 offset $12" in sql
    assert "jsonb_agg(to_jsonb(page_row) order by" in sql
    assert "q.document_date %s nulls last, q.created_at desc nulls last, q.id desc" in sql
    assert "document_date desc nulls last, created_at desc nulls last, id desc" in sql
