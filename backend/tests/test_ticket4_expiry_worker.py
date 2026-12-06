from types import SimpleNamespace
from unittest.mock import AsyncMock


async def test_expiry_worker_uses_only_persisted_tenants(monkeypatch):
    from app.workers.delegation_expiry_worker import DelegationExpiryWorker
    import app.workers.delegation_expiry_worker as module
    queries = []

    class Query:
        def __getattr__(self, _):
            return lambda *args, **kwargs: self

    class DB:
        def table(self, name):
            assert name == "approval_delegations"
            return Query()

        def rpc(self, name, args):
            queries.append((name, args))
            return Query()

    execute = AsyncMock(side_effect=[SimpleNamespace(data=[{"org_id": "a"}, {"org_id": "a"}, {"org_id": "b"}]),
                                    SimpleNamespace(data=2), SimpleNamespace(data=1)])
    monkeypatch.setattr(module, "execute", execute)
    assert await DelegationExpiryWorker(db=DB()).run() == {"expired": 3, "organizations": 2}
    assert queries == [("expire_approval_delegations_with_audit", {"p_org_id": "a"}),
                       ("expire_approval_delegations_with_audit", {"p_org_id": "b"})]
