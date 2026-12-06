"""Ticket 39 — tenant-scoped accounting synchronization history and retry.

One durable store (`erp_sync_attempts`) backs every read here; nothing is
duplicated and no second history exists. Reads are tenant-scoped by the caller's
organization context and by RLS. Retry is a *request*: it re-runs the existing
worker path for an eligible invoice, and the worker still reconciles against the
provider before any external create.

Never returned: provider payloads, provider responses, tokens, credentials or raw
error text. Only internal error codes and application-authored messages.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.context.organization import OrganizationContext
from app.core.authorization import require_permission
from app.core.db import execute
from app.core.enum.ap import InvoiceAPStatus
from app.core.ocm import get_org_context
from app.core.permissions import MANAGE_FINANCE, VIEW_FINANCE
from app.core.supabase import get_supabase

router = APIRouter(
    prefix="/ap/erp-sync",
    tags=["AP ERP synchronization"],
)

# Attempt states, as the worker and the recovery sweep write them.
#
# `TERMINAL_STATES` is "this attempt will not progress by itself" — it includes success,
# because a succeeded attempt needs nothing further. Reporting that set as *failure* was the
# defect: a successfully synchronized invoice was returned with `terminally_failed: true`
# (Phase G1). Failure and terminality are different questions and now have different sets.
RETRYABLE_STATES = {"failed"}
#: States in which an attempt will not progress without an operator action.
TERMINAL_STATES = {"succeeded", "failed", "ambiguous", "abandoned"}
#: Terminal states that represent a bad outcome. `succeeded` is terminal but is not a
#: failure, which is the defect this set exists to prevent (Phase G1).
FAILED_TERMINAL_STATES = {"failed", "ambiguous", "abandoned"}
#: An unknown provider outcome needs reconciliation before anything else.
RECONCILIATION_STATES = {"ambiguous"}
#: States that make a new retry request meaningless: it succeeded, or it must be reconciled.
RETRY_BLOCKING_STATES = {"succeeded", "ambiguous"}
ACTIVE_STATES = {"pending", "claimed"}

#: A retry request runs the existing worker inline. It is bounded so a slow provider cannot
#: hold the HTTP request open indefinitely; the attempt keeps its lease and the recovery
#: sweep reclaims it if the worker was stopped mid-flight.
RETRY_TIMEOUT_SECONDS = 20.0

#: Safe, application-authored descriptions. Provider text never reaches a client.
FAILURE_DESCRIPTIONS = {
    "provider_unavailable": "The accounting provider could not be reached. The invoice stays approved and can be retried.",
    "provider_rejected": "The accounting provider rejected the bill. Correct the invoice or the connection, then retry.",
    "provider_outcome_unknown": "The provider outcome is unknown. Reconcile the bill in the accounting system before retrying.",
    "payload_reconciliation_failed": "The approved amounts do not reconcile with the bill to be created. No bill was created.",
    "duplicate_external_bill": "More than one matching bill exists in the accounting system. Reconcile them before retrying.",
    "lease_expired": "The synchronization was interrupted and was requeued automatically.",
    # The worker refuses to submit an invoice whose approval predates financial versioning,
    # or whose amounts changed after approval (INV-F35). Nothing was sent to the provider, so
    # the answer is "re-approve", not "retry".
    "approval_version_missing": "This invoice was approved before its amounts were versioned. Re-approve it, then synchronize again.",
    "approval_version_changed": "The invoice changed after it was approved. Nothing was submitted; re-approve it, then synchronize again.",
}

#: Machine-readable refusal codes, so a client never has to parse prose to decide whether a
#: retry button belongs on screen.
RETRY_REFUSAL = "SYNC_RETRY_REFUSED"


class AttemptView(BaseModel):
    attempt_id: UUID
    provider: str
    state: str
    attempt_number: int
    correlation_id: UUID | None = None
    document_id: UUID
    external_bill_id: str | None = None
    error_code: str | None = None
    message: str | None = None
    retryable: bool
    retry_blocked_reason: str | None = None
    next_attempt_at: datetime | None = None
    created_at: datetime | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None


class CurrentStatus(BaseModel):
    document_id: UUID
    invoice_status: str
    external_bill_id: str | None = None
    latest_state: str
    attempt_count: int
    retryable: bool
    terminally_failed: bool
    reconciliation_required: bool


class HistoryPage(BaseModel):
    items: list[AttemptView]
    next_cursor: str | None = None
    total: int | None = None


class RetryResponse(BaseModel):
    document_id: UUID
    requested: bool
    reason: str
    attempt_id: UUID | None = None


def _safe_message(code: str | None) -> str | None:
    if not code:
        return None
    if code in FAILURE_DESCRIPTIONS:
        return FAILURE_DESCRIPTIONS[code]
    if code.endswith("_exhausted"):
        base = code[: -len("_exhausted")]
        described = FAILURE_DESCRIPTIONS.get(base)
        return (
            f"{described} Automatic retries stopped; request one more attempt when the cause "
            "is corrected."
            if described
            else "The synchronization failed repeatedly and automatic retries stopped. "
            "Correct the cause, then retry."
        )
    return "The synchronization did not complete."


def _refusal(code: str, message: str) -> HTTPException:
    """A retry refusal the client can act on without reading the sentence."""

    return HTTPException(
        status_code=409,
        detail={"code": code, "message": message},
    )


def _blocked_reason(row: dict) -> str | None:
    """Why a retry is refused, or ``None`` when one may be requested.

    The sentences are the human half of every entry in the eligibility matrix; the codes
    returned beside them are the machine half.
    """

    state = str(row.get("status") or "")
    if state == "succeeded":
        return "This synchronization already succeeded."
    if state == "ambiguous":
        return "Ambiguous outcomes must be reconciled in the accounting system first."
    if state in ACTIVE_STATES:
        return "This synchronization is already running."
    if not row.get("retryable"):
        return "This failure is not retryable; correct the invoice first."
    next_at = row.get("next_attempt_at")
    if isinstance(next_at, str) and next_at:
        try:
            if datetime.fromisoformat(next_at.replace("Z", "+00:00")) > datetime.now(UTC):
                return "Retry is scheduled; the worker will pick it up after the backoff."
        except ValueError:
            pass
    return None


def _refusal_code(row: dict) -> str:
    """The stable code for a refused retry, derived from the same state as the message."""

    state = str(row.get("status") or "")
    if state == "succeeded":
        return "ALREADY_SYNCHRONIZED"
    if state == "ambiguous":
        return "RECONCILIATION_REQUIRED"
    if state in ACTIVE_STATES:
        return "SYNC_IN_PROGRESS"
    if not row.get("retryable"):
        return "RETRY_NOT_ALLOWED"
    return "BACKOFF_ACTIVE"


def _view(row: dict) -> AttemptView:
    return AttemptView(
        attempt_id=row["id"],
        provider=row["provider"],
        state=row["status"],
        attempt_number=int(row.get("attempt_no") or 1),
        correlation_id=row.get("correlation_id"),
        document_id=row["document_id"],
        external_bill_id=row.get("external_bill_id"),
        error_code=row.get("error_code"),
        message=_safe_message(row.get("error_code")),
        retryable=bool(row.get("retryable")) and str(row.get("status")) in RETRYABLE_STATES,
        retry_blocked_reason=_blocked_reason(row),
        next_attempt_at=row.get("next_attempt_at"),
        created_at=row.get("created_at"),
        started_at=row.get("started_at"),
        finished_at=row.get("finished_at"),
    )


COLUMNS = (
    "id,org_id,document_id,provider,status,attempt_no,correlation_id,external_bill_id,"
    "error_code,retryable,next_attempt_at,created_at,started_at,finished_at"
)


def _db():
    return get_supabase()


def _encode_cursor(row: dict) -> str:
    """`<created_at ISO-8601>|<attempt id>`, the pair the next page resumes after."""

    created = row["created_at"]
    if not isinstance(created, str):
        created = created.isoformat()
    return f"{created}|{row['id']}"


def _decode_cursor(cursor: str) -> tuple[datetime, str]:
    """Parse a keyset cursor; reject anything that is not exactly one timestamp and one id."""

    created_part, _, id_part = cursor.partition("|")
    if not id_part:
        # A pre-keyset cursor carried only the timestamp. It is still accepted, and the
        # caller that produced it keeps working, but a tie can still be skipped — which is
        # why new responses never emit this form.
        try:
            return datetime.fromisoformat(created_part), "ffffffff-ffff-ffff-ffff-ffffffffffff"
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid cursor.") from None
    try:
        return datetime.fromisoformat(created_part), str(UUID(id_part))
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Invalid cursor.") from None


@router.get("", response_model=HistoryPage)
async def list_sync_history(
    ctx: OrganizationContext = Depends(get_org_context),
    _perm: None = Depends(require_permission(VIEW_FINANCE)),
    document_id: UUID | None = Query(default=None),
    provider: str | None = Query(default=None, pattern="^(xero|quickbooks)$"),
    state: str | None = Query(default=None, pattern="^(pending|claimed|succeeded|failed|ambiguous|abandoned)$"),
    limit: int = Query(default=25, ge=1, le=100),
    cursor: str | None = Query(default=None),
):
    """Bounded, tenant-scoped history with stable cursor pagination."""

    query = _db().table("erp_sync_attempts").select(COLUMNS).eq("org_id", str(ctx.org_id))
    if document_id:
        query = query.eq("document_id", str(document_id))
    if provider:
        query = query.eq("provider", provider)
    if state:
        query = query.eq("status", state)
    if cursor:
        created, attempt_id = _decode_cursor(cursor)
        # A keyset cursor, not a timestamp filter: two attempts created in the same instant
        # share a `created_at`, and filtering on it alone skipped one of them between pages
        # (Phase G3). The identifier is the tie-breaker, and it is unique.
        query = query.or_(
            f"created_at.lt.{created.isoformat()},"
            f"and(created_at.eq.{created.isoformat()},id.lt.{attempt_id})"
        )
    rows = (
        await execute(
            query.order("created_at", desc=True).order("id", desc=True).limit(limit + 1)
        )
    ).data or []

    page = rows[:limit]
    next_cursor = (
        _encode_cursor(page[-1]) if len(rows) > limit else None
    )
    return HistoryPage(items=[_view(row) for row in page], next_cursor=next_cursor)


@router.get("/documents/{document_id}", response_model=CurrentStatus)
async def current_sync_status(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _perm: None = Depends(require_permission(VIEW_FINANCE)),
):
    document = (
        await execute(
            _db().table("documents")
            .select("id,org_id,ap_status,erp_bill_id,erp_sync_error")
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(document_id))
            .limit(1)
        )
    ).data or []
    if not document:
        # Foreign and absent documents deny identically.
        raise HTTPException(status_code=404, detail="Invoice not found.")
    doc = document[0]

    # The latest attempt drives the status fields; the count is a separate, exact question.
    # Reading at most 50 rows and returning `len(rows)` reported "50" for a document with
    # 80 attempts (Phase G2), so the count is asked of the database instead.
    latest_rows = (
        await execute(
            _db().table("erp_sync_attempts")
            .select(COLUMNS)
            .eq("org_id", str(ctx.org_id))
            .eq("document_id", str(document_id))
            .order("created_at", desc=True)
            .limit(1)
        )
    ).data or []
    latest = latest_rows[0] if latest_rows else None

    counted = await execute(
        _db().table("erp_sync_attempts")
        .select("id", count="exact")
        .eq("org_id", str(ctx.org_id))
        .eq("document_id", str(document_id))
        .limit(1)
    )
    attempt_count = int(getattr(counted, "count", 0) or 0)

    latest_state = str(latest.get("status")) if latest else "not_requested"
    return CurrentStatus(
        document_id=document_id,
        invoice_status=str(doc.get("ap_status")),
        external_bill_id=doc.get("erp_bill_id"),
        latest_state=latest_state,
        attempt_count=attempt_count,
        retryable=bool(latest and _view(latest).retryable),
        # Success is terminal but is not a failure. Only a terminal *failure* sets this.
        terminally_failed=latest_state in FAILED_TERMINAL_STATES,
        reconciliation_required=latest_state in RECONCILIATION_STATES,
    )


@router.get("/{attempt_id}", response_model=AttemptView)
async def attempt_detail(
    attempt_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _perm: None = Depends(require_permission(VIEW_FINANCE)),
):
    rows = (
        await execute(
            _db().table("erp_sync_attempts")
            .select(COLUMNS)
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(attempt_id))
            .limit(1)
        )
    ).data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Synchronization attempt not found.")
    return _view(rows[0])


@router.post("/documents/{document_id}/retry", response_model=RetryResponse)
async def request_retry(
    document_id: UUID,
    ctx: OrganizationContext = Depends(get_org_context),
    _perm: None = Depends(require_permission(MANAGE_FINANCE)),
):
    """Ask for one more synchronization attempt.

    The request is idempotent: it re-runs the existing worker path, which enqueues
    with the same deterministic identity and reconciles with the provider before
    any create. It cannot bypass approval, an active claim, a terminal success or
    an ambiguous outcome.
    """

    document = (
        await execute(
            _db().table("documents")
            .select("id,org_id,ap_status,ap_enabled,erp_bill_id")
            .eq("org_id", str(ctx.org_id))
            .eq("id", str(document_id))
            .limit(1)
        )
    ).data or []
    if not document:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    doc = document[0]

    if not bool(doc.get("ap_enabled")) or str(doc.get("ap_status")) != InvoiceAPStatus.APPROVED.value:
        raise _refusal(
            "NOT_APPROVED", "Only an approved invoice can request a synchronization retry."
        )
    if doc.get("erp_bill_id"):
        raise _refusal("ALREADY_SYNCHRONIZED", "This invoice is already synchronized.")

    attempts = (
        await execute(
            _db().table("erp_sync_attempts")
            .select(COLUMNS)
            .eq("org_id", str(ctx.org_id))
            .eq("document_id", str(document_id))
            .order("created_at", desc=True)
            .limit(1)
        )
    ).data or []
    if attempts:
        latest = attempts[0]
        blocked = _blocked_reason(latest)
        if blocked:
            raise _refusal(_refusal_code(latest), blocked)

    # Reuse the worker path; it owns the enqueue and the provider call. The wait is bounded
    # so a slow provider cannot hold the request open: the attempt keeps its lease and the
    # recovery sweep reclaims it if this coroutine is cancelled mid-flight.
    import asyncio

    from app.workers.bill_sync_worker import BillSyncWorker

    try:
        result = await asyncio.wait_for(
            BillSyncWorker().execute(document_id=document_id),
            timeout=RETRY_TIMEOUT_SECONDS,
        )
    except (asyncio.TimeoutError, TimeoutError):
        return RetryResponse(
            document_id=document_id,
            requested=True,
            reason=(
                "The synchronization is still running. Check the history for its outcome."
            ),
            attempt_id=None,
        )
    state = str(result.get("status") or "unknown")
    if state not in {"payment_ready", "synced_pending_authorization", "already_synced"}:
        # The worker records the outcome; the client is told it was accepted.
        return RetryResponse(
            document_id=document_id,
            requested=True,
            reason="A synchronization attempt was requested.",
            attempt_id=None,
        )

    refreshed = (
        await execute(
            _db().table("erp_sync_attempts")
            .select("id")
            .eq("org_id", str(ctx.org_id))
            .eq("document_id", str(document_id))
            .order("created_at", desc=True)
            .limit(1)
        )
    ).data or []
    return RetryResponse(
        document_id=document_id,
        requested=True,
        reason="Synchronization completed.",
        attempt_id=refreshed[0]["id"] if refreshed else None,
    )
