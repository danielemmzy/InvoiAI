"""AC2: caller requests are read-through-RPC only and cannot fall back to service writes."""

from types import SimpleNamespace

import pytest

from app.core import supabase as database
from app.core.error_handler import classify_exception


class _Builder:
    def __init__(self):
        self.calls = []

    def select(self, *_args, **_kwargs):
        self.calls.append(("select", None))
        return self

    def insert(self, payload):
        self.calls.append(("insert", payload))
        return self

    def update(self, payload):
        self.calls.append(("update", payload))
        return self

    def delete(self):
        self.calls.append(("delete", None))
        return self

    def upsert(self, payload, **_kwargs):
        self.calls.append(("upsert", payload))
        return self


class _Client:
    def __init__(self):
        self.builders = []

    def table(self, name):
        builder = _Builder()
        builder.name = name
        self.builders.append(builder)
        return builder


@pytest.fixture
def caller_client(monkeypatch):
    client = _Client()
    monkeypatch.setattr(database, "get_user_supabase", lambda token, **_kwargs: client)
    monkeypatch.setattr(
        database,
        "_service_client",
        SimpleNamespace(table=lambda _name: pytest.fail("service role used")),
    )
    return client


@pytest.mark.parametrize("operation", ["insert", "update", "delete", "upsert"])
def test_caller_mode_denies_every_direct_write_before_network_io(caller_client, operation):
    with database.request_database_scope("caller"):
        table = database.get_supabase().table("documents")
        with pytest.raises(database.CallerWriteDenied, match="audited RPC"):
            if operation == "delete":
                table.delete()
            else:
                getattr(table, operation)({"id": "forged"})
    # The guard must reject before any write operation reaches the SDK builder.
    assert caller_client.builders[0].calls == []


def test_caller_mode_still_allows_scoped_reads(caller_client):
    with database.request_database_scope("caller"):
        table = database.get_supabase().table("documents")
        table.select("id")
        assert caller_client.builders[0].calls == [("select", None)]


def test_caller_mode_allows_only_the_onboarding_draft_table_direct_write(caller_client):
    with database.request_database_scope("caller"):
        draft = database.get_supabase().table("onboarding_drafts")
        draft.update({"step": 2})
        assert caller_client.builders[0].calls == [("update", {"step": 2})]


def test_service_audit_scope_keeps_worker_write_capability(monkeypatch):
    service = _Client()
    monkeypatch.setattr(database, "_create_request_client", lambda *_a, **_k: service)
    with database.request_audit_scope():
        database.get_supabase().table("documents").insert({"id": "worker-write"})
    assert service.builders[0].calls == [("insert", {"id": "worker-write"})]


def test_permission_failures_map_to_a_non_retryable_denial():
    descriptor = classify_exception(database.CallerWriteDenied("denied"))
    assert descriptor.status_code == 403
    assert descriptor.code == "FORBIDDEN"
    assert descriptor.retryable is False

    postgrest = type("APIError", (Exception,), {"__module__": "postgrest.exceptions"})(
        "new row violates row-level security policy",
    )
    postgrest.code = "42501"
    mapped = classify_exception(postgrest)
    assert mapped.status_code == 403
    assert mapped.code == "FORBIDDEN"
