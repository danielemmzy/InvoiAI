from __future__ import annotations

import asyncio
import hashlib
import logging
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Request,
    Response,
    UploadFile,
    status,
)

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user, require_verified_user
from app.core.authorization import require_permission
from app.core.config import settings
from app.core.container import get_container
from app.core.db import execute, gather_queries
from app.core.error_handler import PlatformError
from app.core.enum.database import DocumentType, DocumentStatus, RecommendationType
from app.core.limiter import limiter
from app.core.ocm import get_org_context
from app.core.permissions import (
    DELETE_DOCUMENTS,
    EDIT_DOCUMENTS,
    UPLOAD_DOCUMENTS,
    VIEW_DOCUMENTS,
)
from app.core.plan import batch_upload_limit_for
from app.core.supabase import get_supabase
from app.mappers.document_mapper import DocumentMapper
from app.schemas.document import DocumentResponse, DocumentCaptureUpdate
from app.services.document.document_upload_service import (
    DuplicateDocumentError,
)
from app.services.document.document_capture_service import DocumentCaptureService, DocumentNotFoundError, DocumentCaptureConflictError
from app.services.document.document_action_service import DocumentActionService
from app.services.document.ingestion_identity import ingestion_identity
from app.services.storage.storage import document_path_belongs_to
from app.services.usage_service import DocumentAllowanceExhausted
from app.services import document_allowance_bridge

logger = logging.getLogger(__name__)


async def _reserve_document_allowance(
    ctx: OrganizationContext,
    user: AuthUser,
    storage_bytes: int,
    *,
    identity: str,
) -> str | None:
    """Reserve one document slot for this ingestion operation.

    Returns the attempt token that owns the reservation. The identity makes the
    reservation replay-safe; the attempt token makes the release fenced.
    """
    reserved = await document_allowance_bridge.reserve_document_allowance_for(
        org_id=ctx.org_id,
        identity=identity,
        user_id=user.id,
        storage_bytes=storage_bytes,
    )
    attempt_id = reserved.get("attempt_id") if isinstance(reserved, dict) else None
    if not attempt_id:
        logger.error(
            "Document allowance reservation has no attempt token: org_id=%s",
            ctx.org_id,
        )
        return None
    return str(attempt_id)


REPLAY_HEADER = "Idempotent-Replay"


def _replayed_document(exc):
    """The document an exact replay of a completed operation should answer with.

    ``None`` means the key was reused for a *different* request. The upload service decides
    this — it is the layer that holds the file hash and the requested options — so the router
    only has to pick a status code.
    """

    if not getattr(exc, "identical_replay", False):
        return None
    return getattr(exc, "existing_document", None)


async def _settle_document_allowance(
    ctx: OrganizationContext,
    *,
    identity: str,
    attempt_id: str | None,
    document_id,
) -> None:
    """Bind the reservation to the document it paid for.

    A failed settle leaves a durable 'reserved' row next to a document carrying
    the same ingestion identity, which reconciliation settles. It must not fail
    an upload whose document already exists.
    """
    if not attempt_id or document_id is None:
        return
    try:
        result = await document_allowance_bridge.settle_document_allowance_for(
            org_id=ctx.org_id,
            identity=identity,
            document_id=document_id,
            attempt_id=attempt_id,
        )
    except Exception:
        logger.exception("Document allowance settle failed: org_id=%s", ctx.org_id)
        return
    if isinstance(result, dict) and result.get("settled") is False:
        # The document exists but the reservation no longer accepts it (a
        # superseded attempt, or reconciliation refunded it). Billing is now
        # inconsistent, so it must be visible rather than silent.
        logger.error(
            "Document allowance settle refused: org_id=%s reason=%s",
            ctx.org_id,
            result.get("reason"),
        )


async def _release_document_allowance(
    ctx: OrganizationContext,
    *,
    identity: str,
    attempt_id: str | None,
) -> None:
    """Refund this attempt's reservation; a superseded attempt is refused."""
    if not attempt_id:
        return
    try:
        await document_allowance_bridge.release_document_allowance_for(
            org_id=ctx.org_id,
            identity=identity,
            attempt_id=attempt_id,
        )
    except Exception:  # a failed release must not mask the original upload error
        logger.exception("Document allowance release failed: org_id=%s", ctx.org_id)


async def _run_ocr_background(document_id, *, org_id):
    try:
        await document_allowance_bridge.execute_document_ocr(
            document_id=document_id, org_id=org_id, mode="intelligence"
        )
    except Exception:
        logger.exception("Background OCR failed: document_id=%s", document_id)


def _schedule_ocr(document_id, mode: str = "intelligence", *, org_id) -> None:
    """Dispatch OCR to the trusted worker from this request's caller context."""
    document_allowance_bridge.schedule_document_ocr(document_id, org_id=org_id, mode=mode)


router = APIRouter(
    prefix="/documents",
    tags=["Documents"],
    dependencies=[Depends(require_verified_user)],
)


