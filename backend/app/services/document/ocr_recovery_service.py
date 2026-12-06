"""Recovery for a document whose OCR was never run.

OCR is dispatched as a background task. If the process dies between the database commit and the
task starting — or the task is lost — the document sits at `capture_status = 'pending'` forever
and nothing ever looks at it again. Every other pipeline stage has a recovery sweep (`ap_*`,
`erp_sync_attempts`, allowance reservations); this is the missing one.

The sweep is deliberately narrow, because re-running extraction on the wrong document is
expensive and can overwrite work:

  * only a document that has **never produced a capture** (`capture_status = 'pending'`) and has
    made no progress for the lease;
  * never a quarantined document — a refused attachment must not be extracted;
  * never an archived document;
  * never a document whose AP processing already has an outbox row: that request owns it, and
    age is not a fencing token;
  * bounded by `limit`, ordered oldest first, one dispatch per document per run.

Re-dispatching is safe because the capture write is fenced on the capture version: a document
that another run has already captured will not be overwritten by the recovery dispatch.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

from app.core.db import execute
from app.services.ocr.ocr_service import OCRService

logger = logging.getLogger(__name__)

#: How long a document may sit with no capture before it is considered stranded.
DEFAULT_LEASE_SECONDS = 1800


class OCRRecoveryService:
    """Find and re-dispatch documents whose extraction never started."""

    def __init__(self, *, db=None, ocr_service: OCRService | None = None) -> None:
        self._db = db
        self._ocr_service = ocr_service

    @property
    def db(self):
        if self._db is None:
            from app.core.supabase import get_supabase

            self._db = get_supabase()
        return self._db

    async def list_stranded(
        self,
        *,
        lease_seconds: int = DEFAULT_LEASE_SECONDS,
        limit: int = 25,
        now: datetime | None = None,
    ) -> list[dict]:
        stale_before = (now or datetime.now(UTC)) - timedelta(seconds=lease_seconds)
        rows = (
            await execute(
                self.db.table("documents")
                .select("id,org_id,capture_status,status,is_archived,updated_at")
                .eq("capture_status", "pending")
                .eq("is_archived", False)
                .neq("status", "quarantined")
                .lt("updated_at", stale_before.isoformat())
                .order("updated_at")
                .limit(limit)
            )
        ).data or []
        return [row for row in rows if row.get("id")]

    async def _owned_by_the_outbox(self, org_id: UUID, document_id: UUID) -> bool:
        """True when an AP request already exists for this document.

        A committed request is the document's owner even after a crash, so the sweep must not
        start a second pipeline. A missing table means the outbox is not deployed yet.
        """

        try:
            rows = (
                await execute(
                    self.db.table("ap_processing_requests")
                    .select("id")
                    .eq("org_id", str(org_id))
                    .eq("document_id", str(document_id))
                    .limit(1)
                )
            ).data or []
        except Exception as exc:  # noqa: BLE001
            if str(getattr(exc, "code", "")) in {"PGRST205", "42P01"}:
                return False
            raise
        return bool(rows)

    async def redispatch(self, *, limit: int = 25) -> dict:
        """Re-run extraction for stranded documents. Safe to run on a schedule."""

        stranded = await self.list_stranded(limit=limit)
        redispatched: list[str] = []
        skipped: list[str] = []

        for row in stranded:
            document_id = UUID(str(row["id"]))
            org_id = UUID(str(row["org_id"]))
            if await self._owned_by_the_outbox(org_id, document_id):
                skipped.append(str(document_id))
                continue
            try:
                await self._service().run_ocr(document_id=document_id, trigger_analysis=True)
            except Exception:  # noqa: BLE001 - one document must not stop the sweep
                logger.exception(
                    "ocr_recovery_dispatch_failed document_id=%s", document_id
                )
                skipped.append(str(document_id))
                continue
            redispatched.append(str(document_id))
            logger.info(
                "ocr_recovery_redispatched document_id=%s org_id=%s", document_id, org_id
            )

        return {
            "candidates": len(stranded),
            "redispatched": redispatched,
            "skipped": skipped,
        }

    def _service(self) -> OCRService:
        if self._ocr_service is not None:
            return self._ocr_service
        from app.core.container import get_container

        return get_container().ocr_service
