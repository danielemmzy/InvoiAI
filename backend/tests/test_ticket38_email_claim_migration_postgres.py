"""INV-F38 — the attachment claim identity is an additive, re-runnable migration."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1] / "migrations"
BASE = ROOT / "20261010_ap_email_intake_idempotency.sql"
CLAIM = ROOT / "20261210_ticket38_email_attachment_claim_id.sql"

SCHEMA = """
create table if not exists public.organizations (id uuid primary key);
create table if not exists public.documents (id uuid primary key);
create table if not exists public.ap_email_intake_events (
 id uuid primary key, intake_address_id uuid, provider_message_id text
);
create unique index if not exists uq_ap_email_intake_message
 on public.ap_email_intake_events(intake_address_id, provider_message_id);
"""

ORG = "12121212-0000-0000-0000-000000000000"
EVENT = "13131313-0000-0000-0000-000000000000"


@pytest.fixture(scope="module")
def claim_schema(postgres):
    postgres(SCHEMA)
    postgres(BASE.read_text())
    postgres(CLAIM.read_text())
    # Re-runnable: deploying twice must not fail.
    postgres(CLAIM.read_text())
    return postgres


def test_claim_id_is_additive_and_legacy_rows_stay_valid(claim_schema):
    sql = claim_schema
    sql(
        f"insert into public.organizations (id) values ('{ORG}') on conflict do nothing;"
        f"insert into public.ap_email_intake_events (id, intake_address_id, "
        f"provider_message_id) values ('{EVENT}','{ORG}','<m>') "
        "on conflict do nothing;"
    )
    # A row written by a pre-migration worker has no claim_id.
    sql(
        "insert into public.ap_email_intake_attachments "
        "(org_id, event_id, attachment_index, filename, content_sha256, idempotency_key) "
        f"values ('{ORG}','{EVENT}',0,'a.pdf','h','legacy-key');"
    )
    sql(
        "update public.ap_email_intake_attachments set claim_id = 'claim-1' "
        "where idempotency_key = 'legacy-key';"
    )

    value = sql(
        "select coalesce(claim_id,'null') from public.ap_email_intake_attachments "
        "where idempotency_key = 'legacy-key';"
    )
    assert value.strip().splitlines()[-1] == "claim-1"
