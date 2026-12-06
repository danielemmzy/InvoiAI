from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.enum.database import PlanType
from app.services.billing.stripe_event_processor import StripeEventProcessor


class FakeEvents:
    def __init__(self, existing=None):
        self.existing = existing
        self.created = None
        self.processed = []
        self.failed = []
        self.processing = []

    async def get_by_stripe_event_id(self, event_id):
        return self.existing

    async def create_event(self, **kwargs):
        self.created = kwargs
        self.existing = SimpleNamespace(id=uuid4(), status="processing")
        return self.existing

    async def mark_processing(self, event_id):
        self.processing.append(event_id)
        self.existing.status = "processing"
        return True

    async def mark_processed(self, event_id):
        self.processed.append(event_id)
        return True

    async def mark_failed(self, event_id, error):
        self.failed.append((event_id, error))
        return True


class FakeOrganizations:
    def __init__(self):
        self.updates = []

    async def get_by_stripe_customer(self, customer_id):
        return None

    async def update_plan(self, org_id, plan, document_limit=None):
        # The allowance travels with the plan: writing only `plan` left the enforced cap in
        # place, which is INV-F96.
        self.updates.append((org_id, plan, document_limit))

    async def update_organization(self, org_id, data):
        self.updates.append((org_id, data))


class FakeSubscriptions:
    def __init__(self):
        self.by_org = None
        self.by_stripe = None
        self.updated = []
        self.created = []

    async def get_by_org(self, org_id):
        return self.by_org

    async def get_by_stripe_subscription(self, subscription_id):
        return self.by_stripe

    async def update_subscription(self, subscription_id, data):
        self.updated.append((subscription_id, data))

    async def create_subscription(self, data):
        self.created.append(data)

    async def mark_cancelled(self, subscription_id):
        self.updated.append((subscription_id, {"status": "canceled"}))

    async def update_status(self, subscription_id, status):
        self.updated.append((subscription_id, status))


@pytest.mark.asyncio
async def test_stripe_event_is_idempotent():
    event_id = uuid4()
    existing = SimpleNamespace(id=event_id, status="processed")
    events = FakeEvents(existing=existing)
    processor = StripeEventProcessor(
        events=events,
        organizations=FakeOrganizations(),
        subscriptions=FakeSubscriptions(),
    )

    processed = await processor.process({
        "event_id": "evt_123",
        "event_type": "checkout.session.completed",
        "object": {},
    })

    assert processed is False
    assert not events.processed
    assert not events.created


@pytest.mark.asyncio
async def test_checkout_completed_upgrades_organization(monkeypatch):
    org_id = uuid4()
    events = FakeEvents()
    organizations = FakeOrganizations()
    subscriptions = FakeSubscriptions()
    processor = StripeEventProcessor(
        events=events,
        organizations=organizations,
        subscriptions=subscriptions,
    )

    class FakeStripeSubscription:
        @staticmethod
        def retrieve(_subscription_id):
            return {
                "id": "sub_123",
                "status": "active",
                "metadata": {"org_id": str(org_id)},
                "items": {"data": [{"price": {"id": "price_pro", "product": "prod_pro"}}]},
                "cancel_at_period_end": False,
            }

    monkeypatch.setattr("stripe.Subscription.retrieve", FakeStripeSubscription.retrieve)
    monkeypatch.setattr("app.services.billing.stripe_event_processor.settings.stripe_price_pro", "price_pro")
    monkeypatch.setattr("app.services.billing.stripe_event_processor.settings.stripe_price_starter", "price_starter")

    result = await processor.process({
        "event_id": "evt_checkout",
        "event_type": "checkout.session.completed",
        "object": {
            "id": "cs_123",
            "customer": "cus_123",
            "subscription": "sub_123",
            "metadata": {"org_id": str(org_id)},
        },
    })

    assert result is True
    assert events.processed
    assert subscriptions.created
    assert organizations.updates


