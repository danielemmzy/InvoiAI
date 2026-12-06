from __future__ import annotations

from uuid import UUID

from app.core.error_handler import AppError
from app.repositories.ap.exception_repository import InvoiceExceptionRepository


class ExceptionService:
    def __init__(self, db=None):
        self.repo = InvoiceExceptionRepository()
        if db is not None:
            self.repo.db = db

    async def list_open(self, org_id):
        return await self.repo.list_open(org_id)

    async def list_open_page(self, org_id, **filters):
        return await self.repo.list_open_page(org_id, **filters)

    async def list_for_document(self, org_id, document_id):
        return await self.repo.list_by_document(org_id, document_id)

    async def resolve(self, org_id, exception_id, user_id, note, waive=False) -> dict:
        if (not isinstance(note, str) or len(note.strip()) < 10
                or sum(character.isalnum() for character in note.strip()) < 5):
            raise AppError("A meaningful reason of at least 10 characters is required.",
                           code="AP_EXCEPTION_REASON_REQUIRED", status_code=422, retryable=False)
        status = "waived" if waive else "resolved"
        result = await self.repo.resolve(org_id, exception_id, user_id, note.strip(), status)
        valid = isinstance(result, dict)
        if valid:
            try:
                UUID(str(result.get("document_id")))
                UUID(str(result.get("request_id")))
            except (ValueError, TypeError, AttributeError):
                valid = False
        if (not valid or result.get("updated") is not True or result.get("queued") is not True
                or result.get("exception_id") != str(exception_id)
                or result.get("org_id") != str(org_id) or result.get("actor_id") != str(user_id)
                or result.get("status") != status):
            raise AppError("Exception persistence unavailable.", code="AP_EXCEPTION_WORKFLOW_FAILED",
                           status_code=500, retryable=False)
        return result
