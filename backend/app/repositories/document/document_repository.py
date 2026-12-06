from __future__ import annotations

import logging
from uuid import UUID
from datetime import UTC, datetime, timedelta

from app.core.enum.ap import InvoiceAPStatus
from app.core.enum.database import (
    DocumentStatus,
    PipelineStage,
)
from app.mappers.document_mapper import DocumentMapper
from app.models.domain.document import Document
from app.repositories.base import BaseRepository
from app.repositories.mixins.external_sync import ExternalSyncMixin
from app.core.db import execute, gather_queries


logger = logging.getLogger(__name__)

# Once an invoice enters AP, AP owns the shared processing_* columns. Document
# Intelligence workers (OCR, analysis, embeddings) must not overwrite the label
# and progress the AP page is showing.
AP_OWNED_STATUSES = frozenset(
    status.value
    for status in (
        InvoiceAPStatus.VALIDATING,
        InvoiceAPStatus.MATCHING,
        InvoiceAPStatus.CODING,
        InvoiceAPStatus.MATCH_EXCEPTION,
        InvoiceAPStatus.CODING_EXCEPTION,
        InvoiceAPStatus.AWAITING_APPROVAL,
        InvoiceAPStatus.APPROVED,
        InvoiceAPStatus.SYNCING_TO_ERP,
        InvoiceAPStatus.PAYMENT_READY,
        InvoiceAPStatus.PAID,
        InvoiceAPStatus.RECONCILED,
    )
)


def ap_owns_document_progress(
    *,
    ap_enabled: bool | None,
    ap_status: str | None,
) -> bool:
    """Whether Accounts Payable currently owns the shared progress fields."""
    return bool(ap_enabled) and str(ap_status or "") in AP_OWNED_STATUSES


def should_write_processing_state(
    *,
    ap_enabled: bool | None,
    ap_status: str | None,
    step: str,
) -> bool:
    """Return whether a progress write belongs to the document's owner.

    AP steps (``ap_*``) are always allowed. Everything else is Document
    Intelligence progress and is dropped while AP owns the invoice.
    """
    if step.startswith("ap_"):
        return True
    return not ap_owns_document_progress(ap_enabled=ap_enabled, ap_status=ap_status)



