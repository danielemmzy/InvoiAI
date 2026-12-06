import hashlib
import json
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pytest
from tests.test_delegation_audit_postgres import hostile_libpq_environment as hostile_libpq_environment
from tests.test_delegation_audit_postgres import postgres as postgres
from tests.test_ticket4_migration_audit import load_helper as load_audit


def load_preflight():
    path = Path(__file__).resolve().parents[2] / "scripts/ticket4_staging_preflight.py"
    assert path.is_file(), "The secret-safe staging preflight must exist"
    spec = spec_from_file_location("ticket4_staging_preflight", path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_missing_private_configuration_is_reported_without_reading_default_env(tmp_path):
    module = load_preflight()
    (tmp_path / ".env").write_text("SUPABASE_SERVICE_KEY=source-must-not-be-read")
    code, messages = module.inspect_configuration(tmp_path / ".env.staging.local")
    assert code == 2
    assert "absent" in " ".join(messages)
    assert "source-must-not-be-read" not in " ".join(messages)


@pytest.mark.parametrize("url", ["https://production.supabase.co", "https://woobcttpojvnegwnheds.supabase.co.evil.test", "http://woobcttpojvnegwnheds.supabase.co"])
def test_only_exact_https_staging_host_is_allowed(tmp_path, url):
    path = tmp_path / ".env.staging.local"
    path.write_text(f"SUPABASE_URL={url}\nSUPABASE_SERVICE_KEY=do-not-print")
    code, messages = load_preflight().inspect_configuration(path)
    assert code == 2
    assert "do-not-print" not in " ".join(messages)


def test_configuration_readiness_does_not_claim_live_matrix_or_approval(tmp_path):
    path = tmp_path / ".env.staging.local"
    path.write_text("SUPABASE_URL=https://woobcttpojvnegwnheds.supabase.co\n" +
                    "\n".join(f"{key}=synthetic-do-not-print" for key in
                              ["SUPABASE_ANON_KEY", "SUPABASE_SERVICE_KEY", "SECRET_KEY", "REDIS_URL"]) +
                    "\nTRUSTED_WORKER_URL=https://worker.staging.internal\nTRUSTED_WORKER_KEY=" + "k" * 40)
    code, messages = load_preflight().inspect_configuration(path)
    assert code == 0
    assert any("NOT VERIFIED" in message and "matrix" in message for message in messages)
    assert "synthetic-do-not-print" not in " ".join(messages)


@pytest.mark.parametrize("uri", [
    "postgresql://postgres:redacted@db.otherproject.supabase.co:5432/postgres",
    "postgresql://postgres.otherproject:redacted@aws-0-eu-west-1.pooler.supabase.com:5432/postgres",
    "postgresql://postgres.woobcttpojvnegwnheds:redacted@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
    "postgresql://postgres:redacted@db.woobcttpojvnegwnheds.supabase.co:5432/postgres?hostaddr=127.0.0.1",
    "postgresql://postgres:redacted@db.woobcttpojvnegwnheds.supabase.co:5432/postgres?sslmode=disable",
])
def test_database_probe_rejects_non_staging_or_unsafe_endpoint_before_spawn(tmp_path, uri):
    module = load_preflight()
    path = tmp_path / ".env.staging.local"
    path.write_text(f"STAGING_DATABASE_URL={uri}\n")
    path.chmod(0o600)
    code, messages = module.inspect_database(path, tmp_path / "must-not-execute")
    assert code == 2
    assert "endpoint" in " ".join(messages)
    assert "redacted" not in " ".join(messages)


def test_database_probe_requires_owner_only_dedicated_file(tmp_path):
    module = load_preflight()
    path = tmp_path / ".env.staging.local"
    path.write_text("STAGING_DATABASE_URL=must-not-print\n")
    path.chmod(0o644)
    code, messages = module.inspect_database(path, tmp_path / "must-not-execute")
    assert code == 2
    assert "0600" in " ".join(messages)
    assert "must-not-print" not in " ".join(messages)


def test_database_probe_forces_verified_tls_and_redacts_connection_errors(tmp_path, monkeypatch):
    module = load_preflight()
    path = tmp_path / ".env.staging.local"
    path.write_text("STAGING_DATABASE_URL=postgresql://postgres:do-not-print@"
                    "db.woobcttpojvnegwnheds.supabase.co:5432/postgres\n")
    path.chmod(0o600)
    monkeypatch.setenv("PGHOSTADDR", "127.0.0.1")
    monkeypatch.setenv("PGSERVICE", "not-staging")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "unrelated-fixture")
    observed = {}

    def run(command, **kwargs):
        observed.update(kwargs["env"])
        assert "do-not-print" not in " ".join(map(str, command))
        assert "do-not-print" not in kwargs["env"].values()
        assert Path(kwargs["env"]["PGPASSFILE"]).read_text().endswith(":postgres:do-not-print\n")
        return module.subprocess.CompletedProcess(command, 2, "", "unexpected do-not-print")

    monkeypatch.setattr(module.subprocess, "run", run)
    code, messages = module.inspect_database(path, tmp_path / "psql")
    assert code == 2 and "do-not-print" not in " ".join(messages)
    assert observed["PGSSLMODE"] == "verify-full"
    assert "PGHOSTADDR" not in observed and "PGSERVICE" not in observed
    assert "AWS_SECRET_ACCESS_KEY" not in observed