@router.post(
    "",
    response_model=DocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
@limiter.limit("10/minute")
async def upload_document(
    response: Response,
    request: Request,
    file: UploadFile = File(...),
    industry: str = Form("general"),
    document_type: DocumentType = Form(DocumentType.UNKNOWN),
    currency: str = Form("USD"),
    financial_account_id: str | None = Form(None),
    allow_duplicate: bool = Form(False),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(
        require_permission(UPLOAD_DOCUMENTS)
    ),
) -> DocumentResponse:
    if ctx.remaining_documents <= 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Monthly document limit reached. "
                "Please upgrade your plan."
            ),
        )

    allowed = set(settings.allowed_file_types)

    if file.content_type not in allowed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Unsupported file type: "
                f"{file.content_type}"
            ),
        )

    max_bytes = (
        settings.max_file_size_mb * 1024 * 1024
    )
    content = await file.read(max_bytes + 1)

    if len(content) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=(
                f"File exceeds the "
                f"{settings.max_file_size_mb}MB limit."
            ),
        )

    identity = ingestion_identity("upload", idempotency_key, scope=str(user.id))

    try:
        attempt_id = await _reserve_document_allowance(
            ctx, user, len(content), identity=identity
        )
    except DocumentAllowanceExhausted as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Monthly document limit reached. "
                "Please upgrade your plan."
            ),
        ) from exc

    try:
        document = (
            await get_container()
            .document_upload_service
            .upload(
                org_id=ctx.org_id,
                user_id=user.id,
                filename=file.filename or "document",
                content_type=file.content_type,
                content=content,
                industry=industry,
                document_type=document_type,
                currency=currency,
                external_metadata=(
                    {
                        "financial_account_id":
                            financial_account_id
                    }
                    if financial_account_id
                    else {}
                ),
                allow_duplicate=allow_duplicate,
                ingestion_identity=identity,
                ingestion_attempt_id=attempt_id,
            )
        )

    except DuplicateDocumentError as exc:
        if exc.same_operation and exc.existing_document_id:
            # This operation already created the document; the allowance is
            # spent, not refundable.
            await _settle_document_allowance(
                ctx,
                identity=identity,
                attempt_id=attempt_id,
                document_id=exc.existing_document_id,
            )
            replay = _replayed_document(exc)
            if replay is not None:
                # An exact retry of an operation that already succeeded: answer with the
                # document it created, so an unknown outcome is recoverable by retrying.
                response.headers[REPLAY_HEADER] = "true"
                return DocumentMapper.to_response(replay)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "IDEMPOTENCY_KEY_REUSED",
                    "message": (
                        "This Idempotency-Key already created a different upload. "
                        "Use a new key for a new file or new options."
                    ),
                    "existing_document_id": str(exc.existing_document_id),
                    "existing_file_name": exc.existing_file_name,
                },
            ) from exc
        await _release_document_allowance(
            ctx, identity=identity, attempt_id=attempt_id
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "DUPLICATE_DOCUMENT",
                "message": str(exc),
                "existing_document_id": (
                    str(exc.existing_document_id)
                    if exc.existing_document_id
                    else None
                ),
                "existing_file_name": exc.existing_file_name,
            },
        ) from exc

    except ValueError as exc:
        await _release_document_allowance(
            ctx, identity=identity, attempt_id=attempt_id
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    except Exception:
        await _release_document_allowance(
            ctx, identity=identity, attempt_id=attempt_id
        )
        raise

    await _settle_document_allowance(
        ctx, identity=identity, attempt_id=attempt_id, document_id=document.id
    )

    if document.status != DocumentStatus.QUARANTINED:
        _schedule_ocr(document.id, mode="intake", org_id=ctx.org_id)

    return DocumentMapper.to_response(
        document
    )


@router.post(
    "/batch",
    status_code=status.HTTP_202_ACCEPTED,
)
@limiter.limit("5/minute")
async def upload_documents_batch(
    response: Response,
    request: Request,
    files: list[UploadFile] = File(...),
    industry: str = Form("general"),
    document_type: DocumentType = Form(DocumentType.UNKNOWN),
    currency: str = Form("USD"),
    allow_duplicate: bool = Form(False),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(
        require_permission(UPLOAD_DOCUMENTS)
    ),
):
    batch_limit = batch_upload_limit_for(
        ctx.plan
    )

    if len(files) > batch_limit:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Your {ctx.plan.value} plan allows "
                f"up to {batch_limit} files per upload. "
                f"You selected {len(files)}."
            ),
        )

    if ctx.remaining_documents < len(files):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"This batch needs {len(files)} documents "
                f"but only {ctx.remaining_documents} "
                f"remain on your monthly limit."
            ),
        )

    allowed = set(
        settings.allowed_file_types
    )

    max_bytes = (
        settings.max_file_size_mb * 1024 * 1024
    )

    results: list[dict] = []
    # Identity is derived from the file, not its position:
    #
    #   scope = <user>:<content digest>:<occurrence of that digest in this batch>
    #
    # The batch index was stable only for a *whole-batch* retry. A client that re-sent just
    # the failed files — or the same files in a different order — mapped a different file
    # onto an existing identity, which could adopt someone else's document or refuse a
    # legitimate retry (Phase I). The digest makes the identity follow the file; the
    # occurrence counter keeps two intentionally identical files in one batch distinct.
    occurrences: dict[str, int] = {}

    for index, file in enumerate(files):
        identity = None
        attempt_id: str | None = None
        try:
            if file.content_type not in allowed:
                results.append(
                    {
                        "filename": file.filename,
                        "status": "error",
                        "code": "UNSUPPORTED_FILE_TYPE",
                        "error": (
                            f"Unsupported file type: "
                            f"{file.content_type}"
                        ),
                    }
                )
                continue

            content = await file.read(max_bytes + 1)

            digest = hashlib.sha256(content).hexdigest()
            occurrence = occurrences.get(digest, 0)
            occurrences[digest] = occurrence + 1
            identity = ingestion_identity(
                "batch",
                idempotency_key,
                scope=f"{user.id}:{digest[:32]}:{occurrence}",
            )

            if len(content) > max_bytes:
                results.append(
                    {
                        "filename": file.filename,
                        "status": "error",
                        "code": "FILE_TOO_LARGE",
                        "error": (
                            f"Exceeds the "
                            f"{settings.max_file_size_mb}MB "
                            f"limit."
                        ),
                    }
                )
                continue

            try:
                attempt_id = await _reserve_document_allowance(
                    ctx, user, len(content), identity=identity
                )
            except DocumentAllowanceExhausted:
                results.append(
                    {
                        "filename": file.filename,
                        "status": "error",
                        "code": "DOCUMENT_ALLOWANCE_EXHAUSTED",
                        "error": (
                            "Monthly document limit reached."
                        ),
                    }
                )
                continue

            try:
                document = (
                    await get_container()
                    .document_upload_service
                    .upload(
                        org_id=ctx.org_id,
                        user_id=user.id,
                        filename=file.filename or "document",
                        content_type=file.content_type,
                        content=content,
                        industry=industry,
                        document_type=document_type,
                        currency=currency,
                        allow_duplicate=allow_duplicate,
                        ingestion_identity=identity,
                        ingestion_attempt_id=attempt_id,
                    )
                )
            except DuplicateDocumentError as exc:
                if exc.same_operation and exc.existing_document_id:
                    await _settle_document_allowance(
                        ctx,
                        identity=identity,
                        attempt_id=attempt_id,
                        document_id=exc.existing_document_id,
                    )
                    replay = _replayed_document(exc)
                    if replay is not None:
                        # A file that already landed in an earlier attempt of this same
                        # operation. It is accepted, not failed: a subset retry must be able
                        # to re-send the whole selection and get the same document ids back
                        # without a second charge.
                        results.append(
                            {
                                "filename": file.filename,
                                "status": "accepted",
                                "replayed": True,
                                "document": DocumentMapper.to_response(
                                    replay
                                ).model_dump(mode="json"),
                                "document_id": str(replay.id),
                            }
                        )
                        continue
                    results.append(
                        {
                            "filename": file.filename,
                            "status": "error",
                            "code": "IDEMPOTENCY_KEY_REUSED",
                            "error": (
                                "This Idempotency-Key already created a different "
                                "upload. Use a new key for a new file or new options."
                            ),
                            "existing_document_id": str(exc.existing_document_id),
                            "existing_file_name": exc.existing_file_name,
                        }
                    )
                    continue
                await _release_document_allowance(
                    ctx, identity=identity, attempt_id=attempt_id
                )
                raise
            except Exception:
                await _release_document_allowance(
                    ctx, identity=identity, attempt_id=attempt_id
                )
                raise

            await _settle_document_allowance(
                ctx,
                identity=identity,
                attempt_id=attempt_id,
                document_id=document.id,
            )

            if document.status != DocumentStatus.QUARANTINED:
                _schedule_ocr(document.id, mode="intake", org_id=ctx.org_id)

            response_document = (
                DocumentMapper
                .to_response(document)
                .model_dump(mode="json")
            )

            results.append(
                {
                    "filename": file.filename,
                    "status": "accepted",
                    "document": response_document,
                    "document_id": str(document.id),
                }
            )

        except DuplicateDocumentError as exc:
            results.append(
                {
                    "filename": file.filename,
                    "status": "error",
                    "code": "DUPLICATE_DOCUMENT",
                    "error": str(exc),
                    "existing_document_id": (
                        str(exc.existing_document_id)
                        if exc.existing_document_id
                        else None
                    ),
                    "existing_file_name": exc.existing_file_name,
                }
            )

        except ValueError as exc:
            results.append(
                {
                    "filename": file.filename,
                    "status": "error",
                    "code": "VALIDATION_ERROR",
                    "error": str(exc),
                }
            )

        except Exception:
            logger.exception(
                "Batch upload failed for file %s",
                file.filename,
            )

            results.append(
                {
                    "filename": file.filename,
                    "status": "error",
                    "code": "UPLOAD_FAILED",
                    "error": (
                        "Upload failed. "
                        "Please try this file again."
                    ),
                }
            )

    accepted = sum(
        1
        for item in results
        if item["status"] == "accepted"
    )

    return {
        "total": len(files),
        "accepted": accepted,
        "failed": len(files) - accepted,
        "results": results,
    }


