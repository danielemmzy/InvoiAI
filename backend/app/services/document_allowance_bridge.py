"""Trusted-worker delegation for the document allowance RPCs.

The allowance reservation, settlement and release RPCs are executable by the
service role only. The public API runs caller-mode and must not hold the service
credential, so it asks the fixed internal worker endpoints to run the operation,
forwarding the caller's own bearer token and organization. The worker
re-validates the caller, organization membership and upload permission before
running the RPC, so a forged identity or cross-tenant body is rejected there.
"""

from __future__ import annotations

from uuid import UUID

import httpx

from app.core import trusted_worker
from app.core.config import settings
from app.core.error_handler import AppError
from app.core.supabase import current_caller_access_token
from app.services.usage_service import DocumentAllowanceExhausted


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


async def _call(action: str, payload: dict, *, org_id: UUID | str) -> dict:
    base = (settings.trusted_worker_url or "").rstrip("/")
    token = current_caller_access_token()
    if not base or len(settings.trusted_worker_key) < 32 or not token:
        raise AllowanceWorkerUnavailable("Document allowance worker is unavailable.")
    headers = {
        "x-invoiai-worker-key": settings.trusted_worker_key,
        "Authorization": f"Bearer {token}",
        "X-Org-Id": str(org_id),
        "Content-Type": "application/json",
    }
    url = f"{base}/api/v2/internal/document-allowance/{action}"
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(60.0, connect=5.0),
            follow_redirects=False,
            transport=trusted_worker.worker_transport(),
        ) as client:
            response = await client.post(url, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        # The RPC may or may not have run. The operation identity and the
        # attempt lease make a later retry or the reconciler safe; never guess
        # a new identity and never replay blindly.
        raise AllowanceWorkerUnavailable("Document allowance worker is unavailable.") from exc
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
