from __future__ import annotations

import logging
from app.core.db import execute

logger = logging.getLogger(__name__)

DEFAULT_STALLED_AFTER = "00:15:00"


class DocumentProcessingService:
    """Stalled-work recovery for document processing.

    The dispatch itself is a committed state transition performed by
    `ticket4_document_action` (Workstream A9): the workers poll
    `documents.status`, so nothing is scheduled inside the request process. What can still go
    wrong is a worker that claims a document and dies, leaving the status at
    `ocr_running`/`analysis_running` — a state no poller looks at. This sweep requeues those
    rows; the update re-checks the state it observed, so a run that finished concurrently is
    never clobbered.
    """

    def __init__(self, *, db=None) -> None:
        self._db = db

    @property
    def db(self):
        if self._db is None:
            from app.core.supabase import get_supabase

            self._db = get_supabase()
        return self._db

    async def requeue_stalled(
        self, *, max_age: str = DEFAULT_STALLED_AFTER, limit: int = 50
    ) -> dict:
        response = await execute(
            self.db.rpc(
                "ticket54_requeue_stalled_processing",
                {"p_max_age": max_age, "p_limit": limit},
            )
        )
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if not isinstance(data, dict):
            data = {"requeued": [], "count": 0}
        if data.get("count"):
            logger.warning(
                "document_processing_requeued count=%s documents=%s",
                data["count"],
                [row.get("document_id") for row in data.get("requeued") or []],
            )
        return data
