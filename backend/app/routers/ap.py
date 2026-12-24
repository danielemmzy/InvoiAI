from __future__ import annotations
import logging
import asyncio
from typing import Literal
from uuid import UUID
from decimal import Decimal
from datetime import datetime
from app.core.container import get_container
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Query, File, UploadFile
from pydantic import BaseModel, Field
from app.context import OrganizationContext
from app.core.ocm import get_org_context
from app.core.permissions import APPROVE_DOCUMENTS, VIEW_FINANCE, MANAGE_FINANCE
from app.core.mfa import require_fresh_financial_mfa
from app.core.config import settings
from app.core.enum.database import DocumentStatus, DocumentType, OrgRole
from app.core.auth import require_verified_user
from app.core.authorization import require_permission
from app.core.error_handler import AppError
from app.core.limiter import limiter
from app.core.redis import get_redis
from app.core.supabase import get_supabase
from app.core.cursor import cursor_scope, decode_cursor, encode_cursor
from app.services.ap.exception_service import ExceptionService
from app.services.ap.human_workflow_service import APHumanWorkflowService
from app.services.document.document_upload_service import DuplicateDocumentError
from app.services.document.ingestion_identity import ingestion_identity
from app.services.usage_service import DocumentAllowanceExhausted

from app.services.ap.chart_of_accounts_service import ChartOfAccountsService
from app.services.ap.chart_of_accounts_seed import seed_starter_chart_of_accounts

from app.services.ap.mutation_service import APMutationService
from app.services.ap.email_address_service import manage_email_address
from app.services.audit_service import AuditService
from app.services.ap.provider.accounting_provider import (
    NoActiveAccountingProviderError,
    get_accounting_provider,
)
from app.schemas.ap_exception import APExceptionQueueResponse

from app.core.enum.ap import InvoiceAPStatus
from app.core.enum.ap import APExceptionType


from app.core.db import execute
from datetime import date
from app.services.fx.fx_service import FXRateUnavailable
from app.schemas.ap_dashboard import (
    APDashboardFilters,
    APSummaryResponse,
    APInvoiceListResponse,
    APTopVendorResponse,
    APAgingResponse,
)


router = APIRouter(
    prefix="/ap",
    tags=["AP Automation"],
    dependencies=[Depends(require_verified_user)],
)


async def _audit_finance_change(
    ctx: OrganizationContext,
    *,
    action: str,
    resource_type: str,
    resource_id: UUID,
    old_values: dict | None = None,
    new_values: dict | None = None,
) -> None:
    """Audit financial configuration changes without failing the mutation."""
    try:
        await AuditService().log(
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            old_values=old_values,
            new_values=new_values,
        )
    except Exception:
        logging.getLogger(__name__).exception(
            "Failed to audit %s for %s", action, resource_id
        )





class APRunRequest(BaseModel):
    purchase_order_id: UUID | None = None
    goods_receipt_id: UUID | None = None
    match_mode: str = Field(default="auto", pattern="^(auto|non_po|two_way|three_way)$")
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=128)


class ReferenceConvertRequest(BaseModel):
    purchase_order_id: UUID | None = None


ACCOUNT_TYPES = ("asset", "liability", "equity", "revenue", "expense")
AccountType = Literal["asset", "liability", "equity", "revenue", "expense"]


class ChartOfAccountCreate(BaseModel):
    account_code: str = Field(min_length=1, max_length=32)
    account_name: str = Field(min_length=1, max_length=200)
    account_type: AccountType = "expense"
    account_subtype: str | None = None
    external_id: str | None = None
    is_active: bool = True
    is_postable: bool = True


class ChartOfAccountUpdate(BaseModel):
    account_code: str | None = Field(default=None, min_length=1, max_length=32)
    account_name: str | None = Field(default=None, min_length=1, max_length=200)
    account_type: AccountType | None = None
    account_subtype: str | None = None
    is_active: bool | None = None
    is_postable: bool | None = None


from app.services import document_allowance_bridge

