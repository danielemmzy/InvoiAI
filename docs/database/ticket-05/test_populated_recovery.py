"""Standalone real-PG17 tests; no application conftest, credentials, or network."""

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


VERIFIER = Path(__file__).with_name("verify_populated_recovery.py")


class PopulatedRecoveryTest(unittest.TestCase):
    def run_verifier(self, scratch, pg_bin, pg_share, pg_lib=None):
        command = [
            sys.executable,
            "-B",
            str(VERIFIER),
            "--scratch",
            str(scratch),
            "--pg-bin",
            str(pg_bin),
            "--pg-share",
            str(pg_share),
        ]
        if pg_lib:
            command.extend(["--pg-lib", pg_lib])
        hostile_env = dict(
            os.environ,
            PGHOSTADDR="127.0.0.1",
            PGHOST="localhost",
            PGPORT="1",
            PGSERVICE="this-must-not-be-read",
            PGOPTIONS="-c plpgsql.check_asserts=off",
            PGUSER="not_the_cluster_owner",
            PGDATABASE="not_the_fixture_database",
        )
        return subprocess.run(
            command, env=hostile_env, text=True, capture_output=True, timeout=180
        )

    def test_population_restores_after_atomic_failure_in_same_destination(self):
        with tempfile.TemporaryDirectory(
            prefix="t5test-", dir=os.environ["TMPDIR"]
        ) as path:
            scratch = Path(path)
            result = self.run_verifier(
                scratch,
                os.environ["T5_PG_BIN"],
                os.environ["T5_PG_SHARE"],
                os.environ.get("T5_PG_LIB"),
            )
            self.assertEqual(list(scratch.iterdir()), [], result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertRegex(report["postgres_version"], r"^17\.")
        self.assertGreater(report["archive_bytes"], 0)
        self.assertRegex(report["archive_sha256"], re.compile(r"^[a-f0-9]{64}$"))
        self.assertEqual(
            report["source_snapshot_sha256"], report["restored_snapshot_sha256"]
        )
        self.assertEqual(
            report["counts"],
            {
                "auth.users": 2,
                "public.organizations": 2,
                "public.organization_members": 2,
                "public.documents": 3,
                "public.audit_logs": 3,
                "storage.buckets": 2,
                "storage.objects": 3,
            },
        )
        for gate in (
            "socket_identity_verified",
            "archive_toc_verified",
            "fault_after_data_load",
            "failed_restore_rolled_back",
            "retry_same_archive_and_database",
            "duplicate_replay_refused_unchanged",
            "per_actor_rls_verified",
            "cross_tenant_fk_rejection_verified",
            "sequences_verified",
            "postmaster_stopped",
            "scratch_removed",
        ):
            with self.subTest(gate=gate):
                self.assertIs(report[gate], True)

    def test_missing_pg_tools_fails_before_creating_cluster_files(self):
        with tempfile.TemporaryDirectory(
            prefix="t5test-", dir=os.environ["TMPDIR"]
        ) as path:
            scratch = Path(path)
            result = self.run_verifier(
                scratch, scratch / "missing", scratch / "missing"
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("missing PostgreSQL executable", result.stderr)
            self.assertEqual(list(scratch.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
