"""INV-F09: the organization context error contract for X-Org-Id.

A malformed header used to raise an unhandled ``ValueError`` inside
``OrganizationService.build_context``, surfacing as a 500 on every
OCM-protected route. These tests pin the 4xx contract and prove that no
tenant resource read happens first and that the raw header is never echoed.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.context import AuthUser
from app.services.organization_service import OrganizationService


def _service() -> OrganizationService:
    service = OrganizationService.__new__(OrganizationService)
    service.members = SimpleNamespace(get_org_member=AsyncMock(return_value=None))
    service._get_organization = AsyncMock(
        side_effect=AssertionError("organization read before header validation")
    )
    service._get_settings = AsyncMock(
        side_effect=AssertionError("settings read before header validation")
    )
    service._get_usage = AsyncMock(
        side_effect=AssertionError("usage read before header validation")
    )
    return service


@pytest.mark.parametrize(
    "header",
    [
        "not-a-uuid",
        "",
        "   ",
        "12345",
        "00000000-0000-0000-0000-00000000000",
        "'; drop table documents; --",
        "550e8400-e29b-41d4-a716-446655440000-extra",
    ],
)
async def test_malformed_org_header_returns_400_without_tenant_reads(header):
    service = _service()

    with pytest.raises(HTTPException) as exc:
        await service.build_context(
            user=AuthUser(id=uuid4(), email="local@example.test"), org_id=header
        )

    assert exc.value.status_code == 400
    assert "X-Org-Id" in str(exc.value.detail)
    assert header.strip() not in str(exc.value.detail) or not header.strip()
    service._get_organization.assert_not_awaited()
    service._get_settings.assert_not_awaited()
    service._get_usage.assert_not_awaited()


async def test_well_formed_but_foreign_org_id_still_denies_with_403():
    service = _service()

    with pytest.raises(HTTPException) as exc:
        await service.build_context(
            user=AuthUser(id=uuid4(), email="local@example.test"), org_id=str(uuid4())
        )

    assert exc.value.status_code in {403, 404}
    assert exc.value.status_code != 500
    service._get_organization.assert_not_awaited()


async def test_uppercase_and_padded_org_id_is_accepted():
    org_id = uuid4()
    service = _service()

    with pytest.raises(HTTPException) as exc:
        await service.build_context(
            user=AuthUser(id=uuid4(), email="local@example.test"),
            org_id=f"  {str(org_id).upper()}  ",
        )

    # Parsed (not rejected as malformed); denial comes from membership only.
    assert exc.value.status_code == 403
    service.members.get_org_member.assert_awaited_once()
    service._get_organization.assert_not_awaited()
