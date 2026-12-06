"""AP human adapters reject unverified persistence without table-write fallback."""
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
import importlib

import pytest
from app.core.error_handler import AppError


def service_class():
    try:
        module = importlib.import_module('app.services.ap.human_workflow_service')
    except ModuleNotFoundError:
        pytest.fail('APHumanWorkflowService is not implemented')
    return module.APHumanWorkflowService


class Database:
    def __init__(self, result=None, error=None):
        self.result = result
        self.error = error
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        return self

    def execute(self):
        if self.error:
            raise self.error
        return SimpleNamespace(data=self.result)

    def table(self, name):
        raise AssertionError('No direct-write or table fallback is allowed')


@pytest.mark.asyncio
async def test_coding_service_returns_only_verified_context():
    org, doc, actor = [uuid4() for _ in range(3)]
    result = dict(org_id=str(org), document_id=str(doc), actor_id=str(actor), approved=True,
                  gl_coding_status='approved', ap_status='coding', updated=2, already_approved=False)
    database = Database(result)
    assert await service_class()(db=database).approve_coding(org, doc, actor) == result
    assert database.calls == [('ticket4_approve_ap_coding', dict(p_org_id=str(org), p_document_id=str(doc), p_actor_id=str(actor)))]


@pytest.mark.asyncio
@pytest.mark.parametrize('bad', [None, [], {}, {'approved': True}, [{'approved': True}], ['unexpected']])
async def test_coding_service_rejects_malformed_results(bad):
    with pytest.raises(AppError) as caught:
        await service_class()(db=Database(bad)).approve_coding(uuid4(), uuid4(), uuid4())
    assert caught.value.status_code == 503


@pytest.mark.asyncio
async def test_submit_attests_read_only_plan_and_checks_workflow_result(monkeypatch):
    org, doc, actor, workflow = [uuid4() for _ in range(4)]
    result = dict(org_id=str(org), document_id=str(doc), actor_id=str(actor), workflow_id=str(workflow),
                  submitted=True, already_submitted=False, ap_status='awaiting_approval')
    database = Database(result)
    plan = {'steps': ['server-owned']}
    plan_id = uuid4()
    attest = AsyncMock(return_value=plan_id)
    service = service_class()(db=database, attest=attest)
    monkeypatch.setattr(service, '_prepare_plan', AsyncMock(return_value=plan))
    assert await service.submit(org, doc, actor) == result
    attest.assert_awaited_once_with(org, doc, actor, plan)
    assert database.calls == [('ticket4_commit_ap_approval', dict(p_org_id=str(org),
                               p_document_id=str(doc), p_actor_id=str(actor), p_plan_id=str(plan_id)))]


@pytest.mark.asyncio
@pytest.mark.parametrize('field,value', [('org_id', 'foreign'), ('document_id', 'foreign'), ('actor_id', 'foreign'),
                                        ('workflow_id', 'invalid'), ('submitted', False), ('ap_status', 'approved')])
async def test_submit_rejects_mismatched_results(field, value, monkeypatch):
    org, doc, actor = [uuid4() for _ in range(3)]
    result = dict(org_id=str(org), document_id=str(doc), actor_id=str(actor), workflow_id=str(uuid4()),
                  submitted=True, already_submitted=False, ap_status='awaiting_approval')
    result[field] = value
    service = service_class()(db=Database(result))
    monkeypatch.setattr(service, '_prepare_plan', AsyncMock(return_value=None))
    with pytest.raises(AppError) as caught:
        await service.submit(org, doc, actor)
    assert caught.value.status_code == 503


@pytest.mark.asyncio
@pytest.mark.parametrize('dbcode,status', [('42501',403), ('P0002',404), ('55000',409), ('22023',422), ('PGRST202',503)])
async def test_errors_are_safe_and_never_fallback(dbcode, status):
    class Failure(Exception):
        code = dbcode
    with pytest.raises(AppError) as caught:
        await service_class()(db=Database(error=Failure('private SQL / tenant metadata'))).approve_coding(uuid4(), uuid4(), uuid4())
    assert caught.value.status_code == status
    assert 'private SQL' not in str(caught.value)
