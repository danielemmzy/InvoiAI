"""Rehearse the *operator procedure*, not just the SQL.

Everything else in this suite proves the migrations are correct. This file proves the staging
runbook can be executed as written: that the payloads apply in order, that each one records itself
in the platform ledger inside the same transaction, that the ledger's primary key prevents a second
application, that a failing statement leaves no partial schema and no ledger row, and that a
half-finished package can be resumed without improvising.

The rehearsal runs against the authentic restored **predecessor** schema (the staging export before
the pending chain), in a disposable database, with a ledger replica whose DDL matches the real
staging `supabase_migrations.schema_migrations`:

    version text primary key, statements text[], name text, created_by text,
    idempotency_key text unique, rollback text[]

Requires the rehearsal environment (see ``tests/support/authoritative_db.py``) and a predecessor
template built with ``INVOIA_REHEARSAL_ORDER="" bash tests/support/authoritative_template.sh``.
"""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys

import pytest

from app.services.extraction import number_parsing  # noqa: F401  (keeps the app importable early)

REPO = pathlib.Path(__file__).resolve().parents[2]
BACKEND = REPO / "backend"
MANIFEST = REPO / "docs/database/ticket-03/migration-package-20261206.json"
PREFLIGHT = REPO / "docs/database/ticket-03/runbook-preflight-20261206.sql"
POSTFLIGHT = REPO / "docs/database/ticket-03/runbook-postflight-20261206.sql"
PACKAGE_SCRIPT = BACKEND / "scripts/migration_package.py"

SOCK = os.environ.get("INVOIA_REHEARSAL_SOCK")
PORT = os.environ.get("INVOIA_REHEARSAL_PORT", "55432")
PSQL = os.environ.get("INVOIA_REHEARSAL_PSQL", "psql")
PREDECESSOR = os.environ.get("INVOIA_PRERUN_TEMPLATE", "invoiai_staging_predecessor")
MIGRATED = os.environ.get("INVOIA_REHEARSAL_TEMPLATE", "invoiai_auth_baseline")

SKIP = (
    "set INVOIA_REHEARSAL_SOCK/INVOIA_REHEARSAL_PSQL (see tests/support/authoritative_db.py)"
    if not SOCK
    else None
)
pytestmark = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")

LEDGER_DDL = """
create schema if not exists supabase_migrations;
create table supabase_migrations.schema_migrations(
  version text primary key,
  statements text[],
  name text,
  created_by text,
  idempotency_key text unique,
  rollback text[]
);
"""


def _psql(database: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [PSQL, "-h", SOCK, "-p", PORT, "-U", "postgres", "-X", "-q", "-d", database, *args],
        capture_output=True,
        text=True,
        timeout=300,
    )


def _scalar(database: str, sql: str) -> str:
    result = _psql(database, "-A", "-t", "-c", sql)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


def _fresh(database: str, *, ledger_rows: tuple[tuple[str, str], ...] = ()) -> None:
    admin = _psql("postgres", "-c", f'drop database if exists "{database}";')
    assert admin.returncode == 0, admin.stderr
    created = _psql("postgres", "-c", f'create database "{database}" template "{PREDECESSOR}";')
    assert created.returncode == 0, created.stderr
    applied = _psql(database, "-v", "ON_ERROR_STOP=1", "-c", LEDGER_DDL)
    assert applied.returncode == 0, applied.stderr
    for version, name in ledger_rows:
        seeded = _psql(
            database,
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            f"insert into supabase_migrations.schema_migrations(version,name) "
            f"values ('{version}','{name}');",
        )
        assert seeded.returncode == 0, seeded.stderr


@pytest.fixture(scope="module")
def package(tmp_path_factory) -> dict:
    """Build the execution payloads exactly as an operator would."""

    out = tmp_path_factory.mktemp("migration-package")
    result = subprocess.run(
        [sys.executable, str(PACKAGE_SCRIPT), "build", "--out", str(out)],
        capture_output=True,
        text=True,
        cwd=BACKEND,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr
    return json.loads((out / "manifest.json").read_text()) | {"dir": out}


@pytest.fixture(scope="module")
def predecessor() -> str:
    database = "runbook_rehearsal_predecessor"
    _fresh(database, ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),))
    return database


