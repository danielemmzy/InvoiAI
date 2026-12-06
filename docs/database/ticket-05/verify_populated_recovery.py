#!/usr/bin/env python3
"""Rehearse populated logical recovery in a new Unix-socket-only PG17 cluster."""

import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import stat
import subprocess
import tempfile
from pathlib import Path


RUNNER = "ticket5_runner"
SOURCE, TARGET = "t5_source", "t5_recovery"
PORT = "5432"  # Unix socket suffix only: the postmaster never listens on TCP.
TOOLS = ("initdb", "postgres", "pg_ctl", "psql", "pg_dump", "pg_restore")
COUNTS = {
    "auth.users": 2,
    "public.organizations": 2,
    "public.organization_members": 2,
    "public.documents": 3,
    "public.audit_logs": 3,
    "storage.buckets": 2,
    "storage.objects": 3,
}

# Deliberately small, application-shaped fixture, NOT the Supabase or app schema.
FIXTURE = """
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE auth.users (id integer PRIMARY KEY, email text NOT NULL UNIQUE);
CREATE TABLE public.organizations (id integer PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.organization_members (
    org_id integer REFERENCES public.organizations, user_id integer REFERENCES auth.users,
    is_active boolean NOT NULL, PRIMARY KEY (org_id, user_id)
);
CREATE TABLE public.documents (
    id integer PRIMARY KEY, org_id integer NOT NULL REFERENCES public.organizations,
    uploaded_by integer NOT NULL, amount numeric(12,2) NOT NULL, currency text NOT NULL,
    status text NOT NULL, created_at timestamptz NOT NULL, UNIQUE (org_id, id),
    FOREIGN KEY (org_id, uploaded_by) REFERENCES public.organization_members
);
CREATE TABLE public.audit_logs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id integer NOT NULL, user_id integer NOT NULL, resource_id integer NOT NULL,
    action text NOT NULL, new_values jsonb NOT NULL,
    FOREIGN KEY (org_id, user_id) REFERENCES public.organization_members,
    FOREIGN KEY (org_id, resource_id) REFERENCES public.documents (org_id, id)
);
CREATE TABLE storage.buckets (id text PRIMARY KEY, public boolean NOT NULL CHECK (NOT public));
CREATE TABLE storage.objects (
    id integer PRIMARY KEY, org_id integer NOT NULL, document_id integer NOT NULL,
    bucket_id text NOT NULL REFERENCES storage.buckets, name text NOT NULL,
    metadata jsonb NOT NULL, UNIQUE (bucket_id, name),
    FOREIGN KEY (org_id, document_id) REFERENCES public.documents (org_id, id)
);
INSERT INTO auth.users VALUES (11, 'tenant-a@example.invalid'), (22, 'tenant-b@example.invalid');
INSERT INTO public.organizations VALUES (101, 'Synthetic A'), (202, 'Synthetic B');
INSERT INTO public.organization_members VALUES (101, 11, true), (202, 22, true);
INSERT INTO public.documents VALUES
    (1, 101, 11, 12.34, 'GBP', 'approved', '2026-01-02T08:01:02Z'),
    (2, 101, 11, 21.00, 'GBP', 'quarantined', '2026-01-02T09:00:00Z'),
    (3, 202, 22, 56.78, 'USD', 'pending', '2026-01-03T08:03:04Z');
INSERT INTO public.audit_logs (org_id, user_id, resource_id, action, new_values) VALUES
    (101, 11, 1, 'approved', '{"status":"approved","amount":12.34}'),
    (101, 11, 2, 'quarantined', '{"status":"quarantined","reason":"synthetic-policy"}'),
    (202, 22, 3, 'uploaded', '{"status":"pending","amount":56.78}');
INSERT INTO storage.buckets VALUES ('documents', false), ('quarantine', false);
INSERT INTO storage.objects VALUES
    (1, 101, 1, 'documents', '101/synthetic-a.pdf', '{"mimetype":"application/pdf","size":37}'),
    (2, 101, 2, 'quarantine', '101/synthetic-hold.pdf', '{"scan":"blocked","size":41}'),
    (3, 202, 3, 'documents', '202/synthetic-b.pdf', '{"mimetype":"application/pdf","size":53}');
CREATE FUNCTION auth.fixture_uid() RETURNS integer LANGUAGE sql STABLE
    RETURN nullif(current_setting('request.jwt.claim.sub', true), '')::integer;
GRANT USAGE ON SCHEMA public, auth, storage TO ticket5_authenticated;
ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_user ON auth.users FOR SELECT TO ticket5_authenticated USING (id = auth.fixture_uid());
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_active_membership ON public.organization_members FOR SELECT TO ticket5_authenticated
    USING (user_id = auth.fixture_uid() AND is_active);
"""

