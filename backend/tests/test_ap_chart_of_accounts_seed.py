"""Starter chart-of-accounts seeding.

The seed must be idempotent: running it twice may not duplicate accounts,
and it may never touch accounts the organization already configured.
"""

from types import SimpleNamespace
from uuid import UUID

import pytest

from app.services.ap.chart_of_accounts_seed import (
    STARTER_ACCOUNTS,
    missing_starter_accounts,
    seed_starter_chart_of_accounts,
)

ORG = UUID("00000000-0000-0000-0000-000000000001")


class _FakeDb:
    def __init__(self, result):
        self.result = result
        self.calls = []

    def table(self, _name):
        raise AssertionError("Seeding must never fall back to direct table writes")

    def rpc(self, name, params):
        self.calls.append((name, params))
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=self.result))


def test_starter_accounts_are_unique_and_classified():
    codes = [account["account_code"] for account in STARTER_ACCOUNTS]
    assert len(codes) == len(set(codes))
    assert all(account["account_name"] for account in STARTER_ACCOUNTS)
    assert all(account["account_type"] for account in STARTER_ACCOUNTS)
    assert {"expense", "asset", "liability"} <= {account["account_type"] for account in STARTER_ACCOUNTS}


def test_missing_starter_accounts_skips_configured_codes():
    missing = missing_starter_accounts({account["account_code"] for account in STARTER_ACCOUNTS[:5]})
    assert len(missing) == len(STARTER_ACCOUNTS) - 5
    assert missing[0]["account_code"] == STARTER_ACCOUNTS[5]["account_code"]


@pytest.mark.asyncio
async def test_seed_is_idempotent_and_never_duplicates():
    db = _FakeDb({"created": 0, "skipped": len(STARTER_ACCOUNTS)})
    result = await seed_starter_chart_of_accounts(ORG, db=db, actor_id=ORG)

    assert result == {"created": 0, "skipped": len(STARTER_ACCOUNTS)}
    assert db.calls == [("ticket4_seed_chart_of_accounts", {"p_org_id": str(ORG), "p_actor_id": str(ORG)})]


@pytest.mark.asyncio
async def test_seed_inserts_missing_accounts_with_org_scope():
    db = _FakeDb({"created": len(STARTER_ACCOUNTS), "skipped": 0})
    result = await seed_starter_chart_of_accounts(ORG, db=db, actor_id=ORG)

    assert result == {"created": len(STARTER_ACCOUNTS), "skipped": 0}
    assert db.calls[0][0] == "ticket4_seed_chart_of_accounts"
    assert db.calls[0][1] == {"p_org_id": str(ORG), "p_actor_id": str(ORG)}
    # Actual inserted rows/source/idempotency are verified in disposable SQL
    # by test_ticket4_closure_boundaries, not simulated by this plumbing double.
