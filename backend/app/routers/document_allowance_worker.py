"""Fixed internal ingress for document allowance operations (trusted worker only).

Mounted only on the trusted worker application. The public API calls these three
fixed operations over the loopback worker boundary with its worker key; the
worker re-derives the caller, organization membership and upload permission from
the forwarded caller token and organization header, then runs the service-role
SECURITY DEFINER allowance RPCs. There is no arbitrary SQL/RPC proxy here: each
endpoint has a closed payload and maps to exactly one operation.
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.context import OrganizationContext
from app.core.authorization import require_permission
from app.core.container import get_container
from app.core.ocm import get_org_context
from app.core.permissions import UPLOAD_DOCUMENTS
from app.services.usage_service import DocumentAllowanceExhausted

router = APIRouter(prefix="/internal/document-allowance")


class ReserveRequest(BaseModel):
    org_id: UUID
    identity: str = Field(min_length=1, max_length=512)
    storage_bytes: int = Field(default=0, ge=0)


class SettleRequest(BaseModel):
    org_id: UUID
    identity: str = Field(min_length=1, max_length=512)
    document_id: UUID
    attempt_id: UUID


class ReleaseRequest(BaseModel):
    org_id: UUID
    identity: str = Field(min_length=1, max_length=512)
    attempt_id: UUID


def _same_organization(ctx: OrganizationContext, org_id: UUID) -> None:
    if str(ctx.org_id) != str(org_id):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "CROSS_TENANT_DENIED",
                "message": "The operation does not belong to this organization.",
            },
        )


async def _require_owned_document(
    ctx: OrganizationContext, *, document_id: UUID, identity: str
) -> None:
    """The document must belong to this organization and this operation.

    The settle RPC also enforces this fence; checking it here fails closed before
    any billing write and gives the caller an honest refusal instead of a
    silently unsettled charge.
    """
    document = await get_container().document_repository.get_document(document_id)
    document_org = str(getattr(document, "org_id", "")) if document is not None else ""
    document_identity = getattr(document, "ingestion_identity", None)
    if document is None or document_org != str(ctx.org_id) or document_identity != identity:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "DOCUMENT_IDENTITY_MISMATCH",
                "message": "The document does not belong to this operation.",
            },
        )


@router.post("/reserve")
async def reserve_document_allowance(
    body: ReserveRequest,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(UPLOAD_DOCUMENTS)),
):
    _same_organization(ctx, body.org_id)
    try:
        return await get_container().usage_service.reserve_document_allowance_for(
            org_id=ctx.org_id,
            identity=body.identity,
            user_id=ctx.user_id,
            storage_bytes=body.storage_bytes,
        )
    except DocumentAllowanceExhausted as exc:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "DOCUMENT_ALLOWANCE_EXHAUSTED",
                "message": "Monthly document limit reached.",
            },
        ) from exc


@router.post("/settle")
async def settle_document_allowance(
    body: SettleRequest,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(UPLOAD_DOCUMENTS)),
):
    _same_organization(ctx, body.org_id)
    await _require_owned_document(ctx, document_id=body.document_id, identity=body.identity)
    return await get_container().usage_service.settle_document_allowance_for(
        org_id=ctx.org_id,
        identity=body.identity,
        document_id=body.document_id,
        attempt_id=body.attempt_id,
    )


@router.post("/release")
async def release_document_allowance(
    body: ReleaseRequest,
    ctx: OrganizationContext = Depends(get_org_context),
    _: None = Depends(require_permission(UPLOAD_DOCUMENTS)),
):
    _same_organization(ctx, body.org_id)
    return await get_container().usage_service.release_document_allowance_for(
        org_id=ctx.org_id,
        identity=body.identity,
        attempt_id=body.attempt_id,
    )


ocr_router = APIRouter(prefix="/internal/ocr")


class OcrExecuteRequest(BaseModel):
    document_id: UUID
    mode: Literal["intake", "intelligence", "ap"] = "intelligence"


@ocr_router.post("/execute")
async def execute_document_ocr(
    body: OcrExecuteRequest,
    ctx: OrganizationContext = Depends(get_org_context),
):
    """Run the OCR worker for one document in the worker's service scope.

    The API only reaches this endpoint after its own upload/AP permission check
    and re-validates the caller's organization here; the document must belong to
    that organization.
    """
    document = await get_container().document_repository.get_document(body.document_id)
    if document is None:
        raise HTTPException(
            status_code=404,
            detail={"code": "DOCUMENT_NOT_FOUND", "message": "Document not found."},
        )
    if str(getattr(document, "org_id", "")) != str(ctx.org_id):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "CROSS_TENANT_DENIED",
                "message": "The document does not belong to this organization.",
            },
        )
    await get_container().ocr_worker.execute(document_id=body.document_id, mode=body.mode)
    return {"executed": True, "document_id": str(body.document_id), "mode": body.mode}