@router.get("")
@limiter.limit("60/minute")
async def list_documents(
    response: Response,
    request: Request,
    limit: int = 50,
    offset: int = 0,
    industry: str | None = None,
    query: str | None = None,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(
        require_permission(VIEW_DOCUMENTS)
    ),
) -> list[DocumentResponse]:
    limit = min(
        max(limit, 1),
        100,
    )
    if query and any(character in query for character in ",()"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Search cannot contain commas or parentheses.",
        )

    # One round trip returns the page rows *and* the exact total. A separate
    # ``head=True`` count repeated the same filter scan for no extra benefit.
    rows, total = await (
        get_container()
        .document_repository
        .list_document_rows(
            ctx.org_id,
            limit=limit,
            offset=offset,
            industry=industry,
            query=query,
        )
    )
    response.headers["X-Total-Count"] = str(total)

    documents = DocumentMapper.to_domain_list(rows)
    responses = [DocumentMapper.to_response(item) for item in documents]
    if not responses:
        return responses

    ids = [str(item.id) for item in responses]
    database = get_supabase()

    # Line items and GL codings are independent of each other, so they are
    # fetched concurrently rather than one after the other.
    line_result, coding_result = await gather_queries(
        database.table("document_line_items")
        .select("document_id,quantity")
        .eq("org_id", str(ctx.org_id))
        .in_("document_id", ids),
        database.table("invoice_codings")
        .select("document_id,gl_account_id,line_item_id")
        .eq("org_id", str(ctx.org_id))
        .in_("document_id", ids),
    )
    line_rows = line_result.data or []
    coding_rows = coding_result.data or []

    line_by_doc = {}
    for row in line_rows:
        line_by_doc.setdefault(str(row["document_id"]), []).append(row)
    coding_by_doc = {}
    for row in coding_rows:
        key = str(row["document_id"])
        if key not in coding_by_doc or row.get("line_item_id") is None:
            coding_by_doc[key] = row

    # Capture and classification columns were already returned by the page
    # query (``select("*")``), so they are read from those rows instead of
    # re-querying the same documents.
    capture_by_doc = {str(row.get("id")): row for row in rows}

    # Collect the referenced GL accounts first, then resolve them in one batch
    # instead of one query per document (the previous N+1).
    resolved: list[tuple[DocumentResponse, str | None, str | None, str | None]] = []
    missing_account_ids: set[str] = set()
    for item in responses:
        capture = capture_by_doc.get(str(item.id)) or {}
        overrides = capture.get("capture_overrides") or {}
        account = overrides.get("account") if isinstance(overrides, dict) else {}
        if not isinstance(account, dict):
            account = {}
        coding = coding_by_doc.get(str(item.id)) or {}
        account_id = account.get("id") or coding.get("gl_account_id")
        account_code = account.get("code")
        account_name = account.get("name")
        account_key = str(account_id) if account_id else None
        if account_key and (not account_code or not account_name):
            missing_account_ids.add(account_key)
        resolved.append((item, account_key, account_code, account_name))

    accounts_by_id: dict[str, dict] = {}
    if missing_account_ids:
        account_result = await execute(
            database.table("chart_of_accounts")
            .select("id,account_code,account_name")
            .eq("org_id", str(ctx.org_id))
            .in_("id", sorted(missing_account_ids))
        )
        accounts_by_id = {
            str(row["id"]): row for row in (account_result.data or [])
        }

    enriched = []
    for item, account_id, account_code, account_name in resolved:
        key = str(item.id)
        lines = line_by_doc.get(key, [])
        capture = capture_by_doc.get(key) or {}
        total_qty = sum((float(row.get("quantity") or 0) for row in lines), 0.0)
        payload = item.model_dump(mode="json")
        if account_id and (not account_code or not account_name):
            account_row = accounts_by_id.get(account_id) or {}
            account_code = account_code or account_row.get("account_code")
            account_name = account_name or account_row.get("account_name")
        payload.update({
            "total_quantity": total_qty,
            "line_item_count": len(lines),
            "account_id": account_id,
            "account_code": account_code,
            "account_name": account_name,
        })
        for field in ("classification_confidence","classification_reason","classified_at","human_review_status","intelligence_status","capture_status","capture_progress","capture_error"):
            payload[field] = capture.get(field)
        payload["capture_overrides"] = capture.get("capture_overrides") or {}
        enriched.append(DocumentResponse.model_validate(payload))
    return enriched


