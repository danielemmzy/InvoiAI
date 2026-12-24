"""Trusted-worker delegation for document allowance and OCR operations.

The allowance reservation, settlement and release RPCs are executable by the
service role only. The public API runs caller-mode and must not hold the service
credential, so it asks the fixed internal worker endpoints to run the operation,
forwarding the caller's own bearer token and organization. The worker
re-validates the caller, organization membership and permission before running
the RPC, so a forged identity or cross-tenant body is rejected there.

The same boundary dispatches the OCR worker: deferred OCR cannot inherit a
closed request database scope, so the worker runs it with its own service scope
after re-validating the caller's organization and the document's ownership.
"""

from __future__ import annotations

import asyncio
import logging
from uuid import UUID

import httpx

from app.core import trusted_worker
from app.core.config import settings
from app.core.error_handler import AppError
from app.core.supabase import current_caller_access_token
from app.services.usage_service import DocumentAllowanceExhausted

logger = logging.getLogger(__name__)


class AllowanceWorkerUnavailable(AppError):
    """The trusted worker could not be reached or refused the operation."""

    def __init__(self, message: str = "Document allowance worker is unavailable.") -> None:
        super().__init__(
            message,
            code="DOCUMENT_ALLOWANCE_UNAVAILABLE",
            status_code=503,
            retryable=True,
            service="trusted_worker",
        )


async def _dispatch(
    path: str,
    payload: dict,
    *,
    org_id: UUID | str,
    token: str | None,
    timeout: float = 60.0,
) -> httpx.Response:
    base = (settings.trusted_worker_url or "").rstrip("/")
    if not base or len(settings.trusted_worker_key) < 32 or not token:
        raise AllowanceWorkerUnavailable("Document allowance worker is unavailable.")
    headers = {
        "x-invoiai-worker-key": settings.trusted_worker_key,
        "Authorization": f"Bearer {token}",
        "X-Org-Id": str(org_id),
        "Content-Type": "application/json",
    }
    url = f"{base}{path}"
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(timeout, connect=5.0),
            follow_redirects=False,
            transport=trusted_worker.worker_transport(),
        ) as client:
            return await client.post(url, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        # The operation may or may not have run. The operation identity and the
        # attempt lease make a later retry or the reconciler safe; never guess
        # a new identity and never replay blindly.
        raise AllowanceWorkerUnavailable("Document allowance worker is unavailable.") from exc


async def _call(action: str, payload: dict, *, org_id: UUID | str) -> dict:
    token = current_caller_access_token()
    response = await _dispatch(
        f"/api/v2/internal/document-allowance/{action}",
        payload,
        org_id=org_id,
        token=token,
    )
    if response.status_code == 429:
        raise DocumentAllowanceExhausted("Monthly document limit reached.")
    if response.status_code in {401, 403}:
        raise PermissionError("Document allowance is not permitted for this caller.")
    if response.status_code >= 400:
        raise AllowanceWorkerUnavailable(
            f"Document allowance worker refused the operation ({response.status_code})."
        )
    try:
        data = response.json()
    except ValueError as exc:
        raise AllowanceWorkerUnavailable("Document allowance worker returned an unreadable answer.") from exc
    return data if isinstance(data, dict) else {}


async def reserve_document_allowance_for(
    *, org_id: UUID, identity: str, user_id: UUID | None = None, storage_bytes: int = 0
) -> dict:
    return await _call(
        "reserve",
        {
            "org_id": str(org_id),
            "identity": identity,
            "storage_bytes": int(storage_bytes),
        },
        org_id=org_id,
    )


async def settle_document_allowance_for(
    *, org_id: UUID, identity: str, document_id, attempt_id
) -> dict:
    return await _call(
        "settle",
        {
            "org_id": str(org_id),
            "identity": identity,
            "document_id": str(document_id),
            "attempt_id": str(attempt_id),
        },
        org_id=org_id,
    )


async def release_document_allowance_for(
    *, org_id: UUID, identity: str, attempt_id
) -> dict:
    return await _call(
        "release",
        {
            "org_id": str(org_id),
            "identity": identity,
            "attempt_id": str(attempt_id),
        },
        org_id=org_id,
    )


async def execute_document_ocr(
    *, document_id, org_id, mode: str = "intelligence", token: str | None = None
) -> dict:
    """Run one document's OCR in the trusted worker's service scope."""
    response = await _dispatch(
        "/api/v2/internal/ocr/execute",
        {"document_id": str(document_id), "mode": mode},
        org_id=org_id,
        token=token if token is not None else current_caller_access_token(),
        timeout=600.0,
    )
    if response.status_code in {401, 403}:
        raise PermissionError("Document OCR is not permitted for this caller.")
    if response.status_code >= 400:
        raise AllowanceWorkerUnavailable(
            f"Document OCR worker refused the operation ({response.status_code})."
        )
    try:
        data = response.json()
    except ValueError as exc:
        raise AllowanceWorkerUnavailable("Document OCR worker returned an unreadable answer.") from exc
    return data if isinstance(data, dict) else {}


def schedule_document_ocr(document_id, *, org_id, mode: str = "intelligence") -> None:
    """Dispatch OCR to the trusted worker from the request that authorised it.

    The caller's token is captured while the request scope is still open, so the
    task keeps the caller's identity and organization into the worker instead of
    inheriting a closed request database scope.
    """
    token = current_caller_access_token()

    async def run() -> None:
        try:
            await execute_document_ocr(
                document_id=document_id, org_id=org_id, mode=mode, token=token
            )
        except Exception:
            logger.exception("Background OCR dispatch failed: document_id=%s", document_id)

    task = asyncio.create_task(run(), name=f"ocr:{mode}:{document_id}")
    task.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