@pytest.mark.asyncio
async def test_failed_stripe_event_is_recorded():
    events = FakeEvents()
    processor = StripeEventProcessor(
        events=events,
        organizations=FakeOrganizations(),
        subscriptions=FakeSubscriptions(),
    )

    with pytest.raises(ValueError):
        await processor.process({
            "event_id": "evt_bad",
            "event_type": "checkout.session.completed",
            "object": {"subscription": "sub_missing_org"},
        })

    assert events.failed

@pytest.mark.asyncio
async def test_subscription_deleted_downgrades_to_free():
    org_id = uuid4()
    events = FakeEvents()
    organizations = FakeOrganizations()
    subscriptions = FakeSubscriptions()
    subscriptions.by_stripe = SimpleNamespace(id=uuid4(), org_id=org_id)
    processor = StripeEventProcessor(
        events=events,
        organizations=organizations,
        subscriptions=subscriptions,
    )

    result = await processor.process({
        "event_id": "evt_deleted",
        "event_type": "customer.subscription.deleted",
        "object": {"id": "sub_123"},
    })

    assert result is True
    assert any(update[0] == org_id for update in organizations.updates if isinstance(update, tuple))


@pytest.mark.asyncio
async def test_payment_failed_marks_subscription_past_due():
    events = FakeEvents()
    organizations = FakeOrganizations()
    subscriptions = FakeSubscriptions()
    subscriptions.by_stripe = SimpleNamespace(id=uuid4(), org_id=uuid4())
    processor = StripeEventProcessor(
        events=events,
        organizations=organizations,
        subscriptions=subscriptions,
    )

    result = await processor.process({
        "event_id": "evt_failed",
        "event_type": "invoice.payment_failed",
        "object": {"subscription": "sub_123"},
    })

    assert result is True
    assert subscriptions.updated


# ── Session 14: out-of-order delivery must not reverse newer state ─────────


class _StoredSubscription:
    """A subscription row as the repository returns it."""

    def __init__(self, org_id, *, plan="pro", updated_at=2_000_000_000):
        self.id = uuid4()
        self.org_id = org_id
        self.plan = plan
        self.status = "active"
        self.document_limit = 1000
        self.metadata = {"last_event_created": updated_at}


def _processor(*, existing=None, by_stripe=None):
    from app.core.config import settings

    # One configured price for the paid plan; the tests are about ordering, not pricing.
    settings.stripe_price_pro = "price_pro"
    events = FakeEvents()
    organizations = FakeOrganizations()
    subscriptions = FakeSubscriptions()
    subscriptions.by_org = existing
    subscriptions.by_stripe = by_stripe if by_stripe is not None else existing
    return (
        StripeEventProcessor(
            events=events,
            organizations=organizations,
            subscriptions=subscriptions,
        ),
        events,
        organizations,
        subscriptions,
    )


def _subscription_payload(price_id: str = "price_pro", **overrides):
    payload = {
        "id": "sub_1",
        "status": "active",
        "items": {"data": [{"price": {"id": price_id, "product": "prod_pro"}}]},
        "cancel_at_period_end": False,
        "current_period_start": 2_000_000_000,
        "current_period_end": 2_002_000_000,
    }
    payload.update(overrides)
    return payload


@pytest.mark.asyncio
async def test_an_older_subscription_update_cannot_reverse_a_newer_one():
    """A retried, older `updated` event must be ignored, not re-applied."""

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="free", updated_at=2_000_000_500)
    processor, events, _organizations, subscriptions = _processor(existing=stored)

    processed = await processor.process(
        {
            "event_id": "evt_old",
            "event_type": "customer.subscription.updated",
            "created": 2_000_000_100,
            "object": _subscription_payload(),
        }
    )

    # Delivered without error (Stripe must not retry forever) but not applied.
    assert processed is True
    assert subscriptions.updated == [], subscriptions.updated
    assert events.processed, "the event must still be marked processed"


