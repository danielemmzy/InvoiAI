"""Per-test databases cloned from the authoritative migrated template.

The rest of the suite builds its tables from the application models, which is why three
sessions of "the model forbids a column the database really has" defects (INV-F52, F59,
F60, F61, F62, F66–F68) were only found by accident. This module gives a test a database that
was *restored from the staging schema export and migrated by the pending chain*, so the real
columns, constraints, triggers, functions, RLS policies and grants are the ones under test.

How it works
------------
``authoritative_template.sh`` builds one row-free database (`invoiai_auth_baseline`) from the
staging dump plus the 22 pending migrations. ``create database … template …`` copies it in a
few milliseconds, so every test gets its own isolated authoritative database without paying
for a restore. The template itself is never used to run a test, so no test can leak rows into
it, and dropping the clone at teardown discards everything the test wrote.

Requirements (the suite skips with a reason otherwise):

    INVOIA_REHEARSAL_SOCK      socket directory of the disposable cluster
    INVOIA_REHEARSAL_PSQL      psql binary matching the staging major version
    INVOIA_REHEARSAL_PORT      port of the disposable cluster (default 55432)
    INVOIA_REHEARSAL_TEMPLATE  template database name (default invoiai_auth_baseline)

See ``docs/database/ticket-03/authoritative-baseline-20261205.md`` for the procedure.
"""

from __future__ import annotations

import os
import subprocess
from uuid import uuid4

import pytest

from tests.support.postgrest_bridge import PgDb, Psql

SOCK = os.environ.get("INVOIA_REHEARSAL_SOCK")
PSQL = os.environ.get("INVOIA_REHEARSAL_PSQL", "psql")
PORT = os.environ.get("INVOIA_REHEARSAL_PORT", "55432")
TEMPLATE = os.environ.get("INVOIA_REHEARSAL_TEMPLATE", "invoiai_auth_baseline")

PREFIX = "invoiai_auth_test"


def cluster_available() -> str | None:
    """Return a skip reason, or ``None`` when the template database is usable."""

    if not SOCK:
        return "no authoritative rehearsal database; set INVOIA_REHEARSAL_SOCK"
    check = subprocess.run(
        [
            PSQL, "-h", SOCK, "-p", PORT, "-U", "postgres", "-X", "-A", "-t",
            "-c",
            f"select 1 from pg_database where datname = '{TEMPLATE}'",
        ],
        capture_output=True,
        text=True,
        env={k: v for k, v in os.environ.items() if not k.startswith("PG")},
    )
    if check.returncode != 0:
        return f"authoritative cluster unreachable: {check.stderr.strip()[:200]}"
    if check.stdout.strip() != "1":
        return (
            f"template database {TEMPLATE} is absent; run "
            "tests/support/authoritative_template.sh"
        )
    return None


SKIP_REASON = cluster_available()

requires_authoritative_db = pytest.mark.skipif(
    SKIP_REASON is not None, reason=SKIP_REASON or ""
)


def _admin(query: str) -> str:
    result = subprocess.run(
        [
            PSQL, "-h", SOCK, "-p", PORT, "-U", "postgres", "-d", "postgres",
            "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
        ],
        input=query,
        capture_output=True,
        text=True,
        env={k: v for k, v in os.environ.items() if not k.startswith("PG")},
        timeout=120,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip()[:2000])
    return result.stdout


class AuthoritativeDatabase:
    """A throwaway clone of the authoritative template database."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.transport = Psql(SOCK, bin=PSQL, database=name, port=PORT)
        self.db = PgDb(self.transport)

    def sql(self, query: str) -> str:
        return self.transport(query)

    def scalar(self, query: str) -> str:
        return self.transport(query).strip()

    def drop(self) -> None:
        _admin(
            f"""
            select pg_terminate_backend(pid) from pg_stat_activity
             where datname = '{self.name}' and pid <> pg_backend_pid();
            drop database if exists "{self.name}";
            """
        )


@pytest.fixture(scope="session")
def authoritative_template_reason() -> str | None:
    return SKIP_REASON


@pytest.fixture
def authoritative_db():
    """One isolated clone of the migrated authoritative schema, dropped afterwards."""

    if SKIP_REASON is not None:
        pytest.skip(SKIP_REASON)
    name = f"{PREFIX}_{uuid4().hex[:12]}"
    _admin(f'create database "{name}" template "{TEMPLATE}";')
    database = AuthoritativeDatabase(name)
    try:
        # The clone must start row-free even if the template check was bypassed.
        for table in database.sql(
            "select tablename from pg_tables where schemaname='public' order by 1;"
        ).split():
            database.sql(f'delete from public."{table}";')
        yield database
    finally:
        database.drop()
