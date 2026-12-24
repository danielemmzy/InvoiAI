"""Mounted HTTP contract; no source DB, provider or payment transport is used."""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.context.auth import AuthUser
from app.core.auth import get_current_user
from app.core.ocm import get_org_context
from app.core.permissions import VIEW_FINANCE

ORG = UUID(int=1)
SUPPLIER = UUID(int=2)
ROUTE = '/api/v2/ap/reconciliation/preview'


def payload():
    from app.schemas.reconciliation import ReconciliationCase, SourceEvidence

    case = ReconciliationCase(
        id=UUID(int=4), org_id=ORG, supplier_id=SUPPLIER,
        workflow='credits_and_refunds', revision=1,
        evidence=[SourceEvidence(
            source_id=UUID(int=3), source_kind='expected_credit', org_id=ORG,
            supplier_id=SUPPLIER, amount='40.00', currency='GBP',
            observed_at=datetime(2026, 12, 24, tzinfo=UTC), content_sha256='a' * 64,
        )],
    )
    return {'case': case.model_dump(mode='json'), 'expected_version': case.evidence_version}


def client_for(monkeypatch, *, permissions=frozenset({VIEW_FINANCE}), verified=True):
    from app.main import app

    async def current_user():
        return AuthUser(id=UUID(int=8), email='synthetic@example.invalid', is_verified=verified)

    async def org_context():
        return SimpleNamespace(org_id=ORG, user_id=str(UUID(int=8)), permissions=permissions)

    monkeypatch.setitem(app.dependency_overrides, get_current_user, current_user)
    monkeypatch.setitem(app.dependency_overrides, get_org_context, org_context)
    return TestClient(app)


def test_preview_is_explicitly_unverified_read_only_and_does_not_net_expected_credit(monkeypatch):
    client = client_for(monkeypatch)
    response = client.post(ROUTE, json=payload())
    assert response.status_code == 200
    result = response.json()
    assert result['source_authority'] == 'client_submitted_unverified'
    assert result['read_only'] is True
    assert result['can_apply'] is False
    assert result['can_close'] is False
    assert result['observed_amounts'] == [{
        'source_kind': 'expected_credit', 'currency': 'GBP', 'amount': '40.00',
    }]
    assert 'payable' not in result
    assert response.headers['cache-control'] == 'no-store'
    assert client.post(ROUTE, json=payload()).json() == result


@pytest.mark.parametrize('permissions,verified', [(set(), True), ({VIEW_FINANCE}, False)])
def test_existing_permission_and_verified_user_guards_apply(monkeypatch, permissions, verified):
    response = client_for(monkeypatch, permissions=permissions, verified=verified).post(ROUTE, json=payload())
    assert response.status_code == 403


def test_foreign_workspace_and_stale_review_are_refused(monkeypatch):
    client = client_for(monkeypatch)
    data = payload()
    data['case']['org_id'] = str(UUID(int=99))
    data['case']['evidence'][0]['org_id'] = str(UUID(int=99))
    assert client.post(ROUTE, json=data).status_code == 404
    data = payload()
    data['expected_version'] = '0' * 64
    response = client.post(ROUTE, json=data)
    assert response.status_code == 409
    assert response.json()['detail']['code'] == 'RECONCILIATION_VERSION_CONFLICT'


@pytest.mark.parametrize('workflow', [
    'supplier_advances', 'credits_and_refunds', 'delivery_vs_invoice', 'statements_close',
])
def test_all_workflows_preserve_missing_and_currency_and_evidence_kind(monkeypatch, workflow):
    from app.schemas.reconciliation import ReconciliationCase

    data = payload()
    data['case']['workflow'] = workflow
    original = data['case']['evidence'][0]
    data['case']['evidence'] = [
        original,
        original | {'source_id': str(UUID(int=20)), 'source_kind': 'credit_note', 'currency': 'USD', 'amount': '10.00'},
        original | {'source_id': str(UUID(int=21)), 'source_kind': 'refund_requested', 'amount': None},
        original | {'source_id': str(UUID(int=22)), 'source_kind': 'refund_confirmed', 'currency': None},
    ]
    data['expected_version'] = ReconciliationCase.model_validate(data['case']).evidence_version
    response = client_for(monkeypatch).post(ROUTE, json=data)
    assert response.status_code == 200
    result = response.json()
    assert result['observed_amounts'] == [
        {'source_kind': 'credit_note', 'currency': 'USD', 'amount': '10.00'},
        {'source_kind': 'expected_credit', 'currency': 'GBP', 'amount': '40.00'},
    ]
    assert result['missing_amount_count'] == 1
    assert result['missing_currency_count'] == 1
    assert 'mixed_currencies_no_conversion' in result['warnings']
    assert result['can_apply'] is False


def test_preview_does_not_accept_unauthenticated_requests():
    from app.main import app

    response = TestClient(app).post(ROUTE, json=payload())
    assert response.status_code == 401


def test_initial_read_only_preview_returns_digest_without_a_browser_hash_implementation(monkeypatch):
    data = payload()
    expected = data.pop('expected_version')
    response = client_for(monkeypatch).post(ROUTE, json=data)
    assert response.status_code == 200
    assert response.json()['evidence_version'] == expected
    assert response.json()['can_apply'] is False