@pytest.mark.parametrize("fingerprint, expected", [("trusted-ledger", 0), ("other-ledger", 2)])
def test_database_probe_requires_fresh_ledger_and_exportable_read_only_snapshot(tmp_path, monkeypatch, fingerprint, expected):
    module = load_preflight()
    path = tmp_path / ".env.staging.local"
    path.write_text("STAGING_DATABASE_URL=postgresql://postgres:fixture@"
                    "db.woobcttpojvnegwnheds.supabase.co:5432/postgres\n")
    path.chmod(0o600)
    fixture = '[170012,"on","repeatable read",true,17,"%s"]' % fingerprint

    def run(command, **kwargs):
        assert "read only" in kwargs["input"]
        assert "pg_export_snapshot()" in kwargs["input"]
        return module.subprocess.CompletedProcess(command, 0, f"{fixture}\n", "")

    monkeypatch.setattr(module.subprocess, "run", run)
    code, messages = module.inspect_database(path, tmp_path / "psql", expected_ledger_md5="trusted-ledger")
    assert code == expected
    assert "fixture" not in " ".join(messages)


def test_snapshot_probe_exports_read_only_postgres_snapshot(postgres):
    postgres("""
        create schema supabase_migrations;
        create table supabase_migrations.schema_migrations(version text, name text, statements text[]);
        insert into supabase_migrations.schema_migrations values ('1', 'local-fixture', array['select 1']);
    """)
    result = postgres(load_preflight().SNAPSHOT_PROBE).splitlines()
    probe = next(json.loads(line) for line in result if line.startswith("["))
    assert probe[1:5] == ["on", "repeatable read", True, 1]
    assert len(probe[5]) == 32


def test_native_probe_accepts_owner_only_file_with_one_bare_staging_uri(tmp_path, monkeypatch):
    module = load_preflight()
    path = tmp_path / ".env.staging.local"
    path.write_text("postgresql://postgres:fixture@db.woobcttpojvnegwnheds.supabase.co:5432/postgres\n")
    path.chmod(0o600)

    def run(command, **kwargs):
        assert kwargs["env"]["PGHOST"] == "db.woobcttpojvnegwnheds.supabase.co"
        assert kwargs["env"]["PGSSLMODE"] == "verify-full"
        return module.subprocess.CompletedProcess(command, 0, '[170012,"on","repeatable read",true,17,"test-ledger"]', "")

    monkeypatch.setattr(module.subprocess, "run", run)
    code, messages = module.inspect_database(path, tmp_path / "psql", expected_ledger_md5="test-ledger")
    assert code == 0
    assert "fixture" not in " ".join(messages)


@pytest.mark.parametrize("drift", [None, "order", "prefix", "duplicate", "payload", "missing-payload"])
@pytest.mark.parametrize("completed", [None, 12])
def test_post_apply_catalog_requires_exact_ledger_delta(tmp_path, monkeypatch, drift, completed):
    module = load_preflight()
    path = tmp_path / ".env.staging.local"
    path.write_text("postgresql://postgres:synthetic@db.woobcttpojvnegwnheds.supabase.co:5432/postgres\n")
    path.chmod(0o600)
    inventory = json.loads(module.INVENTORY.read_text())
    names = [f"old_{i}" for i in range(17)] + [
        Path(name).stem.split("_", 1)[1] for name in inventory["ordered_pending_ticket_04"]
    ]
    ledger = [{"version": f"{i:014}", "name": name, "statements_md5": "synthetic-md5"}
              for i, name in enumerate(names)]
    audit = load_audit()
    _, paths = audit.verify_inventory(module.INVENTORY.parents[2], inventory)
    plan = audit.build_apply_plan(paths, inventory["ticket_04_recovery_preflight"]["ordered_pending_digest_sha256"])
    for row, operation in zip(ledger[17:], plan["operations"], strict=True):
        row["payload_sha256"] = operation["payload_sha256"]
    prefix = "\n".join(f"{row['version']}:{row['name']}:{row['statements_md5']}" for row in ledger[:17])
    fingerprint = hashlib.md5(prefix.encode(), usedforsecurity=False).hexdigest()
    if drift == "order":
        ledger[17]["name"], ledger[18]["name"] = ledger[18]["name"], ledger[17]["name"]
    elif drift == "prefix":
        ledger[0]["statements_md5"] = "changed"
    elif drift == "duplicate":
        ledger[18]["version"] = ledger[17]["version"]
    elif drift == "payload":
        ledger[18]["payload_sha256"] = "0" * 64
    elif drift == "missing-payload":
        del ledger[18]["payload_sha256"]
    if completed is not None:
        ledger = ledger[:17 + completed]

    def run(command, **kwargs):
        assert kwargs["input"].count("rollback;") == 1
        assert "'preservation'" in kwargs["input"]
        stdout = json.dumps([170012, "on", "repeatable read", True, len(ledger), "unused"]) + "\n"
        stdout += json.dumps({"ledger": ledger}) + "\n"
        return module.subprocess.CompletedProcess(command, 0, stdout, "")

    monkeypatch.setattr(module.subprocess, "run", run)
    snapshot = {}
    options = {"post_apply": True} if completed is None else {"expected_applied_prefix": completed}
    result, messages = module.inspect_database(path, tmp_path / "psql", expected_ledger_md5=fingerprint,
                                               catalog=snapshot, **options)
    assert result == (0 if drift is None else 2)
    assert bool(snapshot) == (drift is None)
    if completed is not None and drift is None:
        assert "INCOMPLETE" in " ".join(messages)
        full_result, _ = module.inspect_database(path, tmp_path / "psql", expected_ledger_md5=fingerprint,
                                                 catalog={}, post_apply=True)
        assert full_result == 2
