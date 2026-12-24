"""Read-only V3 reconciliation: preview, authoritative source validation, and
canonical four-family read APIs. No route applies, allocates, writes back,
creates a journal, refunds or closes a period.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import JSONResponse

from app.context import OrganizationContext
from app.core.auth import require_verified_user
from app.core.authorization import require_permission
from app.core.ocm import get_org_context
from app.core.permissions import VIEW_FINANCE
from app.core.supabase import get_supabase
from app.schemas.reconciliation import (
    CaseReviewValidationRequest,
    CurrentSourceValidationRequest,
    ReconciliationPreview,
    ReconciliationPreviewRequest,
    Workflow,
)
from app.services.ap.reconciliation_preview import (
    ReconciliationScopeError,
    ReconciliationVersionConflict,
    preview_reconciliation,
)
from app.services.reconciliation.errors import (
    SourceScopeError,
    VersionConflict,
)
from app.services.reconciliation.sources import (
    SourceLoader,
    SourceNotFound,
    SourceUnsupported,
    SourceValidationError,
    evidence_set_digest,
)
from app.services.reconciliation.store import ReconciliationStore
from app.services.reconciliation.workflows import ReconciliationService

router = APIRouter(
    prefix='/ap/reconciliation', tags=['Supplier Reconciliation'],
    dependencies=[Depends(require_verified_user), Depends(require_permission(VIEW_FINANCE))],
)


def _no_store(response: Response) -> None:
    response.headers['Cache-Control'] = 'no-store'


def _not_found(detail: str = 'Reconciliation source not found.') -> HTTPException:
    return HTTPException(404, detail=detail, headers={'Cache-Control': 'no-store'})


def _unprocessable(code: str, message: str) -> HTTPException:
    return HTTPException(
        422, detail={'code': code, 'message': message},
        headers={'Cache-Control': 'no-store'},
    )


def _version_required() -> HTTPException:
    return HTTPException(
        400,
        detail={
            'code': 'RECONCILIATION_VERSION_REQUIRED',
            'message': 'expected_version is required for current-source validation.',
        },
        headers={'Cache-Control': 'no-store'},
    )


def _version_conflict(message: str) -> HTTPException:
    return HTTPException(
        409, detail={'code': 'RECONCILIATION_VERSION_CONFLICT', 'message': message},
        headers={'Cache-Control': 'no-store'},
    )


def _map_source_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SourceNotFound):
        return _not_found()
    if isinstance(exc, SourceScopeError):
        return _not_found()
    if isinstance(exc, SourceUnsupported):
        return _unprocessable(
            'RECONCILIATION_SOURCE_NOT_CURRENT_AUTHORITY',
            'This source kind has no authoritative current-source table.',
        )
    if isinstance(exc, VersionConflict):
        return _version_conflict(str(exc))
    if isinstance(exc, SourceValidationError):
        if 'expected_version' in str(exc):
            return _version_required()
        return _unprocessable('RECONCILIATION_SOURCE_INVALID', str(exc))
    if isinstance(exc, ValueError):
        return _unprocessable('RECONCILIATION_REQUEST_INVALID', str(exc))
    raise exc


@router.post('/preview', response_model=ReconciliationPreview)
async def preview(
    payload: ReconciliationPreviewRequest,
    response: Response,
    ctx: OrganizationContext = Depends(get_org_context),
):
    _no_store(response)
    try:
        return preview_reconciliation(payload, org_id=ctx.org_id)
    except ReconciliationScopeError as exc:
        raise HTTPException(404, detail='Reconciliation case not found.', headers={'Cache-Control': 'no-store'}) from exc
    except ReconciliationVersionConflict as exc:
        raise HTTPException(
            409, detail={'code': 'RECONCILIATION_VERSION_CONFLICT', 'message': str(exc)},
            headers={'Cache-Control': 'no-store'},
        ) from exc


@router.post('/sources/validate')
async def validate_current_sources(
    payload: CurrentSourceValidationRequest,
    response: Response,
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    loader = SourceLoader(ReconciliationStore(db))
    try:
        return await loader.validate_sources(
            org_id=ctx.org_id,
            supplier_id=payload.supplier_id,
            purchase_order_id=payload.purchase_order_id,
            references=[
                {'source_kind': ref.source_kind, 'source_id': ref.source_id}
                for ref in payload.sources
            ],
            expected_version=payload.expected_version,
        )
    except Exception as exc:  # noqa: BLE001 - mapped to coded HTTP errors
        raise _map_source_error(exc) from exc


@router.get('/sources/{source_kind}/{source_id}')
async def read_current_source(
    source_kind: str,
    source_id: str,
    response: Response,
    supplier_id: str = Query(...),
    purchase_order_id: str | None = Query(default=None),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    loader = SourceLoader(ReconciliationStore(db))
    try:
        from app.services.reconciliation.sources import _source_document
        from app.services.reconciliation.canonical import parse_uuid
        supplier_uuid = parse_uuid(supplier_id, 'supplier_id')
        po_uuid = parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None
        source_uuid = parse_uuid(source_id, 'source_id')
        source = await loader.load_source(
            source_kind, source_uuid, org_id=ctx.org_id,
            supplier_id=supplier_uuid, purchase_order_id=po_uuid,
        )
        digest = evidence_set_digest(
            org_id=ctx.org_id, supplier_id=supplier_uuid,
            purchase_order_id=po_uuid, sources=[source],
        )
        return {
            'contract_version': 'v1',
            'scope': {
                'org_id': str(ctx.org_id),
                'supplier_id': str(supplier_uuid),
                'purchase_order_id': str(po_uuid) if po_uuid else None,
            },
            'evidence_version': digest,
            'source_authority': 'authoritative_current_source',
            'read_only': True,
            'can_apply': False,
            'can_close': False,
            'validation_is_not_lock': True,
            'source': _source_document(source),
        }
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/overview')
async def reconciliation_overview(
    response: Response,
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    period_start: str | None = Query(default=None),
    period_end: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    supplier_id: str | None = Query(default=None),
    purchase_order_id: str | None = Query(default=None),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.overview(
            ctx.org_id,
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            as_of=as_of,
            supplier_id=parse_uuid(supplier_id, 'supplier_id') if supplier_id else None,
            purchase_order_id=parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None,
        )
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/cases')
async def list_reconciliation_cases(
    response: Response,
    workflow: Workflow | None = Query(default=None),
    status: str | None = Query(default=None),
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    supplier_id: str | None = Query(default=None),
    purchase_order_id: str | None = Query(default=None),
    search: str | None = Query(default=None, max_length=200),
    period_start: str | None = Query(default=None),
    period_end: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.list_cases(
            ctx.org_id,
            workflow=workflow,
            status=status,
            currency=currency,
            supplier_id=parse_uuid(supplier_id, 'supplier_id') if supplier_id else None,
            purchase_order_id=parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None,
            search=search,
            period_start=period_start,
            period_end=period_end,
            as_of=as_of,
            limit=limit,
            offset=offset,
        )
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/cases/{case_id}')
async def get_reconciliation_case(
    case_id: str,
    response: Response,
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.get_case(ctx.org_id, parse_uuid(case_id, 'case_id'))
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.post('/cases/{case_id}/validate')
async def validate_case_review_request(
    case_id: str,
    payload: CaseReviewValidationRequest,
    response: Response,
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.validate_case_review(
            ctx.org_id,
            parse_uuid(case_id, 'case_id'),
            expected_version=payload.expected_version,
            review_action=payload.review_action,
            note=payload.note,
        )
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/cases/{case_id}/evidence')
async def get_case_evidence(
    case_id: str,
    response: Response,
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.case_evidence(ctx.org_id, parse_uuid(case_id, 'case_id'))
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/cases/{case_id}/history')
async def get_case_history(
    case_id: str,
    response: Response,
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.case_history(ctx.org_id, parse_uuid(case_id, 'case_id'))
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/suppliers/{supplier_id}/summary')
async def supplier_reconciliation_summary(
    supplier_id: str,
    response: Response,
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    purchase_order_id: str | None = Query(default=None),
    period_start: str | None = Query(default=None),
    period_end: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.supplier_summary(
            ctx.org_id,
            parse_uuid(supplier_id, 'supplier_id'),
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            as_of=as_of,
            purchase_order_id=parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None,
        )
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/statements')
async def supplier_statements(
    response: Response,
    supplier_id: str | None = Query(default=None),
    purchase_order_id: str | None = Query(default=None),
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    period_start: str | None = Query(default=None),
    period_end: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.statements(
            ctx.org_id,
            supplier_id=parse_uuid(supplier_id, 'supplier_id') if supplier_id else None,
            purchase_order_id=parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None,
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            as_of=as_of,
            limit=limit,
            offset=offset,
        )
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/close-checklist')
async def close_checklist(
    response: Response,
    supplier_id: str | None = Query(default=None),
    purchase_order_id: str | None = Query(default=None),
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    period_start: str | None = Query(default=None),
    period_end: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        return await service.close_checklist(
            ctx.org_id,
            supplier_id=parse_uuid(supplier_id, 'supplier_id') if supplier_id else None,
            purchase_order_id=parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None,
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            as_of=as_of,
        )
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc


@router.get('/close-export')
async def export_close_pack(
    response: Response,
    format: str = Query(default='json', pattern='^(json|csv)$'),
    supplier_id: str | None = Query(default=None),
    purchase_order_id: str | None = Query(default=None),
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    period_start: str | None = Query(default=None),
    period_end: str | None = Query(default=None),
    as_of: str | None = Query(default=None),
    ctx: OrganizationContext = Depends(get_org_context),
    db=Depends(get_supabase),
):
    _no_store(response)
    service = ReconciliationService(db)
    try:
        from app.services.reconciliation.canonical import parse_uuid
        payload, media_type = await service.export_close_pack(
            ctx.org_id,
            fmt=format,
            supplier_id=parse_uuid(supplier_id, 'supplier_id') if supplier_id else None,
            purchase_order_id=parse_uuid(purchase_order_id, 'purchase_order_id') if purchase_order_id else None,
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            as_of=as_of,
        )
        headers = {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Disposition': (
                'attachment; filename="reconciliation-close-evidence.' + format + '"'
            ),
        }
        if format == 'json':
            return JSONResponse(payload, media_type=media_type, headers=headers)
        return Response(content=payload, media_type=media_type, headers=headers)
    except Exception as exc:  # noqa: BLE001
        raise _map_source_error(exc) from exc