class DocumentRepository(BaseRepository, ExternalSyncMixin):
    """
    Repository responsible for document persistence.

    Responsibilities
    ----------------
    - Document retrieval
    - Duplicate detection
    - Listing & filtering
    - Pipeline state persistence

    No business logic.
    """

    table_name = "documents"

    mapper = DocumentMapper

    # =========================================================
    # Creation
    # =========================================================

    async def create_document(
        self,
        document: Document,
    ) -> Document:

        from app.core.supabase import request_uses_caller
        if request_uses_caller():
            response = await execute(self.db.rpc("ticket4_intake_document", {
                "p_org_id": str(document.org_id), "p_actor_id": str(document.created_by),
                "p_data": self.mapper.to_insert(document),
            }))
            return self._one(response)
        return await self.create(document)

    # =========================================================
    # Retrieval
    # =========================================================

    async def get_document(
        self,
        document_id: UUID,
    ) -> Document | None:

        return await self.get(document_id)

    async def get_document_by_number(
        self,
        org_id: UUID,
        document_number: str,
    ) -> Document | None:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("document_number", document_number)
            .limit(1)
        )

        return self._one(response)

    async def get_document_by_hash(
        self,
        org_id: UUID,
        file_hash: str,
        exclude_document_id: UUID | None = None,
    ) -> Document | None:
        """
        Find previous document with same file hash.

        Used by DuplicateCheck.

        exclude_document_id prevents the current
        document from matching itself.
        """

        query = (
            self.table()
            .select("*")
            .eq(
                "org_id",
                str(org_id),
            )
            .eq(
                "file_hash",
                file_hash,
            )
        )

        if exclude_document_id:

            query = query.neq(
                "id",
                str(exclude_document_id),
            )

        response = await execute(query.limit(1))

        return self._one(response)

    async def get_document_by_ingestion_identity(
        self,
        org_id: UUID,
        identity: str,
    ) -> Document | None:
        """The document created by this ingestion operation, if any."""

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("ingestion_identity", identity)
            .limit(1)
        )

        return self._one(response)

    # =========================================================
    # External Integrations
    # =========================================================

    async def upsert_external(
    self,
    document: Document,
) -> Document:

        existing = await self.get_by_external_id(
            org_id=document.org_id,
            provider=document.provider.value,
            external_id=document.external_id,
        )

        if existing:

            response = await execute(
                self.table()
                .update(
                    self.mapper.to_update(document)
                    | {
                        "updated_at": datetime.now(UTC).isoformat(),
                    }
                )
                .eq("id", str(existing.id))
            )

            return self._one(response)

        return await self.create(document)

    async def create_from_integration(
        self,
        document: Document,
    ) -> Document:
        """
        Persist a document originating from an external ERP.
        """

        return await self.create_document(
            document,
        )

    async def update_from_integration(
        self,
        document_id: UUID,
        document: Document,
    ) -> Document | None:
        """
        Update an existing externally-synchronized document.
        """

        return await self.update(
            document_id,
            document,
        )

    async def mark_synced(
        self,
        *,
        document_id: UUID,
    ) -> Document | None:

        response = await execute(
            self.table()
            .update(
                {
                    "last_synced_at": datetime.now(UTC).isoformat(),
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    async def mark_external_deleted(
        self,
        *,
        document_id: UUID,
    ) -> Document | None:

        response = await execute(
            self.table()
            .update(
                {
                    "is_archived": True,
                    "archive_reason": "Deleted in external system",
                    "updated_at": datetime.now(UTC).isoformat(),
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    # =========================================================
    # Listing
    # =========================================================

    async def list_documents(
        self,
        org_id: UUID,
        limit: int = 50,
        offset: int = 0,
        industry: str | None = None,
        query: str | None = None,
    ) -> list[Document]:

        if query and any(character in query for character in ",()"):
            raise ValueError("Document search contains unsupported filter syntax.")

        document_query = (
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_archived", False)
        )
        if industry:
            document_query = document_query.eq("industry", industry)
        if query and (term := query.strip()):
            document_query = document_query.or_(
                f"document_number.ilike.*{term}*,vendor_name.ilike.*{term}*"
            )
        response = await execute(
            document_query.order(
                "created_at",
                desc=True,
            )
            .range(
                offset,
                offset + limit - 1,
            )
        )

        return self._many(response)

    async def list_document_rows(
        self,
        org_id: UUID,
        limit: int = 50,
        offset: int = 0,
        industry: str | None = None,
        query: str | None = None,
    ) -> tuple[list[dict], int]:
        """Return one page of raw document rows plus the exact filtered total.

        ``count="exact"`` makes PostgREST return the total for the same filter
        in the same round trip, so the list endpoint no longer performs a
        separate ``head=True`` count that repeated the identical scan.
        Raw rows are returned because the list endpoint reads capture and
        classification columns straight from them instead of re-querying.
        """

        if query and any(character in query for character in ",()"):
            raise ValueError("Document search contains unsupported filter syntax.")

        document_query = (
            self.table()
            .select("*", count="exact")
            .eq("org_id", str(org_id))
            .eq("is_archived", False)
        )
        if industry:
            document_query = document_query.eq("industry", industry)
        if query and (term := query.strip()):
            document_query = document_query.or_(
                f"document_number.ilike.*{term}*,vendor_name.ilike.*{term}*"
            )

        response = await execute(
            document_query.order(
                "created_at",
                desc=True,
            ).range(
                offset,
                offset + limit - 1,
            )
        )

        return self.raw_many(response), int(response.count or 0)

    async def document_summary(
        self,
        org_id: UUID,
        industry: str | None = None,
        query: str | None = None,
    ) -> dict[str, int]:
        """Return workspace-wide document counters for dashboard cards.

        Applies exactly the same organization, archive, industry and search
        filters as ``list_document_rows`` so the cards can never disagree
        with the list they sit above.

        Buckets are mutually explainable but can overlap by intent:

        - ``total``: every non-archived document in scope
        - ``accepted``: approved documents
        - ``completed``: approved, rejected or awaiting review
        - ``needs_attention``: awaiting review, rejected, or failed
        - ``processing``: capture or intelligence still running
        """

        if query and any(character in query for character in ",()"):
            raise ValueError("Document search contains unsupported filter syntax.")

        def filtered(columns: str):
            document_query = (
                self.table()
                .select(columns, count="exact")
                .eq("org_id", str(org_id))
                .eq("is_archived", False)
            )
            if industry:
                document_query = document_query.eq("industry", industry)
            if query and (term := query.strip()):
                document_query = document_query.or_(
                    f"document_number.ilike.*{term}*,vendor_name.ilike.*{term}*"
                )
            return document_query

        (
            total_response,
            accepted_response,
            completed_response,
            attention_response,
            processing_response,
        ) = await gather_queries(
            filtered("id"),
            filtered("id").eq("status", DocumentStatus.APPROVED.value),
            filtered("id").in_(
                "status",
                [
                    DocumentStatus.APPROVED.value,
                    DocumentStatus.REJECTED.value,
                    DocumentStatus.NEEDS_REVIEW.value,
                ],
            ),
            filtered("id").or_(
                "status.in.(needs_review,rejected,failed),processing_step.eq.failed"
            ),
            filtered("id").or_(
                "capture_status.in.(pending,processing),intelligence_status.in.(queued,processing)"
            ),
        )

        return {
            "total": int(total_response.count or 0),
            "accepted": int(accepted_response.count or 0),
            "completed": int(completed_response.count or 0),
            "needs_attention": int(attention_response.count or 0),
            "processing": int(processing_response.count or 0),
        }

    async def list_archived_documents(
        self,
        org_id: UUID,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Document]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("is_archived", True)
            .order(
                "archived_at",
                desc=True,
            )
            .range(
                offset,
                offset + limit - 1,
            )
        )

        return self._many(response)

    async def list_vendor_documents(
        self,
        org_id: UUID,
        vendor_id: UUID,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Document]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("vendor_id", str(vendor_id))
            .order(
                "document_date",
                desc=True,
            )
            .range(
                offset,
                offset + limit - 1,
            )
        )

        return self._many(response)

    async def list_by_statuses(
        self,
        org_id: UUID,
        statuses: list[DocumentStatus],
        limit: int = 200,
    ) -> list[Document]:
        """Fetch documents in any of several statuses in one query.

        The insight analyzers looped over statuses and ran one list query each.
        ``limit`` applies per status so the result set matches the old calls.
        """

        if not statuses:
            return []

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .in_("status", [status.value for status in statuses])
            .order(
                "created_at",
                desc=True,
            )
            .limit(limit * len(statuses))
        )

        rows: list[Document] = self._many(response)
        per_status: dict[str, int] = {}
        bounded: list[Document] = []
        for document in rows:
            key = document.status.value
            if per_status.get(key, 0) >= limit:
                continue
            per_status[key] = per_status.get(key, 0) + 1
            bounded.append(document)
        return bounded

    async def latest_documents_by_vendor(
        self,
        org_id: UUID,
        vendor_ids: list[UUID],
        per_vendor: int = 1,
    ) -> dict[str, list[Document]]:
        """Return each vendor's most recent documents in one query.

        Vendor and subscription insights previously queried once per vendor.
        Rows are ordered newest-first and bucketed in memory, bounded per vendor
        to match the old ``limit`` semantics.
        """

        if not vendor_ids:
            return {}

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .in_("vendor_id", [str(vendor_id) for vendor_id in vendor_ids])
            .order("document_date", desc=True)
            .order("created_at", desc=True)
            .limit(min(2000, max(50, len(vendor_ids) * per_vendor * 10)))
        )

        grouped: dict[str, list[Document]] = {}
        for document in self._many(response):
            key = str(document.vendor_id)
            bucket = grouped.setdefault(key, [])
            if len(bucket) < per_vendor:
                bucket.append(document)
        return grouped

    async def list_by_status(
        self,
        org_id: UUID,
        status: DocumentStatus,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Document]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("status", status.value)
            .order(
                "created_at",
                desc=True,
            )
            .range(
                offset,
                offset + limit - 1,
            )
        )

        return self._many(response)

    async def list_by_pipeline_stage(
        self,
        org_id: UUID,
        stage: PipelineStage,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Document]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("pipeline_stage", stage.value)
            .order(
                "created_at",
                desc=True,
            )
            .range(
                offset,
                offset + limit - 1,
            )
        )

        return self._many(response)

    # =========================================================
    # Pipeline
    # =========================================================

    async def update_processing_state(
        self,
        document_id: UUID,
        *,
        step: str,
        message: str,
        progress: int,
    ) -> None:
        """Persist lightweight processing telemetry for the live UI.

        AP and Document Intelligence share `processing_*` columns. While AP is
        active, only AP-labelled steps may write them; otherwise an OCR or
        analysis pass would replace the AP page's progress with an older phase.
        """
        if not step.startswith("ap_"):
            current = (
                await execute(
                    self.table()
                    .select("ap_enabled,ap_status")
                    .eq("id", str(document_id))
                    .limit(1)
                )
            ).data or []
            if current and not should_write_processing_state(
                ap_enabled=current[0].get("ap_enabled"),
                ap_status=current[0].get("ap_status"),
                step=step,
            ):
                logger.debug(
                    "Skipping Document Intelligence progress write for AP-owned document %s (%s)",
                    document_id,
                    current[0].get("ap_status"),
                )
                return

        await execute(
            self.db.table("documents").update({
                "processing_step": step,
                "processing_message": message,
                "processing_progress": max(0, min(100, int(progress))),
            }).eq("id", str(document_id))
        )

    async def update_pipeline_stage(
        self,
        document_id: UUID,
        stage: PipelineStage,
    ) -> Document | None:

        response = await execute(
            self.table()
            .update(
                {
                    "pipeline_stage": stage.value,
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    async def human_capture_edit_since(
        self,
        document_id: UUID,
        since,
    ) -> bool:
        """True when a person corrected this document's capture after ``since``.

        A background extraction that started before a human correction must not
        overwrite it: the person is looking at the document, the worker is not. The
        correction is recorded by ``ticket4_update_document_capture`` as a
        ``document.capture_edited`` audit row, with the old and new values.
        """

        from app.core.db import execute

        response = await execute(
            self.db.table("audit_logs")
            .select("id")
            .eq("resource_type", "document")
            .eq("resource_id", str(document_id))
            .eq("action", "document.capture_edited")
            .gte("created_at", since.isoformat())
            .limit(1)
        )
        return bool(response.data or [])

    async def ap_financial_state(
        self,
        document_id: UUID,
    ) -> tuple[bool, str | None]:
        """Return ``(ap_enabled, ap_status)`` for a document.

        A re-run of OCR on a document that has already become financially
        authoritative (approved and beyond) must not rewrite the amounts an
        approval, an ERP bill or a payment depends on. The caller needs the AP
        state to decide that, and the ``Document`` row model does not carry it.
        """

        from app.core.db import execute

        response = await execute(
            self.table()
            .select("ap_enabled,ap_status")
            .eq("id", str(document_id))
            .limit(1)
        )
        rows = response.data or []
        if not rows:
            return False, None
        return bool(rows[0].get("ap_enabled")), rows[0].get("ap_status")

    async def capture_version(self, document_id: UUID) -> int | None:
        """The document's capture fence value, or ``None`` when the column is absent.

        ``None`` means this deployment predates ticket 44 and the caller keeps the
        older check-then-write behaviour with the audit check in front of it.
        """

        from app.core.db import execute

        try:
            response = await execute(
                self.table()
                .select("capture_version")
                .eq("id", str(document_id))
                .limit(1)
            )
        except Exception as exc:  # noqa: BLE001 - a missing column is a legacy schema
            if "capture_version" in str(exc).lower():
                return None
            raise
        rows = response.data or []
        if not rows:
            return None
        value = rows[0].get("capture_version")
        return 0 if value is None else int(value)

    async def update_capture_if_current(
        self,
        document_id: UUID,
        *,
        expected_version: int,
        payload: dict,
        blocked_statuses: frozenset[str] | set[str] | None = None,
    ) -> bool:
        """Write an extraction only if nothing superseded the read that produced it.

        One conditional UPDATE carries every fence: the capture version a human
        correction bumps (ticket 44) and the AP status that makes the amounts
        authoritative. A correction or an approval that commits between the read and
        this write makes the statement match zero rows instead of overwriting review
        work or an approved record.
        """

        from app.core.db import execute

        query = (
            self.table()
            .update(payload)
            .eq("id", str(document_id))
            .eq("capture_version", expected_version)
        )
        if blocked_statuses:
            # supabase-py spells negation as a call that flips the following filter.
            query = query.not_().in_("ap_status", sorted(blocked_statuses))
        response = await execute(query)
        return bool(response.data or [])

    async def update_document_status(
        self,
        document_id: UUID,
        status: DocumentStatus,
    ) -> Document | None:
        """
        Added: this was already being called by AnalysisService but
        did not exist on this repository, so every call to
        analyze_document() would raise AttributeError. DocumentStatus
        has no COMPLETED member (see core/enum/database.py) — use
        APPROVED/REJECTED/NEEDS_REVIEW, matching Flow 3's
        recommendation -> status mapping.
        """

        response = await execute(
            self.table()
            .update(
                {
                    "status": status.value,
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    async def mark_completed(
        self,
        document_id: UUID,
    ) -> Document | None:
        """
        NOTE: fixed — DocumentStatus.COMPLETED and
        PipelineStage.COMPLETED do not exist in core/enum/database.py
        (this call previously raised AttributeError). Using APPROVED /
        PipelineStage.COMPLETE (no trailing D) instead.
        """

        response = await execute(
            self.table()
            .update(
                {
                    "status": DocumentStatus.APPROVED.value,
                    "pipeline_stage": PipelineStage.COMPLETE.value,
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    async def mark_failed(
        self,
        document_id: UUID,
        error_message: str,
    ) -> Document | None:

        response = await execute(
            self.table()
            .update(
                {
                    "status": DocumentStatus.FAILED.value,
                    "pipeline_stage": PipelineStage.FAILED.value,
                    "error_message": error_message,
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    async def increment_retry(
        self,
        document_id: UUID,
    ) -> Document | None:
        """
        Increment retry count using the database RPC.
        """

        response = await execute(self.db.rpc(
            "increment_document_retry",
            {
                "p_document_id": str(document_id),
            },
        ))

        return self._one(response)

    # =========================================================
    # Archive
    # =========================================================

    async def archive_document(
        self,
        document_id: UUID,
        archived_by: UUID,
        reason: str | None = None,
    ) -> Document | None:

        response = await execute(
            self.table()
            .update(
                {
                    "is_archived": True,
                    "archived_by": str(archived_by),
                    "archive_reason": reason,
                    "archived_at": datetime.now(UTC).isoformat(),
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    async def restore_document(
        self,
        document_id: UUID,
    ) -> Document | None:

        response = await execute(
            self.table()
            .update(
                {
                    "is_archived": False,
                    "archived_by": None,
                    "archive_reason": None,
                    "archived_at": None,
                }
            )
            .eq("id", str(document_id))
        )

        return self._one(response)

    # =========================================================
    # Export
    # =========================================================

    async def update_export(
        self,
        document_id: UUID,
        export_format: str,
        exported_by: UUID,
    ) -> Document | None:

        response = await execute(self.db.rpc("ticket4_record_document_export", {
            "p_document_id": str(document_id), "p_actor_id": str(exported_by),
            "p_format": export_format,
        }))

        return self._one(response)

    # =========================================================
    # Statistics
    # =========================================================

    async def count_documents(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
        )

        return response.count or 0

    # =========================================================
    # Dashboard Metrics
    # =========================================================

    async def count_completed(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq(
                "status",
                DocumentStatus.APPROVED.value,
            )
        )

        return response.count or 0

    async def count_processing(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .in_(
                "status",
                [
                    DocumentStatus.PENDING.value,
                    DocumentStatus.OCR_RUNNING.value,
                    DocumentStatus.OCR_COMPLETE.value,
                    DocumentStatus.ANALYSIS_RUNNING.value,
                    DocumentStatus.IN_APPROVAL.value,
                ],
            )
        )

        return response.count or 0

    async def count_failed(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq(
                "status",
                DocumentStatus.FAILED.value,
            )
        )

        return response.count or 0

    async def count_needs_review(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq(
                "status",
                DocumentStatus.NEEDS_REVIEW.value,
            )
        )

        return response.count or 0

    async def count_approved(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq(
                "status",
                DocumentStatus.APPROVED.value,
            )
        )

        return response.count or 0

    async def count_rejected(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq(
                "status",
                DocumentStatus.REJECTED.value,
            )
        )

        return response.count or 0

    async def total_document_amount(
        self,
        org_id: UUID,
    ) -> float:

        response = await execute(
            self.table()
            .select("total_amount")
            .eq("org_id", str(org_id))
            .not_.is_("total_amount", "null")
        )

        return float(
            sum(
                float(row["total_amount"])
                for row in (response.data or [])
                if row.get("total_amount") is not None
            )
        )

    async def total_document_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
        )

        return response.count or 0

    # =========================================================
    # Trend Analytics
    # =========================================================

    from datetime import UTC, datetime, timedelta

    async def documents_per_day(
        self,
        org_id: UUID,
        days: int = 30,
    ) -> list[dict]:

        start = (datetime.now(UTC) - timedelta(days=days)).isoformat()

        response = await execute(
            self.table()
            .select("created_at")
            .eq("org_id", str(org_id))
            .gte("created_at", start)
            .order("created_at")
        )

        buckets: dict[str, int] = {}

        for row in response.data or []:
            day = row["created_at"][:10]
            buckets[day] = buckets.get(day, 0) + 1

        return [
            {
                "date": day,
                "count": count,
            }
            for day, count in sorted(buckets.items())
        ]

    async def documents_per_month(
        self,
        org_id: UUID,
        months: int = 12,
    ) -> list[dict]:

        start = (datetime.now(UTC) - timedelta(days=months * 31)).isoformat()

        response = await execute(
            self.table()
            .select("created_at")
            .eq("org_id", str(org_id))
            .gte("created_at", start)
            .order("created_at")
        )

        buckets: dict[str, int] = {}

        for row in response.data or []:
            month = row["created_at"][:7]
            buckets[month] = buckets.get(month, 0) + 1

        return [
            {
                "month": month,
                "count": count,
            }
            for month, count in sorted(buckets.items())
        ]

    async def spending_per_month(
        self,
        org_id: UUID,
        months: int = 12,
    ) -> list[dict]:

        start = (datetime.now(UTC) - timedelta(days=months * 31)).isoformat()

        response = await execute(
            self.table()
            .select("created_at,total_amount")
            .eq("org_id", str(org_id))
            .gte("created_at", start)
            .not_.is_("total_amount", "null")
            .order("created_at")
        )

        buckets: dict[str, float] = {}

        for row in response.data or []:

            month = row["created_at"][:7]

            buckets[month] = buckets.get(month, 0.0) + float(row["total_amount"])

        return [
            {
                "month": month,
                "amount": amount,
            }
            for month, amount in sorted(buckets.items())
        ]

    # =========================================================
    # Risk Analytics
    # =========================================================

    async def risk_distribution(
        self,
        org_id: UUID,
    ) -> dict[str, int]:

        response = await execute(self.table().select("risk_level").eq("org_id", str(org_id)))

        distribution = {
            "low": 0,
            "medium": 0,
            "high": 0,
            "critical": 0,
        }

        for row in response.data or []:

            level = row.get("risk_level")

            if level in distribution:
                distribution[level] += 1

        return distribution

    async def duplicate_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .eq("is_duplicate", True)
        )

        return response.count or 0

    async def high_risk_documents(
        self,
        org_id: UUID,
        limit: int = 10,
    ) -> list[Document]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .in_(
                "risk_level",
                [
                    "high",
                    "critical",
                ],
            )
            .order(
                "risk_score",
                desc=True,
            )
            .limit(limit)
        )

        return self._many(response)

    async def average_risk_score(
        self,
        org_id: UUID,
    ) -> float:

        response = await execute(
            self.table()
            .select("risk_score")
            .eq("org_id", str(org_id))
            .not_.is_("risk_score", "null")
        )

        scores = [
            float(row["risk_score"])
            for row in (response.data or [])
            if row.get("risk_score") is not None
        ]

        if not scores:
            return 0.0

        return round(
            sum(scores) / len(scores),
            2,
        )

    async def fraud_flag_count(
        self,
        org_id: UUID,
    ) -> int:

        response = await execute(
            self.table()
            .select(
                "id",
                count="exact",
            )
            .eq("org_id", str(org_id))
            .gt("fraud_flags", 0)
        )

        return response.count or 0

    async def documents_requiring_review(
        self,
        org_id: UUID,
    ) -> list[Document]:

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq(
                "status",
                DocumentStatus.NEEDS_REVIEW.value,
            )
            .order(
                "created_at",
                desc=True,
            )
        )

        return self._many(response)

    # =========================================================
    # Export
    # =========================================================


    # =========================================================
    # Archive
    # =========================================================



    # =========================================================
    # Retry
    # =========================================================


    # =========================================================
    # Related Records
    # =========================================================

    async def persist_capture_atomically(
        self,
        document_id: UUID,
        *,
        org_id: UUID,
        expected_version: int,
        header: dict,
        lines: list[dict] | None,
    ) -> bool:
        """Persist the header and its line items as one fenced write (ticket 44).

        The header UPDATE and the line replacement are two statements on their own, so a
        failure between them leaves a document whose amounts come from the new extraction and
        whose lines come from the previous one. The deployed function performs both under one
        row lock and one version check, so the material capture is either wholly new or
        wholly unchanged.
        """

        from app.core.db import execute

        response = await execute(
            self.db.rpc(
                "ticket44_persist_capture",
                {
                    "p_org_id": str(org_id),
                    "p_document_id": str(document_id),
                    "p_expected_version": expected_version,
                    # The mapper is the JSON boundary the ordinary update uses: it turns
                    # Decimal, UUID, datetime and enums into wire values. Passing the raw
                    # extraction here fails to serialize at the transport.
                    "p_header": self.mapper.to_update(header),
                    "p_lines": None
                    if lines is None
                    else [
                        {
                            "description": item.get("description"),
                            "quantity": str(item.get("quantity")),
                            "unit_price": str(item.get("unit_price")),
                            "amount": str(item.get("amount")),
                        }
                        for item in lines
                    ],
                },
            )
        )
        payload = response.data
        if isinstance(payload, list):
            payload = payload[0] if payload else None
        if isinstance(payload, dict):
            return bool(payload.get("stored"))
        return True

    async def replace_capture_lines_if_current(
        self,
        document_id: UUID,
        *,
        org_id: UUID,
        expected_version: int,
        items: list[dict],
    ) -> bool:
        """Replace extracted lines only while the capture version a run read still stands.

        The header write is already fenced by `capture_version`; without this the children
        were replaced unconditionally afterwards, so a correction that committed between the
        two writes kept its header but lost its lines. ``False`` means the run was superseded
        and nothing was written.
        """

        from app.core.db import execute

        response = await execute(
            self.db.rpc(
                "ticket44_replace_capture_lines",
                {
                    "p_org_id": str(org_id),
                    "p_document_id": str(document_id),
                    "p_expected_version": expected_version,
                    "p_lines": [
                        {
                            "description": item.get("description"),
                            "quantity": str(item.get("quantity")),
                            "unit_price": str(item.get("unit_price")),
                            "amount": str(item.get("amount")),
                        }
                        for item in items
                    ],
                },
            )
        )
        payload = response.data
        if isinstance(payload, list):
            payload = payload[0] if payload else None
        if isinstance(payload, dict):
            return bool(payload.get("stored"))
        return True

    async def replace_document_line_items(
        self,
        document_id: UUID,
        org_id: UUID,
        items: list[dict],
    ) -> list[dict]:
        """Replace extracted line items for a fresh OCR/extraction run."""
        await execute(
            self.db.table("document_line_items").delete().eq(
                "document_id", str(document_id)
            ).eq("org_id", str(org_id))
        )

        if not items:
            return []

        now = datetime.now(UTC).isoformat()
        rows = []
        for item in items:
            rows.append({
                "document_id": str(document_id),
                "org_id": str(org_id),
                "description": item["description"],
                "quantity": str(item["quantity"]),
                "unit_price": str(item["unit_price"]),
                "amount": str(item["amount"]),
                "tax_rate": str(item["tax_rate"]) if item.get("tax_rate") is not None else None,
                "tax_amount": str(item["tax_amount"]) if item.get("tax_amount") is not None else None,
                "discount": str(item["discount"]) if item.get("discount") is not None else None,
                "position": item["position"],
                "metadata": item.get("metadata") or {},
                "created_at": now,
            })

        response = await execute(self.db.table("document_line_items").insert(rows))
        return response.data or []

    async def get_document_line_items(
        self,
        document_id: UUID,
    ):
        """
        Retrieve all line items belonging to a document.
        """

        response = await execute(
            self.db.table("document_line_items")
            .select("*")
            .eq("document_id", str(document_id))
            .order("position")
        )

        return response.data or []

    async def create_document_line_items(self, *, org_id: UUID, document_id: UUID, items: list[dict]) -> list[dict]:
        if not items:
            return []
        now = datetime.now(UTC).isoformat()
        rows = [{**item, "org_id": str(org_id), "document_id": str(document_id), "created_at": now} for item in items]
        return self.raw_many(await execute(self.db.table("document_line_items").insert(rows)))

    async def list_document_line_items(self, *, org_id: UUID, document_id: UUID) -> list[dict]:
        response = await execute(
            self.db.table("document_line_items").select("*")
            .eq("org_id", str(org_id)).eq("document_id", str(document_id)).order("position")
        )
        return self.raw_many(response)

    async def get_document_line_item(self, *, org_id: UUID, item_id: UUID) -> dict | None:
        response = await execute(
            self.db.table("document_line_items").select("*")
            .eq("org_id", str(org_id)).eq("id", str(item_id)).limit(1)
        )
        return self.raw(response) or None

    async def get_document_for_org(self, *, org_id: UUID, document_id: UUID) -> dict | None:
        response = (
            await execute(self.table().select("id,org_id").eq("org_id", str(org_id)).eq("id", str(document_id)).limit(1))
        )
        return self.raw(response) or None

    async def update_document_line_item(self, *, org_id: UUID, item_id: UUID, data: dict) -> dict:
        response = await execute(
            self.db.table("document_line_items").update(data)
            .eq("org_id", str(org_id)).eq("id", str(item_id))
        )
        return self.raw(response)

    async def delete_document_line_item(self, *, org_id: UUID, item_id: UUID) -> bool:
        await execute(self.db.table("document_line_items").delete().eq("org_id", str(org_id)).eq("id", str(item_id)))
        return True

    async def get_vendor(
        self,
        vendor_id: UUID,
    ):
        """
        Retrieve the vendor associated with a document.
        """

        response = await execute(
            self.db.table("vendors")
            .select("*")
            .eq("id", str(vendor_id))
            .limit(1)
        )

        if not response.data:
            return None

        return response.data[0]


    # =========================================================
    # Duplicate Detection
    # =========================================================

    async def find_duplicate(
        self,
        *,
        org_id: UUID,
        document: Document,
    ) -> Document | None:
        """
        Find the most likely duplicate document.

        Priority

        1. File hash
        2. Invoice number
        3. Vendor + amount + invoice date
        """

        #
        # File hash
        #

        if document.file_hash:

            duplicate = await self.get_document_by_hash(
                org_id=org_id,
                file_hash=document.file_hash,
                exclude_document_id=document.id,
            )

            if duplicate:
                return duplicate

        #
        # Invoice number
        #

        if document.document_number:

            duplicate = await self.get_document_by_number(
                org_id=org_id,
                document_number=document.document_number,
            )

            if duplicate and duplicate.id != document.id:
                return duplicate

        #
        # Vendor + Amount + Date
        #

        if document.vendor_id and document.total_amount and document.document_date:

            response = await execute(
                self.table()
                .select("*")
                .eq("org_id", str(org_id))
                .eq("vendor_id", str(document.vendor_id))
                .eq("total_amount", document.total_amount)
                .eq("document_date", document.document_date.isoformat())
                .neq("id", str(document.id))
                .limit(1)
            )

            duplicate = self._one(response)

            if duplicate:
                return duplicate

        return None

    async def list_possible_duplicates(
        self,
        *,
        org_id: UUID,
        vendor_id: UUID,
        amount,
        days: int = 30,
    ):
        """
        Returns documents from the same vendor
        with the same amount in a configurable time window.
        """

        cutoff = (datetime.now(UTC) - timedelta(days=days)).isoformat()

        response = await execute(
            self.table()
            .select("*")
            .eq("org_id", str(org_id))
            .eq("vendor_id", str(vendor_id))
            .eq("total_amount", amount)
            .gte("document_date", cutoff)
            .order("document_date", desc=True)
        )

        return self._many(response)

    # =========================================================
    # Background work queues
    # =========================================================

    async def list_pending_ocr(self, *, limit: int = 100) -> list[Document]:
        response = await execute(
            self.table()
            .select("*")
            .eq("status", DocumentStatus.PENDING.value)
            .order("created_at")
            .limit(limit)
        )
        return self._many(response)

    async def list_pending_analysis(self, *, limit: int = 100) -> list[Document]:
        response = await execute(
            self.table()
            .select("*")
            .eq("status", DocumentStatus.OCR_COMPLETE.value)
            .order("updated_at")
            .limit(limit)
        )
        return self._many(response)

    # =========================================================
    # Insight projections
    # =========================================================

    async def list_documents_for_spending(
        self,
        *,
        org_id: UUID,
        start_date: str,
        statuses: tuple[DocumentStatus, ...] = (
            DocumentStatus.APPROVED,
            DocumentStatus.NEEDS_REVIEW,
        ),
    ) -> list[dict]:
        """Return the minimal document projection required by spending insights."""
        response = await execute(
            self.table()
            .select("id, document_date")
            .eq("org_id", str(org_id))
            .in_("status", [status.value for status in statuses])
            .gte("document_date", start_date)
        )
        return self.raw_many(response)

    async def list_line_items_for_documents(
        self,
        *,
        document_ids: list[UUID | str],
    ) -> list[dict]:
        """Return the minimal line-item projection required by insight analyzers."""
        if not document_ids:
            return []
        response = await execute(
            self.db.table("document_line_items")
            .select("document_id, category, amount")
            .in_("document_id", [str(value) for value in document_ids])
        )
        return self.raw_many(response)

    async def list_documents_for_embedding(
        self,
        *,
        limit: int = 100,
    ) -> list[Document]:
        """Return completed analysis documents for embedding backfill."""
        response = await execute(
            self.table()
            .select("*")
            .in_(
                "status",
                [
                    DocumentStatus.NEEDS_REVIEW.value,
                    DocumentStatus.APPROVED.value,
                    DocumentStatus.REJECTED.value,
                ],
            )
            .order("updated_at", desc=False)
            .limit(limit)
        )
        return self._many(response)
