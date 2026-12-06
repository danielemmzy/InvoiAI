from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.enum.database import OrgRole
from app.services.member_service import MemberService


@pytest.mark.asyncio
async def test_member_removal_uses_the_atomic_audit_repository_operation():
    org_id = uuid4()
    actor_id = uuid4()
    membership_id = uuid4()
    target = SimpleNamespace(
        id=membership_id,
        org_id=org_id,
        user_id=uuid4(),
        role=OrgRole.MEMBER,
        is_active=True,
    )
    actor_membership = SimpleNamespace(role=OrgRole.OWNER)

    class Members:
        audited_removal = None

        async def get_membership(self, requested_id):
            assert requested_id == membership_id
            return target

        async def get_org_member(self, requested_org_id, requested_user_id):
            assert requested_org_id == org_id
            assert requested_user_id == actor_id
            return actor_membership

        async def remove_membership_with_audit(self, **kwargs):
            self.audited_removal = kwargs
            return True

        async def delete_membership(self, *_args):
            raise AssertionError("Membership removal must be atomic with its audit row")

    service = object.__new__(MemberService)
    service.members = Members()
    actor = SimpleNamespace(id=actor_id)

    await service.remove_member(actor, membership_id)

    assert service.members.audited_removal == {
        "membership_id": membership_id,
        "org_id": org_id,
        "actor_id": actor_id,
    }


@pytest.mark.parametrize("operation", ["change_role", "change_spending_limit"])
async def test_member_service_authority_changes_use_atomic_audit(operation):
    from unittest.mock import AsyncMock

    org_id, actor_id, membership_id = (uuid4() for _ in range(3))
    target = SimpleNamespace(id=membership_id, org_id=org_id, role=OrgRole.MEMBER)
    result = object()
    repository = SimpleNamespace(
        mutate_membership_with_audit=AsyncMock(return_value=result),
        change_role=AsyncMock(side_effect=AssertionError("Unaudited role change")),
        change_spending_limit=AsyncMock(
            side_effect=AssertionError("Unaudited limit change")
        ),
    )
    service = object.__new__(MemberService)
    service.members = repository
    service.ensure_member_exists = AsyncMock(return_value=target)
    service.ensure_can_manage_member = AsyncMock()
    value = OrgRole.ADMIN if operation == "change_role" else "12.34"
    assert (
        await getattr(service, operation)(
            SimpleNamespace(id=actor_id), membership_id, value
        )
        is result
    )
    repository.mutate_membership_with_audit.assert_awaited_once_with(
        org_id=org_id,
        membership_id=membership_id,
        actor_id=actor_id,
        action="role" if operation == "change_role" else "approval_limits",
        data={"role": "admin"}
        if operation == "change_role"
        else {"spending_limit": "12.34"},
    )
