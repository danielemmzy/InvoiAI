"""Billing checkout must require the billing-manage permission.

``POST /api/v2/billing/checkout`` starts (or upgrades) a paid Stripe
subscription for the *organization*. Every other billing mutation
(``POST /billing/cancel``) and every billing read already require a permission;
checkout alone accepted any authenticated member, so a viewer could commit the
organization to a new paid plan.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.auth import AuthUser, get_current_user
from app.core.ocm import get_org_context


def _ctx(permissions):
    return SimpleNamespace(
        org_id=uuid4(),
        permissions=list(permissions),
        plan="starter",
        documents_used=0,
        documents_limit=25,
    )


@pytest.fixture
def billing_client(client):
    yield client
    client.app.dependency_overrides.clear()


def _override(client, permissions):
    client.app.dependency_overrides[get_current_user] = lambda: AuthUser(
        id=uuid4(), email="member@example.com", verified=True
    )
    client.app.dependency_overrides[get_org_context] = lambda: _ctx(permissions)


def test_checkout_is_refused_without_billing_manage(billing_client):
    _override(billing_client, ["documents:view", "billing:view"])

    response = billing_client.post(
        "/api/v2/billing/checkout",
        json={
            "plan": "pro",
            "success_url": "https://invoiai.com/ok",
            "cancel_url": "https://invoiai.com/cancel",
        },
    )

    assert response.status_code == 403, response.text
    assert "permission" in response.text.lower()


def test_checkout_permission_is_declared_on_the_route():
    """Structural guard: the dependency cannot silently disappear again."""

    from app.main import app

    route = next(
        r
        for r in app.routes
        if getattr(r, "path", None) == "/api/v2/billing/checkout"
        and "POST" in getattr(r, "methods", set())
    )
    names = {
        getattr(d.call, "__qualname__", "")
        for d in route.dependant.dependencies
        if d.call is not None
    }
    assert "require_permission.<locals>._dependency" in names, names