@pytest.fixture(scope="module")
def migrated(package) -> str:
    """The predecessor schema with the whole package applied, one payload per transaction."""

    database = "runbook_rehearsal_migrated"
    _fresh(database, ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),))
    for entry in package["files"]:
        applied = _psql(
            database,
            "-v",
            "ON_ERROR_STOP=1",
            "-f",
            str(package["dir"] / entry["payload_file"]),
        )
        assert applied.returncode == 0, (entry["file"], applied.stderr[-2000:])
    return database


# ── the package itself ──────────────────────────────────────────────────────


def test_the_package_is_reproducible_from_the_recorded_manifest(package, tmp_path):
    """`verify` recomputes every hash and refuses a changed file."""

    rebuilt = tmp_path / "again"
    ok = subprocess.run(
        [sys.executable, str(PACKAGE_SCRIPT), "verify", "--out", str(rebuilt), "--manifest", str(MANIFEST)],
        capture_output=True,
        text=True,
        cwd=BACKEND,
        timeout=120,
    )
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert json.loads(ok.stdout)["ok"] is True


def test_the_manifest_records_which_files_needed_a_transformation(package):
    manifest = json.loads(MANIFEST.read_text())
    assert manifest["file_count"] == 35
    assert manifest["source_digest"] == (
        "c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9"
    )
    # The five files that open their own transaction are exactly the ones transformed.
    assert sorted(manifest["transaction_control_stripped_in"]) == sorted(
        [
            "20261204_ticket6_analysis_queue_timestamp.sql",
            "20261222_ticket4z_truncate_guard_reassert.sql",
            "20261223_ticket4zz_vendor_generated_name.sql",
            "20261224_ticket4zz_approval_step_updated_at.sql",
            "20261225_ticket25_invoice_coding_document_fk.sql",
        ]
    )
    # Every payload carries its own BEGIN/COMMIT and its ledger insert.
    for entry in manifest["files"]:
        payload = (package["dir"] / entry["payload_file"]).read_text()
        assert payload.lstrip().startswith("-- Generated by scripts/migration_package.py")
        assert "\nbegin;\n" in payload
        assert payload.rstrip().endswith("commit;")
        assert f"'{entry['ledger_version']}'" in payload
        assert entry["payload_sha256"] == __import__("hashlib").sha256(
            payload.encode()
        ).hexdigest()


def test_a_changed_migration_is_detected(tmp_path):
    """An edit after the package was approved must fail verification, not run quietly."""

    manifest = json.loads(MANIFEST.read_text())
    tampered = tmp_path / "tampered.json"
    manifest["files"][0]["source_sha256"] = "0" * 64
    tampered.write_text(json.dumps(manifest))
    result = subprocess.run(
        [
            sys.executable,
            str(PACKAGE_SCRIPT),
            "verify",
            "--out",
            str(tmp_path / "out"),
            "--manifest",
            str(tampered),
        ],
        capture_output=True,
        text=True,
        cwd=BACKEND,
        timeout=120,
    )
    assert result.returncode == 1
    report = json.loads(result.stdout)
    assert report["ok"] is False
    assert any("source_sha256 differs" in problem for problem in report["problems"])
    assert any("20261204_ticket5_retention_boundaries.sql" in p for p in report["problems"])


# ── the runbook SQL ─────────────────────────────────────────────────────────


def test_preflight_passes_against_the_predecessor_schema(predecessor):
    """The preflight must run *before* the chain — the only moment it is useful.

    It reads objects the chain creates (`erp_sync_attempts`, `documents.approved_financial_version`)
    without assuming they exist, and reports them as absent instead of failing.
    """

    result = _psql(predecessor, "-v", "ON_ERROR_STOP=1", "-f", str(PREFLIGHT))
    assert result.returncode == 0, result.stderr[-2000:]
    assert "erp_sync_attempts absent" in result.stderr
    assert "approved_financial_version absent" in result.stderr