logger = logging.getLogger(__name__)


def db():
    return get_supabase()


async def _reserve_reference_allowance(
    ctx: OrganizationContext, storage_bytes: int, *, identity: str
) -> str | None:
    """Reserve one document slot for this upload operation."""
    reserved = await document_allowance_bridge.reserve_document_allowance_for(
        org_id=ctx.org_id,
        identity=identity,
        user_id=ctx.user_id,
        storage_bytes=storage_bytes,
    )
    attempt_id = reserved.get("attempt_id") if isinstance(reserved, dict) else None
    return str(attempt_id) if attempt_id else None


async def _release_reference_allowance(
    ctx: OrganizationContext, *, identity: str, attempt_id: str | None
) -> None:
    """Return the reserved allowance slot when no document was stored."""
    if not attempt_id:
        return
    try:
        await document_allowance_bridge.release_document_allowance_for(
            org_id=ctx.org_id, identity=identity, attempt_id=attempt_id,
        )
    except Exception:
        logger.exception("AP reference allowance release failed: org_id=%s", ctx.org_id)


async def _settle_reference_allowance(
    ctx: OrganizationContext,
    *,
    identity: str,
    attempt_id: str | None,
    document_id: UUID,
) -> None:
    """Bind the reservation to the stored reference document."""
    if not attempt_id:
        return
    try:
        result = await document_allowance_bridge.settle_document_allowance_for(
            org_id=ctx.org_id,
            identity=identity,
            document_id=document_id,
            attempt_id=attempt_id,
        )
    except Exception:
        logger.exception("AP reference allowance settle failed: org_id=%s", ctx.org_id)
        return
    if isinstance(result, dict) and result.get("settled") is False:
        logger.error(
            "AP reference allowance settle refused: org_id=%s reason=%s",
            ctx.org_id,
            result.get("reason"),
        )


