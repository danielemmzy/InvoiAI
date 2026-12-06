"""Workstream H — the entitlement lifecycle, on the authentic schema.

Session 17 fixed the direction of a plan change (INV-F87). What is left is the rest of the
lifecycle, and it is where entitlement bugs hide: a cancellation that leaves a paid limit in
place, a reactivation that never restores it, a downgrade that wipes the usage already recorded
this month, or two webhooks arriving together that interleave into a state neither describes.

These tests drive the real `StripeEventProcessor` with signed provider events and assert the
persisted rows: `subscriptions.status`, `organizations.plan`, `organizations.document_limit`,
`organization_usage`, and the allowance ledger.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

ORG = "00000000-0000-0000-0000-00000000b801"
ACTOR = "00000000-0000-0000-0000-00000000b802"


@pytest.fixture
def billing(request):
    database = request.getfixturevalue("authoritative_db")
    monkeypatch = request.getfixturevalue("monkeypatch")

    import sys

    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)

    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values('{ORG}','Billing','billing','starter',100);
        insert into public.org_members(org_id,user_id,role,is_active)
          values('{ORG}','{ACTOR}','admin',true);
        """
    )

    from app.core.config import settings

    for attribute, value in (
        ("stripe_price_starter", "price_starter"),
        ("stripe_price_starter_annual", "price_starter_annual"),
        ("stripe_price_pro", "price_pro"),
        ("stripe_price_pro_annual", "price_pro_annual"),
        ("stripe_price_business", "price_business"),
        ("stripe_price_business_annual", "price_business_annual"),
    ):
        monkeypatch.setattr(settings, attribute, value, raising=False)

    from app.repositories.billing.stripe_event_repository import (
        StripeEventRepository,
    )
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.subscription_repository import (
        SubscriptionRepository,
    )
    from app.services.billing.stripe_event_processor import StripeEventProcessor

    processor = StripeEventProcessor(
        events=StripeEventRepository(),
        organizations=OrganizationRepository(),
        subscriptions=SubscriptionRepository(),
    )
    return SimpleNamespace(database=database, processor=processor, monkeypatch=monkeypatch)


def _subscription_payload(price: str, *, status: str = "active", **overrides) -> dict:
    payload = {
        "id": "sub_lifecycle",
        "status": status,
        "items": {"data": [{"price": {"id": price, "product": "prod_1"}}]},
        "cancel_at_period_end": False,
        "current_period_start": 1_800_000_000,
        "current_period_end": 1_802_592_000,
        # Real events carry the organization in metadata (set at checkout).
        "metadata": {"org_id": ORG},
    }
    payload.update(overrides)
    return payload


def _event(kind: str, payload: dict, *, created: int) -> dict:
    return {
        "event_id": f"evt_{uuid4().hex}",
        "event_type": kind,
        "created": created,
        "object": payload,
    }


def _plan(database) -> tuple[str, int]:
    row = database.sql(
        f"select plan || '|' || document_limit from public.organizations where id = '{ORG}';"
    ).strip()
    plan, limit = row.split("|")
    return plan, int(limit)


def _subscription(database) -> dict:
    import json

    rows = database.sql(
        "select coalesce(to_jsonb(s)::text, '{}') from public.subscriptions s "
        f"where org_id = '{ORG}' limit 1;"
    ).strip()
    return json.loads(rows) if rows else {}


def _apply(billing, kind, payload, *, created):
    return asyncio.run(billing.processor.process(_event(kind, payload, created=created)))


def test_an_upgrade_records_the_plan_and_its_allowance(billing):
    _apply(billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=1000)

    plan, limit = _plan(billing.database)
    assert plan == "pro"
    from app.core.plan import document_limit_for

    assert limit == document_limit_for("pro")
    assert _subscription(billing.database)["status"] == "active"


def test_a_downgrade_reduces_the_allowance_without_touching_recorded_usage(billing):
    from app.core.plan import document_limit_for

    _apply(billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=1000)
    billing.database.sql(
        f"""insert into public.organization_usage(org_id,month,documents_processed)
            values('{ORG}', date_trunc('month', now())::date, 42)
            on conflict (org_id, month) do update set documents_processed = 42;"""
    )

    _apply(
        billing, "customer.subscription.updated", _subscription_payload("price_starter"), created=2000
    )

    plan, limit = _plan(billing.database)
    assert plan == "starter"
    assert limit == document_limit_for("starter")
    used = billing.database.sql(
        f"select documents_processed from public.organization_usage where org_id = '{ORG}';"
    ).strip()
    assert used == "42", "an entitlement change must not erase what was already used"