@router.get("/summary")
@limiter.limit("120/minute")
async def get_document_summary(
    response: Response,
    request: Request,
    industry: str | None = None,
    query: str | None = None,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(
        require_permission(VIEW_DOCUMENTS)
    ),
) -> dict[str, int]:
    """Workspace-wide counters shared by the Overview and Documents pages.

    The browser never receives more than one page of documents, so it cannot
    count them accurately. This endpoint aggregates in one round trip and
    accepts the same filters as the document list.
    """
    if query and any(character in query for character in ",()"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Search cannot contain commas or parentheses.",
        )

    return await (
        get_container()
        .document_repository
        .document_summary(
            ctx.org_id,
            industry=industry,
            query=query,
        )
    )


@router.get("/{document_id}/workflow")
@limiter.limit("60/minute")
async def get_document_workflow(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
):
    try:
        did = UUID(str(document_id))
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail="Invalid document id",
        ) from exc

    response = await execute(
        get_supabase()
        .table("documents")
        .select(
            "id,"
            "document_type,"
            "classification_confidence,"
            "classification_reason,"
            "workflow_route,"
            "classified_at,"
            "status,"
            "pipeline_stage,"
            "ap_status,"
            "match_status,"
            "gl_coding_status,"
            "error_message"
        )
        .eq("id", str(did))
        .eq("org_id", str(ctx.org_id))
        .limit(1)
    )

    rows = response.data or []
    if not rows:
        raise DocumentNotFoundError()

    return rows[0]


