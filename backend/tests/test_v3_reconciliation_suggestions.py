"""AI candidates may cite evidence; they never acquire financial authority."""

from datetime import UTC, datetime
from importlib import import_module
from uuid import UUID

import pytest
from pydantic import ValidationError

from app.schemas.reconciliation import ReconciliationCase, SourceEvidence


def case():
    return ReconciliationCase(
        id=UUID(int=4), org_id=UUID(int=1), supplier_id=UUID(int=2),
        workflow='credits_and_refunds', revision=1,
        evidence=(SourceEvidence(
            source_id=UUID(int=3), source_kind='expected_credit',
            org_id=UUID(int=1), supplier_id=UUID(int=2), amount=None,
            observed_at=datetime(2026, 12, 24, tzinfo=UTC), content_sha256='a' * 64,
        ),),
    )


def suggestion(**updates):
    schema = import_module('app.schemas.reconciliation')
    assert hasattr(schema, 'ReconciliationSuggestion'), 'Missing evidence-linked AI candidate contract'
    current = case()
    return schema.ReconciliationSuggestion.model_validate(dict(
        case_id=current.id, org_id=current.org_id, supplier_id=current.supplier_id,
        evidence_version=current.evidence_version,
        summary='Request the missing credit-note evidence for human review.',
        citations=[{'source_id': UUID(int=3), 'source_kind': 'expected_credit', 'content_sha256': 'a' * 64}],
    ) | updates)


def test_cited_ai_suggestion_stays_unverified_without_financial_authority():
    candidate = suggestion()
    module = import_module('app.services.ap.reconciliation_preview')
    assert hasattr(module, 'validate_suggestion'), 'Missing deterministic citation gate'
    result = module.validate_suggestion(candidate, case=case())
    assert result.auto_writeback is False
    assert result.source_authority == 'ai_suggestion_unverified'
    assert not hasattr(result, 'payable')


@pytest.mark.parametrize('updates', [
    {'org_id': UUID(int=99)}, {'supplier_id': UUID(int=99)},
    {'case_id': UUID(int=99)}, {'evidence_version': '0' * 64},
    {'citations': [{'source_id': UUID(int=99), 'source_kind': 'expected_credit', 'content_sha256': 'a' * 64}]},
    {'citations': [{'source_id': UUID(int=3), 'source_kind': 'expected_credit', 'content_sha256': 'b' * 64}]},
])
def test_fabricated_foreign_or_stale_citations_are_refused(updates):
    module = import_module('app.services.ap.reconciliation_preview')
    candidate = suggestion(**updates)
    with pytest.raises(ValueError):
        module.validate_suggestion(candidate, case=case())


@pytest.mark.parametrize('updates', [
    {'citations': []}, {'auto_writeback': True}, {'payable': '0'}, {'summary': ''},
])
def test_ai_cannot_introduce_financial_fields_or_uncited_suggestion(updates):
    with pytest.raises(ValidationError):
        suggestion(**updates)
