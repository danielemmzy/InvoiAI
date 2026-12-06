"""Ticket 20: Xero chart-of-accounts import into the tenant COA."""

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.integrations.xero.sync.chart_of_accounts_sync import XeroChartOfAccountsSync


class _Repository:
    def __init__(self, existing=()):
        self.existing = list(existing)
        self.upserted: list[dict] = []
        self.deactivated: list[str] = []
        self.parents_resolved = 0

    async def list_by_org(self, org_id, active_only=True):
        return [SimpleNamespace(external_id=value) for value in self.existing]

    async def upsert_from_erp(self, org_id, rows):
        self.upserted.extend(rows)
        return len(rows)

    async def resolve_parents(self, org_id):
        self.parents_resolved += 1
        return 0

    async def deactivate_external_ids(self, org_id, ids):
        self.deactivated.extend(ids)


def _sync(pages, existing=()):
    client = SimpleNamespace(accounts=AsyncMock(side_effect=pages))
    sync = XeroChartOfAccountsSync(org_id=uuid4(), client=client)
    repository = _Repository(existing)
    sync.repository = repository
    return sync, repository, client


def _account(**overrides):
    data = {
        "AccountID": "acc-1",
        "Code": "200",
        "Name": "Cost of sales",
        "Type": "DIRECTCOSTS",
        "Status": "ACTIVE",
        "Class": "EXPENSE",
        "TaxType": "INPUT2",
    }
    data.update(overrides)
    return data


@pytest.mark.asyncio
async def test_import_maps_codes_types_status_and_tax_reference():
    sync, repository, client = _sync([
        {"Accounts": [_account(), _account(AccountID="acc-2", Code="090", Name="Bank",
                                           Type="BANK", TaxType="NONE")]},
    ])
    result = await sync.sync()

    assert result == {"total": 2, "imported": 2, "updated": 0, "deactivated": 0}
    assert repository.parents_resolved == 1
    mapped = {row["external_id"]: row for row in repository.upserted}
    assert mapped["acc-1"] == {
        "external_id": "acc-1",
        "account_code": "200",
        "account_name": "Cost of sales",
        "account_type": "direct_costs",
        "account_subtype": "EXPENSE",
        "external_parent_id": None,
        "is_active": True,
        "is_postable": True,
        "tax_type": "INPUT2",
        "source": "xero",
    }
    assert mapped["acc-2"]["account_type"] == "bank"
    client.accounts.assert_awaited_once_with(page=1)


@pytest.mark.asyncio
async def test_archived_and_system_accounts_are_not_postable():
    sync, repository, _ = _sync([
        {"Accounts": [
            _account(Status="ARCHIVED"),
            _account(AccountID="acc-sys", SystemAccount="DEBTORS"),
        ]},
    ])
    await sync.sync()

    mapped = {row["external_id"]: row for row in repository.upserted}
    assert mapped["acc-1"]["is_active"] is False
    assert mapped["acc-sys"]["is_postable"] is False


@pytest.mark.asyncio
async def test_pages_until_a_short_page():
    page_size = XeroChartOfAccountsSync.PAGE_SIZE
    sync, repository, client = _sync([
        {"Accounts": [_account(AccountID=f"acc-{index}") for index in range(page_size)]},
        {"Accounts": [_account(AccountID="acc-last")]},
    ])
    result = await sync.sync()

    assert result["total"] == page_size + 1
    assert client.accounts.await_count == 2


@pytest.mark.asyncio
async def test_rerun_updates_and_deactivates_disappeared_accounts():
    sync, repository, _ = _sync(
        [{"Accounts": [_account()]}],
        existing=("acc-1", "acc-gone"),
    )
    result = await sync.sync()

    assert result == {"total": 1, "imported": 0, "updated": 1, "deactivated": 1}
    assert repository.deactivated == ["acc-gone"]


@pytest.mark.asyncio
async def test_empty_organization_imports_nothing():
    sync, repository, _ = _sync([{"Accounts": []}])
    result = await sync.sync()

    assert result == {"total": 0, "imported": 0, "updated": 0, "deactivated": 0}
    assert repository.upserted == []


@pytest.mark.asyncio
async def test_accounts_without_an_identifier_are_skipped():
    sync, repository, _ = _sync([{"Accounts": [_account(AccountID=None)]}])
    result = await sync.sync()

    assert result["total"] == 0
    assert repository.upserted == []


def test_provider_delegates_to_the_import():
    import inspect

    from app.services.ap.provider.xero_provider import XeroAccountingProvider

    source = inspect.getsource(XeroAccountingProvider.sync_chart_of_accounts)
    assert "XeroChartOfAccountsSync" in source
    assert "NotImplementedError" not in source
