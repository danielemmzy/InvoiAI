"""Read-only observations of caller-supplied evidence, not accounting authority."""

from collections import defaultdict
from decimal import Decimal, localcontext
from uuid import UUID

from app.schemas.reconciliation import (
    ObservedAmount, ReconciliationCase, ReconciliationPreview, ReconciliationPreviewRequest,
    ReconciliationSuggestion,
)


class ReconciliationScopeError(ValueError):
    pass


class ReconciliationVersionConflict(ValueError):
    pass


def preview_reconciliation(request: ReconciliationPreviewRequest, *, org_id: UUID) -> ReconciliationPreview:
    case = request.case
    if case.org_id != org_id:
        raise ReconciliationScopeError('Reconciliation case not found.')
    if request.expected_version is not None and case.evidence_version != request.expected_version:
        raise ReconciliationVersionConflict('The reviewed evidence version changed.')

    totals = defaultdict(Decimal)
    currencies = set()
    missing_amount = 0
    missing_currency = 0
    # Bound: at most 500 inputs of at most 24 digits; no ambient rounding.
    with localcontext() as context:
        context.prec = 40
        for item in case.evidence:
            if item.currency is not None:
                currencies.add(item.currency)
            if item.amount is None:
                missing_amount += 1
            if item.currency is None:
                missing_currency += 1
            if item.amount is not None and item.currency is not None:
                totals[(item.source_kind, item.currency)] += item.amount

    warnings = ['unverified_source_evidence', 'no_financial_action_authorized']
    if missing_amount:
        warnings.append('missing_amount')
    if missing_currency:
        warnings.append('missing_currency')
    if len(currencies) > 1:
        warnings.append('mixed_currencies_no_conversion')
    return ReconciliationPreview(
        case_id=case.id, workflow=case.workflow, evidence_version=case.evidence_version,
        observed_amounts=tuple(
            ObservedAmount(source_kind=kind, currency=currency, amount=amount)
            for (kind, currency), amount in sorted(totals.items())
        ),
        evidence_count=len(case.evidence), missing_amount_count=missing_amount,
        missing_currency_count=missing_currency, warnings=tuple(warnings),
    )


def validate_suggestion(candidate: ReconciliationSuggestion, *, case: ReconciliationCase) -> ReconciliationSuggestion:
    """Check linkage only. A matching citation is not proof the prose is true."""
    if (candidate.case_id, candidate.org_id, candidate.supplier_id) != (case.id, case.org_id, case.supplier_id):
        raise ReconciliationScopeError('Suggestion scope mismatch.')
    if candidate.evidence_version != case.evidence_version:
        raise ReconciliationVersionConflict('Suggestion evidence version changed.')
    sources = {(item.source_kind, item.source_id): item.content_sha256 for item in case.evidence}
    for citation in candidate.citations:
        if sources.get((citation.source_kind, citation.source_id)) != citation.content_sha256:
            raise ValueError('Suggestion cites unknown or changed evidence.')
    return candidate
