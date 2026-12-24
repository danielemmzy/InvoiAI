"""V3 case contract tests use deterministic, synthetic evidence only."""

from datetime import UTC, datetime
from decimal import localcontext
from importlib import import_module, util
from uuid import UUID

import pytest
from pydantic import ValidationError

ORG = UUID('00000000-0000-0000-0000-000000000001')
SUPPLIER = UUID('00000000-0000-0000-0000-000000000002')
SOURCE = UUID('00000000-0000-0000-0000-000000000003')
CASE = UUID('00000000-0000-0000-0000-000000000004')


def contract():
    assert util.find_spec('app.schemas.reconciliation') is not None, (
        'The canonical immutable reconciliation case contract is missing'
    )
    return import_module('app.schemas.reconciliation')


def evidence(**updates):
    payload = dict(
        source_id=SOURCE, source_kind='invoice', org_id=ORG,
        supplier_id=SUPPLIER, content_sha256='a' * 64,
        observed_at=datetime(2026, 12, 24, tzinfo=UTC),
        amount='1250.00', currency='GBP',
    )
    return contract().SourceEvidence(**(payload | updates))


def test_source_snapshot_is_immutable_and_preserves_exact_decimal():
    snapshot = evidence()
    assert snapshot.model_dump(mode='json')['amount'] == '1250.00'
    with pytest.raises(ValidationError):
        snapshot.amount = '0'
    case = contract().ReconciliationCase(
        id=CASE, org_id=ORG, supplier_id=SUPPLIER,
        workflow='supplier_advances', revision=1, evidence=[snapshot],
    )
    assert isinstance(case.evidence, tuple)
    with pytest.raises(ValidationError):
        case.evidence = ()


@pytest.mark.parametrize('amount', [True, float('inf'), 'NaN', '-1', 0.1 + 0.2, '0.001'])
def test_invalid_money_never_becomes_a_reviewed_amount(amount):
    with pytest.raises(ValidationError):
        evidence(amount=amount)


def test_missing_money_stays_missing_not_zero():
    assert evidence(amount=None, currency=None).amount is None
    assert evidence(amount='0.00').amount == 0


@pytest.mark.parametrize('updates', [
    {'currency': 'gbp'}, {'currency': 'GB'},
    {'observed_at': datetime(2026, 12, 24)},
])
def test_evidence_requires_explicit_currency_syntax_and_aware_time(updates):
    with pytest.raises(ValidationError):
        evidence(**updates)


@pytest.mark.parametrize('updates', [
    {'org_id': UUID(int=99)}, {'supplier_id': UUID(int=99)},
    {'purchase_order_id': UUID(int=99)},
])
def test_case_refuses_foreign_tenant_supplier_or_po(updates):
    with pytest.raises(ValidationError):
        contract().ReconciliationCase(
            id=CASE, org_id=ORG, supplier_id=SUPPLIER, purchase_order_id=UUID(int=5),
            workflow='supplier_advances', revision=1, evidence=[evidence(**updates)],
        )


def test_case_refuses_duplicate_source_identity():
    with pytest.raises(ValidationError):
        contract().ReconciliationCase(
            id=CASE, org_id=ORG, supplier_id=SUPPLIER,
            workflow='supplier_advances', revision=1, evidence=[evidence(), evidence()],
        )


def make_case(items=None, **updates):
    payload = dict(
        id=CASE, org_id=ORG, supplier_id=SUPPLIER,
        workflow='supplier_advances', revision=1,
        evidence=items if items is not None else [evidence()],
    )
    return contract().ReconciliationCase(**(payload | updates))


def test_version_is_order_independent_but_binds_material_evidence():
    a = evidence()
    b = evidence(source_id=UUID(int=7), source_kind='advance')
    first = make_case([a, b])
    assert hasattr(first, 'evidence_version'), 'Missing review-version binding'
    assert first.evidence_version == make_case([b, a]).evidence_version
    assert first.evidence_version != make_case([evidence(amount='1251.00'), b]).evidence_version
    assert first.evidence_version != make_case([a, b], revision=2).evidence_version
    assert first.evidence_version != make_case([a, b], workflow='statements_close').evidence_version


def test_equivalent_decimal_representations_have_one_version():
    first = make_case([evidence(amount='1250')])
    assert hasattr(first, 'evidence_version'), 'Missing review-version binding'
    assert first.evidence_version == make_case([evidence(amount='1250.00')]).evidence_version


def test_review_version_does_not_depend_on_ambient_decimal_precision():
    first = make_case([evidence(amount='1250.00')])
    second = make_case([evidence(amount='1251.00')])
    expected = first.evidence_version
    with localcontext() as ctx:
        ctx.prec = 2
        assert first.evidence_version == expected
        assert first.evidence_version != second.evidence_version


def test_currency_validation_is_independent_of_ambient_decimal_precision():
    with localcontext() as ctx:
        ctx.prec = 2
        assert evidence(amount='1250.00').amount == 1250


@pytest.mark.parametrize('currency,amount', [('JPY', '1'), ('KWD', '0.001'), ('NGN', '0.01')])
def test_existing_currency_precision_metadata_is_reused(currency, amount):
    assert str(evidence(currency=currency, amount=amount).amount) == amount


def test_snapshot_bound_and_strict_integer_revision():
    items = [evidence(source_id=UUID(int=1000 + index)) for index in range(500)]
    assert len(make_case(items).evidence) == 500
    with pytest.raises(ValidationError):
        make_case(items + [evidence(source_id=UUID(int=2000))])
    with pytest.raises(ValidationError):
        make_case(revision=True)
