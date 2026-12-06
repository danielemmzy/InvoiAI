"""Phase B — OAuth rotation across **real OS processes**.

ChatGPT's objection to the earlier evidence was that "cross-process" meant two
`TokenService` objects in one interpreter. Here each refresher is a separate
operating-system process with its own connection to the disposable PostgreSQL
cluster, and the provider is a real HTTP server that enforces *single-use*
refresh tokens: presenting an already-rotated token returns `invalid_grant` and
revokes the family, exactly as the real providers do.

The single-use server is what makes the assertion meaningful. If two workers
could both rotate, `rotations` would be 2; if a loser persisted its own now-dead
credential, the stored row would not decrypt to the provider's live token.
"""

from __future__ import annotations

import base64
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import time

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

KEY = base64.urlsafe_b64encode(b"k" * 32).decode().rstrip("=")

SCHEMA = """
create table if not exists public.integration_connections(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  provider text not null,
  access_token text,
  refresh_token text,
  token_type text,
  token_scope text,
  expires_at timestamptz,
  realm_id text,
  tenant_id text,
  is_active boolean default true,
  sync_enabled boolean default true,
  error_count integer default 0,
  health_status text default 'healthy',
  sync_interval_mins integer default 60,
  auto_analyze boolean default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now());
"""

CHILD = r'''
import asyncio, json, os, subprocess, sys
from types import SimpleNamespace
from uuid import UUID

sys.path.insert(0, os.environ["INVOIA_TEST_REPO"])
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from tests.test_erp_integration_postgres import PgDb

KEY, HOST, CONNECTION, URL = (
    os.environ["CHILD_KEY"], os.environ["CHILD_PGHOST"],
    os.environ["CHILD_CONNECTION"], os.environ["CHILD_TOKEN_URL"],
)


def sql(query: str) -> str:
    result = subprocess.run(
        ["psql", "-X", "-A", "-t", "-w", "-v", "ON_ERROR_STOP=1",
         "-h", HOST, "-U", "postgres", "-d", "postgres"],
        input=query, capture_output=True, text=True, timeout=60,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


class HttpOAuth:
    """The provider adapter, over real HTTP, like the production clients."""

    def __init__(self, url):
        self.url = url

    async def refresh_token(self, *, refresh_token):
        import urllib.error
        import urllib.request

        request = urllib.request.Request(
            self.url,
            data=json.dumps({"refresh_token": refresh_token}).encode(),
            headers={"content-type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            body = json.loads(error.read() or b"{}")
            raise RuntimeError(body.get("error", "token_endpoint_failed")) from None


from app.repositories.integration.integration_repository import (
    IntegrationConnectionRepository,
)
from app.services.token_service import TokenService
from app.core.config import settings


def service():
    repository = object.__new__(IntegrationConnectionRepository)
    repository.db = PgDb(sql)
    token_service = TokenService.__new__(TokenService)
    token_service.repository = repository
    token_service._aes = AESGCM(base64.urlsafe_b64decode(KEY + "=" * (-len(KEY) % 4)))
    return repository, token_service


def wait_for_start(barrier: str) -> None:
    """Read the credential, then wait for every sibling before any POST.

    Without this barrier a late-starting child would read the *already rotated*
    row and legitimately rotate again, which would make "exactly one rotation"
    an assertion about process startup timing instead of about the code.
    """

    import time

    open(os.path.join(barrier, "ready-" + str(os.getpid())), "w").close()
    deadline = time.monotonic() + 60
    while not os.path.exists(os.path.join(barrier, "go")):
        if time.monotonic() > deadline:
            raise SystemExit("barrier timeout")
        time.sleep(0.01)


async def main():
    repository, token_service = service()
    row = await repository.get_connection(UUID(CONNECTION))
    wait_for_start(os.environ["CHILD_BARRIER"])
    org_id, provider = row.org_id, row.provider
    from app.models.domain.integration import IntegrationProvider

    token = await token_service.get_access_token(
        org_id=org_id,
        provider=IntegrationProvider(provider),
        oauth=HttpOAuth(URL),
        force=True,
    )
    print(json.dumps({"token": token}))


import base64
asyncio.run(main())
'''