@router.get("/{document_id}/intelligence")
@limiter.limit("120/minute")
async def get_document_intelligence(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(VIEW_DOCUMENTS)),
):
    """Return the complete UI-ready document intelligence payload."""
    response.headers["Cache-Control"] = "no-store"
    try:
        did = UUID(str(document_id))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid document id") from exc

    database = get_supabase()

    # This endpoint is polled while OCR runs. Keep the hot path to one
    # document query; load OCR/analysis/vendor data only after processing is terminal.
    def _read_processing_row() -> list[dict]:
        return (
            database.table("documents")
            .select(
                "id,org_id,document_type,industry,file_name,status,pipeline_stage,workflow_route,"
                "processing_step,processing_message,processing_progress,error_message,validation_warnings,"
                "human_review_status,intelligence_status,capture_status,capture_progress,capture_error,capture_overrides,created_at,updated_at,"
                "vendor_name,document_number,document_date,due_date,currency,payment_terms,payment_method,"
                "subtotal,tax_amount,total_amount,amount_paid,amount_due"
            )
            .eq("id", str(did)).eq("org_id", str(ctx.org_id)).limit(1).execute().data or []
        )

    # Supabase's Python client is synchronous. Never let a polling request
    # block FastAPI's event loop while the database call is in flight; that
    # can delay the OCR background task that was just scheduled after upload.
    rows = await asyncio.to_thread(_read_processing_row)
    if not rows:
        raise HTTPException(status_code=404, detail="Document not found")
    doc = rows[0]
    step = str(doc.get("processing_step") or "").lower()
    status_value = str(doc.get("status") or "").lower()
    intelligence_status = str(doc.get("intelligence_status") or "not_requested").lower()
    terminal = intelligence_status in {"not_requested", "complete", "failed"} or step == "ap_ready"

    if not terminal:
        return {
            "document": doc, "ocr": None, "analysis": None, "embedding": None,
            "line_items": [], "vendor": None, "vendor_embedding_ready": False,
            "structured_data": {
                "industry": doc.get("industry") or "general",
                "document_type": doc.get("document_type"),
                "sections": {"document": {
                    "file_name": doc.get("file_name"), "document_type": doc.get("document_type"),
                    "vendor_name": doc.get("vendor_name"), "document_number": doc.get("document_number"),
                    "document_date": doc.get("document_date"), "due_date": doc.get("due_date"),
                    "currency": doc.get("currency"), "payment_terms": doc.get("payment_terms"),
                    "payment_method": doc.get("payment_method"),
                }},
                "ocr_captured_fields": {}, "line_items": [],
                "raw_totals": {k: doc.get(k) for k in ("subtotal","tax_amount","discount_amount","total_amount","amount_paid","amount_due")},
                "extraction_confidence": "low",
            },
            "ready": False,
            "actions": [],
        }

    # Terminal requests are infrequent. Refresh the complete document and its
    # satellite rows together: they are independent reads, so running them one
    # after another would cost a full round trip of latency each.
    (
        full_response,
        ocr_response,
        analysis_response,
        line_items_response,
        embedding_response,
    ) = await asyncio.gather(
        execute(
            database.table("documents")
            .select(
                "id,org_id,document_type,industry,file_name,file_url,file_type,status,pipeline_stage,"
                "workflow_route,processing_step,processing_message,processing_progress,"
                "error_message,validation_warnings,human_review_status,intelligence_status,capture_status,capture_progress,capture_error,capture_overrides,vendor_id,vendor_name,document_number,"
                "document_date,due_date,subtotal,tax_amount,tax_rate,discount_amount,"
                "total_amount,amount_paid,amount_due,currency,payment_terms,payment_method,purchase_order_id,"
                "ap_status,ap_enabled,sheets_url,created_at,updated_at"
            )
            .eq("id", str(did)).eq("org_id", str(ctx.org_id)).limit(1)
        ),
        execute(
            database.table("ocr_results").select(
                "id,raw_text,page_count,pages,tables_detected,key_value_pairs,language_detected,"
                "is_handwritten,is_scanned,has_tables,has_signatures,image_quality,engine,engine_version,"
                "confidence_score,processing_ms,tokens_used,created_at"
            ).eq("document_id", str(did)).eq("org_id", str(ctx.org_id))
            .order("created_at", desc=True).limit(1)
        ),
        execute(
            database.table("document_analyses").select("*")
            .eq("document_id", str(did)).eq("org_id", str(ctx.org_id))
            .order("created_at", desc=True).limit(1)
        ),
        execute(
            database.table("document_line_items").select("*")
            .eq("document_id", str(did)).eq("org_id", str(ctx.org_id))
            .order("position")
        ),
        execute(
            database.table("document_embeddings").select("id,model_used,created_at")
            .eq("document_id", str(did)).limit(1)
        ),
    )

    full_rows = full_response.data or []
    if full_rows:
        doc = full_rows[0]

    ocr_rows = ocr_response.data or []
    ocr = ocr_rows[0] if ocr_rows else None
    if ocr:
        raw_text = str(ocr.get("raw_text") or "").strip()
        if not raw_text:
            pages = ocr.get("pages") or []
            if isinstance(pages, list):
                page_texts = [
                    str(page.get("text") or "").strip()
                    for page in pages
                    if isinstance(page, dict) and page.get("text")
                ]
                if page_texts:
                    ocr["raw_text"] = "\n\n".join(page_texts)
    analysis_rows = analysis_response.data or []
    analysis = analysis_rows[0] if analysis_rows else None
    line_items = line_items_response.data or []
    embedding_rows = embedding_response.data or []
    vendor = None
    vendor_embedding_ready = False
    if doc.get("vendor_id"):
        vendor_response, vendor_embedding_response = await asyncio.gather(
            execute(
                database.table("vendors").select(
                    "id,name,risk_score,risk_level,is_verified,is_blocked,total_spend,average_spend,"
                    "invoice_count,fraud_flags,anomaly_count,ai_summary,ai_risk_explanation"
                ).eq("id", str(doc["vendor_id"])).eq("org_id", str(ctx.org_id))
                .limit(1)
            ),
            execute(
                database.table("vendor_embeddings").select("id")
                .eq("vendor_id", str(doc["vendor_id"])).limit(1)
            ),
        )
        vendor_rows = vendor_response.data or []
        vendor = vendor_rows[0] if vendor_rows else None
        vendor_embedding_ready = bool(vendor_embedding_response.data or [])
    confidence = float((ocr or {}).get("confidence_score") or 0)
    kv = (ocr or {}).get("key_value_pairs") or {}
    structured_data = {
        "industry": doc.get("industry") or "general", "document_type": doc.get("document_type"),
        "sections": {"document": {
            "file_name": doc.get("file_name"), "document_type": doc.get("document_type"),
            "vendor_name": doc.get("vendor_name"), "document_number": doc.get("document_number"),
            "document_date": doc.get("document_date"), "due_date": doc.get("due_date"),
            "currency": doc.get("currency"), "payment_terms": doc.get("payment_terms"),
            "payment_method": doc.get("payment_method"),
        }, "ocr_captured_fields": kv, "line_items": line_items},
        "raw_totals": {k: doc.get(k) for k in ("subtotal","tax_amount","discount_amount","total_amount","amount_paid","amount_due")},
        "extraction_confidence": "high" if confidence >= .85 else "medium" if confidence >= .60 else "low",
    }
    ready = step == "complete" and status_value != "failed" and bool(analysis)
    if doc.get("error_message") and not analysis:
        ready = False
    source_document = None
    source_path = str(doc.get("file_url") or "")
    if source_path and (
        doc.get("status") == DocumentStatus.QUARANTINED
        or not document_path_belongs_to(source_path, ctx.org_id)
    ):
        doc = {**doc, "file_url": None}
        source_path = ""
    if source_path:
        # Same-origin authorized source path: the browser preview reads the bytes
        # through the BFF session (a cross-origin signed URL is rejected when the
        # client sends credentials). GET /documents/{id}/file applies the same
        # organization, quarantine and archive checks as the preview renewal.
        source_document = {
            "url": f"/documents/{did}/file",
            "file_name": doc.get("file_name"),
            "file_type": doc.get("file_type"),
            "expires_in": get_container().storage_service.MAX_SIGNED_URL_SECONDS,
        }

    capture_ready = str(doc.get("capture_status") or "pending") == "complete"
    actions = ["download", "export"] if ready else []
    if capture_ready and not analysis:
        actions.append("run_ai_analysis")
        if doc.get("document_type") == "invoice":
            actions.append("run_ap")
    if ready and doc.get("document_type") == "invoice" and "run_ap" not in actions:
        actions.append("run_ap")
    if doc.get("workflow_route"):
        actions.append("workflow_review")
    return {
        "document": doc,
        "ocr": ocr,
        "analysis": analysis,
        "embedding": embedding_rows[0] if embedding_rows else None,
        "line_items": line_items,
        "structured_data": structured_data,
        "vendor": vendor,
        "vendor_embedding_ready": vendor_embedding_ready,
        "source_document": source_document,
        "ready": ready,
        "actions": actions,
    }


