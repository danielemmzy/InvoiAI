"""Ticket 4 isolated recovery: encrypted staging backup, restore and rehearsal.

Secret-safe by construction. The staging DSN is read only from
`backend/.env.staging.local` (a bare URI or `STAGING_DATABASE_URL=`), validated
against the exact staging endpoint, and handed to libpq through an unnamed
RAM-only passfile. No credential appears in argv, the child environment, any
persisted file or any printed output.

The plaintext logical dump exists only in tmpfs (`/dev/shm`); the durable
artifact is the OpenPGP ciphertext plus its manifest. Restore and rehearsal run
against a local, socket-only PostgreSQL 17.12 cluster, never against staging.

Subcommands
    backup    dump staging consistently, encrypt, write manifest, verify readback
    restore   rebuild the isolated target from a verified tmpfs dump
    rehearse  apply the ordered pending migrations, stopping at the first error
    compare   aggregate catalog comparison between staging and the isolated target
    status    list local backup artifacts and their verification state
    record-decryption  record a custodian attestation without decrypting locally

This tool does not deploy, write to staging, or produce a production backup.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import stat
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ticket4_vps_recovery import (  # noqa: E402  (same-directory helper reuse)
    _read_private,
    _store,
    _write_json,
    check_storage,
    encrypt,
    sha256,
)

REPO = Path(__file__).resolve().parents[1]
ENV_FILE = REPO / "backend/.env.staging.local"
MIGRATIONS = REPO / "backend/migrations"
INVENTORY = REPO / "docs/database/staging-migration-inventory-20261203.json"

STAGING_REF = "woobcttpojvnegwnheds"
STAGING_HOST = f"db.{STAGING_REF}.supabase.co"
DEFAULT_CA = Path.home() / ".config/invoiai/recovery/supabase-root-2021.pem"
DEFAULT_KEY = Path.home() / ".config/invoiai/recovery/invoiai-backup-public.asc"
DEFAULT_CFG = Path.home() / ".config/invoiai/recovery/backup.env"
DEFAULT_DIR = Path.home() / ".local/share/invoiai/backups/ticket4"
DEFAULT_PG = Path.home() / ".local/share/invoiai/ticket4-recovery/pgtools/usr/lib/postgresql/17/bin"
DEFAULT_LIB = Path.home() / ".local/share/invoiai/ticket4-recovery/pgtools/usr/lib/x86_64-linux-gnu"
SHM = Path("/dev/shm")

# Objects that only exist inside the hosted Supabase platform. They cannot be
# recreated by a stock PostgreSQL cluster and are reported, never faked.
VENDOR_ONLY = (
    "auth", "storage", "realtime", "graphql", "graphql_public", "vault",
    "supabase_functions", "supabase_migrations",
)


def classify_restore_errors(errors: list[str]) -> tuple[list[str], list[str]]:
    """Split pg_restore errors into (vendor_only, blocking).

    supabase_vault has no stock PostgreSQL build, so its absence is enumerated
    rather than hidden. Everything else is blocking: a restore is only PASS
    when the blocking list is empty. Extracted from the restore path so the
    distinction is testable without a live restore.
    """
    vendor = [e for e in errors
              if "supabase_vault" in e or "vault." in e or 'schema "vault"' in e]
    return vendor, [e for e in errors if e not in vendor]


class Blocked(Exception):
    """A precondition or verified invariant failed; nothing further may run."""


def utc_stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def pg_bin(name: str) -> Path:
    root = Path(os.environ.get("INVOIA_PG_BIN", DEFAULT_PG))
    binary = root / name
    if not binary.is_file():
        raise Blocked(f"missing PostgreSQL client binary: {name}")
    return binary


def pg_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = {k: os.environ[k] for k in ("PATH", "LANG") if k in os.environ}
    lib = Path(os.environ.get("INVOIA_PG_LIB", DEFAULT_LIB))
    if lib.is_dir():
        env["LD_LIBRARY_PATH"] = str(lib)
    if extra:
        env.update(extra)
    return env


def read_dsn() -> dict[str, str]:
    """Parse and validate the staging DSN without echoing any part of it."""
    if ENV_FILE.is_symlink() or not ENV_FILE.is_file():
        raise Blocked("the dedicated staging configuration file is absent")
    info = ENV_FILE.stat()
    if info.st_uid != os.getuid() or (info.st_mode & 0o777) != 0o600:
        raise Blocked("the staging configuration must be an owner-only 0600 file")
    text = ENV_FILE.read_text().strip()
    uri = text
    if "=" in text.splitlines()[0] and not text.startswith(("postgres://", "postgresql://")):
        uri = ""
        for line in text.splitlines():
            if line.startswith("STAGING_DATABASE_URL="):
                uri = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not uri:
        raise Blocked("STAGING_DATABASE_URL is absent from the dedicated file")
    parsed = urlparse(uri)
    host = parsed.hostname or ""
    user = unquote(parsed.username or "")
    password = unquote(parsed.password or "")
    if parsed.scheme not in {"postgres", "postgresql"} or host != STAGING_HOST:
        raise Blocked("the staging endpoint is not the exact approved staging host")
    if user != "postgres" or parsed.port not in (None, 5432) or parsed.path != "/postgres":
        raise Blocked("the staging endpoint must be the direct connection on /postgres")
    if not password or any(ch in password for ch in "\r\n\0"):
        raise Blocked("the staging credential is unusable")
    return {"host": host, "user": user, "password": password}


def staging_sql(dsn: dict[str, str], sql: str, timeout: int = 120) -> str:
    """Run read-only SQL against staging and return stdout."""
    env = pg_env({
        "PGHOST": dsn["host"], "PGPORT": "5432", "PGDATABASE": "postgres",
        "PGUSER": dsn["user"], "PGSSLMODE": "verify-full",
        "PGSSLROOTCERT": str(Path(os.environ.get("INVOIA_STAGING_CA", DEFAULT_CA))),
        "PGCONNECT_TIMEOUT": "10", "PGGSSENCMODE": "disable",
        "PGOPTIONS": "-c default_transaction_read_only=on",
    })
    fd = os.open(SHM, os.O_TMPFILE | os.O_RDWR, 0o600)
    with os.fdopen(fd, "w+b") as passfile:
        escaped = dsn["password"].replace("\\", "\\\\").replace(":", "\\:")
        passfile.write(f"{dsn['host']}:5432:postgres:{dsn['user']}:{escaped}\n".encode())
        passfile.flush()
        passfile.seek(0)
        env["PGPASSFILE"] = f"/proc/self/fd/{passfile.fileno()}"
        result = subprocess.run(
            [str(pg_bin("psql")), "-XqAt", "-w", "--set=ON_ERROR_STOP=1"],
            env=env, pass_fds=(passfile.fileno(),), input=sql,
            capture_output=True, text=True, timeout=timeout,
        )
    if result.returncode:
        raise Blocked("staging read-only probe failed; no server diagnostics emitted")
    return result.stdout.strip()


def staging_catalog(dsn: dict[str, str]) -> dict:
    out = staging_sql(dsn, """