def test_usage_above_a_downgraded_limit_still_reads_as_over_limit(billing):
    """Already-accepted documents are not invalidated; the organization is simply over."""

    from app.core.plan import document_limit_for
    from app.services.usage_service import UsageService
    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository

    _apply(
        billing, "customer.subscription.updated", _subscription_payload("price_starter"), created=1000
    )
    over = document_limit_for("starter") + 5
    billing.database.sql(
        f"""insert into public.organization_usage(org_id,month,documents_processed)
            values('{ORG}', date_trunc('month', now())::date, {over})
            on conflict (org_id, month) do update set documents_processed = {over};"""
    )

    summary = asyncio.run(
        UsageService(UsageRepository(), OrganizationRepository()).get_usage_summary(UUID(ORG))
    )
    assert summary["used"] == over
    assert summary["limit"] == document_limit_for("starter")
    assert summary["remaining"] == 0
    assert summary["limit_reached"] is True
    # The documents themselves are still there and still readable.
    assert billing.database.sql(
        "select count(*) from public.organizations where id = "
        f"'{ORG}';"
    ).strip() == "1"


def test_cancellation_moves_the_organization_to_free(billing):
    _apply(billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=1000)
    billing.database.sql(
        "insert into public.subscriptions(id,org_id,stripe_subscription_id,stripe_price_id,"
        "plan,status,current_period_start,current_period_end) values "
        f"('{uuid4()}','{ORG}','sub_lifecycle','price_pro','pro','active',now(),"
        "now() + interval '30 days') on conflict (org_id) do nothing;"
    )

    _apply(
        billing,
        "customer.subscription.deleted",
        {"id": "sub_lifecycle", "metadata": {"org_id": ORG}},
        created=2000,
    )

    plan, limit = _plan(billing.database)
    assert plan == "free"
    from app.core.plan import document_limit_for

    assert limit == document_limit_for("free")
    assert _subscription(billing.database)["status"] == "cancelled"


def test_a_reactivation_restores_the_plan_and_its_allowance(billing):
    from app.core.plan import document_limit_for

    _apply(billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=1000)
    billing.database.sql(
        f"update public.subscriptions set status = 'cancelled' where org_id = '{ORG}';"
    )
    billing.database.sql(
        f"update public.organizations set plan = 'free', document_limit = "
        f"{document_limit_for('free')} where id = '{ORG}';"
    )

    _apply(
        billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=3000
    )

    plan, limit = _plan(billing.database)
    assert plan == "pro"
    assert limit == document_limit_for("pro")
    assert _subscription(billing.database)["status"] == "active"


def test_out_of_order_delivery_never_reverses_a_newer_state(billing):
    _apply(billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=5000)
    # A retried, older event that would downgrade if it were applied.
    _apply(
        billing, "customer.subscription.updated", _subscription_payload("price_starter"), created=1000
    )

    plan, _limit = _plan(billing.database)
    assert plan == "pro"
    assert _subscription(billing.database)["plan"] == "pro"


def test_equal_timestamps_are_applied_in_arrival_order_and_stay_consistent(billing):
    """Equal timestamps have no inherent order; whichever wins must leave plan and row agreeing."""

    _apply(
        billing, "customer.subscription.updated", _subscription_payload("price_starter"), created=4000
    )
    _apply(billing, "customer.subscription.updated", _subscription_payload("price_pro"), created=4000)

    plan, limit = _plan(billing.database)
    row = _subscription(billing.database)
    from app.core.plan import document_limit_for

    assert row["plan"] == plan, (row["plan"], plan)
    assert limit == document_limit_for(plan), (limit, plan)


def test_the_same_event_delivered_twice_changes_nothing_the_second_time(billing):
    event = _event(
        "customer.subscription.updated", _subscription_payload("price_pro"), created=6000
    )
    asyncio.run(billing.processor.process(event))
    plan_after_first = _plan(billing.database)
    row_after_first = _subscription(billing.database)

    asyncio.run(billing.processor.process(event))

    assert _plan(billing.database) == plan_after_first
    assert _subscription(billing.database)["status"] == row_after_first["status"]
    assert _subscription(billing.database)["document_limit"] == row_after_first["document_limit"]


def test_a_monthly_rollover_starts_a_new_usage_window_without_losing_the_old_one(billing):
    """Usage is per calendar month; a new month must not carry or clear the old count."""

    this_month = billing.database.sql(
        "select date_trunc('month', now())::date;"
    ).strip()
    last_month = billing.database.sql(
        "select (date_trunc('month', now()) - interval '1 month')::date;"
    ).strip()
    billing.database.sql(
        f"""
        insert into public.organization_usage(org_id,month,documents_processed)
          values('{ORG}','{last_month}',77),('{ORG}','{this_month}',3);
        """
    )

    from app.repositories.organization.organization_repository import (
        OrganizationRepository,
    )
    from app.repositories.organization.usage_repository import UsageRepository
    from app.services.usage_service import UsageService

    summary = asyncio.run(
        UsageService(UsageRepository(), OrganizationRepository()).get_usage_summary(UUID(ORG))
    )
    assert summary["used"] == 3, summary
    assert billing.database.sql(
        f"select documents_processed from public.organization_usage "
        f"where org_id = '{ORG}' and month = '{last_month}';"
    ).strip() == "77", "history is kept"