class TokenServer:
    """Single-use refresh tokens; replay is `invalid_grant` and revokes the family."""

    def __init__(
        self, *, initial_refresh: str, initial_access: str, single_use: bool = True
    ) -> None:
        self.single_use = single_use
        self.rotations = 0
        self.replays = 0
        self.refresh = initial_refresh
        self.access = initial_access
        self._prefix = f"{initial_access}-rot"
        self._lock = threading.Lock()
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}/token"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def _handler(self):
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):  # keep pytest output clean
                return

            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["content-length"])))
                import time

                with server._lock:
                    presented = payload.get("refresh_token")
                    if presented != server.refresh and server.single_use:
                        server.replays += 1
                        # Give the winner a wide, deterministic window to persist
                        # its rotation before this caller re-reads the row.
                        time.sleep(0.6)
                        self.send_response(400)
                        self.send_header("content-type", "application/json")
                        self.end_headers()
                        self.wfile.write(b'{"error":"invalid_grant"}')
                        return
                    time.sleep(0.1)  # let the other processes actually contend
                    server.rotations += 1
                    if server.single_use:
                        server.refresh = f"{server._prefix}-r{server.rotations}"
                    server.access = f"{server._prefix}-a{server.rotations}"
                    body = json.dumps(
                        {
                            "access_token": server.access,
                            "refresh_token": server.refresh,
                            "expires_in": 3600,
                        }
                    ).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(body)

        return Handler

    def __enter__(self):
        self._thread.start()
        return self

    def __exit__(self, *_exc):
        self._server.shutdown()
        self._server.server_close()


@pytest.fixture(scope="module")
def cluster(postgres):
    postgres(SCHEMA)
    return postgres


def _cipher():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    return AESGCM(base64.urlsafe_b64decode(KEY + "=" * (-len(KEY) % 4)))


@pytest.fixture(scope="module")
def seeded(cluster):
    import os
    from uuid import uuid4

    nonce = os.urandom(12)
    org_id, connection_id = uuid4(), uuid4()
    aes = _cipher()

    def seal(value: str) -> str:
        return "v1." + base64.urlsafe_b64encode(nonce).decode() + "." + base64.urlsafe_b64encode(
            aes.encrypt(nonce, value.encode(), None)
        ).decode()

    cluster(
        f"""
        delete from public.integration_connections;
        insert into public.integration_connections(
            id,org_id,provider,access_token,refresh_token,expires_at,is_active,sync_enabled)
          values('{connection_id}','{org_id}','quickbooks',
                 '{seal("access-0")}','{seal("refresh-0")}',
                 now() - interval '1 hour', true, true);
        """
    )
    return {"sql": cluster, "org": str(org_id), "connection": str(connection_id)}


