"""Invitation HTTP/service plumbing keeps authority writes inside the audit RPC."""
import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.core.enum.database import OrgRole, PlanType
from app.repositories.organization.member_repository import MemberRepository
from app.services.member_service import MemberService
import app.repositories.organization.member_repository as repository_module
import app.routers.members as router
from tests.test_member_seats import _context
from app.core.permissions import INVITE_MEMBERS


def test_unscoped_legacy_invitation_mutation_helpers_are_not_exposed():
    assert not hasattr(MemberService, 'invite_member')
    assert not hasattr(MemberRepository, 'store_invitation')
    assert not hasattr(MemberRepository, 'mark_invitation_accepted')


def test_cancel_retry_reaches_atomic_noop_instead_of_failing_route_precheck(monkeypatch):
    org, member = uuid4(), uuid4()
    calls = []

    class Service:
        async def ensure_member_exists(self, membership_id):
            return SimpleNamespace(id=member, org_id=org, is_active=False, invite_token=None)

        async def cancel_invitation(self, membership_id, **kwargs):
            calls.append(membership_id)
            return SimpleNamespace(id=member)

    monkeypatch.setattr(router, 'get_container', lambda: SimpleNamespace(member_service=Service()))
    result = asyncio.run(router.cancel_invitation(member, _context(org, INVITE_MEMBERS)))
    assert result['status'] == 'cancelled'
    assert calls == [member]


def test_create_route_does_not_issue_a_second_swallowed_authority_write(monkeypatch):
    org, actor, member = uuid4(), uuid4(), uuid4()
    calls = []

    class Service:
        async def list_members(self, _org):
            return []

        async def create_invitation(self, **kwargs):
            assert kwargs['invited_by'] == actor
            return SimpleNamespace(id=member, invite_expires_at=datetime.now(UTC))

    class Organizations:
        async def get_organization(self, _org):
            calls.append('route authority write')
            raise RuntimeError('must not be swallowed')

    monkeypatch.setattr(router, 'get_container', lambda: SimpleNamespace(
        member_service=Service(), organization_service=SimpleNamespace(organizations=Organizations())))
    result = asyncio.run(router.invite_member(
        router.InviteMemberRequest(email='invitee@example.test', role=OrgRole.APPROVER, spending_limit=200),
        SimpleNamespace(id=actor), _context(org, INVITE_MEMBERS)))
    assert result['status'] == 'invited'
    assert calls == []


@pytest.mark.parametrize('operation', ['create', 'resend', 'cancel', 'accept'])
def test_repository_invitation_mutations_use_actor_and_tenant_audited_rpc(monkeypatch, operation):
    org, actor, member = uuid4(), uuid4(), uuid4()
    calls = []

    class DB:
        def rpc(self, name, data):
            calls.append((name, data))
            return object()

    async def execute(_query):
        return SimpleNamespace(data=None)

    monkeypatch.setattr(repository_module, 'execute', execute)
    repo = MemberRepository.__new__(MemberRepository)
    repo.db = DB()
    expires = datetime.now(UTC) + timedelta(days=7)

    async def run():
        if operation == 'create':
            await repo.create_invitation_with_capacity(org_id=org, invited_by=actor, seat_limit=5,
                role=OrgRole.APPROVER, department=None, spending_limit=200,
                invite_email='invitee@example.test', invite_token='secret', expires_at=expires)
        elif operation == 'resend':
            await repo.resend_invitation_with_capacity(org_id=org, actor_id=actor, membership_id=member,
                seat_limit=5, invite_token='secret', expires_at=expires)
        elif operation == 'cancel':
            await repo.clear_invitation(member, org_id=org, actor_id=actor)
        else:
            await repo.accept_invitation_with_capacity(org_id=org, membership_id=member,
                token='secret', user_id=actor, seat_limit=5)

    asyncio.run(run())
    assert len(calls) == 1
    name, payload = calls[0]
    assert name == 'mutate_org_invitation_with_audit'
    assert payload['p_org_id'] == str(org)
    assert payload['p_actor_id'] == str(actor)
    assert payload['p_action'] == operation
    assert payload['p_membership_id'] == (None if operation == 'create' else str(member))


@pytest.mark.parametrize('operation', ['resend', 'cancel', 'accept'])
def test_routes_and_service_forward_authenticated_actor_and_tenant(monkeypatch, operation):
    org, member = uuid4(), uuid4()
    ctx = _context(org, INVITE_MEMBERS)
    actor = ctx.user_id
    invitation = SimpleNamespace(id=member, org_id=org, is_active=False,
        user_id=actor, role=OrgRole.APPROVER,
        invite_email='invitee@example.test', invite_token='secret',
        invite_expires_at=datetime.now(UTC) + timedelta(days=1))
    calls = []

    class Members:
        async def get_membership(self, _member):
            return invitation

        async def get_by_invite_token(self, _token):
            return invitation

        async def resend_invitation_with_capacity(self, **kwargs):
            calls.append(kwargs)
            return invitation

        async def clear_invitation(self, membership_id, **kwargs):
            calls.append({'membership_id': membership_id, **kwargs})
            return invitation

        async def accept_invitation_with_capacity(self, **kwargs):
            calls.append(kwargs)
            return invitation

    class Organizations:
        async def get_organization(self, _org):
            return SimpleNamespace(plan=PlanType.FREE)

    service = MemberService.__new__(MemberService)
    service.members = Members()
    service.organizations = Organizations()
    monkeypatch.setattr(router, 'get_container', lambda: SimpleNamespace(member_service=service))

    async def run():
        if operation == 'resend':
            await router.resend_invitation(member, ctx)
        elif operation == 'cancel':
            await router.cancel_invitation(member, ctx)
        else:
            await router.accept_invite(router.AcceptInviteRequest(token='secret'), SimpleNamespace(id=actor))

    asyncio.run(run())
    assert len(calls) == 1
    assert calls[0]['org_id'] == org
    assert calls[0]['membership_id'] == member
    assert str(calls[0]['user_id' if operation == 'accept' else 'actor_id']) == str(actor)


