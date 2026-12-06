from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.core.config import settings
from app.core.distributed_lock import DistributedLock
from app.core.enum.database import PlanType, SubscriptionStatus
from app.core.plan import document_limit_for
from app.repositories.billing.stripe_event_repository import StripeEventRepository
from app.repositories.organization.organization_repository import OrganizationRepository
from app.repositories.organization.subscription_repository import SubscriptionRepository

logger = logging.getLogger(__name__)


class StripeEventProcessor:
    """Idempotent Stripe billing event processor."""

    def __init__(
        self,
        *,
        events: StripeEventRepository,
        organizations: OrganizationRepository,
        subscriptions: SubscriptionRepository,
    ) -> None:
        self.events = events
        self.organizations = organizations
        self.subscriptions = subscriptions
        # The fenced write is a database function; when the processor is built over
        # repositories that already carry a client, that client is used for it.
        self.db = getattr(subscriptions, "db", None)

    async def process(self, event: dict[str, Any]) -> bool:
        event_id = event.get("event_id") or event.get("id")
        event_type = event.get("event_type") or event.get("type")
        payload = event.get("object") or event.get("data", {}).get("object", {})
        # Stripe stamps each event with its own creation time, and retries can deliver an
        # older event after a newer one. Every handler below compares this against the
        # subscription state already stored, so a late event cannot reverse it.
        event_created = event.get("created")

        if not event_id or not event_type:
            raise ValueError("Stripe event is missing id or type")

        existing = await self.events.get_by_stripe_event_id(event_id)
        if existing:
            if existing.status == "processed":
                return False
            if existing.status == "processing":
                logger.info("Ignoring concurrently processing Stripe event %s", event_id)
                return False
            await self.events.mark_processing(existing.id)
            event_record_id = existing.id
        else:
            try:
                created = await self.events.create_event(
                    stripe_event_id=event_id,
                    event_type=event_type,
                    payload=event,
                )
                if created is None:
                    raise RuntimeError("Stripe event could not be persisted")
                event_record_id = created.id
            except Exception:
                # A concurrent webhook may have won the unique stripe_event_id insert.
                existing = await self.events.get_by_stripe_event_id(event_id)
                if not existing:
                    raise
                if existing.status == "processed" or existing.status == "processing":
                    return False
                if not await self.events.mark_processing(existing.id):
                    return False
                event_record_id = existing.id

        try:
            await self._dispatch(
                event_type=event_type,
                payload=payload,
                event_created=event_created,
            )
            await self.events.mark_processed(event_record_id)
            return True
        except Exception as exc:
            await self.events.mark_failed(event_record_id, str(exc))
            logger.exception("Stripe event %s failed", event_id)
            raise

    async def _dispatch(
        self,
        *,
        event_type: str,
        payload: dict[str, Any],
        event_created: Any = None,
    ) -> None:
        if event_type == "checkout.session.completed":
            await self._checkout_completed(payload, event_created=event_created)
        elif event_type == "customer.subscription.updated":
            await self._subscription_updated(payload, event_created=event_created)
        elif event_type == "customer.subscription.deleted":
            await self._subscription_deleted(payload, event_created=event_created)
        elif event_type == "invoice.payment_failed":
            await self._payment_failed(payload, event_created=event_created)
        else:
            logger.info("Ignoring unsupported Stripe event type %s", event_type)

    async def _resolve_org_id(self, payload: dict[str, Any]) -> UUID | None:
        metadata = payload.get("metadata") or {}
        org_id = metadata.get("org_id")
        if org_id:
            return UUID(str(org_id))

        customer_id = payload.get("customer")
        if customer_id:
            organization = await self.organizations.get_by_stripe_customer(customer_id)
            return organization.id if organization else None
        return None

    def _plan_from_price(self, price_id: str | None) -> PlanType:
        if not price_id:
            raise ValueError("Unknown Stripe price: None")
        price_map = {
            settings.stripe_price_starter: PlanType.STARTER,
            settings.stripe_price_starter_annual: PlanType.STARTER,
            settings.stripe_price_pro: PlanType.PRO,
            settings.stripe_price_pro_annual: PlanType.PRO,
            settings.stripe_price_business: PlanType.BUSINESS,
            settings.stripe_price_business_annual: PlanType.BUSINESS,
        }
        # Empty-string settings would otherwise collide as a shared "" key.
        price_map.pop("", None)
        plan = price_map.get(price_id)
        if plan is None:
            raise ValueError(f"Unknown Stripe price: {price_id}")
        return plan

    @staticmethod
    def _wire_safe(state: dict) -> dict:
        """The state as JSON the transport can actually serialise.

        The fence RPC takes `jsonb`, so the value goes through `json.dumps`. A `UUID` or a
        `datetime` inside the dict raises `TypeError: Object of type UUID is not JSON
        serializable` at the transport, before the database sees anything, so a fenced billing
        update could never be applied (INV-F100). Only the boundary is affected; the row keeps
        its own types.
        """

        from datetime import date, datetime
        from decimal import Decimal
        from uuid import UUID

        def encode(value: Any) -> Any:
            if isinstance(value, UUID):
                return str(value)
            if isinstance(value, datetime | date):
                return value.isoformat()
            if isinstance(value, Decimal):
                return str(value)
            if isinstance(value, dict):
                return {key: encode(item) for key, item in value.items()}
            if isinstance(value, list | tuple):
                return [encode(item) for item in value]
            return value

        return encode(state)

    @staticmethod
    def _document_limit(
        plan: PlanType,
        current: int | None = None,
        previous_plan: PlanType | str | None = None,
    ) -> int:
        """The document limit to store for this plan change.

        An administrator may raise an organization's limit above its plan; a webhook must
        never silently undo that. But the previous row's limit is *usually* just the old
        plan's default, and keeping it unconditionally made a plan change inert in both
        directions: a customer who upgraded stayed on the old cap, and a downgrade kept the
        larger one indefinitely (INV-F87).

        The two cases are distinguishable without a new column: a limit that equals the
        previous plan's default came from the plan and follows the new one; a limit that does
        not was set deliberately and is preserved.
        """

        if current is None:
            return document_limit_for(plan)
        if previous_plan is not None:
            try:
                if int(current) == int(document_limit_for(previous_plan)):
                    return document_limit_for(plan)
            except (TypeError, ValueError):
                # An unknown previous plan tells us nothing about where the limit came from.
                pass
        return current

    @staticmethod
    def _event_time(value: Any) -> int | None:
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    async def _is_stale(
        self, existing, event_created: Any
    ) -> bool:
        """True when this event is older than the state already persisted.

        Billing state is not idempotent in the presence of reordering: an old
        ``subscription.deleted`` arriving after a re-subscribe would revoke a paid plan,
        and an old ``subscription.updated`` arriving after a cancellation would grant one.
        The newest event wins; a tie is decided by arrival order (both are then equal in
        time, which Stripe does not produce for a single subscription transition).
        """

        incoming = self._event_time(event_created)
        if incoming is None or existing is None:
            return False
        stored = self._event_time((existing.metadata or {}).get("last_event_created"))
        if stored is None:
            return False
        return incoming < stored

    @classmethod
    def _with_event_time(cls, metadata: Any, event_created: Any) -> dict[str, Any]:
        merged = dict(metadata or {})
        stamp = cls._event_time(event_created)
        if stamp is not None:
            merged["last_event_created"] = stamp
        return merged

    async def _checkout_completed(
        self, payload: dict[str, Any], *, event_created: Any = None
    ) -> None:
        org_id = await self._resolve_org_id(payload)
        if org_id is None:
            raise ValueError("Unable to resolve organization for checkout session")

        subscription_id = payload.get("subscription")
        customer_id = payload.get("customer")
        if not subscription_id:
            raise ValueError("Checkout session has no Stripe subscription")

        import stripe
        stripe_subscription = stripe.Subscription.retrieve(subscription_id)
        # The retrieved object is the provider's *current* truth, so it is never stale.
        await self._sync_subscription(org_id, stripe_subscription, event_created=None)
        if customer_id:
            await self.organizations.update_organization(
                org_id,
                {"stripe_customer_id": customer_id},
            )

    async def _apply_with_fence(
        self, *, org_id, subscription_id, state: dict, event_created: Any
    ) -> bool | None:
        """Apply a subscription state under the row's own watermark fence.

        Returns True when applied, False when the event was older than the stored
        watermark, and None when the deployed schema has no such function (an older
        database, or a repository double), in which case the caller keeps the lock and
        timestamp behaviour.

        This is the durable half of INV-F83: the lock is a lease that can expire and a
        watermark comparison outside the write is a race, so the write itself is
        conditional.
        """

        from app.core.db import execute

        if self.db is None:
            return None
        try:
            response = await execute(
                self.db.rpc(
                    "ticket45_apply_subscription_state",
                    {
                        "p_org_id": str(org_id),
                        "p_subscription_id": str(subscription_id),
                        "p_state": self._wire_safe(state),
                        "p_event_created": self._timestamp(event_created),
                    },
                )
            )
        except Exception as exc:  # noqa: BLE001 - distinguish "not deployed" only
            message = str(exc)
            if "ticket45_apply_subscription_state" in message or "PGRST202" in message:
                logger.debug("subscription fence unavailable, using the lock path: %s", exc)
                return None
            raise
        payload = response.data
        if isinstance(payload, list):
            payload = payload[0] if payload else None
        if not isinstance(payload, dict):
            return None
        if payload.get("applied"):
            return True
        logger.info(
            "Ignoring subscription event %s for %s: %s",
            event_created,
            subscription_id,
            payload.get("reason"),
        )
        return False

    @staticmethod
    def _lock_for(org_id) -> DistributedLock:
        """One billing mutation per organization at a time, across processes.

        The timestamp comparison is a read followed by a write; two handlers running
        concurrently would both pass it. The lock makes that pair atomic for this
        deployment, and the timestamp still protects against a *delayed* event delivered
        later, which is the cross-time case the lock cannot cover.
        """

        return DistributedLock(
            key=f"billing:subscription:{org_id}", ttl_seconds=30
        )

    async def _subscription_updated(
        self, payload: dict[str, Any], *, event_created: Any = None
    ) -> None:
        org_id = await self._resolve_org_id(payload)
        if org_id is None:
            subscription = await self.subscriptions.get_by_stripe_subscription(
                payload.get("id", "")
            )
            org_id = subscription.org_id if subscription else None
        if org_id is None:
            raise ValueError("Unable to resolve organization for subscription update")
        lock = self._lock_for(org_id)
        if not await lock.acquire():
            raise RuntimeError(
                "Another billing update for this organization is in progress"
            )
        try:
            await self._sync_subscription(org_id, payload, event_created=event_created)
        finally:
            await lock.release()

    async def _sync_subscription(
        self,
        org_id: UUID,
        payload: dict[str, Any],
        *,
        event_created: Any = None,
    ) -> None:
        price = (payload.get("items", {}).get("data") or [{}])[0].get("price") or {}
        price_id = price.get("id")
        plan = self._plan_from_price(price_id)
        # Stored vocabulary, not the provider's: `canceled` never reaches the column.
        status = SubscriptionStatus.from_provider(payload.get("status", "active"))

        existing = await self.subscriptions.get_by_org(org_id)
        if await self._is_stale(existing, event_created):
            logger.info(
                "Ignoring stale subscription update for organization %s (event %s)",
                org_id,
                event_created,
            )
            return
        data = {
            "org_id": org_id,
            "stripe_subscription_id": payload.get("id"),
            "stripe_price_id": price_id,
            "stripe_product_id": price.get("product"),
            "plan": plan.value,
            "status": status.value,
            "cancel_at_period_end": bool(payload.get("cancel_at_period_end", False)),
            "trial_start": self._timestamp(payload.get("trial_start")),
            "trial_end": self._timestamp(payload.get("trial_end")),
            "current_period_start": self._timestamp(payload.get("current_period_start")),
            "current_period_end": self._timestamp(payload.get("current_period_end")),
            "cancelled_at": self._timestamp(payload.get("canceled_at")),
            "document_limit": self._document_limit(
                plan,
                existing.document_limit if existing else None,
                existing.plan if existing else None,
            ),
            "metadata": self._with_event_time(
                payload.get("metadata"), event_created
            ),
        }
        if existing:
            fenced = await self._apply_with_fence(
                org_id=org_id,
                subscription_id=existing.id,
                state=data,
                event_created=event_created,
            )
            if fenced is not None:
                if fenced:
                    await self.organizations.update_plan(
                        org_id, plan, document_limit=data["document_limit"]
                    )
                return
            await self.subscriptions.update_subscription(existing.id, data)
        else:
            await self.subscriptions.create_subscription(data)
        await self.organizations.update_plan(
            org_id, plan, document_limit=data["document_limit"]
        )

    async def _subscription_deleted(
        self, payload: dict[str, Any], *, event_created: Any = None
    ) -> None:
        subscription = await self.subscriptions.get_by_stripe_subscription(
            payload.get("id", "")
        )
        org_id = subscription.org_id if subscription else await self._resolve_org_id(payload)
        if org_id is None:
            raise ValueError("Unable to resolve organization for deleted subscription")
        lock = self._lock_for(org_id)
        if not await lock.acquire():
            raise RuntimeError(
                "Another billing update for this organization is in progress"
            )
        try:
            existing = await self.subscriptions.get_by_org(org_id)
            if await self._is_stale(existing, event_created):
                logger.info(
                    "Ignoring stale subscription deletion for organization %s (event %s)",
                    org_id,
                    event_created,
                )
                return
            if subscription:
                await self.subscriptions.mark_cancelled(subscription.id)
            # A cancellation moves the organization to free *and* to free's allowance: the
            # subscription row is cancelled, so nothing else would ever lower the cap
            # (INV-F96). An administrator's custom limit is preserved, as it is on any plan
            # change.
            await self.organizations.update_plan(
                org_id,
                PlanType.FREE,
                document_limit=self._document_limit(
                    PlanType.FREE,
                    existing.document_limit if existing else None,
                    existing.plan if existing else None,
                ),
            )
        finally:
            await lock.release()

    async def _payment_failed(
        self, payload: dict[str, Any], *, event_created: Any = None
    ) -> None:
        subscription_id = payload.get("subscription")
        if not subscription_id:
            return
        subscription = await self.subscriptions.get_by_stripe_subscription(
            subscription_id
        )
        if not subscription:
            return
        lock = self._lock_for(subscription.org_id)
        if not await lock.acquire():
            raise RuntimeError(
                "Another billing update for this organization is in progress"
            )
        try:
            if await self._is_stale(subscription, event_created):
                logger.info(
                    "Ignoring stale payment failure for subscription %s (event %s)",
                    subscription_id,
                    event_created,
                )
                return
            await self.subscriptions.update_status(
                subscription.id, SubscriptionStatus.PAST_DUE
            )
        finally:
            await lock.release()

    @staticmethod
    def _timestamp(value: Any):
        """Stripe sends an epoch second; a datetime is accepted as-is."""

        if value is None:
            return None
        if isinstance(value, datetime):
            return value if value.tzinfo else value.replace(tzinfo=UTC)
        if isinstance(value, str) and not value.strip().lstrip("-").isdigit():
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
        return datetime.fromtimestamp(int(value), tz=UTC)