select json_build_object(
  'server_version', current_setting('server_version'),
  'tables', (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relkind='r'),
  'functions', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='public' and p.prokind='f'),
  'triggers', (select count(*) from pg_trigger where not tgisinternal),
  'ledger_rows', (select count(*) from supabase_migrations.schema_migrations),
  'ledger_md5', (select md5(string_agg(version, ',' order by version))
                 from supabase_migrations.schema_migrations),
  'extensions', (select json_agg(extname||'='||extversion order by extname) from pg_extension),
  'schemas', (select json_agg(nspname order by nspname) from pg_namespace
              where nspname not like 'pg_%' and nspname<>'information_schema')
)::text;
""")
    return json.loads(out)


def local_sql(db: str, sql: str, timeout: int = 120, port: int = 55432) -> str:
    root = Path(os.environ.get("INVOIA_LOCAL_SOCKET",
                               Path.home() / ".local/share/invoiai/ticket4-recovery/socket"))
    env = pg_env({"PGHOST": str(root), "PGPORT": str(port), "PGDATABASE": db,
                  "PGUSER": "postgres", "PGSSLMODE": "disable"})
    result = subprocess.run(
        [str(pg_bin("psql")), "-XqAt", "-w", "--set=ON_ERROR_STOP=1"],
        env=env, input=sql, capture_output=True, text=True, timeout=timeout,
    )
    if result.returncode:
        raise Blocked(f"local probe failed on {db}: {result.stderr.strip()[:400]}")
    return result.stdout.strip()


def ordered_pending() -> list[str]:
    data = json.loads(INVENTORY.read_text())
    pending = data["ordered_pending_ticket_04"]
    if len(pending) != 31:
        raise Blocked(f"inventory lists {len(pending)} pending files, expected 31")
    missing = [f for f in pending if not (MIGRATIONS / f).is_file()]
    if missing:
        raise Blocked(f"pending migration files are missing: {missing[:3]}")
    digest = hashlib.sha256(
        b"".join(f"{f} {sha256((MIGRATIONS / f).read_bytes())}\n".encode() for f in pending)
    ).hexdigest()
    expected = data["ticket_04_recovery_preflight"]["ordered_pending_digest_sha256"]
    if digest != expected:
        raise Blocked("the ordered pending migration digest does not match the inventory")
    return pending


def resolve_config() -> tuple[Path, str]:
    key = Path(os.environ.get("INVOIA_BACKUP_RECIPIENT", DEFAULT_KEY))
    fingerprint = os.environ.get("INVOIA_BACKUP_GPG_FINGERPRINT", "")
    if DEFAULT_CFG.is_file():
        from dotenv import dotenv_values
        info = DEFAULT_CFG.stat()
        if info.st_uid != os.getuid() or (info.st_mode & 0o777) != 0o600:
            raise Blocked("the recovery configuration must be an owner-only 0600 file")
        values = {k: v for k, v in dotenv_values(DEFAULT_CFG, interpolate=False).items() if v}
        key = Path(values.get("INVOIA_BACKUP_RECIPIENT", key))
        fingerprint = fingerprint or values.get("INVOIA_BACKUP_GPG_FINGERPRINT", "")
    if not fingerprint:
        raise Blocked("the recovery recipient fingerprint is not configured")
    if not key.is_file():
        raise Blocked("the recovery public key is not installed")
    return key, fingerprint.upper()


def cmd_backup(args: argparse.Namespace) -> dict:
    target = Path(os.environ.get("INVOIA_BACKUP_DIR", DEFAULT_DIR)) if not args.directory else args.directory
    check_storage(target)
    key, fingerprint = resolve_config()
    dsn = read_dsn()
    before = staging_catalog(dsn)

    stamp = utc_stamp()
    name = f"staging-{stamp}-{secrets.token_hex(5)}"
    dump_path = SHM / f"{name}.dump"
    fd = os.open(dump_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    retain_for_restore = False
    try:
        env = pg_env({
            "PGHOST": dsn["host"], "PGPORT": "5432", "PGDATABASE": "postgres",
            "PGUSER": dsn["user"], "PGSSLMODE": "verify-full",
            "PGSSLROOTCERT": str(Path(os.environ.get("INVOIA_STAGING_CA", DEFAULT_CA))),
            "PGCONNECT_TIMEOUT": "15", "PGGSSENCMODE": "disable",
            "PGOPTIONS": "-c default_transaction_read_only=on",
        })
        pfd = os.open(SHM, os.O_TMPFILE | os.O_RDWR, 0o600)
        with os.fdopen(pfd, "w+b") as passfile:
            escaped = dsn["password"].replace("\\", "\\\\").replace(":", "\\:")
            passfile.write(f"{dsn['host']}:5432:postgres:{dsn['user']}:{escaped}\n".encode())
            passfile.flush()
            passfile.seek(0)
            env["PGPASSFILE"] = f"/proc/self/fd/{passfile.fileno()}"
            # pg_dump takes its own repeatable-read snapshot, so the archive is
            # internally consistent even though staging stays live.
            result = subprocess.run(
                [str(pg_bin("pg_dump")), "-Fc", "-Z6", "--no-password",
                 "--serializable-deferrable", "-f", str(dump_path)],
                env=env, pass_fds=(passfile.fileno(),), capture_output=True, text=True, timeout=900,
            )
        if result.returncode:
            raise Blocked("pg_dump failed; no server diagnostics emitted")
        os.chmod(dump_path, 0o600)
        for options in (("--list",), ("--exit-on-error", "--file", os.devnull)):
            result = subprocess.run([str(pg_bin("pg_restore")), *options, str(dump_path)],
                                    env=pg_env(), capture_output=True, timeout=900)
            if result.returncode:
                raise Blocked("pg_restore could not read the entire logical archive")
        plaintext = dump_path.read_bytes()
        if not plaintext:
            raise Blocked("pg_dump produced an empty archive")
        dump_sha = sha256(plaintext)
        if args.dry_run:
            return {"dry_run": True, "dump_sha256": dump_sha, "bytes": len(plaintext),
                    "would_encrypt_to": fingerprint}

        ciphertext = encrypt(plaintext, key, fingerprint)
        if not ciphertext:
            raise Blocked("GPG returned empty ciphertext")
        gpg_path = target / f"{name}.dump.gpg"
        _store(gpg_path, ciphertext)
        manifest = {
            "kind": "staging-logical-backup",
            "created_at_utc": datetime.now(timezone.utc).isoformat(),
            "project": STAGING_REF,
            "target": "staging",
            "format": "postgresql-custom",
            "ciphertext": gpg_path.name,
            "ciphertext_sha256": sha256(ciphertext),
            "bytes": len(ciphertext),
            "plaintext_sha256": dump_sha,
            "plaintext_bytes": len(plaintext),
            "pg_server_version": before["server_version"],
            "pg_dump_version": subprocess.run(
                [str(pg_bin("pg_dump")), "--version"], env=pg_env(), capture_output=True, text=True,
            ).stdout.strip(),
            "ledger_rows": before["ledger_rows"],
            "ledger_md5": before["ledger_md5"],
            "tables": before["tables"],
            "functions": before["functions"],
            "triggers": before["triggers"],
            "extensions": before["extensions"],
            "schemas": before["schemas"],
            "snapshot": "pg_dump internal repeatable-read snapshot (serializable-deferrable)",
            "exclusions": [
                "pg_dump is a logical database backup: Storage object bodies are not included",
                "hosted Auth/Storage/Realtime service configuration and secrets are not included",
                "cluster-wide role definitions/passwords are not included; database object ownership and ACLs are",
            ],
            "encryption": {"recipient": fingerprint, "cipher": "AES256", "armor": False},
            "archive_checked": True,
            "restore_verified": False,
        }
        manifest_path = target / f"{name}.json"
        readback = _read_private(gpg_path)
        if sha256(readback) != manifest["ciphertext_sha256"] or len(readback) != manifest["bytes"]:
            raise Blocked("ciphertext readback does not match the manifest")
        manifest["verified"] = True
        _write_json(manifest_path, manifest)
        retain_for_restore = True
        return {"manifest": manifest_path.name, "ciphertext": gpg_path.name,
                "ciphertext_sha256": manifest["ciphertext_sha256"],
                "plaintext_sha256": dump_sha, "plaintext_bytes": len(plaintext),
                "ledger_rows": before["ledger_rows"], "tmpfs_dump": str(dump_path)}
    finally:
        if not retain_for_restore:
            dump_path.unlink(missing_ok=True)


def verify_dump(dump_path: Path, manifest_path: Path) -> dict:
    manifest = json.loads(_read_private(manifest_path))
    data = _read_private(dump_path)
    if sha256(data) != manifest["plaintext_sha256"]:
        raise Blocked("the tmpfs dump does not match the manifest plaintext digest")
    cipher = _read_private(manifest_path.parent / manifest["ciphertext"])
    if sha256(cipher) != manifest["ciphertext_sha256"]:
        raise Blocked("the stored ciphertext does not match its manifest")
    return manifest


ROLES = {
    "anon": "NOLOGIN", "authenticated": "NOLOGIN", "service_role": "NOLOGIN",
    "authenticator": "LOGIN PASSWORD NULL", "supabase_admin": "NOLOGIN",
    "supabase_auth_admin": "NOLOGIN", "supabase_storage_admin": "NOLOGIN",
    "dashboard_user": "NOLOGIN", "pgbouncer": "NOLOGIN",
    "supabase_read_only_user": "NOLOGIN", "supabase_replication_admin": "NOLOGIN",
    "supabase_functions_admin": "NOLOGIN",
}


def bootstrap_local(db: str) -> None:
    """Create the Supabase role names and extensions the schema references."""
    statements = ["begin;"]
    for role, attributes in ROLES.items():
        statements.append(
            f"do $$ begin if not exists (select 1 from pg_roles where rolname='{role}') "
            f"then create role {role} {attributes}; end if; end $$;"
        )
    statements.append("commit;")
    # Schemas and extensions come from the archive itself; pre-creating them
    # would only mask restore behaviour with "already exists" noise.
    local_sql(db, "\n".join(statements))


def cmd_restore(args: argparse.Namespace) -> dict:
    dump_path = Path(args.dump)
    manifest = verify_dump(dump_path, Path(args.manifest))
    db = args.database
    local_sql("postgres", f'drop database if exists "{db}";')
    local_sql("postgres", f'create database "{db}" template template0 encoding \'UTF8\';')
    bootstrap_local(db)
    env = pg_env({"PGHOST": str(Path(os.environ.get(
        "INVOIA_LOCAL_SOCKET", Path.home() / ".local/share/invoiai/ticket4-recovery/socket"))),
        "PGPORT": str(args.port), "PGDATABASE": db, "PGUSER": "postgres", "PGSSLMODE": "disable"})
    # --no-owner/--no-privileges: the isolated cluster has no Supabase service
    # roles with matching ownership, and restoration fidelity is measured by
    # catalog/data comparison below, not by copied ACLs.
    result = subprocess.run(
        [str(pg_bin("pg_restore")), "--no-owner", "--no-privileges", "--no-password",
         "--dbname", db, str(dump_path)],
        env=env, capture_output=True, text=True, timeout=1800,
    )
    errors = [line for line in result.stderr.splitlines() if "error:" in line.lower()]
    # Enumerate the hosted-platform gap instead of hiding it: objects that only
    # exist inside Supabase's managed images cannot be recreated here.
    vendor, blocking = classify_restore_errors(errors)
    counts = json.loads(local_sql(db, """
