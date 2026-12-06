"""Durable ERP bill-synchronization intent (Tickets 25 and 39).

Every provider write is preceded by a persisted, deterministic identity, claimed
under a fenced lease and settled through one audited RPC. This module is the only
place that talks to ``erp_sync_attempts``; the worker owns the provider call and
never writes invoice state directly.

Why it looks like this:

- INV-F01: the public API process is caller mode and denies direct table writes,
  so the enqueue travels through an audited RPC that checks ``finance:manage``.
- INV-F02: identity is persisted *before* the first provider POST, so a failed
  local persist or a post-POST timeout cannot become a second bill.
- INV-F03: a claim carries a lease; an expired lease is recovered, never guessed.
- INV-F05: the payload digest is part of the identity, so a changed financial
  payload can never be submitted under an existing identity.
"""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.core.db import execute
from app.core.supabase import get_supabase
from app.services.ap.money import parse_money

logger = logging.getLogger(__name__)

PROVIDERS = ("xero", "quickbooks")
DEFAULT_LEASE_SECONDS = 120
MAX_ATTEMPTS = 5
BACKOFF_BASE_SECONDS = 60
BACKOFF_MAX_SECONDS = 900


class ErpSyncError(Exception):
    """Base class for synchronization-intent failures."""


class ErpSyncAmbiguousError(ErpSyncError):
    """The provider may or may not hold a bill; a human must reconcile."""


class ErpSyncPayloadError(ErpSyncError):
    """The outbound payload does not reconcile with the approved invoice."""


@dataclass(frozen=True)
class SyncIntent:
    attempt_id: UUID
    status: str
    duplicate: bool
    correlation_id: UUID
    attempt_no: int
    external_bill_id: str | None


@dataclass(frozen=True)
class SyncClaim:
    attempt_id: UUID
    org_id: UUID
    document_id: UUID
    provider: str
    external_org_id: str | None
    sync_key: str
    approved_version: str
    payload_digest: str
    correlation_id: UUID
    attempt_no: int
    lease_token: UUID
    submitted_at: str | None = None
    connection_id: UUID | None = None

    @property
    def submission_may_exist(self) -> bool:
        """True when an external mutation may already have been dispatched."""

        return bool(self.submitted_at)


def _uuid_or_none(value: Any) -> UUID | None:
    if value in (None, ""):
        return None
    return value if isinstance(value, UUID) else UUID(str(value))


def _money_to_cents(value: Any) -> int:
    """Exact decimal cents from a stored or wire value.

    PostgREST returns ``numeric`` as a JSON number, which a JSON decoder turns
    into a ``float``; refusing every float made the sync of a real invoice
    impossible. ``parse_money`` converts the wire value exactly and still refuses
    binary-float noise (INV-F49).
    """

    if value is None or value == "":
        # A missing amount is not zero: it must fail closed.
        raise ErpSyncPayloadError("A financial amount is missing.")
    try:
        amount = parse_money(value)
    except ValueError as exc:
        raise ErpSyncPayloadError(str(exc)) from exc
    return int(amount * 100)


def canonical_payload_digest(payload: dict[str, Any]) -> str:
    """Stable SHA-256 of the financial payload, independent of key order."""

    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def approved_version(*, document_id: UUID, payload: dict[str, Any]) -> str:
    """Identity of the *financial* invoice state that is being synchronized.

    Derived from the outbound payload digest rather than a mutable timestamp, so a
    material change (amount, currency, lines, supplier, tax) produces a different
    identity. A stale intent then cannot be authorized: the enqueue either creates
    a new identity or is refused, and the old attempt stays as history.
    """

    return canonical_payload_digest(payload)


def sync_key_for(*, org_id: UUID, document_id: UUID, provider: str, version: str) -> str:
    """Deterministic, human-traceable idempotency identity."""

    seed = f"erp-sync:{org_id}:{document_id}:{provider}:{version}"
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


