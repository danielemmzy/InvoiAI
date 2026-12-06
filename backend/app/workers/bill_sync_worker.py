"""Approved-bill write-back worker (Tickets 25 and 39).

Flow, in order:

1. Read the invoice and confirm it is approved and AP-enabled.
2. Resolve the provider and build/reconcile the financial payload (no I/O).
3. Persist a durable synchronization intent through an audited RPC — this is the
   first write and it happens **before** any provider call (INV-F01, INV-F02).
4. Claim the intent under a fenced lease.
5. Pre-flight reconciliation: adopt exactly one existing bill, create on zero,
   stop on ambiguity.
6. Submit once, then settle through the audited RPC.
7. Re-evaluate payment authorization; payment readiness is only granted inside
   the settlement RPC when the invoice is still eligible.

The worker never writes invoice state directly and never blindly retries an
uncertain create.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from app.core.enum.ap import InvoiceAPStatus
from app.core.observability import record_approval_bridge, record_provider_sync
from app.core.supabase import get_supabase
from app.services.ap.financial_record import (
    IncompleteFinancialRecord,
    ReauthorizationRequired,
    assert_document_is_approvable,
)
from app.services.ap.erp_sync_service import (
    ErpSyncError,
    ErpSyncPayloadError,
    ErpSyncService,
    approved_version,
)
from app.services.ap.provider.accounting_provider import (
    AccountingProviderError,
    get_accounting_provider,
)
from app.services.payment.payment_authorization_service import (
    PaymentAuthorizationService,
)
from app.workers.base import BaseWorker
from app.core.db import execute

logger = logging.getLogger(__name__)

# Error codes are ours, never provider text: they are persisted and shown.
CODE_UNAVAILABLE = "provider_unavailable"
CODE_REJECTED = "provider_rejected"
CODE_AMBIGUOUS = "provider_outcome_unknown"
CODE_MISMATCH = "payload_reconciliation_failed"
CODE_DUPLICATE = "duplicate_external_bill"
CODE_VERSION_MISSING = "approval_version_missing"


class BillSyncWorker(BaseWorker):
    name = "bill-sync-worker"

    def __init__(self, db=None):
        super().__init__()
        self.db = db or get_supabase()
        self.sync = ErpSyncService(self.db)

    async def run(self, *, document_id: UUID):
        rows = (
            (await execute(self.db.table("documents")
            # The deployed `documents` table has no `approved_at`; approval evidence is
            # `approved_financial_version` plus the `approval_history` row the RPC writes.
            # Selecting a column that does not exist made every ERP sync fail with 42P01
            # against the authoritative schema (INV-F77).
            .select("org_id,ap_status,ap_enabled,erp_bill_id,"
                    "approved_financial_version")
            .eq("id", str(document_id))
            .limit(1)))
            .data
            or []
        )
        if not rows:
            return {"status": "not_found"}

        doc = rows[0]
        if not bool(doc.get("ap_enabled")) or doc.get("ap_status") != InvoiceAPStatus.APPROVED.value:
            if doc.get("erp_bill_id"):
                return {"status": "already_synced", "erp_bill_id": doc["erp_bill_id"]}
            return {"status": "not_eligible"}

        org_id = UUID(str(doc["org_id"]))

        # Approval evidence must name the version being submitted. A digest alone
        # is a sync identity, not authorization: if the invoice changed (or was
        # approved before the version column existed and was never backfilled),
        # nothing is submitted — and no provider work is attempted at all.
        # Fail closed rather than synchronizing an unbounded invoice (INV-F35).
        authorized = doc.get("approved_financial_version")
        if not authorized:
            record_provider_sync(provider="unknown", result="failed")
            logger.warning(
                "bill_sync_approval_version_missing document=%s", document_id
            )
            return {"status": "not_eligible", "code": CODE_VERSION_MISSING}
        current = await self._current_financial_version(org_id, document_id)
        if current != authorized:
            record_provider_sync(provider="unknown", result="failed")
            logger.warning(
                "bill_sync_approval_version_mismatch document=%s", document_id
            )
            return {"status": "not_eligible", "code": CODE_MISMATCH}

        try:
            provider = await get_accounting_provider(org_id, self.db)
            built = await provider.build_bill(org_id=org_id, document_id=document_id)
        except ErpSyncPayloadError:
            record_provider_sync(provider="unknown", result="failed")
            logger.warning("bill_sync_payload_rejected document=%s", document_id)
            return {"status": "rejected", "code": CODE_MISMATCH}
        except AccountingProviderError:
            record_provider_sync(provider="unknown", result="failed")
            return {"status": "not_eligible", "code": CODE_UNAVAILABLE}
        except NotImplementedError:
            record_provider_sync(provider="unknown", result="failed")
            return {"status": "not_eligible", "code": CODE_UNAVAILABLE}

        # The payload build re-reads coding and allocations. Re-derive the
        # version now so a change committed between the check above and the
        # build is refused instead of posted under the earlier approval.
        revalidated = await self._current_financial_version(org_id, document_id)
        if revalidated != authorized:
            record_provider_sync(provider="unknown", result="failed")
            logger.warning(
                "bill_sync_approval_version_changed_during_build document=%s",
                document_id,
            )
            return {"status": "not_eligible", "code": CODE_MISMATCH}

        version = approved_version(document_id=document_id, payload=built["payload"])
        try:
            intent = await self.sync.enqueue(
                org_id=org_id,
                document_id=document_id,
                actor_id=None,
                provider=provider.name,
                external_org_id=built.get("realm_id"),
                payload=built["payload"],
                version=version,
                # The intent is bound to the exact connection that was authorized;
                # a later disconnect or re-point cannot redirect it.
                connection_id=getattr(provider, "connection_id", None),
            )
        except ErpSyncError:
            record_provider_sync(provider=provider.name, result="failed")
            logger.warning("bill_sync_intent_rejected document=%s", document_id)
            return {"status": "not_eligible", "code": CODE_UNAVAILABLE}

        if intent.external_bill_id:
            return {"status": "already_synced", "erp_bill_id": intent.external_bill_id}

        claim = await self.sync.claim(intent.attempt_id)
        if claim is None:
            return {"status": "already_claimed"}

        external_id: str | None = None
        submitted = False
        try:
            matches = await provider.find_bills(
                org_id=org_id, document_id=document_id, built=built
            )
            if len(matches) > 1:
                await self._settle(claim, outcome="ambiguous", code=CODE_DUPLICATE, provider=provider)
                return {"status": "ambiguous", "code": CODE_DUPLICATE}
            if matches:
                verified = await self._verify_existing(provider, org_id, built, matches[0])
                if verified is None:
                    await self._settle(claim, outcome="ambiguous", code=CODE_MISMATCH, provider=provider)
                    return {"status": "ambiguous", "code": CODE_MISMATCH}
                # Adopt the single verified bill: the earlier attempt created it
                # and only the local response was lost.
                external_id = verified
            elif getattr(claim, "submission_may_exist", False):
                # A previous attempt already dispatched a create and this lookup
                # proves nothing. Never post again on that basis (INV-F18).
                await self._settle(claim, outcome="ambiguous", code=CODE_AMBIGUOUS, provider=provider)
                return {"status": "ambiguous", "code": CODE_AMBIGUOUS}
            else:
                # Persist the submission evidence before the external mutation.
                await self.sync.mark_submission(claim)
                submitted = True
                external_id = await provider.submit_bill(
                    org_id=org_id,
                    document_id=document_id,
                    built=built,
                    idempotency_key=claim.sync_key,
                )
        except Exception as exc:
            if not submitted:
                # Nothing was sent: a deterministic or transient failure with no
                # external side effect can be retried safely.
                code = CODE_UNAVAILABLE if _is_transient(exc) else CODE_REJECTED
                await self._settle(
                    claim, outcome="failed", code=code, provider=provider,
                    retryable=_is_transient(exc),
                )
                raise

            # A create was in flight. A missing lookup result is NOT proof that it
            # failed — provider index visibility lags and the request may have
            # landed. Reconcile once; otherwise stop for human reconciliation.
            external_id = await self._reconcile(provider, org_id, document_id, built)
            if external_id is None:
                await self._settle(
                    claim, outcome="ambiguous", code=CODE_AMBIGUOUS, provider=provider
                )
                return {"status": "ambiguous", "code": CODE_AMBIGUOUS}
            logger.warning("bill_sync_adopted_after_error document=%s", document_id)

        if not external_id:
            await self._settle(claim, outcome="ambiguous", code=CODE_AMBIGUOUS, provider=provider)
            return {"status": "ambiguous", "code": CODE_AMBIGUOUS}

        try:
            settled = await self.sync.settle_success(
                claim, external_bill_id=external_id, payment_ready=False
            )
        except ErpSyncError:
            # The provider bill may exist (or the bound connection changed). The
            # next attempt reconciles by lookup under the same identity; nothing is
            # retried blindly and no other ledger is ever targeted.
            record_provider_sync(provider=provider.name, result="failed")
            logger.warning("bill_sync_settle_failed document=%s", document_id)
            raise

        record_provider_sync(provider=provider.name, result="success")

        # Payment readiness requires a stored authorization decision. The
        # evaluation persists it; the grant RPC re-reads it inside its own
        # transaction and refuses if it is absent or not authorized.
        try:
            await PaymentAuthorizationService(self.db).evaluate(
                org_id=org_id, document_id=document_id
            )
        except Exception:
            logger.error(
                "Payment authorization evaluation failed for %s", document_id
            )
            return {
                "status": "synced_pending_authorization",
                "erp_bill_id": external_id,
                "payment_released": False,
            }

        try:
            granted = await self.sync.grant_payment_ready(claim)
        except ErpSyncError:
            logger.warning("bill_sync_readiness_grant_failed document=%s", document_id)
            granted = False

        return {
            "status": "payment_ready" if granted else "synced_pending_authorization",
            "erp_bill_id": settled.get("external_bill_id") or external_id,
            "payment_released": False,
        }

    async def _verify_existing(self, provider, org_id, built, external_bill_id: str) -> str | None:
        """Adopt only a bill whose complete financial identity matches.

        Invoice number and supplier alone are not enough: a supplier can reuse a
        number, and a stale bill can carry different money.
        """

        try:
            bill = await provider.get_bill(org_id=org_id, external_bill_id=external_bill_id)
        except Exception:
            # Cannot prove the identity: never adopt on a guess.
            return None
        if not _bill_matches(bill, built):
            return None
        return external_bill_id

    async def _reconcile(self, provider, org_id, document_id, built) -> str | None:
        try:
            matches = await provider.find_bills(
                org_id=org_id, document_id=document_id, built=built
            )
        except Exception:
            return None
        if len(matches) != 1:
            return None
        return await self._verify_existing(provider, org_id, built, matches[0])

    async def _settle(self, claim, *, outcome: str, code: str, provider, retryable: bool = False):
        if outcome == "ambiguous":
            await self.sync.settle_ambiguous(claim, error_code=code)
        else:
            await self.sync.settle_failure(
                claim, error_code=code, retryable=retryable
            )
        record_provider_sync(provider=provider.name, result="failed")

    async def _current_financial_version(self, org_id: UUID, document_id: UUID) -> str | None:
        try:
            result = await assert_document_is_approvable(
                self.db, org_id=org_id, document_id=document_id
            )
        except IncompleteFinancialRecord:
            return None
        return result["version"]

    async def grant_pending_readiness(self, *, limit: int = 25) -> dict[str, int]:
        """Finish a settled synchronization whose readiness grant was lost.

        A crash between settlement and the readiness evaluation leaves an invoice
        that already holds a confirmed bill but is still `approved`. This sweep
        re-evaluates authorization and grants readiness; it never creates a bill.
        """

        rows = (
            (await execute(self.db.table("documents")
            .select("id,org_id")
            .eq("ap_enabled", True)
            .eq("ap_status", InvoiceAPStatus.APPROVED.value)
            .eq("document_type", "invoice")
            .not_.is_("erp_bill_id", None)
            .limit(limit)))
            .data
            or []
        )
        granted = pending = 0
        for row in rows:
            org_id = UUID(str(row["org_id"]))
            document_id = UUID(str(row["id"]))
            attempts = (
                (await execute(self.db.table("erp_sync_attempts")
                .select("id,status,submitted_at")
                .eq("org_id", str(org_id))
                .eq("document_id", str(document_id))
                .eq("status", "succeeded")
                .order("created_at", desc=True)
                .limit(1)))
                .data
                or []
            )
            if not attempts:
                continue
            try:
                from app.services.ap.erp_sync_service import SyncClaim

                claim = SyncClaim(
                    attempt_id=UUID(str(attempts[0]["id"])),
                    org_id=org_id,
                    document_id=document_id,
                    provider="quickbooks",
                    external_org_id=None,
                    sync_key="",
                    approved_version="",
                    payload_digest="",
                    correlation_id=None,
                    attempt_no=1,
                    lease_token=None,
                )
                await PaymentAuthorizationService(self.db).evaluate(
                    org_id=org_id, document_id=document_id
                )
                if await self.sync.grant_payment_ready(claim):
                    granted += 1
                else:
                    pending += 1
            except Exception:
                pending += 1
                logger.warning("bill_sync_readiness_sweep_failed document=%s", document_id)
        return {"granted": granted, "pending": pending}

    async def recover_stale(self, *, limit: int = 25) -> dict[str, int]:
        """Return abandoned leases to the retry queue (Ticket 39)."""

        rows = await self.sync.recover_stale(limit=limit)
        return {"recovered": len(rows)}

    async def repair_approved_without_ap_state(self, *, limit: int = 25) -> dict[str, int]:
        """Re-drive an approval whose AP side effect was interrupted (INV-F32).

        `approvals.py::decide_step` commits the workflow decision and then applies
        the AP side effects in a second call. If that second call fails, the
        workflow is `approved` while the document is not, and the approver was
        told the approval succeeded. This sweep replays *only* the interrupted
        post-decision write for workflows the database already records as
        approved; it never creates an approval and never dispatches a provider
        call (the bill-sync-queue cron owns that).

        The replay is attributed to the actor who actually decided the workflow,
        taken from `approval_history`; when no deciding actor can be established the
        invoice is left untouched and counted as `needs_human` rather than
        fabricating one.
        """

        from app.services.ap.approval_bridge import APApprovalBridge

        rows = (
            (await execute(self.db.table("approval_workflows")
            .select("id,org_id,document_id,status,workflow_type")
            .eq("status", "approved")
            .not_.is_("document_id", None)
            .limit(limit)))
            .data
            or []
        )

        repaired = needs_human = already = 0
        for row in rows:
            if (row.get("workflow_type") or "document") == "payment":
                continue
            org_id = UUID(str(row["org_id"]))
            document_id = UUID(str(row["document_id"]))
            workflow_id = UUID(str(row["id"]))

            documents = (
                (await execute(self.db.table("documents")
                .select("ap_status")
                .eq("org_id", str(org_id))
                .eq("id", str(document_id))
                .limit(1)))
                .data
                or []
            )
            if not documents:
                continue
            if documents[0].get("ap_status") == InvoiceAPStatus.APPROVED.value:
                already += 1
                continue

            actor = await self._approving_actor(org_id=org_id, workflow_id=workflow_id)
            if actor is None:
                needs_human += 1
                record_approval_bridge(result="needs_human")
                logger.warning(
                    "approval_ap_state_unrepaired document=%s workflow=%s",
                    document_id,
                    workflow_id,
                )
                continue

            try:
                await APApprovalBridge(self.db).sync_after_decision(
                    workflow_id=workflow_id,
                    document_id=document_id,
                    actor_id=actor,
                    enqueue_sync=False,
                )
            except ReauthorizationRequired:
                # No recorded financial version means the historical authorization
                # cannot be established. Re-deriving one from current data would
                # present today's record as historically approved.
                needs_human += 1
                record_approval_bridge(result="needs_human")
                logger.warning(
                    "approval_ap_state_reauthorization_required document=%s",
                    document_id,
                )
            except IncompleteFinancialRecord:
                # The record no longer reconciles; approving it silently would be
                # worse than leaving it visibly un-synchronizable.
                needs_human += 1
                record_approval_bridge(result="needs_human")
                logger.warning(
                    "approval_ap_state_incomplete document=%s", document_id
                )
            except Exception:
                record_approval_bridge(result="failed")
                logger.exception(
                    "approval_ap_state_repair_failed document=%s", document_id
                )
            else:
                repaired += 1
                record_approval_bridge(result="repaired")

        return {"repaired": repaired, "needs_human": needs_human, "already": already}

    async def _approving_actor(self, *, org_id: UUID, workflow_id: UUID) -> UUID | None:
        """The member who actually decided the workflow, if it can be established."""

        rows = (
            (await execute(self.db.table("approval_history")
            .select("actor_id,action")
            .eq("org_id", str(org_id))
            .eq("workflow_id", str(workflow_id))
            .eq("action", "approved")
            .order("created_at", desc=True)
            .limit(1)))
            .data
            or []
        )
        actor = (rows[0].get("actor_id") if rows else None) or None
        if actor:
            try:
                return UUID(str(actor))
            except (ValueError, TypeError):
                return None
        return None

    async def run_pending(self, limit: int = 25):
        rows = (
            (await execute(self.db.table("documents")
            .select("id")
            .eq("ap_enabled", True)
            .eq("ap_status", InvoiceAPStatus.APPROVED.value)
            .eq("document_type", "invoice")
            .is_("erp_bill_id", None)
            .limit(limit)))
            .data
            or []
        )
        done = failed = 0
        for row in rows:
            try:
                await self.execute(document_id=UUID(row["id"]))
                done += 1
            except Exception:
                failed += 1
                logger.error("Bill sync failed for %s", row["id"])
        return {"processed": done, "failed": failed}


def _is_transient(exc: Exception) -> bool:
    """A transient failure may be retried; a deterministic one may not."""

    from app.integrations.base.exceptions import (
        APIError,
        RateLimitError,
        TokenExpiredError,
    )

    if isinstance(exc, (TokenExpiredError,)):
        return False
    return isinstance(exc, (RateLimitError, APIError))


def _cents(value: Any) -> int | None:
    from decimal import Decimal, InvalidOperation

    if value in (None, ""):
        return None
    try:
        return int(Decimal(str(value)).quantize(Decimal("0.01")) * 100)
    except (InvalidOperation, ValueError):
        return None


def _bill_matches(bill: dict[str, Any], built: dict[str, Any]) -> bool:
    """Full financial identity check for an adopted external bill."""

    if not isinstance(bill, dict) or not bill:
        return False

    payload = built.get("payload") or {}
    expected_total = sum(
        _cents(line.get("Amount")) or 0 for line in (payload.get("Line") or [])
    )
    actual_total = _cents(bill.get("TotalAmt"))
    if actual_total is None or actual_total != expected_total:
        return False

    expected_currency = (payload.get("CurrencyRef") or {}).get("value")
    actual_currency = (bill.get("CurrencyRef") or {}).get("value")
    if expected_currency and actual_currency and expected_currency != actual_currency:
        return False

    expected_vendor = (payload.get("VendorRef") or {}).get("value")
    actual_vendor = (bill.get("VendorRef") or {}).get("value")
    if expected_vendor and actual_vendor and str(expected_vendor) != str(actual_vendor):
        return False

    return True