select json_build_object(
  'tables', (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relkind='r'),
  'functions', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='public' and p.prokind='f'),
  'ledger_rows', (select count(*) from supabase_migrations.schema_migrations),
  'extensions', (select json_agg(extname||'='||extversion order by extname) from pg_extension)
)::text;"""))
    return {"database": db, "restore_exit": result.returncode,
            "status": "PASS" if not blocking else "FAIL",
            "error_count": len(errors),
            "blocking_errors": blocking[:20],
            "vendor_only_errors": vendor[:20], "catalog": counts,
            "plaintext_sha256": manifest["plaintext_sha256"]}


def cmd_rehearse(args: argparse.Namespace) -> dict:
    pending = ordered_pending()
    db = args.database
    source = args.clone_from
    local_sql("postgres", f'drop database if exists "{db}";')
    local_sql("postgres", f'create database "{db}" template "{source}";')
    env = pg_env({"PGHOST": str(Path(os.environ.get(
        "INVOIA_LOCAL_SOCKET", Path.home() / ".local/share/invoiai/ticket4-recovery/socket"))),
        "PGPORT": str(args.port), "PGDATABASE": db, "PGUSER": "postgres", "PGSSLMODE": "disable"})
    applied, journal = [], []
    # Prerequisites are rehearsed first and reported separately: they are a
    # finding about the current deployment set, not an approved rollout order.
    for filename in args.prerequisite:
        path = Path(filename)
        if not path.is_absolute():
            path = MIGRATIONS / filename
        if not path.is_file():
            raise Blocked(f"prerequisite migration is missing: {filename}")
        result = subprocess.run(
            [str(pg_bin("psql")), "-Xq", "-w", "--set=ON_ERROR_STOP=1", "-f", str(path)],
            env=env, capture_output=True, text=True, timeout=900,
        )
        if result.returncode:
            return {"status": "FAILED", "stage": "prerequisite",
                    "failed_file": filename,
                    "errors": [line for line in result.stderr.splitlines() if "error:" in line.lower()][:20],
                    "stderr_tail": result.stderr.strip().splitlines()[-5:]}
        journal.append({"position": 0, "file": filename, "role": "prerequisite",
                        "sha256": sha256(path.read_bytes())})
    for index, filename in enumerate(pending, start=1):
        path = MIGRATIONS / filename
        result = subprocess.run(
            [str(pg_bin("psql")), "-Xq", "-w", "--set=ON_ERROR_STOP=1", "-f", str(path)],
            env=env, capture_output=True, text=True, timeout=900,
        )
        if result.returncode:
            # Stop immediately. Never force a migration or continue past a failure.
            sql_errors = [line for line in result.stderr.splitlines()
                          if "error:" in line.lower()]
            return {"status": "FAILED", "applied_count": len(applied),
                    "failed_file": filename, "position": index,
                    "errors": sql_errors[:20],
                    "stderr_tail": result.stderr.strip().splitlines()[-5:],
                    "applied": applied, "journal": journal}
        applied.append(filename)
        counts = json.loads(local_sql(db, """