def validate_financial_payload(
    *,
    lines: list[dict[str, Any]],
    approved_subtotal: Any,
    approved_tax: Any,
    approved_total: Any,
    approved_line_amounts: list[Any],
) -> dict[str, Any]:
    """Reconcile the outbound financial payload with the approved invoice.

    INV-F05: a mismatch fails closed with a non-retryable error before any POST.
    """

    if not lines:
        raise ErpSyncPayloadError("The invoice has no billable lines.")

    if len(lines) != len(approved_line_amounts):
        raise ErpSyncPayloadError(
            "The outbound line count does not match the approved invoice."
        )

    line_cents = [_money_to_cents(line.get("Amount")) for line in lines]
    approved_cents = [_money_to_cents(amount) for amount in approved_line_amounts]

    if line_cents != approved_cents:
        raise ErpSyncPayloadError(
            "An outbound line amount does not match its approved invoice line."
        )

    subtotal = _money_to_cents(approved_subtotal)
    if sum(line_cents) != subtotal:
        raise ErpSyncPayloadError(
            "The outbound lines do not sum to the approved invoice subtotal."
        )

    tax = _money_to_cents(approved_tax) if approved_tax is not None else 0
    total = _money_to_cents(approved_total)
    if subtotal + tax != total:
        raise ErpSyncPayloadError(
            "The approved invoice subtotal, tax and total do not reconcile."
        )

    return {
        "line_cents": line_cents,
        "subtotal_cents": subtotal,
        "tax_cents": tax,
        "total_cents": total,
    }