def test_preflight_refuses_a_ledger_that_is_not_at_the_boundary():
    database = "runbook_rehearsal_wrong_boundary"
    _fresh(database, ledger_rows=(("20261201000000", "something_else"),))
    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(PREFLIGHT))
    assert result.returncode != 0
    assert "STOP: ledger newest version" in result.stderr


def test_preflight_refuses_an_already_applied_package():
    database = "runbook_rehearsal_half_applied"
    _fresh(
        database,
        ledger_rows=(
            ("20261204102949", "ticket4_embedding_caller_read"),
            ("20261205000005", "ticket12_document_allowance"),
        ),
    )
    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(PREFLIGHT))
    assert result.returncode != 0
    assert "package is partly applied" in result.stderr


def test_preflight_refuses_a_payment_ready_bill_with_no_balance():
    """#31 refuses the insert; preflight must refuse to start the package at all."""

    database = "runbook_rehearsal_hazard"
    _fresh(
        database,
        ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),),
    )
    seeded = _psql(
        database,
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        """
        insert into auth.users(id) values ('00000000-0000-0000-0000-00000000e001');
        insert into public.organizations(id,name,slug,plan,document_limit)
          values ('00000000-0000-0000-0000-00000000e002','Hazard','hazard','pro',100);
        insert into public.documents(
            id,org_id,file_name,file_type,file_url,status,document_type,industry,
            pipeline_stage,source,currency,total_amount,amount_due,ap_status)
          values ('00000000-0000-0000-0000-00000000e003',
                  '00000000-0000-0000-0000-00000000e002','h.pdf','pdf','x','pending',
                  'invoice','general','ocr','manual','USD',100.00,0.00,'payment_ready');
        """,
    )
    assert seeded.returncode == 0, seeded.stderr
    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(PREFLIGHT))
    assert result.returncode != 0
    assert "no outstanding balance" in result.stderr


def test_postflight_passes_after_the_chain(migrated):
    result = _psql(migrated, "-v", "ON_ERROR_STOP=1", "-f", str(POSTFLIGHT))
    assert result.returncode == 0, result.stderr[-3000:]


def test_postflight_refuses_a_ledger_missing_a_file(migrated):
    database = "runbook_rehearsal_missing_row"
    _fresh(database)
    dropped = _psql(
        "postgres",
        "-c",
        f'drop database if exists "{database}";',
    )
    assert dropped.returncode == 0
    # A live copy of the migrated schema, then the row for one file is removed.
    copied = _psql("postgres", "-c", f'create database "{database}" template "{migrated}";')
    assert copied.returncode == 0, copied.stderr
    removed = _psql(
        database,
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "delete from supabase_migrations.schema_migrations where version='20261205000031';",
    )
    assert removed.returncode == 0, removed.stderr
    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(POSTFLIGHT))
    assert result.returncode != 0
    assert "20261205000031" in result.stderr


def test_postflight_refuses_a_stale_function_body(migrated):
    """A definition replaced by an older file is exactly the INV-F57 failure."""

    database = "runbook_rehearsal_stale_body"
    _psql("postgres", "-c", f'drop database if exists "{database}";')
    copied = _psql("postgres", "-c", f'create database "{database}" template "{migrated}";')
    assert copied.returncode == 0, copied.stderr
    replaced = _psql(
        database,
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        """
        create or replace function public.ticket50_guard_payment_balance()
        returns trigger language plpgsql as $f$ begin return new; end $f$;
        """,
    )
    assert replaced.returncode == 0, replaced.stderr
    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(POSTFLIGHT))
    assert result.returncode != 0
    assert "stale body" in result.stderr


# ── atomicity and failure handling ──────────────────────────────────────────


def _counts(database: str) -> tuple[str, str, str]:
    return (
        _scalar(database, "select count(*) from pg_tables where schemaname='public'"),
        _scalar(
            database,
            "select count(*) from information_schema.columns where table_schema='public'",
        ),
        _scalar(database, "select count(*) from supabase_migrations.schema_migrations"),
    )