# All interpolated identifiers/predicates are fixed fixture constants, never CLI input.
for _table, _org in (
    ("public.organizations", "id"),
    ("public.documents", "org_id"),
    ("public.audit_logs", "org_id"),
    ("storage.objects", "org_id"),
):
    FIXTURE += f"""
ALTER TABLE {_table} ENABLE ROW LEVEL SECURITY;
CREATE POLICY member_read ON {_table} FOR SELECT TO ticket5_authenticated
    USING ({_org} IN (SELECT org_id FROM public.organization_members));
"""
FIXTURE += f"GRANT SELECT ON {', '.join(t for t in COUNTS if t != 'storage.buckets')} TO ticket5_authenticated;"

FAULT = """
CREATE SCHEMA t5_fault;
CREATE FUNCTION t5_fault.abort_post_data() RETURNS event_trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'T5_INJECTED_POST_DATA: documents=% audit_logs=% storage_objects=%',
        (SELECT count(*) FROM public.documents), (SELECT count(*) FROM public.audit_logs),
        (SELECT count(*) FROM storage.objects);
END $$;
CREATE EVENT TRIGGER t5_fail_post_data ON ddl_command_end WHEN TAG IN ('CREATE POLICY')
    EXECUTE FUNCTION t5_fault.abort_post_data();
"""

REJECTION_PROBE = """
BEGIN;
DO $$
DECLARE seq bigint;
BEGIN
    BEGIN
        UPDATE storage.objects SET document_id = 3 WHERE id = 1;
        RAISE EXCEPTION 'cross-tenant storage reference was accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.audit_logs SET user_id = 22 WHERE id = 1;
        RAISE EXCEPTION 'cross-tenant audit actor was accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO public.audit_logs (org_id, user_id, resource_id, action, new_values)
        VALUES (202, 22, 3, 'sequence_probe', '{}') RETURNING id INTO seq;
    IF seq <> 4 THEN RAISE EXCEPTION 'restored sequence next ID was %', seq; END IF;
END $$;
ROLLBACK;
-- nextval() is not rolled back; restore the state inside this disposable database.
SELECT setval('public.audit_logs_id_seq', 3, true);
"""


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


