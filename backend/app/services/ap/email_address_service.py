from __future__ import annotations

import secrets
from uuid import UUID

from app.services.ap.mutation_service import APMutationService


async def manage_email_address(db, *, org_id: UUID, user_id: UUID, domain: str, rotate: bool = False) -> dict:
    """Create once or rotate atomically through the database function."""
    address = f"invoices+{secrets.token_hex(24)}@{domain.strip().lower()}"
    return await APMutationService(db=db).manage_forwarding_address(
        org_id=org_id, actor_id=user_id, address=address, rotate=rotate,
    )
