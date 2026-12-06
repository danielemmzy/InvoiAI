from types import SimpleNamespace
from app.repositories.organization.member_repository import MemberRepository


async def test_invitation_lookup_uses_recipient_bound_rpc_not_roster_token_filter(
    monkeypatch,
):
    calls = []

    class Query:
        def execute(self):
            return SimpleNamespace(data=[])

    class DB:
        def rpc(self, name, params):
            calls.append((name, params))
            return Query()

        def table(self, *_):
            raise AssertionError("roster cannot reveal invite tokens")

    repository = MemberRepository.__new__(MemberRepository)
    repository.db = DB()
    assert await repository.get_by_invite_token("opaque-token") is None
    assert calls == [("ticket4_lookup_invitation", {"p_token": "opaque-token"})]
