"""Approval group application paths cannot fall back to unaudited writes."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.repositories.ap.groups_repository import ApprovalGroupRepository
from app.services.ap.approval_group_service import ApprovalGroupService


async def test_create_service_uses_one_actor_attributed_audited_operation():
    org, actor, group = (uuid4() for _ in range(3))
    row = {
        "id": str(group),
        "org_id": str(org),
        "name": "Review",
        "description": "Pool",
        "created_by": str(actor),
        "created_at": datetime.now(UTC).isoformat(),
        "updated_at": datetime.now(UTC).isoformat(),
    }
    groups = SimpleNamespace(
        mutate_with_audit=AsyncMock(return_value=row),
        create_group=AsyncMock(side_effect=AssertionError("Unaudited creation")),
    )
    service = ApprovalGroupService(groups=groups, members=object(), steps=object())
    saved = await service.create_group(org, "  Review  ", "Pool", actor)
    assert saved.id == group and saved.org_id == org
    groups.mutate_with_audit.assert_awaited_once_with(
        org_id=org,
        actor_id=actor,
        action="create",
        group_id=None,
        data={"name": "Review", "description": "Pool"},
        user_id=None,
    )


@pytest.mark.parametrize("shape", ["object", "list", "empty"])
async def test_repository_encodes_scope_and_actor_and_uses_rpc_only(shape):
    org, actor, group, user = (uuid4() for _ in range(4))
    row = {"id": str(group)}
    calls = []

    class DB:
        def rpc(self, name, params):
            calls.append((name, params))
            data = row if shape == "object" else [row] if shape == "list" else []
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=data))

        def table(self, name):
            raise AssertionError("No unaudited table writes")

    repository = object.__new__(ApprovalGroupRepository)
    repository.db = DB()
    result = await repository.mutate_with_audit(
        org_id=org,
        actor_id=actor,
        action="add_member",
        group_id=group,
        data={},
        user_id=user,
    )
    assert result == (None if shape == "empty" else row)
    assert calls == [
        (
            "mutate_approval_group_with_audit",
            {
                "p_org_id": str(org),
                "p_actor_id": str(actor),
                "p_action": "add_member",
                "p_group_id": str(group),
                "p_data": {},
                "p_user_id": str(user),
            },
        )
    ]


@pytest.mark.parametrize("action", ["delete", "add_member", "remove_member"])
@pytest.mark.parametrize("missing", [False, True])
async def test_service_mutations_require_actor_and_have_no_unscoped_fallback(
    action, missing
):
    org, actor, group, user = (uuid4() for _ in range(4))
    row = None if missing else {"id": str(group)}
    groups = SimpleNamespace(
        mutate_with_audit=AsyncMock(return_value=row),
        get_group=AsyncMock(
            side_effect=AssertionError("No unscoped mutation pre-read")
        ),
        delete_group=AsyncMock(side_effect=AssertionError("No unaudited deletion")),
    )
    service = ApprovalGroupService(groups=groups, members=object(), steps=object())
    args = (org, group) if action == "delete" else (org, group, user)
    method = service.delete_group if action == "delete" else getattr(service, action)
    if missing:
        with pytest.raises(ValueError, match="not found"):
            await method(*args, actor_id=actor)
    else:
        result = await method(*args, actor_id=actor)
        assert result == (row if action == "add_member" else True)
    groups.mutate_with_audit.assert_awaited_once_with(
        org_id=org,
        actor_id=actor,
        action=action,
        group_id=group,
        data={},
        user_id=None if action == "delete" else user,
    )