@router.get("/{document_id}/capture-options")
@limiter.limit("120/minute")
async def document_capture_options(
    response: Response,
    request: Request,
    document_id: UUID,
    field: str,
    q: str = "",
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(VIEW_DOCUMENTS)),
):
    try:
        options = await DocumentCaptureService().options(org_id=ctx.org_id, document_id=document_id, field=field, query=q)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"field": field, "options": options}


@router.patch("/{document_id}/capture")
@limiter.limit("60/minute")
async def update_document_capture(
    response: Response,
    request: Request,
    document_id: UUID,
    payload: DocumentCaptureUpdate,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(EDIT_DOCUMENTS)),
):
    try:
        return await DocumentCaptureService().update_capture(
            org_id=ctx.org_id,
            user_id=user.id,
            document_id=document_id,
            payload=payload.model_dump(exclude_none=True, mode="python"),
        )
    except DocumentNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except DocumentCaptureConflictError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.post("/{document_id}/analyze", status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("10/minute")
async def analyze_document(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(UPLOAD_DOCUMENTS)),
):
    """Fail closed until database/worker dispatch has a verified durable contract."""
    try:
        did = UUID(str(document_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(400, "Invalid document id") from exc
    return await DocumentActionService().perform(
        org_id=ctx.org_id, document_id=did, actor_id=user.id, action="analyze",
    )


@router.post("/{document_id}/review")
@limiter.limit("30/minute")
async def review_document(
    document_id,
    request: Request,
    response: Response,
    decision: RecommendationType,
    reason: str | None = None,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(EDIT_DOCUMENTS)),
):
    try:
        did = UUID(str(document_id))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid document id") from exc

    # This endpoint acknowledges intake only, never AI/financial approval.
    if decision not in {RecommendationType.APPROVE, RecommendationType.REJECT}:
        raise HTTPException(409, "Review/escalation routing requires a separate financial workflow contract.")
    declined = decision == RecommendationType.REJECT
    await DocumentActionService().perform(
        org_id=ctx.org_id, document_id=did, actor_id=user.id,
        action="decline" if declined else "accept", reason=reason,
    )
    return {
        "ok": True, "document_id": str(did), "decision": decision.value,
        "deleted": False, "archived": declined, "financial_approval": False,
    }



@router.post(
    "/{document_id}/retry-processing",
    status_code=status.HTTP_202_ACCEPTED,
)
@limiter.limit("10/minute")
async def retry_failed_document_processing(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(UPLOAD_DOCUMENTS)),
):
    """Fail closed until database/worker dispatch has a verified durable contract."""
    try:
        did = UUID(str(document_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(400, "Invalid document id") from exc
    return await DocumentActionService().perform(
        org_id=ctx.org_id, document_id=did, actor_id=user.id, action="retry",
    )


@router.post("/{document_id}/ocr", status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("10/minute")
async def rerun_document_ocr(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(UPLOAD_DOCUMENTS)),
):
    """Fail closed until database/worker dispatch has a verified durable contract."""
    try:
        did = UUID(str(document_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(400, "Invalid document id") from exc
    return await DocumentActionService().perform(
        org_id=ctx.org_id, document_id=did, actor_id=user.id, action="analyze",
    )


@router.get("/{document_id}/file")
@limiter.limit("30/minute")
async def download_document_source(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(VIEW_DOCUMENTS)),
):
    """Stream the authorized source file bytes same-origin for the preview reader.

    The browser preview fetches the source with the BFF session cookie, and a
    cross-origin signed storage URL is rejected by the browser when credentials
    are attached. This route applies the same organization, quarantine and
    archive checks as the preview renewal and returns the stored bytes.
    """
    try:
        did = UUID(str(document_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(400, "Invalid document id") from exc

    rows = (
        await execute(
            get_supabase()
            .table("documents")
            .select("id,file_url,file_name,file_type,status,is_archived")
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(did))
            .limit(1)
        )
    ).data or []
    if not rows:
        raise HTTPException(
            404,
            detail={"code": "DOCUMENT_NOT_FOUND", "message": "Document not found."},
        )
    doc = rows[0]
    if doc.get("status") == DocumentStatus.QUARANTINED.value:
        raise HTTPException(
            409,
            detail={
                "code": "DOCUMENT_QUARANTINED",
                "message": "This document was quarantined by the security scan and cannot be previewed.",
            },
        )
    if doc.get("is_archived"):
        raise HTTPException(
            409,
            detail={
                "code": "DOCUMENT_ARCHIVED",
                "message": "This document was archived; restore it before previewing.",
            },
        )
    path = str(doc.get("file_url") or "")
    if not path or not document_path_belongs_to(path, ctx.org_id):
        raise HTTPException(
            409,
            detail={
                "code": "PREVIEW_UNAVAILABLE",
                "message": "No stored file is available for this document.",
            },
        )
    storage = get_container().storage_service
    try:
        if not await storage.exists(path):
            raise HTTPException(
                503,
                detail={
                    "code": "PREVIEW_OBJECT_MISSING",
                    "message": "The stored file for this document is no longer available.",
                },
            )
        content = await storage.download_document(path)
    except HTTPException:
        raise
    except PlatformError as exc:
        raise HTTPException(
            exc.status_code,
            detail={
                "code": "PREVIEW_OBJECT_MISSING" if not exc.retryable else "STORAGE_UNAVAILABLE",
                "message": exc.message,
            },
        ) from exc
    media_type = {
        "pdf": "application/pdf",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "webp": "image/webp",
    }.get(str(doc.get("file_type") or "").lower(), "application/octet-stream")
    filename = str(doc.get("file_name") or "document").replace('"', "")
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'inline; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/{document_id}/preview")
@limiter.limit("30/minute")
async def renew_document_preview(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(require_permission(VIEW_DOCUMENTS)),
):
    """Issue a fresh short-lived URL for a document the caller may view.

    A document may exist without a currently available preview (`file_url` is nullable), and a URL
    issued at upload time expires. Renewing one must not touch the pipeline: this reads the stored
    path, checks the states that must never be signed, and asks the storage service for a new
    bounded-lifetime URL.

    Every refusal is explicit, because the frontend has to distinguish "try again later" from
    "this file is never coming back":

    * 404 `DOCUMENT_NOT_FOUND` — not in this organization (a cross-tenant id is indistinguishable
      from a missing one);
    * 409 `DOCUMENT_QUARANTINED` — the scan refused it; the object is never signed;
    * 409 `DOCUMENT_ARCHIVED` — deleted/archived by a user;
    * 409 `PREVIEW_UNAVAILABLE` — no stored path, so there is nothing to sign;
    * 503 `STORAGE_UNAVAILABLE` — the object store could not be reached (retryable);
    * 503 `PREVIEW_OBJECT_MISSING` — the row has a path but the object is gone.
    """
    try:
        did = UUID(str(document_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(400, "Invalid document id") from exc

    rows = (
        await execute(
            get_supabase()
            .table("documents")
            .select("id,file_url,file_name,file_type,status,is_archived")
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(did))
            .limit(1)
        )
    ).data or []
    if not rows:
        raise HTTPException(
            404,
            detail={"code": "DOCUMENT_NOT_FOUND", "message": "Document not found."},
        )
    doc = rows[0]

    if doc.get("status") == DocumentStatus.QUARANTINED.value:
        raise HTTPException(
            409,
            detail={
                "code": "DOCUMENT_QUARANTINED",
                "message": "This document was quarantined by the security scan and cannot be previewed.",
            },
        )
    if doc.get("is_archived"):
        raise HTTPException(
            409,
            detail={
                "code": "DOCUMENT_ARCHIVED",
                "message": "This document was archived; restore it before previewing.",
            },
        )

    path = str(doc.get("file_url") or "")
    if not path or not document_path_belongs_to(path, ctx.org_id):
        raise HTTPException(
            409,
            detail={
                "code": "PREVIEW_UNAVAILABLE",
                "message": "No stored file is available for this document.",
            },
        )

    storage = get_container().storage_service
    try:
        # A row can outlive its object (a deleted upload, a failed copy). Saying so is more useful
        # than signing a URL that will 404 at the browser.
        if not await storage.exists(path):
            raise HTTPException(
                503,
                detail={
                    "code": "PREVIEW_OBJECT_MISSING",
                    "message": "The stored file for this document is no longer available.",
                },
            )
        signed_url = await storage.create_signed_url(path=path)
    except HTTPException:
        raise
    except PlatformError as exc:
        raise HTTPException(
            exc.status_code,
            detail={
                "code": "PREVIEW_OBJECT_MISSING" if not exc.retryable else "STORAGE_UNAVAILABLE",
                "message": exc.message,
            },
        ) from exc
    except ValueError as exc:
        # The storage service refuses a path outside the document namespace.
        raise HTTPException(
            409,
            detail={"code": "PREVIEW_UNAVAILABLE", "message": str(exc)},
        ) from exc

    return {
        "url": signed_url,
        "file_name": doc.get("file_name"),
        "file_type": doc.get("file_type"),
        "expires_in": storage.MAX_SIGNED_URL_SECONDS,
    }


@router.get(
    "/{document_id}",
    response_model=DocumentResponse,
)
@limiter.limit("60/minute")
async def get_document(
    response: Response,
    request: Request,
    document_id,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(
        require_permission(VIEW_DOCUMENTS)
    ),
) -> DocumentResponse:
    try:
        document_uuid = UUID(
            str(document_id)
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail="Invalid document id",
        ) from exc

    document = (
        await get_container()
        .document_service
        .get_document(document_uuid)
    )

    if document.org_id != ctx.org_id:
        # Foreign-tenant and nonexistent resources must share one message.
        raise DocumentNotFoundError()

    return DocumentMapper.to_response(
        document
    )


@router.delete(
    "/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
@limiter.limit("30/minute")
async def delete_document(
    response: Response,
    request: Request,
    document_id,
    reason: str | None = None,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _permission: None = Depends(
        require_permission(DELETE_DOCUMENTS)
    ),
) -> None:
    try:
        document_uuid = UUID(
            str(document_id)
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail="Invalid document id",
        ) from exc

    await DocumentActionService().perform(
        org_id=ctx.org_id, document_id=document_uuid, actor_id=user.id,
        action="archive", reason=reason,
    )