class ErpSyncService:
    """Enqueue, claim, settle and recover provider bill synchronizations."""

    def __init__(self, db=None) -> None:
        self.db = db or get_supabase()

    async def _rpc(self, name: str, params: dict[str, Any]):
        response = await execute(self.db.rpc(name, params))
        return response.data

    async def enqueue(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        actor_id: UUID | None,
        provider: str,
        external_org_id: str | None,
        payload: dict[str, Any],
        version: str,
        connection_id: UUID | None = None,
    ) -> SyncIntent:
        if provider not in PROVIDERS:
            raise ErpSyncError(f"Unsupported accounting provider: {provider}")
        if connection_id is None:
            raise ErpSyncError(
                "A synchronization must name the accounting connection it was authorized for."
            )

        digest = canonical_payload_digest(payload)
        key = sync_key_for(
            org_id=org_id, document_id=document_id, provider=provider, version=version
        )
        row = await self._rpc(
            "ticket25_enqueue_erp_sync",
            {
                "p_org_id": str(org_id),
                "p_document_id": str(document_id),
                "p_actor_id": str(actor_id) if actor_id else None,
                "p_provider": provider,
                "p_external_org_id": external_org_id,
                "p_sync_key": key,
                "p_approved_version": version,
                "p_payload_digest": digest,
                "p_connection_id": str(connection_id),
            },
        )
        data = (row or [{}])[0] if isinstance(row, list) else (row or {})
        if not data:
            raise ErpSyncError("The synchronization intent could not be recorded.")
        return SyncIntent(
            attempt_id=_uuid_or_none(data.get("attempt_id")),
            status=str(data.get("status") or "pending"),
            duplicate=bool(data.get("duplicate")),
            correlation_id=_uuid_or_none(data.get("correlation_id")),
            attempt_no=int(data.get("attempt_no") or 1),
            external_bill_id=data.get("external_bill_id") or None,
        )

    async def claim(self, attempt_id: UUID, *, lease_seconds: int = DEFAULT_LEASE_SECONDS) -> SyncClaim | None:
        data = await self._rpc(
            "ticket25_claim_erp_sync",
            {"p_attempt_id": str(attempt_id), "p_lease_seconds": lease_seconds},
        )
        row = (data or [{}])[0] if isinstance(data, list) else (data or {})
        if not row.get("claimed"):
            return None
        return SyncClaim(
            attempt_id=_uuid_or_none(row["attempt_id"]),
            org_id=_uuid_or_none(row["org_id"]),
            document_id=_uuid_or_none(row["document_id"]),
            provider=str(row["provider"]),
            external_org_id=row.get("external_org_id"),
            sync_key=str(row["sync_key"]),
            approved_version=str(row["approved_version"]),
            payload_digest=str(row["payload_digest"]),
            correlation_id=_uuid_or_none(row["correlation_id"]),
            attempt_no=int(row.get("attempt_no") or 1),
            lease_token=_uuid_or_none(row["lease_token"]),
            submitted_at=row.get("submitted_at"),
            connection_id=_uuid_or_none(row.get("connection_id")),
        )

    async def settle_success(
        self,
        claim: SyncClaim,
        *,
        external_bill_id: str,
        payment_ready: bool,
    ) -> dict[str, Any]:
        return await self._settle(
            claim,
            outcome="succeeded",
            external_bill_id=external_bill_id,
            payment_ready=payment_ready,
        )

    async def settle_failure(
        self,
        claim: SyncClaim,
        *,
        error_code: str,
        retryable: bool,
        retry_after_seconds: int | None = None,
    ) -> dict[str, Any]:
        return await self._settle(
            claim,
            outcome="failed",
            error_code=error_code[:120],
            retryable=retryable,
            retry_after_seconds=retry_after_seconds,
        )

    async def settle_ambiguous(self, claim: SyncClaim, *, error_code: str) -> dict[str, Any]:
        return await self._settle(claim, outcome="ambiguous", error_code=error_code[:120])

    async def _settle(
        self,
        claim: SyncClaim,
        *,
        outcome: str,
        external_bill_id: str | None = None,
        error_code: str | None = None,
        retryable: bool = False,
        retry_after_seconds: int | None = None,
        payment_ready: bool = False,
    ) -> dict[str, Any]:
        if outcome == "failed" and retryable and claim.attempt_no >= MAX_ATTEMPTS:
            # Retry exhaustion: stop scheduling and require a human decision
            # instead of looping forever against a provider.
            retryable = False
            error_code = f"{error_code}_exhausted"[:120]

        next_attempt_at = None
        if outcome != "succeeded" and retryable:
            delay = retry_after_seconds or min(
                BACKOFF_BASE_SECONDS * max(1, claim.attempt_no),
                BACKOFF_MAX_SECONDS,
            )
            from datetime import timedelta

            next_attempt_at = (
                datetime.now(UTC) + timedelta(seconds=min(delay, BACKOFF_MAX_SECONDS))
            ).isoformat()
        if outcome != "succeeded" and not retryable:
            retryable = False

        data = await self._rpc(
            "ticket25_settle_erp_sync",
            {
                "p_attempt_id": str(claim.attempt_id),
                "p_lease_token": str(claim.lease_token),
                "p_outcome": outcome,
                "p_external_bill_id": external_bill_id,
                "p_error_code": error_code,
                "p_retryable": retryable,
                "p_next_attempt_at": next_attempt_at,
                "p_payment_ready": payment_ready,
            },
        )
        row = (data or [{}])[0] if isinstance(data, list) else (data or {})
        if not row.get("settled"):
            raise ErpSyncError("The synchronization lease is no longer valid.")
        return row

    async def mark_submission(self, claim: SyncClaim) -> bool:
        """Record that an external create is about to be dispatched.

        This survives a crash or lease expiry, so a later attempt knows the
        provider may already hold the bill and reconciles instead of creating.
        """

        data = await self._rpc(
            "ticket25_mark_submission",
            {"p_attempt_id": str(claim.attempt_id), "p_lease_token": str(claim.lease_token)},
        )
        row = (data or [{}])[0] if isinstance(data, list) else (data or {})
        return bool(row.get("marked"))

    async def grant_payment_ready(self, claim: SyncClaim) -> bool:
        """Grant payment readiness from the stored authorization, not a caller flag."""

        data = await self._rpc(
            "ticket25_grant_payment_ready",
            {"p_attempt_id": str(claim.attempt_id)},
        )
        row = (data or [{}])[0] if isinstance(data, list) else (data or {})
        return bool(row.get("granted"))

    async def recover_stale(self, *, limit: int = 25) -> list[dict[str, Any]]:
        data = await self._rpc(
            "ticket25_recover_stale_erp_sync", {"p_limit": limit}
        )
        rows = data if isinstance(data, list) else []
        if rows:
            logger.warning("erp_sync_leases_recovered count=%s", len(rows))
        return rows

    async def history(self, *, org_id: UUID, document_id: UUID) -> list[dict[str, Any]]:
        """Tenant-scoped, sanitized attempt history for Ticket 39 reads."""

        rows = (
            await execute(
                self.db.table("erp_sync_attempts")
                .select(
                    "id,provider,status,attempt_no,error_code,retryable,external_bill_id,"
                    "correlation_id,created_at,started_at,finished_at,next_attempt_at,"
                    "approved_version,payload_digest,connection_id"
                )
                .eq("org_id", str(org_id))
                .eq("document_id", str(document_id))
                .order("created_at", desc=True)
                .limit(50)
            )
        ).data or []
        return list(rows)