@router.post("/reference-documents/upload", status_code=202)
async def upload_ap_reference_document(
    file: UploadFile = File(...),
    reference_type: str = "purchase_order",
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Upload a PO or goods receipt as a real document, then convert it to a canonical AP record."""
    if reference_type not in {"purchase_order", "goods_receipt"}:
        raise HTTPException(
            422, "reference_type must be purchase_order or goods_receipt"
        )
    if file.content_type not in set(settings.allowed_file_types):
        raise HTTPException(400, f"Unsupported file type: {file.content_type}")
    max_bytes = settings.max_file_size_mb * 1024 * 1024
    content = await file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(
            413, f"File exceeds the {settings.max_file_size_mb}MB limit."
        )
    document_type = (
        DocumentType.PURCHASE_ORDER
        if reference_type == "purchase_order"
        else DocumentType.DELIVERY_NOTE
    )
    quarantine_message = "Attachment quarantined by the security scanner and will not be processed."
    identity = ingestion_identity(
        "ap-reference", idempotency_key, scope=f"{ctx.user_id}:{reference_type}"
    )
    # A PO or goods-receipt upload is still a stored document, so it spends the
    # same monthly allowance as an invoice upload.
    try:
        attempt_id = await _reserve_reference_allowance(
            ctx, len(content), identity=identity
        )
    except DocumentAllowanceExhausted as exc:
        raise HTTPException(
            429, "Monthly document limit reached. Please upgrade your plan."
        ) from exc
    try:
        document = await get_container().document_upload_service.upload(
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            filename=file.filename or reference_type,
            content_type=file.content_type,
            content=content,
            industry="general",
            document_type=document_type,
            currency="USD",
            external_metadata={"ap_reference_type": reference_type},
            allow_duplicate=False,
            ingestion_identity=identity,
            ingestion_attempt_id=attempt_id,
        )
    except DuplicateDocumentError as exc:
        if exc.same_operation and exc.existing_document_id:
            # This operation already stored the document; keep the allowance.
            await _settle_reference_allowance(
                ctx,
                identity=identity,
                attempt_id=attempt_id,
                document_id=exc.existing_document_id,
            )
        else:
            # No new document was created, so return the reserved slot.
            await _release_reference_allowance(
                ctx, identity=identity, attempt_id=attempt_id
            )
        if exc.blocked_by_security_scan:
            raise HTTPException(422, quarantine_message) from exc
        # AP reference uploads are allowed to reuse an existing document.
        # The global document intake service correctly rejects duplicate files,
        # but AP should not fail when the PO/receipt already exists in the
        # workspace. Return the canonical source document so the existing
        # conversion/polling flow can continue.
        if not exc.existing_document_id:
            raise HTTPException(409, str(exc)) from exc

        existing_rows = (
            await execute(
                db()
                .table("documents")
                .select("id,document_type,status,processing_step,external_source_data")
                .eq("org_id", str(ctx.org_id))
                .eq("id", str(exc.existing_document_id))
                .limit(1)
            )
        ).data or []
        if not existing_rows:
            raise HTTPException(409, str(exc)) from exc

        existing = existing_rows[0]
        if existing.get("status") == DocumentStatus.QUARANTINED:
            raise HTTPException(422, quarantine_message) from exc
        existing_type = existing.get("document_type")
        expected_type = document_type.value
        if existing_type not in {expected_type, None}:
            raise HTTPException(
                409,
                "This file already exists as a different document type in this workspace.",
            )

        # Preserve the AP reference role on an existing source document so
        # conversion knows whether it represents a PO or goods receipt.
        metadata = existing.get("external_source_data") or {}
        if metadata.get("ap_reference_type") != reference_type:
            metadata = {**metadata, "ap_reference_type": reference_type}
            (
                await execute(
                    db()
                    .table("documents")
                    .update({"external_source_data": metadata})
                    .eq("org_id", str(ctx.org_id))
                    .eq("id", str(exc.existing_document_id))
                )
            )

        document_id = UUID(str(existing["id"]))
        return {
            "document_id": str(document_id),
            "reference_type": reference_type,
            "status": "reused",
            "reused": True,
        }
    except HTTPException:
        raise
    except Exception:
        await _release_reference_allowance(
            ctx, identity=identity, attempt_id=attempt_id
        )
        raise
    if document.status == DocumentStatus.QUARANTINED:
        await _release_reference_allowance(
            ctx, identity=identity, attempt_id=attempt_id
        )
        raise HTTPException(422, quarantine_message)

    await _settle_reference_allowance(
        ctx, identity=identity, attempt_id=attempt_id, document_id=document.id
    )

    task = asyncio.create_task(
        get_container().ocr_worker.execute(document_id=document.id),
        name=f"ap-reference-ocr:{document.id}",
    )
    task.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
    return {
        "document_id": str(document.id),
        "reference_type": reference_type,
        "status": "processing",
    }


@router.post("/reference-documents/{source_document_id}/convert")
async def convert_ap_reference_document(
    source_document_id: UUID,
    body: ReferenceConvertRequest | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Convert a processed PO/delivery-note document into a canonical selectable AP record."""
    return await APMutationService(db=db()).convert_reference(
        org_id=ctx.org_id,
        actor_id=UUID(str(ctx.user_id)),
        source_document_id=source_document_id,
        purchase_order_id=body.purchase_order_id if body else None,
    )


@router.get("/matching/receipts/{purchase_order_id}")
async def matching_receipts(
    purchase_order_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    return (
        await __import__(
            "app.repositories.ap.goods_receipt_repository",
            fromlist=["GoodsReceiptRepository"],
        )
        .GoodsReceiptRepository()
        .list_by_po(ctx.org_id, purchase_order_id)
    )


@router.get("/matching/purchase-orders")
async def matching_purchase_orders(
    vendor_id: UUID | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    rows = (
        await execute(
            db()
            .table("purchase_orders")
            .select("*, vendors(name)")
            .eq("org_id", str(ctx.org_id))
            .eq("is_open", True)
            .order("issued_date", desc=True)
            .limit(100)
        )
    ).data or []
    if vendor_id:
        rows = [r for r in rows if str(r.get("vendor_id")) == str(vendor_id)]
    return rows


@router.get("/action-access")
async def ap_action_access(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    return {"permissions": sorted(ctx.permissions & {MANAGE_FINANCE, APPROVE_DOCUMENTS})}


@router.get("/exceptions")
async def list_exceptions(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    rows = await ExceptionService().list_open(ctx.org_id)
    payload = [r.model_dump(mode="json") for r in rows]
    document_ids = list(
        {str(row.get("document_id")) for row in payload if row.get("document_id")}
    )
    documents = (
        (
            await execute(
                db()
                .table("documents")
                .select(
                    "id,document_number,vendor_name,file_name,total_amount,currency,ap_status"
                )
                .eq("org_id", str(ctx.org_id))
                .in_("id", document_ids)
            )
        ).data
        or []
        if document_ids
        else []
    )
    by_id = {str(row["id"]): row for row in documents}
    for row in payload:
        row["document"] = by_id.get(str(row.get("document_id")))
    return payload


@router.get("/exceptions/queue", response_model=APExceptionQueueResponse)
async def list_exception_queue(
    limit: int = Query(default=25, ge=1, le=100),
    cursor: str | None = Query(default=None, max_length=2048),
    status: Literal["open", "in_review", "escalated"] | None = None,
    exception_type: APExceptionType | None = None,
    severity: str | None = Query(default=None, min_length=1, max_length=32),
    vendor_id: UUID | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    exception_type_value = exception_type.value if exception_type else None
    scope = cursor_scope(ctx.org_id, status, exception_type_value, severity, vendor_id)
    cursor_created_at = cursor_id = None
    if cursor:
        try:
            data = decode_cursor(cursor)
            if data.get("scope") != scope:
                raise ValueError("Cursor does not match these filters.")
            cursor_created_at = datetime.fromisoformat(data["created_at"])
            cursor_id = UUID(data["id"])
            if cursor_created_at.tzinfo is None:
                raise ValueError("Cursor timestamp must include a timezone.")
        except (ValueError, KeyError, TypeError) as exc:
            raise HTTPException(
                status_code=422, detail="Invalid exception queue cursor."
            ) from exc

    items, total, has_more = await ExceptionService().list_open_page(
        ctx.org_id,
        limit=limit,
        status=status,
        exception_type=exception_type_value,
        severity=severity,
        vendor_id=vendor_id,
        cursor_created_at=cursor_created_at,
        cursor_id=cursor_id,
    )
    next_cursor = None
    if has_more and items:
        last = items[-1]
        next_cursor = encode_cursor(
            {
                "v": 1,
                "scope": scope,
                "created_at": last["created_at"],
                "id": str(last["id"]),
            }
        )
    return {
        "items": items,
        "page": {
            "limit": limit,
            "total": total,
            "next_cursor": next_cursor,
            "has_more": has_more,
        },
    }


@router.get("/exceptions/{document_id}")
async def document_exceptions(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    rows = await ExceptionService().list_for_document(ctx.org_id, document_id)
    return [r.model_dump(mode="json") for r in rows]


class APExceptionDecision(BaseModel):
    note: str = Field(min_length=10, max_length=1000)


@router.post("/exceptions/{exception_id}/resolve")
async def resolve_exception(
    exception_id: UUID,
    body: APExceptionDecision,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    return await ExceptionService(db=db()).resolve(ctx.org_id, exception_id, ctx.user_id, body.note)


@router.post("/exceptions/{exception_id}/waive")
async def waive_exception(
    exception_id: UUID,
    body: APExceptionDecision,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(APPROVE_DOCUMENTS)),
    _mfa: None = Depends(require_fresh_financial_mfa),
):
    return await ExceptionService(db=db()).resolve(ctx.org_id, exception_id, ctx.user_id, body.note, waive=True)


@router.get("/codings/{document_id}")
async def document_codings(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    rows = (
        await execute(
            db()
            .table("invoice_codings")
            .select("*")
            .eq("org_id", str(ctx.org_id))
            .eq("document_id", str(document_id))
            .order("created_at")
        )
    ).data or []
    return rows


@router.post("/codings/{document_id}/approve")
async def approve_codings(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    return await APHumanWorkflowService(db=db()).approve_coding(
        org_id=ctx.org_id, document_id=document_id, actor_id=UUID(str(ctx.user_id)),
    )


@router.put("/codings/{document_id}/line/{line_item_id}")
async def save_line_coding(
    document_id: UUID,
    line_item_id: UUID,
    body: LineCodingSave,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Save or update a manual GL coding for a single invoice line.

    The upsert key is (document_id, line_item_id). Source is forced to 'manual',
    status to 'approved', confidence to 100. This mirrors the reviewer workflow
    and ensures manual corrections survive re-coding attempts.
    """
    return await APMutationService(db=db()).save_line_coding(
        org_id=ctx.org_id, actor_id=UUID(str(ctx.user_id)),
        document_id=document_id, line_item_id=line_item_id,
        gl_account_id=body.gl_account_id, amount=body.amount,
    )


@router.post("/coding-rules")
async def create_coding_rule(
    body: CodingRuleCreate,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Create a coding rule from a reviewer's manual assignment (save-as-rule).

    The rule matches future lines by vendor + description pattern (or SKU).
    Its audited RPC validates the GL/vendor references; unverified dimension
    assignments fail closed rather than becoming future coding authority.
    """
    return await APMutationService(db=db()).create_coding_rule(
        org_id=ctx.org_id, actor_id=UUID(str(ctx.user_id)),
        payload=body.model_dump(mode="json"),
    )


class LineCodingSave(BaseModel):
    gl_account_id: UUID
    amount: Decimal | None = None


class CodingRuleCreate(BaseModel):
    name: str
    description: str | None = None
    vendor_id: UUID | None = None
    description_pattern: str | None = None
    sku_pattern: str | None = None
    gl_account_id: UUID
    department_id: UUID | None = None
    cost_center_id: UUID | None = None
    project_id: UUID | None = None
    tax_code_id: UUID | None = None
    priority: int | None = 100


@router.get("/coding-rules")
async def list_coding_rules(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    """List coding rules for the organization."""
    rules = (
        await execute(
            db()
            .table("coding_rules")
            .select("*")
            .eq("org_id", str(ctx.org_id))
            .order("priority", desc=False)
        )
    ).data or []
    return rules


@router.get("/chart-of-accounts")
async def chart_of_accounts(
    include_inactive: bool = Query(False),
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    return await ChartOfAccountsService().list(
        ctx.org_id, active_only=not include_inactive
    )


@router.post("/chart-of-accounts/seed")
async def seed_chart_of_accounts(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Load a standard starter chart for an organization that has none.

    Additive and idempotent: existing account codes are never modified.
    """
    result = await seed_starter_chart_of_accounts(ctx.org_id, db=db(), actor_id=UUID(str(ctx.user_id)))
    await ChartOfAccountsService().invalidate(ctx.org_id)
    return result


@router.patch("/chart-of-accounts/{account_id}")
async def update_account(
    account_id: UUID,
    body: ChartOfAccountUpdate,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    editable = body.model_dump(exclude_unset=True)
    if not editable:
        raise HTTPException(400, "No editable fields supplied.")

    for key in ("account_code", "account_name"):
        if key in editable:
            value = (editable[key] or "").strip()
            if not value:
                raise HTTPException(400, f"{key} cannot be empty.")
            editable[key] = value

    if "account_type" in editable and editable["account_type"] not in ACCOUNT_TYPES:
        raise HTTPException(
            400, "account_type must be one of: " + ", ".join(ACCOUNT_TYPES)
        )
    result = await APMutationService(db=db()).mutate_chart_account(
        org_id=ctx.org_id, actor_id=UUID(str(ctx.user_id)),
        action="update", account_id=account_id, payload=editable,
    )
    await ChartOfAccountsService().invalidate(ctx.org_id)
    return result


@router.delete("/chart-of-accounts/{account_id}")
async def deactivate_account(
    account_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Soft-deactivate an account; historical codings keep their reference."""
    await APMutationService(db=db()).mutate_chart_account(
        org_id=ctx.org_id, actor_id=UUID(str(ctx.user_id)),
        action="deactivate", account_id=account_id,
    )
    await ChartOfAccountsService().invalidate(ctx.org_id)
    return {"id": str(account_id), "is_active": False}


@router.post("/chart-of-accounts/sync")
@limiter.limit("5/minute")
async def sync_chart_of_accounts(
    request: Request,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Import the active accounting provider's Chart of Accounts."""
    redis = await get_redis()
    lock = redis.lock(f"invoiai:coa:sync:{ctx.org_id}", timeout=600, blocking=False)
    if not await lock.acquire():
        raise HTTPException(
            status_code=409, detail="Chart of Accounts sync is already running."
        )
    try:
        try:
            provider = await get_accounting_provider(ctx.org_id, db())
            result = await provider.sync_chart_of_accounts(org_id=ctx.org_id)
        except NoActiveAccountingProviderError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except Exception as exc:
            logging.getLogger(__name__).exception(
                "Chart of Accounts sync failed", exc_info=exc
            )
            raise HTTPException(
                status_code=502,
                detail="Chart of Accounts sync failed. Please retry shortly.",
            ) from exc

        return {
            "provider": provider.name,
            "status": "completed",
            **result,
        }
    finally:
        try:
            await lock.release()
        except Exception:
            pass


@router.post("/chart-of-accounts")
async def create_account(
    body: ChartOfAccountCreate,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    account_code = body.account_code.strip()
    account_name = body.account_name.strip()
    if not account_code or not account_name:
        raise HTTPException(400, "account_code and account_name are required")
    payload = {
        "account_code": account_code,
        "account_name": account_name,
        "account_type": body.account_type,
        "account_subtype": body.account_subtype,
        "external_id": body.external_id,
        "is_active": body.is_active,
        "is_postable": body.is_postable,
    }
    result = await APMutationService(db=db()).mutate_chart_account(
        org_id=ctx.org_id, actor_id=UUID(str(ctx.user_id)),
        action="create", payload=payload,
    )
    await ChartOfAccountsService().invalidate(ctx.org_id)
    return result




@router.get("/email-address")
async def get_email_address(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    rows = (
        await execute(
            db()
            .table("ap_email_intake_addresses")
            .select("*")
            .eq("org_id", str(ctx.org_id))
            .eq("is_active", True)
            .limit(1)
        )
    ).data or []
    return rows[0] if rows else {"configured": False}


@router.post("/email-address")
async def create_email_address(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    if ctx.role not in {OrgRole.OWNER, OrgRole.ADMIN}:
        raise HTTPException(
            status_code=403,
            detail="Only workspace administrators can manage the forwarding address.",
        )
    return await manage_email_address(
        db(),
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        domain=settings.ap_email_inbound_domain,
    )


@router.post("/email-address/rotate")
async def rotate_email_address(
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    if ctx.role not in {OrgRole.OWNER, OrgRole.ADMIN}:
        raise HTTPException(
            status_code=403,
            detail="Only workspace administrators can rotate the forwarding address.",
        )
    return await manage_email_address(
        db(),
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        domain=settings.ap_email_inbound_domain,
        rotate=True,
    )


@router.post("/documents/{document_id}/prepare", status_code=202)
async def prepare_ap_document(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Ensure the invoice has the structured fields required by AP matching.

    Existing Document Intelligence results are reused. Otherwise this endpoint
    runs only OCR/extraction/classification; it does not create a full
    document_analyses record or run the expensive intelligence modules.
    """
    database = db()
    rows = (
        await execute(
            database.table("documents")
            .select(
                "id,document_type,intelligence_status,document_number,vendor_id,total_amount,currency"
            )
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(document_id))
            .limit(1)
        )
    ).data or []
    if not rows:
        raise HTTPException(404, "Document not found")
    document = rows[0]
    if document.get("document_type") != "invoice":
        raise HTTPException(409, "Only invoice documents can be prepared for AP.")

    line_rows = (
        await execute(
            database.table("document_line_items")
            .select("id")
            .eq("org_id", str(ctx.org_id))
            .eq("document_id", str(document_id))
            .limit(1)
        )
    ).data or []
    fields_ready = bool(
        document.get("document_number")
        and document.get("vendor_id")
        and document.get("total_amount") is not None
        and document.get("currency")
        and line_rows
    )
    if fields_ready:
        return {
            "ready": True,
            "queued": False,
            "mode": "reused",
            "document_id": str(document_id),
        }

    intelligence_status = document.get("intelligence_status") or "not_requested"
    if intelligence_status in {"queued", "processing"}:
        return {
            "ready": False,
            "queued": False,
            "mode": "intelligence_in_progress",
            "document_id": str(document_id),
            "intelligence_status": intelligence_status,
        }

    await get_container().document_repository.update_processing_state(
        document_id,
        step="ap_extraction_queued",
        message="Preparing invoice fields for Accounts Payable",
        progress=5,
    )
    # AP preparation must not mark the document as having full AI intelligence.
    await get_container().document_repository.update(
        document_id,
        {"error_message": None},
    )
    task = asyncio.create_task(
        get_container().ocr_worker.execute(document_id=document_id, mode="ap"),
        name=f"ap-extraction:{document_id}",
    )
    task.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
    return {
        "ready": False,
        "queued": True,
        "mode": "ap_extraction",
        "document_id": str(document_id),
    }


@router.post("/documents/{document_id}/select")
async def select_ap_invoice(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    return await APMutationService(db=db()).select_invoice(
        org_id=ctx.org_id, actor_id=UUID(str(ctx.user_id)), document_id=document_id,
    )


@router.post("/documents/{document_id}/run")
async def run_ap(
    document_id: UUID,
    body: APRunRequest | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Save an explicit AP processing request; workers only see committed jobs."""
    request = body or APRunRequest()
    return await APMutationService(db=db()).request_processing(
        org_id=ctx.org_id, actor_id=ctx.user_id, document_id=document_id,
        request=request.model_dump(mode="json", exclude={"idempotency_key"}),
        idempotency_key=request.idempotency_key,
    )


@router.post("/documents/{document_id}/submit-for-approval")
async def submit_ap_for_approval(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    # The public ingress forwards this fixed route. A missing gateway must
    # never fall back to accepting plans or composing separate writes here.
    raise AppError("Approval planning unavailable", code="AP_HUMAN_WORKFLOW_UNAVAILABLE",
                   status_code=503, retryable=False)


@router.get("/documents/{document_id}/status")
async def ap_status(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    row = (
        await execute(
            db()
            .table("documents")
            .select(
                "id,ap_enabled,ap_status,ap_match_mode,match_status,two_way_match_passed,three_way_match_passed,purchase_order_id,goods_receipt_id,gl_coding_status,erp_bill_id,payment_ready_at,processing_step,processing_message,processing_progress,error_message,updated_at"
            )
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(document_id))
            .limit(1)
        )
    ).data
    if not row:
        raise HTTPException(404, "Document not found")
    return row[0]


# ============================================================
# AP Dashboard
# ============================================================



def _dashboard_filters(
    date_from: date | None = None,
    date_to: date | None = None,
    vendor_id: UUID | None = None,
    status: str | None = None,
    priority: str | None = None,
    currency: str | None = None,
    reporting_currency: str | None = None,
    search: str | None = None,
    ap_status: str | None = None,
) -> APDashboardFilters:
    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=422, detail="date_from must be before or equal to date_to"
        )
    if status and status not in {
        "received",
        "extracting",
        "validating",
        "matching",
        "coding",
        "awaiting_approval",
        "approved",
        "syncing_to_erp",
        "payment_ready",
        "paid",
        "reconciled",
        "match_exception",
        "coding_exception",
        "rejected",
        "on_hold",
        "overdue",
        "open",
        "partially_paid",
    }:
        raise HTTPException(status_code=422, detail="Unsupported AP invoice status")
    if ap_status and ap_status not in {status.value for status in InvoiceAPStatus}:
        raise HTTPException(status_code=422, detail="Unsupported AP workflow status")
    if priority and priority not in {"low", "medium", "high", "urgent"}:
        raise HTTPException(status_code=422, detail="Unsupported invoice priority")

    return APDashboardFilters(
        date_from=date_from,
        date_to=date_to,
        vendor_id=vendor_id,
        status=status,
        priority=priority,
        currency=currency.upper() if currency else None,
        reporting_currency=reporting_currency.upper() if reporting_currency else None,
        search=search,
        ap_status=ap_status,
    )


@router.get(
    "/dashboard/summary",
    response_model=APSummaryResponse,
    summary="AP dashboard summary",
)
async def ap_dashboard_summary(
    date_from: date | None = None,
    date_to: date | None = None,
    vendor_id: UUID | None = None,
    status: str | None = None,
    priority: str | None = None,
    currency: str | None = None,
    reporting_currency: str | None = None,
    search: str | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    filters = _dashboard_filters(
        date_from,
        date_to,
        vendor_id,
        status,
        priority,
        currency,
        reporting_currency,
        search,
    )
    try:
        return await get_container().ap_dashboard_service.summary(ctx.org_id, filters)
    except FXRateUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get(
    "/dashboard/invoices",
    response_model=APInvoiceListResponse,
    summary="List AP dashboard invoices",
)
async def ap_dashboard_invoices(
    date_from: date | None = None,
    date_to: date | None = None,
    vendor_id: UUID | None = None,
    status: str | None = None,
    priority: str | None = None,
    currency: str | None = None,
    reporting_currency: str | None = None,
    search: str | None = None,
    ap_status: InvoiceAPStatus | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    sort_by: Literal["issue_date", "created_at", "due_date", "amount"] = Query(
        default="issue_date"
    ),
    sort_order: Literal["asc", "desc"] = Query(default="desc"),
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    filters = _dashboard_filters(
        date_from,
        date_to,
        vendor_id,
        status,
        priority,
        currency,
        reporting_currency,
        search,
        ap_status.value if ap_status else None,
    )
    try:
        return await get_container().ap_dashboard_service.list_invoices(
            ctx.org_id,
            filters,
            limit,
            offset,
            sort_by,
            sort_order,
        )
    except FXRateUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get(
    "/dashboard/top-vendors",
    response_model=list[APTopVendorResponse],
    summary="Top AP vendors by open balance",
)
async def ap_dashboard_top_vendors(
    date_from: date | None = None,
    date_to: date | None = None,
    vendor_id: UUID | None = None,
    status: str | None = None,
    priority: str | None = None,
    currency: str | None = None,
    reporting_currency: str | None = None,
    search: str | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    filters = _dashboard_filters(
        date_from,
        date_to,
        vendor_id,
        status,
        priority,
        currency,
        reporting_currency,
        search,
    )
    try:
        return await get_container().ap_dashboard_service.top_vendors(
            ctx.org_id, filters
        )
    except FXRateUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get(
    "/dashboard/aging",
    response_model=APAgingResponse,
    summary="AP aging analysis",
)
async def ap_dashboard_aging(
    date_from: date | None = None,
    date_to: date | None = None,
    vendor_id: UUID | None = None,
    status: str | None = None,
    priority: str | None = None,
    currency: str | None = None,
    reporting_currency: str | None = None,
    search: str | None = None,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    filters = _dashboard_filters(
        date_from,
        date_to,
        vendor_id,
        status,
        priority,
        currency,
        reporting_currency,
        search,
    )
    try:
        return await get_container().ap_dashboard_service.aging(ctx.org_id, filters)
    except FXRateUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