def test_the_rehearsed_schema_equals_the_plain_apply_schema(package, migrated):
    """The payload path (begin/ledger/commit) must produce the same schema as the files."""

    for expression in (
        "select count(*) from pg_tables where schemaname='public'",
        "select count(*) from information_schema.columns where table_schema='public'",
        "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
        "where n.nspname='public'",
        "select count(*) from pg_constraint k join pg_class c on c.oid=k.conrelid "
        "join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'",
        "select count(*) from pg_indexes where schemaname='public'",
        "select count(*) from pg_trigger where not tgisinternal",
        "select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal",
    ):
        assert _scalar(migrated, expression) == _scalar(MIGRATED, expression), expression

    # And every version, not only the totals.
    versions = _scalar(
        migrated, "select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations"
    )
    expected = ",".join(sorted(["20261204102949"] + [e["ledger_version"] for e in package["files"]]))
    assert versions == expected


def test_each_payload_records_its_own_version(package, migrated):
    rows = _scalar(
        migrated,
        "select count(*) from supabase_migrations.schema_migrations "
        "where created_by = 'invoiai-rc-package-20261206'",
    )
    assert rows == str(package["file_count"])


def test_reapplying_a_payload_changes_nothing_and_is_refused(package):
    """The ledger primary key is the fence: a second application cannot happen."""

    database = "runbook_rehearsal_duplicate"
    _fresh(database, ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),))
    first = package["files"][0]
    applied = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(package["dir"] / first["payload_file"]))
    assert applied.returncode == 0, applied.stderr
    before = _counts(database)

    again = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(package["dir"] / first["payload_file"]))
    assert again.returncode != 0
    assert "duplicate key value violates unique constraint" in again.stderr
    assert _counts(database) == before


def test_a_failing_statement_leaves_no_schema_change_and_no_ledger_row(tmp_path, package):
    """A statement that fails half-way must not leave a half-applied schema."""

    database = "runbook_rehearsal_failing"
    _fresh(database, ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),))
    entry = package["files"][0]
    payload = (package["dir"] / entry["payload_file"]).read_text()
    # Inject a failure after the real statements, before the ledger insert.
    broken = payload.replace(
        "insert into supabase_migrations.schema_migrations",
        "select 1/0;\n\ninsert into supabase_migrations.schema_migrations",
    )
    broken_path = tmp_path / "broken.sql"
    broken_path.write_text(broken)

    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(broken_path))
    assert result.returncode != 0
    assert "division by zero" in result.stderr
    # The file's own effect (a retention column) is gone and the ledger is untouched.
    assert _scalar(
        database,
        "select count(*) from information_schema.columns where table_schema='public' "
        "and table_name='documents' and column_name='retention_until'",
    ) in {"0", ""}
    assert _scalar(
        database,
        "select count(*) from supabase_migrations.schema_migrations "
        "where version = " + "'" + entry["ledger_version"] + "';",
    ) == "0"


def test_a_failed_ledger_insert_rolls_the_migration_back(tmp_path, package):
    """The ledger row is the proof of application; if it cannot be written, nothing applied.

    Simulated with a *duplicate idempotency key* recorded against a different version — the real
    shape of "someone applied this payload under another version".
    """

    database = "runbook_rehearsal_ledger_conflict"
    entry = package["files"][0]
    _fresh(
        database,
        ledger_rows=(
            ("20261204102949", "ticket4_embedding_caller_read"),
            ("20261201999999", "manual_insert_with_the_same_key"),
        ),
    )
    seeded = _psql(
        database,
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "update supabase_migrations.schema_migrations "
        f"set idempotency_key = '{entry['idempotency_key']}' "
        "where version = '20261201999999';",
    )
    assert seeded.returncode == 0, seeded.stderr

    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(package["dir"] / entry["payload_file"]))
    assert result.returncode != 0
    assert "schema_migrations_idempotency_key_key" in result.stderr
    assert _scalar(
        database,
        "select count(*) from supabase_migrations.schema_migrations "
        f"where version = '{entry['ledger_version']}'",
    ) == "0"
    assert _scalar(
        database,
        "select count(*) from information_schema.columns where table_schema='public' "
        "and table_name='documents' and column_name='retention_until'",
    ) in {"0", ""}


