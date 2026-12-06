"""Supabase Auth SDK calls are synchronous; async endpoints must not call them inline."""

import threading
from types import SimpleNamespace

import pytest

from app.repositories.auth.auth_repository import AuthRepository


@pytest.mark.asyncio
async def test_signup_runs_off_the_event_loop(monkeypatch):
    repo = AuthRepository()
    seen = {}

    class FakeAdmin:
        def create_user(self, payload):
            seen["thread"] = threading.get_ident()
            seen["payload"] = payload
            return {"user": "created"}

    monkeypatch.setattr("app.core.supabase.get_supabase", lambda: SimpleNamespace(
        auth=SimpleNamespace(admin=FakeAdmin(), sign_up=lambda _: pytest.fail("native signup called")),
    ))

    result = await repo.signup("person@example.com", "secret")

    assert result == {"user": "created"}
    assert seen["payload"]["email"] == "person@example.com"
    assert seen["payload"]["email_confirm"] is False
    assert seen["payload"]["app_metadata"] == {"invoiai_otp_required": True}
    assert seen["thread"] != threading.get_ident()


@pytest.mark.asyncio
async def test_admin_confirm_email_runs_off_the_event_loop(monkeypatch):
    repo = AuthRepository()
    seen = {}

    class FakeAdmin:
        def get_user_by_id(self, user_id):
            return SimpleNamespace(user=SimpleNamespace(email="correct@example.com"))

        def update_user_by_id(self, user_id, values):
            seen["thread"] = threading.get_ident()
            seen["values"] = values
            return SimpleNamespace(user=SimpleNamespace(
                id=user_id, email="correct@example.com", email_confirmed_at="confirmed",
                app_metadata={"invoiai_otp_required": True, **values["app_metadata"]},
            ))

    class FakeClient:
        auth = type("A", (), {"admin": FakeAdmin()})()

    import app.core.supabase as supabase_module

    monkeypatch.setattr(supabase_module, "get_supabase", lambda: FakeClient())

    assert not await repo.admin_confirm_email("user-1", "stale@example.com")
    assert not seen
    assert await repo.admin_confirm_email("user-1", "correct@example.com")

    assert seen["values"] == {
        "email_confirm": True,
        "app_metadata": {"invoiai_otp_required": True, "invoiai_otp_verified_email": "correct@example.com"},
    }
    assert seen["thread"] != threading.get_ident()
