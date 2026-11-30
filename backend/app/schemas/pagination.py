from pydantic import BaseModel, Field


class CursorPage(BaseModel):
    limit: int = Field(ge=1)
    total: int = Field(ge=0)
    next_cursor: str | None = None
    has_more: bool
