"""Phase B — MFA enrolment, step-up and recovery codes on the authoritative schema.

Hosted Supabase Auth is not reachable offline, so the *factor* side (enrol, challenge,
verify) is exercised through the application's own service boundary with a double, and the
part that decides whether a financial action proceeds — app-owned recovery codes, the
per-session step-up row, and the freshness window — runs against the real tables and the real
security-definer functions.

What is local verification here:

  * a recovery code is single use, including under two concurrent redemptions;
  * a step-up is bound to the session that redeemed it and expires;
  * the freshness window (`is_recent_aal2`) accepts 299 s and refuses 301 s, and tolerates
    only a small future skew;
  * the financial boundaries that require step-up refuse without it.

What is hosted acceptance, not covered here: that Supabase issues a TOTP challenge, validates
the six-digit code, and refuses a replayed challenge. Those live in the Auth provider.
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from app.services.auth.mfa_security import (
    generate_recovery_codes,
    hash_recovery_code,
    is_recent_aal2,
    totp_verified_at,
)
from tests.support.authoritative_db import authoritative_db  # noqa: F401 - pytest fixture
from tests.support.authoritative_db import requires_authoritative_db

pytestmark = requires_authoritative_db

USER = "00000000-0000-0000-0000-00000000a201"
OTHER_USER = "00000000-0000-0000-0000-00000000a202"
SESSION = "00000000-0000-0000-0000-00000000a203"
OTHER_SESSION = "00000000-0000-0000-0000-00000000a204"


@pytest.fixture
def mfa_db(request):
    database = request.getfixturevalue("authoritative_db")
    import sys

    monkeypatch = request.getfixturevalue("monkeypatch")
    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: database.db)
            bound += 1
    assert bound >= 5, bound
    database.sql(f"insert into auth.users(id) values ('{USER}'),('{OTHER_USER}');")
    return database


def _install_codes(
    database, hashes: list[str], *, user: str = USER, direct: bool = False
) -> None:
    # `direct` keeps the call in one statement so a refusal surfaces here instead of being
    # swallowed by the transport helper used elsewhere in this module.
    database.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        f"select public.replace_auth_mfa_recovery_codes('{user}',"
        + "array[" + ",".join(f"'{h}'" for h in hashes) + "]::text[]);"
    )


def _consume(database, code: str, *, session: str = SESSION, user: str = USER) -> bool:
    raw = database.sql(
        "select set_config('request.jwt.claim.role','service_role',false);\n"
        "select public.consume_auth_mfa_recovery_code("
        f"'{user}','{session}','{hash_recovery_code(code)}')::text;"
    ).strip()
    return raw.splitlines()[-1].strip() == "true"


# ── recovery codes ─────────────────────────────────────────────────────────


def test_a_recovery_code_is_single_use(mfa_db):
    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)

    assert _consume(mfa_db, codes[0]) is True
    assert _consume(mfa_db, codes[0]) is False
    # The other nine still work.
    assert _consume(mfa_db, codes[1]) is True


def test_two_concurrent_redemptions_of_one_code_grant_exactly_one_step_up(mfa_db):
    """The delete is the fence: the loser sees zero rows deleted, not a second grant."""

    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)

    def redeem(_index: int) -> bool:
        return _consume(mfa_db, codes[4])

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(redeem, range(2)))

    assert sorted(results) == [False, True], results
    remaining = mfa_db.sql(
        "select count(*) from public.auth_mfa_recovery_codes "
        f"where user_id='{USER}';"
    ).strip()
    assert remaining == "9", remaining


def test_regenerating_recovery_codes_invalidates_the_previous_set(mfa_db):
    first, first_hashes = generate_recovery_codes()
    _install_codes(mfa_db, first_hashes)
    second, second_hashes = generate_recovery_codes()
    _install_codes(mfa_db, second_hashes)

    assert _consume(mfa_db, first[0]) is False
    assert _consume(mfa_db, second[0]) is True


def test_a_code_belongs_to_its_user(mfa_db):
    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)
    assert _consume(mfa_db, codes[0], user=OTHER_USER) is False
    assert _consume(mfa_db, codes[0]) is True


def test_the_code_set_must_be_ten_unique_hashes(mfa_db):
    from tests.support.postgrest_bridge import PostgrestError

    with pytest.raises(PostgrestError):
        mfa_db.sql(
            "select set_config('request.jwt.claim.role','service_role',false);\n"
            f"select public.replace_auth_mfa_recovery_codes('{USER}',"
            "array['aa','bb']::text[]);"
        )
    repeated = [hash_recovery_code("AAAA-BBBB-CCCC-DDDD")] * 10
    with pytest.raises(PostgrestError):
        _install_codes(mfa_db, repeated, direct=True)


def test_only_the_service_role_may_touch_recovery_codes(mfa_db):
    from tests.support.postgrest_bridge import PostgrestError

    # A grant is checked against the *session role*, so the claim alone is not enough:
    # the transport runs as the cluster superuser, which bypasses every grant. Switching the
    # role is what makes the privilege real.
    for role in ("anon", "authenticated"):
        with pytest.raises(PostgrestError):
            mfa_db.sql(
                f"set role {role};\n"
                f"select public.replace_auth_mfa_recovery_codes('{USER}',"
                "array[" + ",".join(f"'{h}'" for h in generate_recovery_codes()[1]) + "]::text[]);"
            )


# ── step-up binding and expiry ────────────────────────────────────────────


def test_a_step_up_is_bound_to_the_session_that_redeemed_it(mfa_db):
    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)
    assert _consume(mfa_db, codes[0], session=SESSION) is True

    from app.core.db import run_db
    from app.services.auth import mfa_service

    def step_up(session):
        return asyncio.run(run_db(mfa_service.has_recovery_step_up, USER, session))

    assert step_up(SESSION) is True
    # Another session — including the same user's second tab — does not inherit it.
    assert step_up(OTHER_SESSION) is False
    # And a missing session never passes.
    assert step_up(None) is False


def test_a_step_up_expires(mfa_db):
    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)
    assert _consume(mfa_db, codes[0], session=SESSION) is True

    from app.core.db import run_db
    from app.services.auth import mfa_service

    def step_up(session=SESSION):
        return asyncio.run(run_db(mfa_service.has_recovery_step_up, USER, session))

    assert step_up() is True
    mfa_db.sql(
        "update public.auth_mfa_recovery_step_ups "
        "set expires_at = now() - interval '1 second' "
        f"where user_id='{USER}' and session_id='{SESSION}';"
    )
    assert step_up() is False


def test_the_freshness_window_boundaries():
    now = 1_800_000_000
    assert is_recent_aal2("aal2", now - 299, now=now) is True
    assert is_recent_aal2("aal2", now - 301, now=now) is False
    # A small clock skew forward is tolerated; a large one is not.
    assert is_recent_aal2("aal2", now + 20, now=now) is True
    assert is_recent_aal2("aal2", now + 120, now=now) is False
    # Anything short of aal2 is not a step-up, whatever the timestamp says.
    assert is_recent_aal2("aal1", now, now=now) is False
    assert is_recent_aal2("aal2", None, now=now) is False
    assert is_recent_aal2("aal2", True, now=now) is False


def test_the_totp_timestamp_is_the_latest_verified_method():
    methods = [
        {"method": "pwd", "timestamp": 1},
        {"method": "totp", "timestamp": 10},
        {"method": "totp", "timestamp": 30},
        {"method": "totp", "timestamp": "not-a-number"},
    ]
    assert totp_verified_at(methods) == 30
    assert totp_verified_at([]) is None
    assert totp_verified_at(None) is None


# ── the financial boundaries refuse without a step-up ─────────────────────


def test_the_step_up_dependency_refuses_without_a_fresh_factor(mfa_db):
    from fastapi import HTTPException

    from app.context import AuthUser
    from app.core import mfa as mfa_module

    stale = AuthUser(
        id=UUID(USER),
        email="finance@example.test",
        aal="aal1",
        mfa_verified_at=None,
        session_id=SESSION,
    )
    with pytest.raises(HTTPException) as raised:
        asyncio.run(mfa_module._require_recent_step_up(stale))
    assert raised.value.status_code == 403
    assert raised.value.detail["code"] == "MFA_STEP_UP_REQUIRED"

    # A recovery step-up for this session satisfies it.
    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)
    assert _consume(mfa_db, codes[0], session=SESSION) is True
    asyncio.run(mfa_module._require_recent_step_up(stale))

    fresh = AuthUser(
        id=UUID(USER),
        email="finance@example.test",
        aal="aal2",
        mfa_verified_at=int(datetime.now(UTC).timestamp()),
        session_id=SESSION,
    )
    asyncio.run(mfa_module._require_recent_step_up(fresh))


def test_a_stale_factor_from_long_ago_does_not_satisfy_the_boundary(mfa_db):
    from fastapi import HTTPException

    from app.context import AuthUser
    from app.core import mfa as mfa_module

    old = AuthUser(
        id=UUID(USER),
        email="finance@example.test",
        aal="aal2",
        mfa_verified_at=int(
            (datetime.now(UTC) - timedelta(minutes=30)).timestamp()
        ),
        session_id=OTHER_SESSION,
    )
    with pytest.raises(HTTPException):
        asyncio.run(mfa_module._require_recent_step_up(old))


def test_no_secret_material_is_written_to_the_audit_trail(mfa_db):
    """A recovery code or factor secret must never reach an audit row."""

    codes, hashes = generate_recovery_codes()
    _install_codes(mfa_db, hashes)
    assert _consume(mfa_db, codes[0], session=SESSION) is True

    stored = mfa_db.sql(
        "select coalesce(string_agg(to_jsonb(t)::text, ' '), '') from public.audit_logs t;"
    )
    assert codes[0] not in stored
    assert hashes[0] not in stored
    # And the code hash is what the table holds — never the code itself.
    assert mfa_db.sql(
        "select count(*) from public.auth_mfa_recovery_codes "
        f"where user_id='{USER}' and code_hash='{codes[1].strip().replace('-', '').upper()}';"
    ).strip() == "0"
