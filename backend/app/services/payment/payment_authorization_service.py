"""
============================================================
Payment Authorization Service

Answers a different question than the bill-approval workflow:
"Is this already-approved bill authorized to be paid *now*?"

Runs the checks the video calls out explicitly — vendor blocked,
missing W-9/compliance doc, pending bank-account change, manual
payment hold, unresolved matching/coding exceptions — and blocks
payment release when any of them fail. A privileged user
(permission-gated at the router) can override a block, which is
recorded with who/when/why for the audit trail.

This intentionally does not decide *when* to run — callers
(BillSyncWorker, or a manual re-check endpoint) call evaluate()
whenever they want the authorization recomputed.
============================================================
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from app.core.enum.ap import (
    APExceptionStatus,
    InvoiceAPStatus,
    PaymentAuthorizationStatus,
)
from app.core.supabase import get_supabase
from app.models.domain.ap import PaymentAuthorization
from app.repositories.ap.exception_repository import InvoiceExceptionRepository
from app.repositories.ap.payment_authorization_repository import (
    PaymentAuthorizationRepository,
)
from app.repositories.document.vendor_repository import VendorRepository
from app.core.db import execute

# Any of these fail the payment outright, regardless of everything else.
_HARD_BLOCK_CHECKS = {
    "bill_approved",
    "vendor_not_blocked",
    "w9_on_file",
    "bank_verified",
    "no_payment_hold",
    # A waiver made about evidence that has since changed must never authorise a payment.
    "waivers_current",
}


def _read(record, key, default=None):
    """Read a field from either a domain model or a raw database row."""
    if record is None:
        return default
    if isinstance(record, dict):
        return record.get(key, default)
    return getattr(record, key, default)


def _status_value(status):
    return getattr(status, "value", status)


class PaymentAuthorizationService:
    def __init__(
        self,
        db=None,
        repository: PaymentAuthorizationRepository | None = None,
        vendors: VendorRepository | None = None,
        exceptions: InvoiceExceptionRepository | None = None,
    ) -> None:
        self.db = db or get_supabase()
        self.repository = repository or PaymentAuthorizationRepository()
        self.vendors = vendors or VendorRepository()
        self.exceptions = exceptions or InvoiceExceptionRepository()

    # =========================================================
    # Evaluate
    # =========================================================

    async def evaluate(
        self, *, org_id: UUID, document_id: UUID
    ) -> PaymentAuthorization:

        doc = (
            await execute(
                self.db.table("documents")
                .select(
                    "id,ap_status,total_amount,vendor_id,currency,"
                    "approved_financial_version,ap_processing_generation"
                )
                .eq("org_id", str(org_id))
                .eq("id", str(document_id))
                .limit(1)
            )
        ).data

        if not doc:
            raise ValueError(f"Document {document_id} was not found.")

        doc = doc[0]
        doc["waiver_evidence_digest"] = await self._waiver_evidence_digest(
            org_id, document_id
        )

        vendor = None
        if doc.get("vendor_id"):
            vendor = await self.vendors.get(UUID(doc["vendor_id"]))

        open_exceptions = await self.exceptions.list_by_document(org_id, document_id)
        exception_statuses = [
            _status_value(_read(exception, "status"))
            for exception in open_exceptions
            if _status_value(_read(exception, "status"))
            in (APExceptionStatus.OPEN.value, APExceptionStatus.IN_REVIEW.value)
        ]
        # A waiver is a decision about specific evidence (owner decision 2). If the bill, its lines,
        # its codings or its allocations changed after the waiver, that decision no longer covers
        # what is being authorized — say so instead of counting a stale waive as "no exceptions".
        stale_waivers = self._stale_waiver_rows(doc, open_exceptions)

        status, reasons, checks = self._evaluate_checks(
            doc, vendor, exception_statuses, stale_waivers
        )

        payload = {
            "status": status.value,
            "blocked_reasons": reasons,
            "checks": checks,
        }
        if status == PaymentAuthorizationStatus.AUTHORIZED:
            payload["authorized_at"] = datetime.now(UTC).isoformat()

        updated = await self.repository.upsert(org_id, document_id, payload)
        if updated is None:
            raise RuntimeError(
                f"Failed to record payment authorization for {document_id}."
            )
        return updated

    async def _waiver_evidence_digest(self, org_id: UUID, document_id: UUID) -> str:
        """The evidence a waiver is bound to (header + line items), read from the database.

        Deliberately not the approval digest: that one also covers codings and allocations, which
        legitimately change after a reviewer waives a price or quantity variance.
        """

        try:
            result = await execute(
                self.db.rpc(
                    "ticket52_waiver_evidence_digest",
                    {"p_org_id": str(org_id), "p_document_id": str(document_id)},
                )
            )
        except Exception as exc:  # noqa: BLE001 - the function may predate this release
            if getattr(exc, "code", None) in {"42883", "PGRST202"} or "does not exist" in str(exc):
                # Older schema: there is no evidence digest, so a waiver cannot be proven current.
                return ""
            raise
        data = result.data
        if isinstance(data, list):
            data = data[0] if data else None
        if isinstance(data, dict):
            return str(data.get("digest") or "")
        return ""

    @staticmethod
    def _stale_waiver_rows(doc, exceptions) -> list[object]:
        """Reasons for waivers whose reviewed evidence is no longer the current evidence.

        The database stamps `waiver_financial_version` / `waiver_processing_generation` when an
        exception becomes `waived` or `resolved` (ticket52). Comparing them here means the
        authorization screen and the payment-readiness gate agree, and neither has to trust a
        caller-supplied claim.
        """

        # The waiver is bound to the evidence it was about (header + line items), not to the wider
        # approval digest: codings and allocations legitimately change after a review.
        current_version = str(doc.get("waiver_evidence_digest") or "")
        current_generation = doc.get("ap_processing_generation")
        stale: list[object] = []
        for exception in exceptions or []:
            if _status_value(_read(exception, "status")) not in (
                APExceptionStatus.WAIVED.value,
                APExceptionStatus.RESOLVED.value,
            ):
                continue
            waived_version = str(_read(exception, "waiver_financial_version") or "")
            waived_generation = _read(exception, "waiver_processing_generation")
            version_moved = bool(current_version) and waived_version != current_version
            generation_moved = (
                current_generation is not None and waived_generation is not None
                and int(waived_generation) != int(current_generation)
            )
            if version_moved or generation_moved:
                stale.append(exception)
        return stale

    @staticmethod
    def _evaluate_checks(doc, vendor, exception_statuses: list[str], stale_waivers=()):
        """Compute the authorization decision from already-loaded data.

        Shared by the single-document ``evaluate`` and the batched queue so both
        paths apply exactly the same rules.
        """

        checks: dict[str, bool] = {}
        reasons: list[str] = []

        bill_approved = doc.get("ap_status") in {
            InvoiceAPStatus.APPROVED.value,
            InvoiceAPStatus.SYNCING_TO_ERP.value,
            InvoiceAPStatus.PAYMENT_READY.value,
            InvoiceAPStatus.PAID.value,
            InvoiceAPStatus.RECONCILED.value,
        }
        checks["bill_approved"] = bill_approved
        if not bill_approved:
            reasons.append("Bill has not completed approval.")

        vendor_blocked = bool(_read(vendor, "is_blocked"))
        checks["vendor_not_blocked"] = not vendor_blocked
        if vendor_blocked:
            blocked_reason = _read(vendor, "blocked_reason")
            reasons.append(
                f"Vendor is blocked{f': {blocked_reason}' if blocked_reason else '.'}"
            )

        requires_w9 = bool(_read(vendor, "requires_w9"))
        w9_on_file = bool(_read(vendor, "w9_on_file"))
        checks["w9_on_file"] = not (
            vendor is not None and requires_w9 and not w9_on_file
        )
        if vendor is not None and requires_w9 and not w9_on_file:
            reasons.append("Vendor W-9 is required and not on file.")

        # Support both the legacy verified-bank metadata and the newer
        # provider-tokenized account contract. Never require/store raw account or routing numbers.
        vendor_metadata = _read(vendor, "metadata") or {}
        verified_at = _read(vendor, "bank_change_verified_at")
        bank_verified = bool(
            vendor is not None
            and (
                (_read(vendor, "bank_provider_account_id") and verified_at)
                or (_read(vendor, "bank_account_hash") and verified_at)
                or (
                    (
                        vendor_metadata.get("bank_provider_account_id")
                        or vendor_metadata.get("provider_account_id")
                    )
                    and (
                        vendor_metadata.get("payment_verified_at")
                        or vendor_metadata.get("bank_change_verified_at")
                    )
                )
            )
            and not _read(vendor, "bank_change_pending")
        )
        checks["bank_verified"] = bank_verified
        if not bank_verified:
            reasons.append(
                "Vendor payment details have not been verified. Confirm the provider-managed bank account before releasing payment."
            )

        payment_hold = bool(_read(vendor, "payment_hold"))
        checks["no_payment_hold"] = not payment_hold
        if payment_hold:
            reasons.append(
                _read(vendor, "payment_hold_reason")
                or "Vendor is on a manual payment hold."
            )

        checks["exceptions_cleared"] = not exception_statuses
        if exception_statuses:
            reasons.append(
                f"{len(exception_statuses)} unresolved invoice exception(s)."
            )

        # A stale waiver is a decision about evidence that no longer exists. It is reported as its
        # own reason, and it fails the same check an open exception fails — never silently ignored.
        checks["waivers_current"] = not stale_waivers
        if stale_waivers:
            reasons.append(
                f"{len(stale_waivers)} exception waiver(s) were made about different evidence; "
                "review the exception again."
            )

        failed_checks = {name for name, passed in checks.items() if not passed}
        hard_blocked = bool(failed_checks & _HARD_BLOCK_CHECKS)

        if hard_blocked:
            status = PaymentAuthorizationStatus.BLOCKED
        elif failed_checks:
            status = PaymentAuthorizationStatus.NEEDS_REVIEW
        else:
            status = PaymentAuthorizationStatus.AUTHORIZED

        return status, reasons, checks

    # =========================================================
    # Override
    # =========================================================

    async def override(
        self,
        *,
        org_id: UUID,
        document_id: UUID,
        actor_id: UUID,
        reason: str,
    ) -> PaymentAuthorization:

        if not reason or not reason.strip():
            raise ValueError("An override reason is required.")

        existing = await self.repository.get_by_document(org_id, document_id)
        if existing is None:
            existing = await self.evaluate(org_id=org_id, document_id=document_id)

        if existing.status == PaymentAuthorizationStatus.AUTHORIZED:
            raise ValueError("This payment is already authorized; no override needed.")

        updated = await self.repository.override_with_audit(
            org_id=org_id,
            document_id=document_id,
            actor_id=actor_id,
            reason=reason.strip(),
        )

        if updated is None:
            raise RuntimeError(
                f"Failed to override payment authorization for {document_id}."
            )

        return updated

    # =========================================================
    # Queue
    # =========================================================

    async def list_queue(self, org_id: UUID) -> list[dict]:
        """
        Documents that have cleared bill approval and are waiting on
        payment release, each annotated with its current authorization
        status (evaluated lazily if it hasn't been computed yet).

        The queue used to run ``get_by_document`` per row and, for rows with no
        stored authorization, a full ``evaluate`` (several more queries). Both
        are now batched: authorizations are read once, and any missing decisions
        are computed from one vendor query and one exception query.
        """

        rows = (
            await execute(
                self.db.table("documents")
                .select(
                    "id,vendor_id,vendor_name,total_amount,currency,document_number,due_date,ap_status,erp_bill_id"
                )
                .eq("org_id", str(org_id))
                .eq("ap_status", InvoiceAPStatus.PAYMENT_READY.value)
                .order("due_date")
            )
        ).data or []

        if not rows:
            return []

        document_ids = [str(row["id"]) for row in rows]
        authorizations = await self.repository.list_by_documents(org_id, document_ids)
        auth_by_document = {str(auth.document_id): auth for auth in authorizations}

        missing = [row for row in rows if str(row["id"]) not in auth_by_document]
        if missing:
            vendor_ids = sorted(
                {str(row.get("vendor_id")) for row in missing if row.get("vendor_id")}
            )
            vendor_rows = []
            if vendor_ids:
                vendor_rows = (
                    await execute(
                        self.db.table("vendors")
                        .select("*")
                        .eq("org_id", str(org_id))
                        .in_("id", vendor_ids)
                    )
                ).data or []
            vendors_by_id = {str(vendor["id"]): vendor for vendor in vendor_rows}

            missing_ids = [str(row["id"]) for row in missing]
            # Open exceptions block; waived/resolved ones must still be current, so their evidence
            # columns come back with them and the same rule as `evaluate` is applied here — the
            # queue writes authorizations too, so it cannot be the lenient path.
            exception_rows = (
                await execute(
                    self.db.table("invoice_exceptions")
                    .select("document_id,status,exception_type,waiver_financial_version,"
                            "waiver_processing_generation")
                    .eq("org_id", str(org_id))
                    .in_("document_id", missing_ids)
                )
            ).data or []
            exceptions_by_document: dict[str, list[str]] = {}
            stale_by_document: dict[str, list[object]] = {}
            for exception in exception_rows:
                document_key = str(exception.get("document_id"))
                status_value = str(exception.get("status"))
                if status_value in (
                    APExceptionStatus.OPEN.value,
                    APExceptionStatus.IN_REVIEW.value,
                ):
                    exceptions_by_document.setdefault(document_key, []).append(status_value)
            for row in missing:
                document_key = str(row["id"])
                stale_by_document[document_key] = self._stale_waiver_rows(
                    row,
                    [
                        exception
                        for exception in exception_rows
                        if str(exception.get("document_id")) == document_key
                    ],
                )

            for row in missing:
                row["waiver_evidence_digest"] = await self._waiver_evidence_digest(
                    org_id, UUID(str(row["id"]))
                )

            now = datetime.now(UTC).isoformat()
            pending: list[tuple[str, dict]] = []
            for row in missing:
                document_id = str(row["id"])
                status, reasons, checks = self._evaluate_checks(
                    row,
                    vendors_by_id.get(str(row.get("vendor_id") or "")),
                    exceptions_by_document.get(document_id, []),
                    stale_by_document.get(document_id, []),
                )
                payload = {
                    "status": status.value,
                    "blocked_reasons": reasons,
                    "checks": checks,
                }
                if status == PaymentAuthorizationStatus.AUTHORIZED:
                    payload["authorized_at"] = now
                pending.append((document_id, payload))

            saved = await self.repository.upsert_many(org_id, pending)
            for authorization in saved:
                auth_by_document[str(authorization.document_id)] = authorization
            decision_by_document = {
                document_id: payload for document_id, payload in pending
            }
        else:
            decision_by_document = {}

        queue = []
        for row in rows:
            auth = auth_by_document.get(str(row["id"]))
            if auth is None:
                # The bulk upsert did not return this row (for example a
                # concurrent delete). The decision for it was already computed
                # in this pass from the same document, vendor and exception
                # data, so reuse it instead of re-running evaluate() per row.
                decision = decision_by_document.get(str(row["id"]))
                if decision is not None:
                    queue.append(
                        {
                            "document_id": row["id"],
                            "vendor_name": row.get("vendor_name"),
                            "amount": row.get("total_amount"),
                            "currency": row.get("currency"),
                            "document_number": row.get("document_number"),
                            "due_date": row.get("due_date"),
                            "erp_bill_id": row.get("erp_bill_id"),
                            "authorization_status": decision["status"],
                            "blocked_reasons": decision["blocked_reasons"],
                        }
                    )
                    continue
                auth = await self.evaluate(org_id=org_id, document_id=UUID(row["id"]))
            queue.append(
                {
                    "document_id": row["id"],
                    "vendor_name": row.get("vendor_name"),
                    "amount": row.get("total_amount"),
                    "currency": row.get("currency"),
                    "document_number": row.get("document_number"),
                    "due_date": row.get("due_date"),
                    "erp_bill_id": row.get("erp_bill_id"),
                    "authorization_status": auth.status,
                    "blocked_reasons": auth.blocked_reasons,
                }
            )
        return queue