@pytest.mark.asyncio
async def test_a_newer_subscription_update_still_applies():
    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="free", updated_at=2_000_000_000)
    processor, _events, organizations, subscriptions = _processor(existing=stored)

    await processor.process(
        {
            "event_id": "evt_new",
            "event_type": "customer.subscription.updated",
            "created": 2_000_001_000,
            "object": _subscription_payload(),
        }
    )

    assert subscriptions.updated, "the newer event must be applied"
    assert subscriptions.updated[0][1]["metadata"]["last_event_created"] == 2_000_001_000
    assert organizations.updates, organizations.updates


@pytest.mark.asyncio
async def test_an_older_deletion_cannot_cancel_a_re_subscription():
    """The expensive direction: a late `deleted` must not revoke a paid plan."""

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="pro", updated_at=2_000_000_900)
    processor, _events, organizations, subscriptions = _processor(
        existing=stored, by_stripe=stored
    )

    await processor.process(
        {
            "event_id": "evt_deleted_old",
            "event_type": "customer.subscription.deleted",
            "created": 2_000_000_100,
            "object": {"id": "sub_1", "status": "canceled"},
        }
    )

    assert organizations.updates == [], organizations.updates
    assert subscriptions.updated == [], subscriptions.updated


@pytest.mark.asyncio
async def test_a_newer_deletion_still_cancels():
    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="pro", updated_at=2_000_000_000)
    processor, _events, organizations, subscriptions = _processor(
        existing=stored, by_stripe=stored
    )

    await processor.process(
        {
            "event_id": "evt_deleted_new",
            "event_type": "customer.subscription.deleted",
            "created": 2_000_002_000,
            "object": {"id": "sub_1", "status": "canceled"},
        }
    )

    assert subscriptions.updated, subscriptions.updated
    assert organizations.updates, organizations.updates


@pytest.mark.asyncio
async def test_an_older_payment_failure_cannot_mark_a_recovered_plan_past_due():
    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="pro", updated_at=2_000_000_900)
    processor, _events, _organizations, subscriptions = _processor(
        existing=stored, by_stripe=stored
    )

    await processor.process(
        {
            "event_id": "evt_failed_old",
            "event_type": "invoice.payment_failed",
            "created": 2_000_000_100,
            "object": {"subscription": "sub_1"},
        }
    )

    assert subscriptions.updated == [], subscriptions.updated


@pytest.mark.asyncio
async def test_an_event_without_a_timestamp_is_applied_as_before():
    """Providers and local harnesses omit `created`; behaviour must not change."""

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="free", updated_at=2_000_000_900)
    processor, _events, organizations, subscriptions = _processor(existing=stored)

    await processor.process(
        {
            "event_id": "evt_no_ts",
            "event_type": "customer.subscription.updated",
            "object": _subscription_payload(),
        }
    )

    assert subscriptions.updated, subscriptions.updated
    assert organizations.updates


@pytest.mark.asyncio
async def test_a_concurrent_billing_update_is_refused_rather_than_raced(monkeypatch):
    """Two handlers for one subscription must not interleave read-then-write.

    The processor takes a per-organization distributed lock; a second handler that cannot
    take it fails the event (so the provider retries later) instead of applying an
    unordered write.
    """

    from app.services.billing import stripe_event_processor as module

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="pro", updated_at=2_000_000_000)
    processor, events, organizations, subscriptions = _processor(existing=stored)

    class RefusingLock:
        def __init__(self, **_kwargs):
            pass

        async def acquire(self):
            return False

        async def release(self):
            return None

    monkeypatch.setattr(module, "DistributedLock", RefusingLock)

    with pytest.raises(RuntimeError, match="in progress"):
        await processor.process(
            {
                "event_id": "evt_contended",
                "event_type": "customer.subscription.updated",
                "created": 2_000_001_000,
                "object": _subscription_payload(),
            }
        )

    # Nothing was applied and the event is recorded as failed, so the provider retries.
    assert subscriptions.updated == []
    assert organizations.updates == []
    assert events.failed, events.failed


