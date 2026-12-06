"""Fail-closed boundary for deferred supplier document and banking controls.

The production roadmap defers supplier self-service and bank-change collection.
The legacy implementation used separate unaudited writes, accepted arbitrary
W-9 URLs without a tenant/storage relationship, and copied submitted banking
fields into vendor metadata. Do not revive it through a feature/plan flag.

All entry points, including token lookup (which used to mutate expiry) and
request listing (which exposed capability tokens), are unavailable. Existing
records and payment holds are left unchanged. Enabling this flow requires an
explicit product decision, private tenant-bound evidence, current identity /
permission / fresh-MFA checks, and atomic audited mutations. Supplier payment
execution remains out of scope.
"""

from __future__ import annotations

from typing import NoReturn
from uuid import UUID

from app.core.enum.ap import VendorDocumentRequestType
from app.core.error_handler import AppError
from app.repositories.ap.vendor_document_request_repository import VendorDocumentRequestRepository
from app.repositories.document.vendor_repository import VendorRepository


def _controls_disabled() -> NoReturn:
    raise AppError(
        "Supplier document requests and bank-change controls are not available.",
        code="VENDOR_CONTROLS_DISABLED",
        status_code=403,
        retryable=False,
    )


class VendorControlsService:
    def __init__(
        self,
        requests: VendorDocumentRequestRepository | None = None,
        vendors: VendorRepository | None = None,
    ) -> None:
        # Preserve the injection seam, but never initialize persistence for a
        # capability that is unconditionally disabled.
        self.requests = requests
        self.vendors = vendors

    async def request_document(
        self, *, org_id: UUID, vendor_id: UUID,
        request_type: VendorDocumentRequestType, requested_by: UUID,
    ):
        _controls_disabled()

    async def list_for_vendor(self, org_id: UUID, vendor_id: UUID):
        _controls_disabled()

    async def get_by_token_public(self, token: str) -> dict:
        _controls_disabled()

    async def submit_w9(self, *, token: str, document_url: str):
        _controls_disabled()

    async def submit_bank_verification(self, *, token: str, submitted_data: dict):
        _controls_disabled()

    async def verify_bank_change(
        self, *, org_id: UUID, request_id: UUID, actor_id: UUID,
        approve: bool, reason: str | None = None,
    ):
        _controls_disabled()
