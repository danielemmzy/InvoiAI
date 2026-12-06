"""Private scheduler consumer for the committed AP processing outbox."""
from __future__ import annotations

import logging
from uuid import UUID

from app.core.container import get_container
from app.core.db import execute
from app.core.supabase import get_supabase
from app.workers._queue_age import QueueAge
from app.workers.ap_coding_worker import APCodingWorker
from app.workers.ap_matching_worker import APMatchingWorker

logger = logging.getLogger(__name__)


class APDispatchWorker:
    def __init__(self, db=None):
        self.db = db if db is not None else get_supabase()

    async def _rpc(self, name, fields):
        response = await execute(self.db.rpc(name, fields))
        result = response.data
        if isinstance(result, list):
            if len(result) > 1:
                raise RuntimeError("Invalid AP dispatch response")
            result = result[0] if result else None
        if isinstance(result, dict) and name in result:
            result = result[name]
        if result is not None and not isinstance(result, dict):
            raise RuntimeError("Invalid AP dispatch response")
        return result

    async def _document(self, job):
        row = (await execute(self.db.table("documents")
                             .select("document_type,ap_enabled,ap_status,gl_coding_status,ap_processing_generation")
                             .eq("org_id", job["org_id"]).eq("id", job["document_id"]).single())).data
        if not row or row.get("ap_processing_generation") != job["generation"]:
            raise RuntimeError("AP request no longer matches the document")
        return row

    async def _process(self, job):
        document_id = UUID(job["document_id"])
        state = await self._document(job)
        if not state.get("ap_enabled"):
            raise RuntimeError("AP request is no longer enabled")
        if job["kind"] == "prepare":
            await get_container().ocr_worker.execute(document_id=document_id, mode="ap")
            state = await self._document(job)
        if state.get("document_type") != "invoice":
            raise RuntimeError("AP preparation did not produce an invoice")
        if job["kind"] != "coding":
            await APMatchingWorker(self.db).run(document_id=document_id)
            state = await self._document(job)
        if state.get("ap_status") in {"coding", "coding_exception"} and state.get("gl_coding_status") != "approved":
            await APCodingWorker(self.db).run(document_id=document_id)
            state = await self._document(job)
        if (state.get("ap_status") not in {"coding", "coding_exception", "match_exception", "on_hold"}
                or (state.get("ap_status") == "coding" and state.get("gl_coding_status") not in
                    {"auto_coded", "needs_review", "approved"})):
            raise RuntimeError("AP pipeline did not reach a review state")

    async def run(self, *, limit: int = 10) -> dict:
        outcomes = {"completed": 0, "failed": 0}
        queue_age = QueueAge("ap_outbox")
        for _ in range(limit):
            job = await self._rpc("ticket4_claim_ap_processing_request", {})
            if job is None:
                break
            for key in ("id", "org_id", "document_id", "lease_token"):
                UUID(job[key])
            if job.get("kind") not in {"run", "prepare", "recheck", "coding"} or not isinstance(job.get("generation"), int):
                raise RuntimeError("Invalid AP processing claim")
            # Use the outbox insert and claim times from the same DB clock.
            queue_age.observe(queued_at=job.get("created_at"), observed_at=job.get("started_at"))
            succeeded = True
            try:
                await self._process(job)
            except Exception:
                succeeded = False
                logger.error("AP request %s did not complete", job["id"])
            status = "completed" if succeeded else "failed"
            result = await self._rpc("ticket4_finish_ap_processing_request", {
                "p_request_id": job["id"], "p_lease_token": job["lease_token"], "p_succeeded": succeeded,
            })
            if not result or any(result.get(key) != value for key, value in {
                "request_id": job["id"], "org_id": job["org_id"], "document_id": job["document_id"], "status": status,
            }.items()):
                raise RuntimeError("AP processing completion could not be verified")
            outcomes[status] += 1
        return outcomes