@pytest.mark.asyncio
async def test_the_billing_update_releases_its_lock_on_failure(monkeypatch):
    from app.services.billing import stripe_event_processor as module

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="pro", updated_at=2_000_000_000)
    processor, _events, _organizations, _subscriptions = _processor(existing=stored)
    events: list[str] = []

    class RecordingLock:
        def __init__(self, *, key, ttl_seconds):  # noqa: ARG002
            events.append(key)

        async def acquire(self):
            return True

        async def release(self):
            events.append("released")

    monkeypatch.setattr(module, "DistributedLock", RecordingLock)
    monkeypatch.setattr(
        type(processor),
        "_sync_subscription",
        lambda self, *a, **k: (_ for _ in ()).throw(RuntimeError("persistence failed")),
    )

    with pytest.raises(RuntimeError, match="persistence failed"):
        await processor.process(
            {
                "event_id": "evt_fail",
                "event_type": "customer.subscription.updated",
                "created": 2_000_001_000,
                "object": _subscription_payload(),
            }
        )

    assert events == [f"billing:subscription:{org_id}", "released"], events


# ── Session 17: a plan change must actually change the entitlement ─────────


@pytest.mark.asyncio
async def test_an_upgrade_raises_the_document_limit():
    """A customer who pays for a bigger plan must not stay capped at the old one."""

    from app.core.plan import document_limit_for

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="starter", updated_at=2_000_000_000)
    # A limit that still equals the old plan's default came from the plan, not a person.
    stored.document_limit = document_limit_for("starter")
    processor, _events, _organizations, subscriptions = _processor(existing=stored)

    await processor.process(
        {
            "event_id": "evt_upgrade",
            "event_type": "customer.subscription.updated",
            "created": 2_000_001_000,
            "object": _subscription_payload(),
        }
    )

    assert subscriptions.updated, "the update must be applied"
    write = subscriptions.updated[0][1]
    assert write["document_limit"] == document_limit_for("pro"), write["document_limit"]
    assert write["document_limit"] > document_limit_for("starter")


@pytest.mark.asyncio
async def test_a_downgrade_reduces_the_document_limit():
    """The expensive direction: a downgrade that keeps the higher cap is a free upgrade."""

    from app.core.plan import document_limit_for

    from app.core.config import settings

    settings.stripe_price_starter = "price_starter"
    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="pro", updated_at=2_000_000_000)
    stored.document_limit = document_limit_for("pro")
    processor, _events, _organizations, subscriptions = _processor(existing=stored)

    await processor.process(
        {
            "event_id": "evt_downgrade",
            "event_type": "customer.subscription.updated",
            "created": 2_000_001_000,
            "object": _subscription_payload("price_starter"),
        }
    )

    write = subscriptions.updated[0][1]
    assert write["plan"] == "starter"
    assert write["document_limit"] == document_limit_for("starter")
    assert write["document_limit"] < document_limit_for("pro")


@pytest.mark.asyncio
async def test_a_deliberately_customised_limit_survives_a_plan_change():
    """An administrator's exception is not a plan default and must not be overwritten."""

    from app.core.plan import document_limit_for

    org_id = uuid4()
    stored = _StoredSubscription(org_id, plan="starter", updated_at=2_000_000_000)
    stored.document_limit = document_limit_for("starter") + 7_000
    processor, _events, _organizations, subscriptions = _processor(existing=stored)

    await processor.process(
        {
            "event_id": "evt_custom",
            "event_type": "customer.subscription.updated",
            "created": 2_000_001_000,
            "object": _subscription_payload(),
        }
    )

    assert subscriptions.updated[0][1]["document_limit"] == stored.document_limit


def test_the_limit_rule_handles_an_unknown_previous_plan():
    from app.core.plan import document_limit_for

    processor = StripeEventProcessor(
        events=FakeEvents(),
        organizations=FakeOrganizations(),
        subscriptions=FakeSubscriptions(),
    )
    # No previous plan means nothing is known about where the stored number came from, so
    # it is kept rather than guessed at.
    assert processor._document_limit(PlanType.PRO, 1234, None) == 1234
    assert processor._document_limit(PlanType.PRO, 1234, "not_a_plan") == 1234
    assert processor._document_limit(PlanType.PRO, None, "starter") == document_limit_for(
        PlanType.PRO
    )
