from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field

from app.core.enum.ap import APExceptionStatus, APExceptionType
from app.schemas.pagination import CursorPage


class APExceptionDocumentContext(BaseModel):
    id: UUID
    document_number: str | None = None
    vendor_name: str | None = None
    file_name: str | None = None
    total_amount: Decimal | None = None
    currency: str | None = None
    ap_status: str | None = None


class APExceptionQueueItem(BaseModel):
    id: UUID
    org_id: UUID
    document_id: UUID
    exception_type: APExceptionType
    status: APExceptionStatus
    severity: str
    title: str
    description: str | None = None
    details: dict = Field(default_factory=dict)
    expected_value: str | None = None
    actual_value: str | None = None
    variance: str | None = None
    resolution_note: str | None = None
    resolved_by: UUID | None = None
    resolved_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    document: APExceptionDocumentContext | None = None


class APExceptionQueueResponse(BaseModel):
    items: list[APExceptionQueueItem]
    page: CursorPage