@pytest.mark.parametrize('operation', ['create', 'resend', 'cancel', 'accept'])
@pytest.mark.parametrize('message,code,status', [
    ('Not authorized', '42501', 403),
    ('INVITATION_EMAIL_MISMATCH', '42501', 403),
    ('MEMBERSHIP_ALREADY_EXISTS', 'P0001', 409),
    ('PENDING_INVITATION_NOT_FOUND', 'P0002', 404),
    ('INVITATION_ALREADY_EXISTS', 'P0001', 409),
    ('Invalid authority limit', '22023', 422),
])
def test_database_invitation_rejections_have_stable_http_errors(operation, message, code, status):
    org, actor, member = uuid4(), uuid4(), uuid4()

    class Rejection(Exception):
        pass

    exc = Rejection(message)
    exc.code = code

    class Members:
        async def get_by_invite_token(self, _token):
            return SimpleNamespace(id=member, org_id=org, invite_expires_at=datetime.now(UTC)+timedelta(days=1))

        async def create_invitation_with_capacity(self, **kwargs):
            raise exc

        async def resend_invitation_with_capacity(self, **kwargs):
            raise exc

        async def clear_invitation(self, *args, **kwargs):
            raise exc

        async def accept_invitation_with_capacity(self, **kwargs):
            raise exc

    class Organizations:
        async def get_organization(self, _org):
            return SimpleNamespace(plan=PlanType.FREE)

    service = MemberService.__new__(MemberService)
    service.members = Members()
    service.organizations = Organizations()

    async def run():
        with pytest.raises(HTTPException) as error:
            if operation == 'create':
                await service.create_invitation(org_id=org, seat_limit=5, role=OrgRole.APPROVER,
                    department=None, spending_limit=200, invited_by=actor, email='invitee@example.test')
            elif operation == 'resend':
                await service.resend_invitation(member, 5, org_id=org, actor_id=actor)
            elif operation == 'cancel':
                await service.cancel_invitation(member, org_id=org, actor_id=actor)
            else:
                await service.accept_invitation('secret', actor)
        assert error.value.status_code == status

    asyncio.run(run())


def test_accept_response_reports_the_membership_row_the_database_activated(monkeypatch):
    """FreePi 3 needs the exact organization, not a workspace-list inference."""
    org, member, actor = uuid4(), uuid4(), uuid4()
    activated = SimpleNamespace(
        id=member, org_id=org, user_id=actor, role=OrgRole.APPROVER, is_active=True,
    )

    class Members:
        async def get_by_invite_token(self, _token):
            return SimpleNamespace(
                id=member, org_id=org, is_active=False,
                invite_email='invitee@example.test', invite_token='secret',
                invite_expires_at=datetime.now(UTC) + timedelta(days=1),
            )

        async def accept_invitation_with_capacity(self, **_kwargs):
            return activated

    class Organizations:
        async def get_organization(self, _org):
            return SimpleNamespace(plan=PlanType.FREE)

    service = MemberService.__new__(MemberService)
    service.members = Members()
    service.organizations = Organizations()
    monkeypatch.setattr(router, 'get_container', lambda: SimpleNamespace(member_service=service))

    body = asyncio.run(
        router.accept_invite(router.AcceptInviteRequest(token='secret'), SimpleNamespace(id=actor))
    )
    assert body == {
        'membership_id': str(member),
        'org_id': str(org),
        'user_id': str(actor),
        'role': OrgRole.APPROVER.value,
        'status': 'active',
    }
    assert 'secret' not in str(body)


def test_wrong_user_acceptance_is_refused_without_consuming_the_invitation(monkeypatch):
    """The database rejects a mismatched verified email; the route returns 403."""
    org, member, actor = uuid4(), uuid4(), uuid4()

    class Members:
        async def get_by_invite_token(self, _token):
            return SimpleNamespace(
                id=member, org_id=org, is_active=False,
                invite_email='invitee@example.test', invite_token='secret',
                invite_expires_at=datetime.now(UTC) + timedelta(days=1),
            )

        async def accept_invitation_with_capacity(self, **_kwargs):
            error = RuntimeError('INVITATION_EMAIL_MISMATCH')
            error.code = '42501'
            raise error

    class Organizations:
        async def get_organization(self, _org):
            return SimpleNamespace(plan=PlanType.FREE)

    service = MemberService.__new__(MemberService)
    service.members = Members()
    service.organizations = Organizations()
    monkeypatch.setattr(router, 'get_container', lambda: SimpleNamespace(member_service=service))

    with pytest.raises(HTTPException) as refused:
        asyncio.run(
            router.accept_invite(router.AcceptInviteRequest(token='secret'), SimpleNamespace(id=actor))
        )
    assert refused.value.status_code == 403
