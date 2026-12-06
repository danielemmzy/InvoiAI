"""Verified-user accounting choices without an existing workspace."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.context.auth import AuthUser
from app.core.auth import get_current_user


@pytest.mark.parametrize('verified', [False, True])
def test_onboarding_accounting_options_have_manual_fallback_and_defer_sage(monkeypatch, verified):
    from app.main import app

    async def current_user():
        return AuthUser(id=uuid4(), email='synthetic@example.com', is_verified=verified)

    monkeypatch.setitem(app.dependency_overrides, get_current_user, current_user)
    response = TestClient(app).get('/api/v2/onboarding/accounting-options')
    if not verified:
        assert response.status_code == 403
        return
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'no-store'
    choices = {row['selection']: row for row in response.json()['options']}
    assert set(choices) == {'xero', 'quickbooks', 'sage', 'none', 'not_sure'}
    assert all(row['manual_ap_available'] for row in choices.values())
    for key in ('xero', 'quickbooks'):
        assert choices[key]['connection'] == 'supported_provider'
        assert choices[key]['provider_has_purchase_order_resource'] is True
    assert choices['sage']['connection'] == 'deferred'
    assert choices['sage']['provider_has_purchase_order_resource'] is None
    for key in ('none', 'not_sure'):
        assert choices[key]['connection'] == 'manual_only'
        assert choices[key]['provider_has_purchase_order_resource'] is None