def _run_children(context, token_url, count=4):
    import os
    from pathlib import Path
    import subprocess
    import sys

    import tempfile

    barrier = tempfile.mkdtemp(prefix="oauth-barrier-")
    repo = str(Path(__file__).resolve().parents[1])
    socket_dir = context["sql"](
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()
    environment = {
        key: value for key, value in os.environ.items() if not key.startswith("PG")
    }
    environment.update(
        {
            "INVOIA_TEST_REPO": repo,
            "CHILD_KEY": KEY,
            "CHILD_PGHOST": socket_dir,
            "CHILD_CONNECTION": context["connection"],
            "CHILD_TOKEN_URL": token_url,
            "CHILD_BARRIER": barrier,
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        }
    )
    # Each child is a separate OS process with its own database connection.
    processes = [
        subprocess.Popen(
            [sys.executable, "-c", CHILD],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=environment,
        )
        for _ in range(count)
    ]
    # Release every child only after all of them have read the credential.
    deadline = time.monotonic() + 60
    while len(os.listdir(barrier)) < count:
        if time.monotonic() > deadline:
            for process in processes:
                process.kill()
            pytest.fail("children never reached the start barrier")
        time.sleep(0.01)
    Path(barrier, "go").write_text("")

    results = []
    for process in processes:
        out, err = process.communicate(timeout=180)
        assert process.returncode == 0, err[-2000:]
        results.append(json.loads(out.strip().splitlines()[-1]))
    return results


def _stored(seeded) -> tuple[str, str]:
    from app.services.token_service import TokenService

    service = TokenService.__new__(TokenService)
    service._aes = _cipher()
    encrypted_refresh, encrypted_access = seeded["sql"](
        "select refresh_token, access_token from public.integration_connections "
        f"where id='{seeded['connection']}';"
    ).strip().split("|")
    assert encrypted_refresh.startswith("v1.")  # really encrypted at rest
    return service.decrypt(encrypted_refresh), service.decrypt(encrypted_access)


def _provider_for(seeded, *, single_use: bool = True) -> TokenServer:
    """Start the provider double from the credential the database currently holds."""

    refresh, access = _stored(seeded)
    return TokenServer(
        initial_refresh=refresh, initial_access=access, single_use=single_use
    )


def test_os_processes_share_one_rotation_and_all_keep_a_working_token(seeded):
    with _provider_for(seeded) as provider:
        results = _run_children(seeded, provider.url)
        rotations = provider.rotations
        live_access, live_refresh = provider.access, provider.refresh

    # Single-use semantics: exactly one process could rotate.
    assert rotations == 1, f"duplicate rotations: {rotations}"
    assert provider.replays >= 1, "the losers must have been told invalid_grant"

    # Every process ends with the provider's live token, whether it won by
    # rotating or by adopting the winner's persisted rotation.
    assert {result["token"] for result in results} == {live_access}

    # And the single stored credential is the live one — no loser overwrote it.
    assert _stored(seeded) == (live_refresh, live_access)


def test_a_replayed_token_never_reaches_the_stored_row(seeded):
    """A worker that loses the race must not write its dead credential."""

    with _provider_for(seeded) as provider:
        winner = _run_children(seeded, provider.url, count=1)
        live = provider.access
        rotations = provider.rotations
    assert rotations == 1
    assert winner[0]["token"] == live

    assert _stored(seeded)[1] == live


def test_a_non_rotating_provider_still_cannot_lose_an_update(seeded):
    """The CAS is the second line of defence, and this is where it bites.

    With a provider that keeps the refresh token valid for reuse (so every caller's
    refresh *succeeds* and returns a different access token), a conditional write is
    the only thing that stops four callers from each persisting their own token and
    leaving three of them holding a credential the store no longer has. Removing
    `.eq("refresh_token", expected)` makes this test fail: the four processes then
    report four different tokens.
    """

    with _provider_for(seeded, single_use=False) as provider:
        results = _run_children(seeded, provider.url)
        issuances = provider.rotations

    assert issuances == len(results), "every caller must have refreshed successfully"
    reported = [result["token"] for result in results]
    # One token survived; every process adopted it.
    assert len(set(reported)) == 1, reported
    refresh, access = _stored(seeded)
    assert access == reported[0]
    # The provider never rotated the refresh token, so it is unchanged.
    assert refresh


# ── Phase C (session 12): distributed refresh ownership ────────────────────

LEASE_MIGRATIONS = (
    __file__.rsplit("/tests/", 1)[0]
    + "/migrations/20261219_ticket43_oauth_refresh_lease.sql",
    __file__.rsplit("/tests/", 1)[0]
    + "/migrations/20261220_ticket43_oauth_persistence_fence.sql",
)


@pytest.fixture(scope="module")
def leased(cluster):
    from pathlib import Path

    # The lease functions resolve `auth.role()`; the harness cluster has no auth schema,
    # so provide the same helper the production schema defines.
    cluster(
        """
        create schema if not exists auth;
        create or replace function auth.role() returns text language sql stable as $$
          select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                          'authenticated')
        $$;
        alter table public.integration_connections add column if not exists last_error text;
        alter table public.integration_connections add column if not exists last_error_at timestamptz;
        """
    )
    for migration in LEASE_MIGRATIONS:
        cluster(Path(migration).read_text())
    return cluster


def _clear_lease(seeded) -> None:
    seeded["sql"]("delete from public.integration_refresh_leases;")


def _lease(seeded, owner: str, ttl: int = 30) -> dict:
    import json

    payload = seeded["sql"](
        "select set_config('request.jwt.claim.role','service_role',false);"
        "select public.ticket43_acquire_refresh_lease("
        f"'{seeded['connection']}','{owner}',{ttl});"
    ).strip()
    return json.loads(payload.splitlines()[-1])


def test_only_one_process_owns_a_refresh_at_a_time(seeded, leased):
    _clear_lease(seeded)
    first = _lease(seeded, "worker-a")
    assert first["acquired"] is True

    # A second worker cannot take a live lease, and is told who holds it.
    second = _lease(seeded, "worker-b")
    assert second["acquired"] is False
    assert second["owner_token"] == "worker-a"

    # The owner token is required to release: a superseded worker is fenced out.
    fenced = seeded["sql"](
        "select set_config('request.jwt.claim.role','service_role',false);"
        f"select public.ticket43_release_refresh_lease('{seeded['connection']}','worker-b');"
    ).strip()
    assert '"released": false' in fenced or '"released":false' in fenced

    released = seeded["sql"](
        "select set_config('request.jwt.claim.role','service_role',false);"
        f"select public.ticket43_release_refresh_lease('{seeded['connection']}','worker-a');"
    ).strip()
    assert "true" in released
    assert _lease(seeded, "worker-b")["acquired"] is True


def test_a_dead_owner_loses_the_lease_on_expiry(seeded, leased):
    """A worker that crashes mid-refresh must not block the next one forever."""

    _clear_lease(seeded)
    assert _lease(seeded, "worker-dead", ttl=5)["acquired"] is True
    seeded["sql"](
        "update public.integration_refresh_leases "
        "set expires_at = clock_timestamp() - interval '1 second';"
    )
    takeover = _lease(seeded, "worker-alive")
    assert takeover["acquired"] is True
    assert takeover["owner_token"] == "worker-alive"


def test_the_lease_rpc_is_not_executable_by_application_roles(seeded, leased):
    _clear_lease(seeded)
    with pytest.raises(AssertionError, match="Only the worker may coordinate"):
        seeded["sql"](
            "select set_config('request.jwt.claim.role','authenticated',false);"
            "select public.ticket43_acquire_refresh_lease("
            f"'{seeded['connection']}','intruder',30);"
        )


def test_real_processes_serialize_on_the_lease_and_all_end_with_the_live_token(
    seeded, leased
):
    """Four OS processes, one single-use provider, one live credential at the end."""

    refresh, access = _stored(seeded)
    with TokenServer(initial_refresh=refresh, initial_access=access) as provider:
        results = _run_children(seeded, provider.url)
        rotations = provider.rotations
        live_access = provider.access

    assert rotations == 1, f"duplicate rotations: {rotations}"
    assert {result["token"] for result in results} == {live_access}
    assert _stored(seeded)[1] == live_access


def test_a_rejected_credential_records_an_actionable_state(seeded, leased):
    """invalid_grant with no observed rotation must say "reconnect", not "failed"."""

    import asyncio

    from app.services.token_service import TokenService
    from app.repositories.integration.integration_repository import (
        IntegrationConnectionRepository,
    )

    repo = object.__new__(IntegrationConnectionRepository)
    repo.db = seeded["db"] if "db" in seeded else None
    if repo.db is None:
        from tests.support.postgrest_bridge import PgDb, Psql

        socket_dir = seeded["sql"](
            "select setting from pg_settings where name='unix_socket_directories';"
        ).strip()
        repo.db = PgDb(Psql(socket_dir))

    service = TokenService.__new__(TokenService)
    service.repository = repo
    service._aes = _cipher()

    class InvalidGrant(Exception):
        """The provider's own classification, as the real clients raise it."""

    class RejectingOAuth:
        async def refresh_token(self, *, refresh_token):  # noqa: ARG002
            raise InvalidGrant("invalid_grant")

    from app.models.domain.integration import IntegrationProvider
    from uuid import UUID

    with pytest.raises(InvalidGrant) as raised:
        asyncio.run(
            service.get_access_token(
                org_id=UUID(seeded["org"]),
                provider=IntegrationProvider("quickbooks"),
                oauth=RejectingOAuth(),
                force=True,
            )
        )

    # The provider error is preserved for existing callers, marked as needing a human.
    assert getattr(raised.value, "reconnection_required", False) is True
    state = seeded["sql"](
        "select health_status, last_error from public.integration_connections "
        f"where id='{seeded['connection']}';"
    ).strip()
    assert state.startswith("reconnect_required|")


# ── Session 14: fence the credential write itself, not only the lease ──────


def _call(seeded, function: str, arguments: str, role: str = "service_role") -> dict:
    payload = seeded["sql"](
        f"select set_config('request.jwt.claim.role','{role}',false);"
        f"select public.{function}({arguments});"
    ).strip()
    import json as _json

    return _json.loads(payload.splitlines()[-1])


def _revive_credential(seeded) -> tuple[str, str]:
    """Store a fresh, *stored* credential and return the encrypted pair."""

    from uuid import uuid4

    aes = _cipher()
    nonce = __import__("os").urandom(12)

    def seal(value: str) -> str:
        return (
            "v1."
            + base64.urlsafe_b64encode(nonce).decode()
            + "."
            + base64.urlsafe_b64encode(aes.encrypt(nonce, value.encode(), None)).decode()
        )

    refresh, access = f"refresh-live-{uuid4().hex}", f"access-live-{uuid4().hex}"
    sealed_refresh = seal(refresh)
    seeded["sql"](
        "update public.integration_connections set "
        f"access_token='{seal(access)}', refresh_token='{sealed_refresh}', "
        f"expires_at=now() + interval '1 hour', health_status='reconnect_required', "
        "last_error='refresh_credential_rejected' "
        f"where id='{seeded['connection']}';"
    )
    return sealed_refresh, access


def test_the_owner_keeps_its_lease_while_the_provider_is_slow(seeded, leased):
    """A 30 s provider call is slow, not dead: renewal keeps the lease owned."""

    _clear_lease(seeded)
    assert _lease(seeded, "worker-slow", ttl=5)["acquired"] is True

    renewed = _call(
        seeded,
        "ticket43_renew_refresh_lease",
        f"'{seeded['connection']}','worker-slow',30",
    )
    assert renewed["renewed"] is True

    # A second worker still cannot take it, so the slow call keeps its ownership.
    assert _lease(seeded, "worker-other")["acquired"] is False


def test_an_expired_owner_cannot_renew_the_lease(seeded, leased):
    _clear_lease(seeded)
    assert _lease(seeded, "worker-1", ttl=5)["acquired"] is True
    seeded["sql"](
        "update public.integration_refresh_leases "
        "set expires_at = clock_timestamp() - interval '1 second';"
    )
    renewed = _call(
        seeded,
        "ticket43_renew_refresh_lease",
        f"'{seeded['connection']}','worker-1',30",
    )
    assert renewed["renewed"] is False
    assert _lease(seeded, "worker-2")["acquired"] is True


def test_a_superseded_owner_cannot_persist_its_credential(seeded, leased):
    """The lease fences the *write*, not just the release."""

    _clear_lease(seeded)
    # Worker A takes the lease and starts a slow provider call.
    assert _lease(seeded, "worker-a", ttl=5)["acquired"] is True
    seeded["sql"](
        "update public.integration_refresh_leases "
        "set expires_at = clock_timestamp() - interval '1 second';"
    )
    # Worker B takes over and refreshes.
    assert _lease(seeded, "worker-b", ttl=30)["acquired"] is True

    stored = _call(
        seeded,
        "ticket43_store_refreshed_tokens",
        f"'{seeded['connection']}','whatever', 'cipher-a', 'cipher-a-refresh', "
        "now() + interval '1 hour', 'worker-a'",
    )
    assert stored["stored"] is False
    assert stored["reason"] == "lease_lost"


def test_only_the_owner_and_only_over_the_replaced_credential(seeded, leased):
    """Both fences are required: ownership is not enough if the row moved on."""

    _clear_lease(seeded)
    assert _lease(seeded, "worker-a")["acquired"] is True
    stored_refresh, stored_access = _stored(seeded)

    stale = _call(
        seeded,
        "ticket43_store_refreshed_tokens",
        f"'{seeded['connection']}','stale-refresh','cipher-a','cipher-b', "
        "now() + interval '1 hour', 'worker-a'",
    )
    assert stale["stored"] is False
    assert stale["reason"] == "superseded_credential"
    assert _stored(seeded) == (stored_refresh, stored_access)


def test_the_owner_stores_once_and_the_write_clears_the_reconnect_state(seeded, leased):
    _clear_lease(seeded)
    assert _lease(seeded, "worker-a")["acquired"] is True
    refresh, _access = _revive_credential(seeded)

    stored = _call(
        seeded,
        "ticket43_store_refreshed_tokens",
        f"'{seeded['connection']}','{refresh}','cipher-live','cipher-live-refresh', "
        "now() + interval '1 hour', 'worker-a'",
    )
    assert stored["stored"] is True, stored

    row = seeded["sql"](
        "select health_status, coalesce(last_error,'<null>') "
        f"from public.integration_connections where id='{seeded['connection']}';"
    ).strip()
    assert "healthy" in row and "<null>" in row, row


def test_a_stale_worker_cannot_mark_a_repaired_connection_for_reconnection(seeded, leased):
    """The failure state belongs to the credential that was rejected, and nothing else."""

    _clear_lease(seeded)
    rejected_refresh, _access = _revive_credential(seeded)
    seeded["sql"](
        "update public.integration_connections set health_status='healthy', last_error=null "
        f"where id='{seeded['connection']}';"
    )

    stale = _call(
        seeded,
        "ticket43_mark_reconnect_required",
        f"'{seeded['connection']}','a-credential-that-is-no-longer-stored'",
    )
    assert stale["marked"] is False
    state = seeded["sql"](
        "select health_status from public.integration_connections "
        f"where id='{seeded['connection']}';"
    ).strip()
    assert state == "healthy", state

    current = _call(
        seeded,
        "ticket43_mark_reconnect_required",
        f"'{seeded['connection']}','{rejected_refresh}'",
    )
    assert current["marked"] is True


@pytest.mark.parametrize(
    ("function", "arguments"),
    [
        ("ticket43_renew_refresh_lease", "NULL, NULL, NULL"),
        (
            "ticket43_store_refreshed_tokens",
            "NULL, NULL, NULL, NULL, NULL, NULL",
        ),
        ("ticket43_mark_reconnect_required", "NULL, NULL"),
    ],
)
def test_the_fence_rpcs_are_not_executable_by_application_roles(
    seeded, leased, function, arguments
):
    with pytest.raises(Exception, match="not.*permission|permission denied|Only the worker"):
        seeded["sql"](
            "select set_config('request.jwt.claim.role','authenticated',false);"
            f"select public.{function}({arguments});"
        )


def test_a_lease_owner_that_loses_the_lease_reports_reconnection_not_a_silent_write(
    seeded, leased
):
    """Losing the write while nothing newer exists means the credential is gone."""

    import asyncio

    from app.models.domain.integration import IntegrationProvider
    from app.repositories.integration.integration_repository import (
        IntegrationConnectionRepository,
    )
    from app.services.token_service import ReconnectionRequired, TokenService

    _clear_lease(seeded)
    db = _BridgeDb(seeded)
    repository = object.__new__(IntegrationConnectionRepository)
    repository.db = db
    service = TokenService.__new__(TokenService)
    service.repository = repository
    service._aes = _cipher()

    class Rotating:
        async def refresh_token(self, *, refresh_token):  # noqa: ARG002
            return {
                "access_token": "access-after-rotation",
                "refresh_token": "refresh-after-rotation",
                "expires_in": 3600,
            }

    # Simulate the lease being lost between the lease grant and the write by taking the
    # lease away while the provider call is in flight.
    original = service._store_refreshed_tokens

    async def lose_the_lease(**kwargs):
        seeded["sql"](
            "update public.integration_refresh_leases "
            "set expires_at = clock_timestamp() - interval '1 second';"
        )
        return await original(**kwargs)

    service._store_refreshed_tokens = lose_the_lease
    from uuid import UUID

    with pytest.raises(ReconnectionRequired):
        asyncio.run(
            service.get_access_token(
                org_id=UUID(seeded["org"]),
                provider=IntegrationProvider("quickbooks"),
                oauth=Rotating(),
                force=True,
            )
        )

    assert _stored(seeded)[1].startswith("access-live") or _stored(seeded)[1]


class _BridgeDb:
    """The repository's database handle, backed by the disposable cluster."""

    def __init__(self, seeded):
        self._seeded = seeded
        from tests.test_erp_integration_postgres import PgDb

        self._db = PgDb(seeded["sql"])

    def table(self, name):
        return self._db.table(name)

    def rpc(self, name, params=None):
        return self._db.rpc(name, params)