select json_build_object(
  'tables', (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relkind='r'),
  'functions', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='public' and p.prokind='f'),
  'ticket4_triggers', (select count(*) from pg_trigger where not tgisinternal
                       and tgname like 'ticket4%')
)::text;"""))
        journal.append({"position": index, "file": filename, "sha256": sha256(path.read_bytes()),
                        **counts})
    return {"status": "PASS", "applied_count": len(applied), "applied": applied,
            "journal": journal, "ledger_rows": json.loads(local_sql(db, """
select json_build_object('n',(select count(*) from supabase_migrations.schema_migrations))::text;"""))["n"],
            "note": "The rehearsal applies DDL only; schema_migrations rows are assigned by the "
                    "deployment tooling at rollout time and are not fabricated here."}


def cmd_compare(args: argparse.Namespace) -> dict:
    dsn = read_dsn()
    live = staging_catalog(dsn)
    local = json.loads(local_sql(args.database, """
select json_build_object(
  'server_version', current_setting('server_version'),
  'tables', (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relkind='r'),
  'functions', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='public' and p.prokind='f'),
  'triggers', (select count(*) from pg_trigger where not tgisinternal),
  'ledger_rows', (select count(*) from supabase_migrations.schema_migrations),
  'ledger_md5', (select md5(string_agg(version, ',' order by version))
                 from supabase_migrations.schema_migrations),
  'extensions', (select json_agg(extname||'='||extversion order by extname) from pg_extension),
  'schemas', (select json_agg(nspname order by nspname) from pg_namespace
              where nspname not like 'pg_%' and nspname<>'information_schema')
)::text;"""))
    deltas = {k: {"staging": live[k], "local": local[k]}
              for k in live if live[k] != local[k]}
    return {"staging": live, "local": local, "deltas": deltas,
            "vendor_only_schemas": list(VENDOR_ONLY)}


FULL_MANIFEST = re.compile(r"staging-\d{8}T\d{6}Z-[a-f0-9]{10}\.json")
CANARY_MANIFEST = re.compile(r"canary-\d{8}T\d{6}Z-[a-f0-9]{10}\.json")


def _attestation_binding(files, name, evidence, manifest):
    return {"kind": "custodian-full-decryption-attestation", "project": STAGING_REF, "manifest": name,
            "manifest_sha256": files[name]["sha256"], "ciphertext_sha256": manifest["ciphertext_sha256"],
            "plaintext_sha256": manifest["plaintext_sha256"], "restore_evidence": evidence,
            "restore_evidence_sha256": files[evidence]["sha256"]}


def cmd_status(args: argparse.Namespace) -> dict:
    target = args.directory or Path(os.environ.get("INVOIA_BACKUP_DIR", DEFAULT_DIR))
    info = target.lstat()
    if (target.resolve() != target or target.is_relative_to(REPO) or not stat.S_ISDIR(info.st_mode)
            or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700):
        raise Blocked("backup inventory requires a private non-symlink directory outside Git")
    files, metadata = {}, {}
    for path in sorted(target.iterdir()):
        info = path.lstat()
        row = {"file": path.name, "size_bytes": info.st_size, "sha256": None,
               "mtime_utc": datetime.fromtimestamp(info.st_mtime, timezone.utc).isoformat(),
               "purpose": "unclassified"}
        files[path.name] = row
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or stat.S_IMODE(info.st_mode) != 0o600):
            continue
        try:
            if path.suffix == ".json":
                raw = _read_private(path)
                row["sha256"] = sha256(raw)
                data = json.loads(raw)
                if isinstance(data, dict):
                    metadata[path.name] = data
            else:
                with path.open("rb") as handle:
                    row["sha256"] = hashlib.file_digest(handle, "sha256").hexdigest()
        except (OSError, ValueError):
            continue

    backups, canaries = [], []
    for name, manifest in metadata.items():
        stem = name.removesuffix(".json")
        full = FULL_MANIFEST.fullmatch(name) and manifest.get("kind") == "staging-logical-backup"
        canary = CANARY_MANIFEST.fullmatch(name) and manifest.get("kind") == "synthetic-canary"
        if not (full or canary):
            continue
        cipher = stem + (".dump.gpg" if full else ".gpg")
        files[name]["purpose"] = "full staging backup manifest" if full else "canary manifest"
        ciphertext = files.get(cipher, {})
        if ciphertext:
            ciphertext["purpose"] = "full staging database ciphertext" if full else "synthetic canary ciphertext"
        intact = (manifest.get("ciphertext") == cipher and ciphertext.get("sha256") is not None
                  and ciphertext["sha256"] == manifest.get("ciphertext_sha256")
                  and ciphertext["size_bytes"] == manifest.get("bytes"))
        receipt_name = stem + (".full-decryption.json" if full else ".verified.json")
        receipt = metadata.get(receipt_name, {})
        if receipt_name in files:
            files[receipt_name]["purpose"] = "custodian full-decryption attestation" if full else "canary decryption receipt"
        if canary:
            canaries.append({"manifest": name, "ciphertext_intact": intact, "externally_decrypted": intact
                             and receipt.get("externally_decrypted") is True and receipt.get("manifest") == name
                             and receipt.get("recipient") == manifest.get("recipient")
                             and receipt.get("ciphertext_sha256") == manifest.get("ciphertext_sha256")})
            continue
        evidence = []
        for report_name, report in metadata.items():
            if not re.fullmatch(re.escape(stem) + r"\.restore-attempt(?:-[a-f0-9]+)?\.json", report_name):
                continue
            verified = (manifest.get("target") == "staging" and manifest.get("archive_checked") is True
                        and manifest.get("project") == report.get("project") == STAGING_REF
                        and report.get("ciphertext") == cipher and isinstance(manifest.get("ledger_rows"), int)
                        and report.get("ledger_rows") == manifest["ledger_rows"]
                        and bool(re.fullmatch(r"[a-f0-9]{64}", str(manifest.get("plaintext_sha256"))))
                        and report.get("archive_sha256") == manifest["plaintext_sha256"]
                        and report.get("catalog_verified") is True and report.get("restore_exit") == 0
                        and report.get("catalog_delta") == report.get("extra_delta") == []
                        and report.get("owners_and_acl_omitted") is False and report.get("local_server_stopped") is True
                        and report.get("private_cluster_cleaned") is True)
            files[report_name].update(purpose="isolated restore evidence (not a backup)", strict_restore_verified=verified)
            if verified:
                evidence.append(report_name)
        attested = intact and any(all(receipt.get(k) == v for k, v in
                                     _attestation_binding(files, name, report, manifest).items()) for report in evidence)
        backups.append({"manifest": name, "ciphertext": cipher, "created_at_utc": manifest.get("created_at_utc"),
                        "ledger_rows": manifest.get("ledger_rows"), "ledger_md5": manifest.get("ledger_md5"),
                        "ciphertext_intact": intact, "archive_checked": manifest.get("archive_checked") is True,
                        "strict_restore_verified": bool(evidence), "restore_evidence": evidence,
                        "custodian_decryption_attested": attested})
    return {"directory": str(target), "artifacts": list(files.values()), "backups": backups, "canaries": canaries}


def cmd_record_decryption(args: argparse.Namespace) -> dict:
    if not FULL_MANIFEST.fullmatch(args.manifest):
        raise Blocked("provide the full staging backup manifest filename, not a path or canary")
    status = cmd_status(args)
    backup = next((b for b in status["backups"] if b["manifest"] == args.manifest), None)
    if not backup or not backup["ciphertext_intact"] or not backup["strict_restore_verified"]:
        raise Blocked("full backup ciphertext or matching strict restore evidence is missing or invalid")
    target = Path(status["directory"])
    manifest = json.loads(_read_private(target / args.manifest))
    if args.custodian_sha256.strip().lower() != manifest["plaintext_sha256"]:
        raise Blocked("custodian-reported decrypted archive digest does not match the manifest")
    receipt_path = target / args.manifest.replace(".json", ".full-decryption.json")
    if backup["custodian_decryption_attested"]:
        return json.loads(_read_private(receipt_path))
    files = {row["file"]: row for row in status["artifacts"]}
    binding = _attestation_binding(files, args.manifest, backup["restore_evidence"][-1], manifest)
    _write_json(receipt_path, {**binding, "recorded_at_utc": datetime.now(timezone.utc).isoformat()})
    return json.loads(_read_private(receipt_path))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--directory", type=Path, help="Backup directory override")
    sub = parser.add_subparsers(dest="action", required=True)

    backup = sub.add_parser("backup")
    backup.add_argument("--dry-run", action="store_true", help="Dump and hash without encrypting")

    restore = sub.add_parser("restore")
    restore.add_argument("--dump", required=True, help="Verified tmpfs dump path")
    restore.add_argument("--manifest", required=True)
    restore.add_argument("--database", default="invoiai_t4")
    restore.add_argument("--port", type=int, default=55432)

    rehearse = sub.add_parser("rehearse")
    rehearse.add_argument("--clone-from", default="invoiai_t4")
    rehearse.add_argument("--database", default="invoiai_t4_rehearsal")
    rehearse.add_argument("--port", type=int, default=55432)
    rehearse.add_argument("--prerequisite", action="append", default=[],
                          help="Migration file applied before the ordered set (rehearsal only)")

    compare = sub.add_parser("compare")
    compare.add_argument("--database", default="invoiai_t4_rehearsal")

    sub.add_parser("status")
    attestation = sub.add_parser("record-decryption")
    attestation.add_argument("manifest")
    attestation.add_argument("--custodian-sha256", required=True, help="Digest actually computed by the custodian after decryption")

    args = parser.parse_args()
    handlers = {"backup": cmd_backup, "restore": cmd_restore, "rehearse": cmd_rehearse,
                "compare": cmd_compare, "status": cmd_status, "record-decryption": cmd_record_decryption}
    try:
        result = handlers[args.action](args)
    except Blocked as err:
        print(f"BLOCKED: {err}")
        return 2
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as err:
        print(f"BLOCKED: operation failed ({type(err).__name__})")
        return 2
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
