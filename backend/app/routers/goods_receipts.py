from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.context import AuthUser, OrganizationContext
from app.core.auth import get_current_user
from app.core.ocm import get_org_context
from app.core.permissions import VIEW_FINANCE, MANAGE_FINANCE
from app.core.authorization import require_permission
from app.core.supabase import get_supabase
from app.core.db import execute
from app.services.purchase.goods_receipt_service import GoodsReceiptService

router = APIRouter(prefix="/goods-receipts", tags=["Goods Receipts"])


class GoodsReceiptVoidRequest(BaseModel):
    reason: str


@router.get("/po/{purchase_order_id}")
async def list_receipts(
    purchase_order_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(VIEW_FINANCE)),
):
    return (
        (await execute(get_supabase()
        .table("goods_receipts")
        .select("*, goods_receipt_lines(*)")
        .eq("org_id", str(ctx.org_id))
        .eq("purchase_order_id", str(purchase_order_id))
        .order("received_at", desc=True)))
        .data
        or []
    )


@router.post("")
async def create_receipt(
    body: dict,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    purchase_order_id = body.get("purchase_order_id")
    if not purchase_order_id:
        raise HTTPException(status_code=422, detail="purchase_order_id is required")

    lines = body.pop("lines", [])
    return await GoodsReceiptService().record(
        org_id=ctx.org_id,
        purchase_order_id=UUID(str(purchase_order_id)),
        actor_id=user.id,
        receipt=body,
        lines=lines,
    )


@router.post("/{receipt_id}/void")
async def void_receipt(
    receipt_id: UUID,
    payload: GoodsReceiptVoidRequest,
    user: AuthUser = Depends(get_current_user),
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(MANAGE_FINANCE)),
):
    result = await GoodsReceiptService().void(
        org_id=ctx.org_id,
        receipt_id=receipt_id,
        actor_id=user.id,
        reason=payload.reason,
    )
    if result is None:
        raise HTTPException(status_code=404, detail="Goods receipt not found")
    return result
