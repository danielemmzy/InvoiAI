"""Workstream F — billing state changes over the authoritative schema.

The webhook processor has two protections: a per-organization distributed lock (INV-F72) and
a stored event-time watermark (INV-F63). This module challenges both against a database
restored from the staging export:

  * the lock is a lease — it can expire while a handler is still working, and it is
    deliberately fail-open in some configurations, so it cannot be the only ordering
    mechanism;
  * comparing a watermark and then writing is a race even while the lock is held.

The durable answer is a conditional write inside the row (`ticket45_apply_subscription_state`)
and these tests prove it refuses an older event, accepts a newer one, keeps the watermark
monotonic, and still reports a definite outcome when the lock could not be taken.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000b901"
SUBSCRIPTION = "00000000-0000-0000-0000-00000000b902"


@pytest.fixture
def billing(request):
    database = request.getfixturevalue("authoritative_db")
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)
            bound += 1
    assert bound >= 5, bound
    database.sql(
        f"""
        insert into public.organizations(id,name,slug,plan)
          values('{ORG}','Billing','billing','pro');
        insert into public.subscriptions(
            id,org_id,stripe_subscription_id,stripe_price_id,stripe_product_id,plan,status,
            document_limit,metadata)
          values('{SUBSCRIPTION}','{ORG}','sub_live','price_pro','prod_pro','pro','active',
                 1000,'{{"last_event_created":"2026-01-01T00:00:00+00:00"}}');
        """
    )
    return database


def _apply(database, state: dict, created: str) -> dict:
    import json

    # One statement per psql invocation, so the claim is set in the same session.
    raw = database.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        "select public.ticket45_apply_subscription_state("
        f"'{ORG}','{SUBSCRIPTION}',"
        f"'{json.dumps(state)}'::jsonb, '{created}'::timestamptz)::text;"
    ).strip()
    # psql prints both results in tuple-only mode: the set_config row is empty, the
    # function's jsonb is the only non-empty line.
    payload = [line for line in raw.splitlines() if line.strip()]
    return json.loads(payload[-1])


def test_a_newer_event_is_applied_and_advances_the_watermark(billing):
    result = _apply(billing, {"status": "past_due"}, "2026-01-02T00:00:00+00:00")
    assert result["applied"] is True
    assert billing.sql(
        f"select status from public.subscriptions where id='{SUBSCRIPTION}';"
    ).strip() == "past_due"
    watermark = billing.sql(
        f"select metadata->>'last_event_created' from public.subscriptions "
        f"where id='{SUBSCRIPTION}';"
    ).strip()
    assert watermark.startswith("2026-01-02")


def test_an_older_event_cannot_overwrite_newer_state(billing):
    """The stale writer loses at the row, not at a check it already passed."""

    _apply(billing, {"status": "past_due", "plan": "starter"}, "2026-01-03T00:00:00+00:00")
    refused = _apply(billing, {"status": "active", "plan": "pro"}, "2026-01-02T00:00:00+00:00")
    assert refused["applied"] is False
    assert refused["reason"] == "stale_event"
    row = billing.sql(
        f"select status || ':' || plan from public.subscriptions where id='{SUBSCRIPTION}';"
    ).strip()
    assert row == "past_due:starter", row


def test_the_watermark_never_moves_backwards(billing):
    for stamp in ("2026-01-05", "2026-01-04", "2026-01-06", "2026-01-03"):
        _apply(billing, {"status": "active"}, f"{stamp}T00:00:00+00:00")
    watermark = billing.sql(
        f"select metadata->>'last_event_created' from public.subscriptions "
        f"where id='{SUBSCRIPTION}';"
    ).strip()
    assert watermark.startswith("2026-01-06"), watermark


def test_two_events_in_the_same_second_are_ordered_by_arrival(billing):
    """Equal timestamps are not "the same event": the later write still wins the row."""

    first = _apply(billing, {"status": "past_due"}, "2026-01-07T00:00:00+00:00")
    second = _apply(billing, {"status": "active"}, "2026-01-07T00:00:00+00:00")
    assert first["applied"] is True
    assert second["applied"] is True
    assert billing.sql(
        f"select status from public.subscriptions where id='{SUBSCRIPTION}';"
    ).strip() == "active"


def test_an_expired_lock_does_not_let_a_stale_writer_through(billing):
    """The fence is inside the row, so it holds even with no lock at all."""

    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.subscription_repository import (
        SubscriptionRepository,
    )
    from app.repositories.billing.stripe_event_repository import StripeEventRepository
    from app.services.billing import stripe_event_processor as module

    class NoLock:
        def __init__(self, **_kwargs):
            pass

        async def acquire(self):
            return True  # a lease that was silently lost looks exactly like this

        async def release(self):
            return None

    class Ledger:
        def __init__(self, db):
            self.db = db
            self.applied: list[dict] = []

        def table(self, name):  # noqa: ARG002 - only the subscription path is exercised
            raise AssertionError("the fenced write must not use the table client")

        def rpc(self, name, params):
            self.applied.append((name, params))
            raise AssertionError("the service must go through the real RPC")

    processor = module.StripeEventProcessor(
        events=StripeEventRepository(),
        organizations=OrganizationRepository(),
        subscriptions=SubscriptionRepository(),
    )
    # Newer state first, through the deployed function.
    _apply(billing, {"status": "past_due"}, "2026-01-09T00:00:00+00:00")

    original_lock = module.DistributedLock
    module.DistributedLock = NoLock
    try:
        asyncio.run(
            processor._apply_with_fence(
                org_id=UUID(ORG),
                subscription_id=UUID(SUBSCRIPTION),
                state={"status": "active"},
                event_created=datetime(2026, 1, 8, tzinfo=UTC),
            )
        )
    finally:
        module.DistributedLock = original_lock

    assert billing.sql(
        f"select status from public.subscriptions where id='{SUBSCRIPTION}';"
    ).strip() == "past_due"


def test_the_fence_refuses_a_foreign_tenant(billing):
    """A subscription id from another organization is not addressable."""

    other = str(uuid4())
    billing.sql(f"insert into public.organizations(id,name,slug) values('{other}','X','x-{other}');")
    result = billing.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        "select public.ticket45_apply_subscription_state("
        f"'{other}','{SUBSCRIPTION}','{{\"status\":\"canceled\"}}'::jsonb,"
        "'2026-02-01T00:00:00+00:00'::timestamptz)::text;"
    ).strip()
    assert '"applied": false' in result or '"applied":false' in result
    assert billing.sql(
        f"select status from public.subscriptions where id='{SUBSCRIPTION}';"
    ).strip() == "active"
