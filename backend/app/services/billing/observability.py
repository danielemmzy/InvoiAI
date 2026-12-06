"""Read-only fleet billing metrics for the private operations collector."""

from collections import defaultdict
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime
from typing import Any

from httpx import HTTPError
from postgrest.exceptions import APIError
from supabase import Client

from app.core.config import settings
from app.core.db import execute
from app.core.enum.database import SubscriptionStatus
from app.core.plan import get_plan
from app.core.supabase import request_uses_caller

# Organization pages also bound the UUID list in related PostgREST query URLs.
_PAGE_SIZE = 100


async def _pages(query: Callable, /) -> AsyncIterator[list[dict[str, Any]]]:
    """Use a primary-key cursor, including when PostgREST caps page size."""
    after = None
    while True:
        request = query().order("id").limit(_PAGE_SIZE)
        if after is not None:
            request = request.gt("id", after)
        try:
            rows = (await execute(request)).data
        except (APIError, HTTPError):
            raise RuntimeError("Billing metrics database read failed") from None
        if not rows:
            break
        yield rows
        after = rows[-1]["id"]


async def _by_org(query: Callable, /) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    async for rows in _pages(query):
        for row in rows:
            org_id = row["org_id"]
            if org_id in result:
                raise RuntimeError("Billing metrics found multiple billing source rows for a workspace")
            result[org_id] = row
    return result


def _trial_state(subscription: dict[str, Any] | None, now: datetime) -> str:
    if subscription is None:
        return "none"
    if subscription["status"] != SubscriptionStatus.TRIALING:
        return "not_trialing"
    end = subscription["trial_end"]
    return "expired" if end is not None and datetime.fromisoformat(end) <= now else "trialing"


def _quota_state(used: int, limit: int | None) -> str:
    if limit is None:
        return "unknown"
    if used >= limit:
        return "exhausted"
    if 5 * used >= 4 * limit:  # exactly 80% without rounding
        return "warning"
    return "available"


async def collect_billing_gauges(db: Client, *, now: datetime | None = None) -> dict[str, int]:
    """Poll with the private worker DB client; replace the whole fragment on success.

    These are fleet gauges, not events. Allowance and quota use the same stored
    organization limit and UTC calendar-month ledger as the current upload
    guard, not a reconstruction from subscription periods or document history.
    Pagination is not a cross-table transaction: concurrent changes appear on
    subsequent polls. A failed poll never returns a partial or empty fallback.
    """
    if settings.process_role != "worker" or request_uses_caller():
        raise RuntimeError("Billing metrics collection requires a private worker database context")
    now = datetime.now(UTC) if now is None else now.astimezone(UTC)
    month = now.date().replace(day=1).isoformat()
    gauges: dict[str, int] = defaultdict(int)
    async for organizations in _pages(
        lambda: db.table("organizations").select("id,plan,document_limit")
    ):
        org_ids = [row["id"] for row in organizations]
        active: dict[str, set[str]] = defaultdict(set)
        async for members in _pages(
            lambda: db.table("org_members")
            .select("id,org_id,user_id")
            .in_("org_id", org_ids)
            .eq("is_active", True)
        ):
            for row in members:
                if row["user_id"] is not None:
                    active[row["org_id"]].add(row["user_id"])

        subscriptions = await _by_org(
            lambda: db.table("subscriptions")
            .select("id,org_id,status,trial_end")
            .in_("org_id", org_ids)
        )
        usage = await _by_org(
            lambda: db.table("organization_usage")
            .select("id,org_id,documents_processed")
            .in_("org_id", org_ids)
            .eq("month", month)
        )
        for row in organizations:
            org_id = row["id"]
            plan = get_plan(row["plan"])
            gauges[f"billing_seats{{plan={plan.name.value}}}"] += len(active[org_id])
            if not plan.unlimited_seats:
                gauges[f"billing_seat_capacity{{plan={plan.name.value}}}"] += plan.seats

            trial = _trial_state(subscriptions.get(org_id), now)
            labels = f"plan={plan.name.value},trial={trial}"
            used = usage[org_id]["documents_processed"] if org_id in usage else 0
            limit = row["document_limit"]
            gauges[f"billing_workspaces{{{labels}}}"] += 1
            quota = _quota_state(used, limit)
            gauges[f"billing_quota_workspaces{{plan={plan.name.value},state={quota}}}"] += 1
            if limit is None:
                # Do not silently substitute a catalog cap for missing stored policy.
                continue
            gauges[f"billing_allowance{{{labels}}}"] += max(limit - used, 0)
            gauges[f"billing_allowance_used{{{labels}}}"] += used
            gauges[f"billing_allowance_limit{{{labels}}}"] += limit
    return dict(gauges)