class PrivatePostgres:
    def __init__(self, args):
        self.pg_bin = args.pg_bin.resolve()
        self.share = args.pg_share
        self.scratch = args.scratch.resolve(strict=True)
        scratch_stat = self.scratch.stat()
        require(os.geteuid() != 0, "run the verifier as an unprivileged user")
        require(
            stat.S_ISDIR(scratch_stat.st_mode)
            and scratch_stat.st_uid == os.geteuid()
            and scratch_stat.st_mode & 0o077 == 0,
            "scratch must be a private user-owned directory",
        )
        self.env = {
            key: value for key, value in os.environ.items() if not key.startswith("PG")
        }
        self.env["LC_ALL"] = "C"
        if args.pg_lib:
            self.env["LD_LIBRARY_PATH"] = str(args.pg_lib.resolve(strict=True))
        for tool in TOOLS:
            path = self.pg_bin / tool
            require(
                path.is_file() and os.access(path, os.X_OK),
                f"missing PostgreSQL executable: {path}",
            )
        require(
            (self.share / "postgres.bki").is_file(),
            "missing PostgreSQL share files (postgres.bki)",
        )
        self.version = self.run("postgres", "--version").stdout.strip()
        for tool in TOOLS:
            version = self.run(tool, "--version").stdout
            require(
                re.search(r"\(PostgreSQL\) 17\.", version),
                f"not a PG17 binary: {version}",
            )
        self.root = Path(tempfile.mkdtemp(prefix="t5-", dir=self.scratch))
        self.data = self.root / "db"
        self.socket = self.root / f".s.PGSQL.{PORT}"
        self.connect = ("-h", self.root, "-p", PORT, "-U", RUNNER, "-w")

    def run(self, tool, *args, sql=None, check=True):
        result = subprocess.run(
            [self.pg_bin / tool, *args],
            input=sql,
            env=self.env,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if check:
            require(
                result.returncode == 0,
                f"{tool} exited {result.returncode}: {result.stderr.strip()}",
            )
        return result

    def sql(self, db, sql):
        return self.run(
            "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", *self.connect, "-d", db, sql=sql
        ).stdout.strip()

    def start(self):
        self.run(
            "initdb",
            "-D",
            self.data,
            "-L",
            self.share.resolve(),
            "-U",
            RUNNER,
            "--auth-local=trust",
            "--auth-host=reject",
            "--no-locale",
            "--encoding=UTF8",
        )
        options = shlex.join(
            [
                "-k",
                str(self.root),
                "-h",
                "",
                "-p",
                PORT,
                "-c",
                "unix_socket_permissions=0700",
                "-c",
                "timezone=UTC",
                "-c",
                "plpgsql.check_asserts=on",
            ]
        )
        self.run(
            "pg_ctl",
            "-D",
            self.data,
            "-p",
            self.pg_bin / "postgres",
            "-l",
            self.root / "pg.log",
            "-w",
            "-t",
            "20",
            "-o",
            options,
            "start",
        )

    def identity(self, db):
        identity = self.sql(
            db,
            """
            SELECT json_build_array(current_setting('data_directory'), inet_server_addr(),
                current_setting('listen_addresses'), current_setting('unix_socket_directories'),
                current_database(), current_user, current_setting('server_version_num')::int);
        """,
        )
        *address, version = json.loads(identity)
        require(
            address == [str(self.data), None, "", str(self.root), db, RUNNER]
            and 170000 <= version < 180000,
            f"unexpected PostgreSQL identity: {identity}",
        )
        return version

    def cleanup(self):
        pid_file = self.data / "postmaster.pid"
        if pid_file.exists():
            self.run("pg_ctl", "-D", self.data, "-w", "-t", "20", "-m", "fast", "stop")
        if (self.data / "PG_VERSION").is_file():
            status = self.run("pg_ctl", "-D", self.data, "status", check=False)
            require(
                status.returncode == 3,
                f"postmaster status unexpected; left {self.root}",
            )
        require(
            not pid_file.exists()
            and not self.socket.exists()
            and not self.socket.with_suffix(self.socket.suffix + ".lock").exists(),
            f"postmaster PID/socket still present; left {self.root}",
        )
        shutil.rmtree(self.root)
        require(not self.root.exists(), f"scratch not removed: {self.root}")

    def restore(self, archive):
        return self.run(
            "pg_restore",
            "--exit-on-error",
            "--single-transaction",
            *self.connect,
            "-d",
            TARGET,
            archive,
            check=False,
        )


def file_digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def snapshot(pg, db):
    # Keep PostgreSQL's JSON text for exact comparison (no Python float conversion).
    rows = {
        table: pg.sql(
            db,
            f"SELECT coalesce(jsonb_agg(r ORDER BY r), '[]') "
            f"FROM (SELECT to_jsonb(t) AS r FROM {table} AS t) s;",
        )
        for table in COUNTS
    }
    require(
        {table: len(json.loads(data)) for table, data in rows.items()} == COUNTS,
        f"unexpected counts: {db}",
    )
    sequence = pg.sql(db, "SELECT last_value, is_called FROM public.audit_logs_id_seq;")
    require(
        sequence == "3|t", f"unexpected identity sequence state in {db}: {sequence}"
    )
    return rows, sequence


def verify_rls(pg, db):
    fields = {
        "auth.users": "id",
        "public.organizations": "id",
        "public.organization_members": "org_id",
        "public.documents": "id",
        "public.audit_logs": "id",
        "storage.objects": "id",
    }
    projection = ", ".join(
        f"(SELECT ARRAY(SELECT {field} FROM {table} ORDER BY {field}))"
        for table, field in fields.items()
    )
    for sub, expected in (
        ("11", [[11], [101], [101], [1, 2], [1, 2], [1, 2]]),
        ("22", [[22], [202], [202], [3], [3], [3]]),
        ("", [[], [], [], [], [], []]),
    ):
        actual = pg.sql(
            db,
            f"""
            BEGIN;
            SET LOCAL ROLE ticket5_authenticated;
            SET LOCAL request.jwt.claim.sub = '{sub}';
            SELECT json_build_array(current_user, row_security_active('public.documents'), {projection});
            ROLLBACK;
        """,
        )
        require(
            json.loads(actual) == ["ticket5_authenticated", True, *expected],
            f"{db} tenant visibility mismatch for subject {sub!r}: {actual}",
        )


def verify(args):
    pg = PrivatePostgres(args)
    try:
        pg.start()
        pg.identity("postgres")
        # Exercise the setting, not just its advertised value.
        pg.sql(
            "postgres",
            """
            DO $$ BEGIN ASSERT false;
                RAISE EXCEPTION 'PostgreSQL assertions are disabled';
            EXCEPTION WHEN assert_failure THEN NULL; END $$;
        """,
        )
        pg.sql(
            "postgres",
            "CREATE ROLE ticket5_authenticated NOLOGIN NOSUPERUSER NOBYPASSRLS;",
        )
        for db in (SOURCE, TARGET):
            pg.sql("postgres", f"CREATE DATABASE {db} TEMPLATE template0;")
            pg.identity(db)
        pg.sql(SOURCE, FIXTURE)
        source = snapshot(pg, SOURCE)
        verify_rls(pg, SOURCE)

        archive = pg.root / "populated.dump"
        pg.run(
            "pg_dump", "--format=custom", "--file", archive, *pg.connect, "-d", SOURCE
        )
        size = archive.stat().st_size
        digest = file_digest(archive)
        toc = pg.run("pg_restore", "--list", archive).stdout
        data_entries = re.findall(
            r"^\d+; \d+ \d+ TABLE DATA (\w+) (\w+) ", toc, flags=re.MULTILINE
        )
        require(
            size > 0
            and sorted(f"{schema}.{table}" for schema, table in data_entries)
            == sorted(COUNTS),
            "archive does not contain the expected TABLE DATA entries",
        )

        pg.sql(TARGET, FAULT)
        baseline_sql = """
            SELECT json_build_array(
                (SELECT oid FROM pg_database WHERE datname=current_database()),
                ARRAY(SELECT nspname FROM pg_namespace ORDER BY nspname),
                ARRAY(SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                      WHERE n.nspname='public' ORDER BY c.relname),
                (SELECT evtenabled FROM pg_event_trigger WHERE evtname='t5_fail_post_data'));
        """
        before_fault = pg.sql(TARGET, baseline_sql)
        failed = pg.restore(archive)
        require(
            failed.returncode != 0
            and "T5_INJECTED_POST_DATA: documents=3 audit_logs=3 storage_objects=3"
            in failed.stderr,
            f"restore did not reach the expected injected post-data failure: {failed.stderr}",
        )
        require(
            pg.sql(TARGET, baseline_sql) == before_fault,
            "failed restore left partial schema/table state or changed destination identity",
        )
        pg.sql(
            TARGET,
            "DROP EVENT TRIGGER t5_fail_post_data; DROP SCHEMA t5_fault CASCADE;",
        )
        require(file_digest(archive) == digest, "archive bytes changed before retry")
        success = pg.restore(archive)
        require(success.returncode == 0, f"restore retry failed: {success.stderr}")
        require(file_digest(archive) == digest, "archive bytes changed during restore")
        target_oid, target_schemas, _, event_trigger = json.loads(
            pg.sql(TARGET, baseline_sql)
        )
        require(
            target_oid == json.loads(before_fault)[0],
            "retry was not in the original destination database",
        )
        require(
            "t5_fault" not in target_schemas and event_trigger is None,
            "the fault injector was not fully removed",
        )
        restored = snapshot(pg, TARGET)
        require(restored == source, "restored rows/sequence do not match source")
        verify_rls(pg, TARGET)

        # Retry after failure is supported; blind replay after success is NOT idempotent.
        replay = pg.restore(archive)
        require(
            replay.returncode != 0 and "already exists" in replay.stderr,
            f"duplicate restore did not fail as expected: {replay.stderr}",
        )
        require(
            snapshot(pg, TARGET) == restored, "duplicate restore changed restored data"
        )
        verify_rls(pg, TARGET)
        pg.sql(TARGET, REJECTION_PROBE)
        require(
            snapshot(pg, TARGET) == restored,
            "post-restore integrity probes left row/sequence changes",
        )
        snapshot_digests = [
            hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
            for state in (source, restored)
        ]
        report = {
            "postgres_version": pg.version.split()[2],
            "postgres_build": pg.version,
            "archive_bytes": size,
            "archive_sha256": digest,
            "counts": COUNTS,
            "source_snapshot_sha256": snapshot_digests[0],
            "restored_snapshot_sha256": snapshot_digests[1],
            "socket_identity_verified": True,
            "archive_toc_verified": True,
            "fault_after_data_load": True,
            "failed_restore_rolled_back": True,
            "retry_same_archive_and_database": True,
            "duplicate_replay_refused_unchanged": True,
            "per_actor_rls_verified": True,
            "cross_tenant_fk_rejection_verified": True,
            "sequences_verified": True,
        }
    finally:
        pg.cleanup()
    return dict(report, postmaster_stopped=True, scratch_removed=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--scratch", type=Path, required=True, help="existing private scratch directory"
    )
    parser.add_argument(
        "--pg-bin", type=Path, required=True, help="PostgreSQL 17 bin directory"
    )
    parser.add_argument(
        "--pg-share",
        type=Path,
        required=True,
        help="PG17 share directory with postgres.bki",
    )
    parser.add_argument(
        "--pg-lib",
        type=Path,
        help="library directory for extracted PG17 tools, if needed",
    )
    try:
        print(json.dumps(verify(parser.parse_args()), indent=2, sort_keys=True))
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
        parser.exit(1, f"Populated recovery verification failed: {exc}\n")
