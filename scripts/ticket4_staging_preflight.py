"""Secret-safe Ticket 4 configuration and read-only database preflight.

Only an explicit dedicated staging file is read; the source .env is forbidden.
A zero exit status means configuration presence, not a passed acceptance gate.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import stat
import subprocess
import sys
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlparse

from dotenv import dotenv_values

REQUIRED = ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_KEY", "SECRET_KEY", "REDIS_URL", "TRUSTED_WORKER_URL", "TRUSTED_WORKER_KEY")
STAGING_HOST = "woobcttpojvnegwnheds.supabase.co"
PROJECT_REF = "woobcttpojvnegwnheds"
STAGING_DATABASE_URL = "STAGING_DATABASE_URL"
CATALOG_SQL = Path(__file__).resolve().parents[1] / "backend/tests/sql/ticket4_rollout_catalog.sql"
INVENTORY = Path(__file__).resolve().parents[1] / "docs/database/staging-migration-inventory-20261203.json"
APPROVED_DIGEST = "b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522"
SNAPSHOT_PROBE = """
begin isolation level repeatable read read only;
set local statement_timeout = '10s';
select json_build_array(
    current_setting('server_version_num')::integer,
    current_setting('transaction_read_only'),
    current_setting('transaction_isolation'),
    pg_export_snapshot() is not null,
    count(*),
    md5(string_agg(version || ':' || coalesce(name,'') || ':' ||
        md5(coalesce(statements::text,'')), E'\\n' order by version))
) from supabase_migrations.schema_migrations;
rollback;
"""


def inspect_configuration(path: Path) -> tuple[int, list[str]]:
    if path.name != ".env.staging.local":
        return 2, ["BLOCKED: only the dedicated .env.staging.local is permitted."]
    if not path.is_file():
        return 2, ["BLOCKED: dedicated staging configuration is absent.",
                   "Required private names: " + ", ".join(REQUIRED)]
    if path.is_symlink():
        return 2, ["BLOCKED: the dedicated staging configuration must not be a symlink."]
    values = dotenv_values(path, interpolate=False)
    missing = [key for key in REQUIRED if not values.get(key)]
    target = (values.get("SUPABASE_URL") or "").rstrip("/")
    if target != f"https://{STAGING_HOST}":
        messages = ["BLOCKED: configuration does not identify the exact approved staging host."]
        if missing:
            messages.append("Missing private names: " + ", ".join(missing))
        return 2, messages
    worker_host = urlparse(values.get("TRUSTED_WORKER_URL") or "")
    worker_scheme_ok = worker_host.scheme == "https" or (
        worker_host.scheme == "http" and worker_host.hostname in {"127.0.0.1", "::1", "localhost"})
    if values.get("TRUSTED_WORKER_URL") and (not worker_scheme_ok or worker_host.username or worker_host.query):
        return 2, ["BLOCKED: trusted worker URL must be private HTTPS (or loopback in local development)."]
    if values.get("TRUSTED_WORKER_KEY") and len(values["TRUSTED_WORKER_KEY"]) < 32:
        return 2, ["BLOCKED: trusted worker key must be at least 32 characters."]
    messages = ["Verified staging project: woobcttpojvnegwnheds"]
    if missing:
        messages.append("BLOCKED: missing private names: " + ", ".join(missing))
    messages.extend([
        "NOT VERIFIED: genuine test-account MFA sessions and protected HTTP success.",
        "NOT VERIFIED: isolated queue and controlled external sinks.",
        "NOT VERIFIED: staging deployment approval and deployed definitions/grants.",
        "NOT VERIFIED: full live isolation matrix and independent cleanup.",
    ])
    return (2 if missing else 0), messages


def inspect_database(
    path: Path,
    psql: Path,
    *,
    expected_ledger_md5: str = "5bba0e2ca12ddefcf45786b99ad6ea42",
    ca_file: Path | None = None,
    catalog: dict | None = None,
    post_apply: bool = False,
    expected_applied_prefix: int | None = None,
) -> tuple[int, list[str]]:
    if expected_applied_prefix is not None and (post_apply or not 1 <= expected_applied_prefix < 31):
        return 2, ["BLOCKED: partial verification requires an explicit prefix between 1 and 30 and excludes --post-apply."]
    if path.name != ".env.staging.local" or path.is_symlink() or not path.is_file():
        return 2, ["BLOCKED: mount the dedicated .env.staging.local containing STAGING_DATABASE_URL."]
    info = path.stat()
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
        return 2, ["BLOCKED: the staging configuration must be owner-only (0600)."]
    text = path.read_text().strip()
    if len(text.splitlines()) == 1 and text.startswith(("postgresql://", "postgres://")):
        # A mounted staging secret may contain the URI itself rather than a dotenv assignment.
        uri = text
    else:
        uri = dotenv_values(stream=io.StringIO(text), interpolate=False).get(STAGING_DATABASE_URL)
    if not uri:
        return 2, ["BLOCKED: STAGING_DATABASE_URL is absent from the dedicated file."]

    invalid = (2, ["BLOCKED: endpoint must be the exact staging direct or session pooler on port 5432, with no overrides."])
    try:
        parsed = urlparse(uri)
        host = parsed.hostname or ""
        username = unquote(parsed.username or "")
        password = unquote(parsed.password or "")
        direct = host == f"db.{STAGING_HOST}" and username == "postgres"
        session_pooler = bool(re.fullmatch(r"aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com", host)) and (
            username == f"postgres.{PROJECT_REF}"
        )
        # Reconstruct libpq settings; never pass the supplied URI or let its query override host/user.
        options = parse_qsl(parsed.query, keep_blank_values=True, strict_parsing=True)
        if (parsed.scheme not in {"postgresql", "postgres"} or not (direct or session_pooler)
                or parsed.port not in (None, 5432) or parsed.path != "/postgres"
                or parsed.fragment or parsed.params or not password or any(ch in password for ch in "\r\n\0")
                or options not in ([], [("sslmode", "verify-full")], [("sslmode", "require")])):
            return invalid
    except ValueError:
        return invalid
    if ca_file is not None and not ca_file.is_file():
        return 2, ["BLOCKED: the explicitly supplied staging TLS CA file is absent."]
    verifies_delta = post_apply or expected_applied_prefix is not None
    if verifies_delta and catalog is None:
        return 2, ["BLOCKED: post-apply verification requires catalog readback."]
    probe = SNAPSHOT_PROBE
    if catalog is not None:
        probe = SNAPSHOT_PROBE.removesuffix("rollback;\n") + CATALOG_SQL.read_text() + "\nrollback;\n"

    # Do not expose unrelated application or connector secrets to the subprocess.
    env = {key: os.environ[key] for key in ("PATH", "LANG", "LD_LIBRARY_PATH") if key in os.environ}
    # Pass a private anonymous password file to libpq: no password in argv, child env, or on disk.
    try:
        fd = os.open("/dev/shm", os.O_TMPFILE | os.O_RDWR, 0o600)
        with os.fdopen(fd, "w+b") as passfile:
            os.fchmod(passfile.fileno(), 0o600)
            escaped = password.replace("\\", "\\\\").replace(":", "\\:")
            passfile.write(f"{host}:5432:postgres:{username}:{escaped}\n".encode())
            passfile.flush()
            passfile.seek(0)
            env.update(PGHOST=host, PGPORT="5432", PGDATABASE="postgres", PGUSER=username,
                       PGSSLMODE="verify-full", PGSSLROOTCERT=str(ca_file or "system"),
                       PGGSSENCMODE="disable", PGCONNECT_TIMEOUT="10",
                       PGOPTIONS="-c default_transaction_read_only=on",
                       PGPASSFILE=f"/proc/self/fd/{passfile.fileno()}")
            result = subprocess.run(
                [str(psql), "-XqAt", "-w", "--set=ON_ERROR_STOP=1"], env=env,
                pass_fds=(passfile.fileno(),), input=probe, capture_output=True, text=True, timeout=25,
            )
    except (OSError, AttributeError, subprocess.TimeoutExpired):
        return 2, ["BLOCKED: PostgreSQL probe could not run; check the client binary, Linux passfile support and network."]
    if result.returncode:
        return 2, ["BLOCKED: TLS, connection or snapshot probe failed; check the staging credential, CA and endpoint."]
    try:
        lines = result.stdout.splitlines()
        version, mode, isolation, exported, ledger_count, fingerprint = json.loads(lines[0])
        snapshot = json.loads(lines[1]) if catalog is not None else {}
        if not isinstance(snapshot, dict):
            raise TypeError("catalog is not an object")
    except (ValueError, TypeError, IndexError):
        return 2, ["BLOCKED: unexpected database readback."]
    if (version, mode, isolation, exported) != (170012, "on", "repeatable read", True):
        return 2, ["BLOCKED: PostgreSQL version, read-only snapshot or staging ledger did not match the checkpoint."]
    if verifies_delta:
        from ticket4_migration_audit import BLOCKING, build_apply_plan, verify_inventory

        try:
            inventory = json.loads(INVENTORY.read_text())
            findings, paths = verify_inventory(INVENTORY.parents[2], inventory)
            if any(finding.severity == BLOCKING for finding in findings):
                raise ValueError("unverified migration inventory")
            operations = build_apply_plan(paths, APPROVED_DIGEST)["operations"]
        except (OSError, KeyError, TypeError, ValueError):
            return 2, ["BLOCKED: local migration inventory does not match the approved package."]
        expected = [(op["arguments"]["name"], op["payload_sha256"]) for op in operations[:expected_applied_prefix]]
        try:
            ledger = snapshot["ledger"]
            prefix = "\n".join(f"{row['version']}:{row['name'] or ''}:{row['statements_md5']}" for row in ledger[:17])
            delta = [(row["name"], row.get("payload_sha256")) for row in ledger[17:]]
            versions = [row["version"] for row in ledger]
        except (KeyError, TypeError, AttributeError):
            return 2, ["BLOCKED: unexpected ledger readback."]
        if (ledger_count != 17 + len(expected)
                or len(versions) != ledger_count or versions != sorted(set(versions))
                or hashlib.md5(prefix.encode(), usedforsecurity=False).hexdigest() != expected_ledger_md5
                or delta != expected):
            return 2, ["BLOCKED: post-apply ledger changed its prefix or does not contain the exact ordered names and payload hashes."]
    elif (ledger_count, fingerprint) != (17, expected_ledger_md5):
        return 2, ["BLOCKED: PostgreSQL version, read-only snapshot or staging ledger did not match the checkpoint."]
    if catalog is not None:
        catalog.update(snapshot)
    if expected_applied_prefix is not None:
        return 0, [f"INCOMPLETE: exact approved {expected_applied_prefix}/31 ledger prefix verified; not a post-apply pass."]
    if post_apply:
        return 0, ["PASS: staging identity, verified TLS and exact ordered ledger delta; compare the catalog readback with the approved expectations."]
    return 0, ["PASS: exact staging endpoint, hostname-verified TLS, PostgreSQL 17.12, read-only snapshot export",
               "and checked 17-row ledger fingerprint. No backup or restore was attempted."]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", required=True, type=Path)
    parser.add_argument("--probe-database", type=Path, metavar="PSQL", help="Run the SQL probe using this client binary")
    parser.add_argument("--tls-ca-file", type=Path, help="Use this CA certificate instead of the system trust store")
    parser.add_argument("--catalog", action="store_true", help="Print read-only catalog and preservation JSON")
    applied = parser.add_mutually_exclusive_group()
    applied.add_argument("--post-apply", action="store_true", help="Expect the approved 31 new ledger names; requires --catalog")
    applied.add_argument("--expected-applied-prefix", type=int, help="Verify only the given ordered prefix (1–30); requires --catalog")
    args = parser.parse_args()
    if (args.catalog and not args.probe_database) or ((args.post_apply or args.expected_applied_prefix is not None) and not args.catalog):
        parser.error("--catalog requires --probe-database; both ledger comparison modes require --catalog")
    catalog = {} if args.catalog else None
    if args.probe_database:
        status, messages = inspect_database(args.env_file, args.probe_database,
                                            ca_file=args.tls_ca_file, catalog=catalog, post_apply=args.post_apply,
                                            expected_applied_prefix=args.expected_applied_prefix)
    else:
        status, messages = inspect_configuration(args.env_file)
    if catalog is not None:
        print("\n".join(messages), file=sys.stderr)
        if status == 0:
            print(json.dumps(catalog, indent=2, sort_keys=True))
    else:
        print("\n".join(messages))
    return status


if __name__ == "__main__":
    raise SystemExit(main())