def test_an_interrupted_connection_leaves_nothing_applied(tmp_path, package):
    """A dropped session mid-payload must roll back: no effects, no ledger row.

    The payload is given a slow statement and the backend is terminated from another session while
    it runs — the same outcome as a lost network connection or a killed psql.
    """

    database = "runbook_rehearsal_interrupted"
    _fresh(database, ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),))
    entry = package["files"][0]
    payload = (package["dir"] / entry["payload_file"]).read_text()
    slow = payload.replace(
        "insert into supabase_migrations.schema_migrations",
        "select pg_sleep(5);\n\ninsert into supabase_migrations.schema_migrations",
    )
    slow_path = tmp_path / "slow.sql"
    slow_path.write_text(slow)

    process = subprocess.Popen(
        [PSQL, "-h", SOCK, "-p", PORT, "-U", "postgres", "-X", "-q", "-d", database,
         "-v", "ON_ERROR_STOP=1", "-f", str(slow_path)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        # Wait until the payload is actually inside its transaction, then kill its backend.
        for _ in range(100):
            running = _scalar(
                database,
                "select count(*) from pg_stat_activity where datname = "
                f"'{database}' and state = 'active' and query like 'select pg_sleep%'",
            )
            if running != "0":
                break
        else:  # pragma: no cover - the slow statement never became visible
            pytest.fail("the rehearsal never reached the slow statement")
        _scalar(
            database,
            "select pg_terminate_backend(pid) from pg_stat_activity where datname = "
            f"'{database}' and state = 'active' and query like 'select pg_sleep%'",
        )
        process.wait(timeout=60)
    finally:
        if process.poll() is None:  # pragma: no cover
            process.kill()

    assert process.returncode != 0
    assert _scalar(
        database,
        "select count(*) from supabase_migrations.schema_migrations "
        f"where version = '{entry['ledger_version']}'",
    ) == "0"
    assert _scalar(
        database,
        "select count(*) from information_schema.columns where table_schema='public' "
        "and table_name='documents' and column_name='retention_until'",
    ) in {"0", ""}


def test_a_failed_file_can_be_retried_and_the_package_resumes(package):
    """Resume: fix the cause, re-run only the failed file, verify membership, continue."""

    database = "runbook_rehearsal_resume"
    _fresh(database, ledger_rows=(("20261204102949", "ticket4_embedding_caller_read"),))
    entries = package["files"]

    # Apply the first three files.
    for entry in entries[:3]:
        applied = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(package["dir"] / entry["payload_file"]))
        assert applied.returncode == 0, applied.stderr

    # The next one fails because the ledger already holds its version (as if an earlier attempt
    # committed but the operator did not see the result).
    victim = entries[3]
    _scalar(
        database,
        "insert into supabase_migrations.schema_migrations(version,name) values "
        f"('{victim['ledger_version']}','{victim['ledger_name']}')",
    )
    refused = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(package["dir"] / victim["payload_file"]))
    assert refused.returncode != 0
    assert "duplicate key value" in refused.stderr

    # Membership after the refusal: the first three, plus the pre-recorded fourth. The operator's
    # check-then-act is the postflight's job; here it must be able to tell exactly where it is.
    observed = _scalar(
        database,
        "select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations",
    )
    expected = ",".join(
        sorted(["20261204102949"] + [e["ledger_version"] for e in entries[:3]] + [victim["ledger_version"]])
    )
    assert observed == expected

    # Removing the stray row and re-running the file is the safe resume; then the rest applies.
    _scalar(
        database,
        f"delete from supabase_migrations.schema_migrations where version='{victim['ledger_version']}'",
    )
    for entry in entries[3:]:
        applied = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(package["dir"] / entry["payload_file"]))
        assert applied.returncode == 0, (entry["file"], applied.stderr[-1000:])

    assert _scalar(
        database,
        "select count(*) from supabase_migrations.schema_migrations "
        "where created_by = 'invoiai-rc-package-20261206'",
    ) == str(len(entries))
    result = _psql(database, "-v", "ON_ERROR_STOP=1", "-f", str(POSTFLIGHT))
    assert result.returncode == 0, result.stderr[-2000:]
