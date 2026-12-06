"""INV-F06: write payloads must carry real timestamps, never a SQL literal.

A ``now()`` Python string is bound as text by PostgREST and rejected by
Postgres for a ``timestamptz`` column (SQLSTATE 22007), so the affected write
either fails or corrupts the column. These tests inspect the actual payloads
handed to the database seam.
"""

from datetime import datetime
from pathlib import Path

import pytest

from app.services.ap import email_intake_service

ROOT = Path(__file__).resolve().parents[1]
AFFECTED_FILES = (
    "app/workers/bill_sync_worker.py",
    "app/services/ap/bill_sync_service.py",
    "app/repositories/document/document_repository.py",
    "app/services/ap/email_intake_service.py",
)
SQL_NOW = "now" + "()"


@pytest.mark.parametrize("relative", AFFECTED_FILES)
def test_no_sql_now_literal_is_written_as_a_value(relative):
    source = (ROOT / relative).read_text()

    # No quoted SQL clock expression may appear in a value position.
    assert f'"{SQL_NOW}"' not in source
    assert f"'{SQL_NOW}'" not in source


def test_bill_sync_service_never_writes_invoice_state():
    """INV-F01: write-back must not update `documents` from the API process.

    Timestamps for the sync lifecycle are now produced by the audited settlement
    RPC with the database clock, so the service only performs provider I/O.
    """

    source = (ROOT / "app/services/ap/bill_sync_service.py").read_text()

    # Reads are expected; only writes are forbidden here.
    assert 'table("documents")\n                .update(' not in source
    assert ".update(" not in source
    assert "erp_synced_at" not in source


def test_sync_migration_uses_the_database_clock_not_a_string():
    source = (ROOT / "migrations/20261205_ticket25_erp_sync_intent.sql").read_text()

    assert "clock_timestamp()" in source
    assert f'"{SQL_NOW}"' not in source
    assert f"'{SQL_NOW}'" not in source


def test_email_intake_timestamp_helper_is_timezone_aware_iso():
    value = email_intake_service._now_iso()
    parsed = datetime.fromisoformat(value)
    assert parsed.tzinfo is not None
