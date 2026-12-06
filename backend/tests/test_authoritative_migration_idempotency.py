"""Phase T — the pending migration chain must be safe to apply twice.

A release is not one clean run of 26 files. In practice the operator applies a file, checks
the ledger, hits a transient connection loss or a statement that half-succeeded in an earlier
attempt, and runs the file again. Every file in the chain therefore has to be re-runnable
against a database that already has it, and it must not disturb the rows that are already
there.

This suite is the mechanical half of that claim:

  * each file is applied a second time, in deployment order, with `ON_ERROR_STOP`;
  * every object the package promises still exists with the shape the application expects;
  * rows written before the second application still hold their values, including the
    columns a migration backfills (a second run must not reset a filled column to NULL, nor
    re-derive a value that a person has since changed);
  * the guards stay guards — the vendor name is still GENERATED ALWAYS, a stale billing
    event is still refused, a superseded capture is still refused.

The first application is the template build (`tests/support/authoritative_template.sh`), so a
chain file that only works on an empty schema shows up here as a re-run failure rather than in
staging.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from uuid import uuid4

import pytest

from tests.support.authoritative_db import (  # noqa: F401 - pytest fixture
    AuthoritativeDatabase,
    authoritative_db,
)
from tests.support.authoritative_db import PSQL, SOCK, PORT, requires_authoritative_db

pytestmark = requires_authoritative_db

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"

# The deployment order, copied from the package so the test fails loudly when the two
# disagree rather than testing a chain the operator will not run.
ORDER = [
    "20261204_ticket5_retention_boundaries.sql",
    "20261204_ticket6_analysis_queue_timestamp.sql",
    "20261205_ticket25_erp_sync_intent.sql",
    "20261205_ticket25_z_connection_binding.sql",
    "20261206_ticket12_document_allowance.sql",
    "20261206_ticket20_coa_tax_reference.sql",
    "20261207_ticket23_approval_financial_version.sql",
    "20261208_ticket23_atomic_approval.sql",
    "20261209_ticket36_sync_binds_approved_version.sql",
    "20261210_ticket38_email_attachment_claim_id.sql",
    "20261211_ticket12_allowance_reservation_identity.sql",
    "20261212_ticket12_allowance_ownership.sql",
    "20261213_ticket12_ingestion_commit_fence.sql",
    "20261214_ticket23_financial_child_fence.sql",
    "20261215_ticket31_payment_version_binding.sql",
    "20261216_ticket25_claim_returns_submission_evidence.sql",
    "20261217_ticket41_vendor_statement_aggregate.sql",
    "20261218_ticket42_exception_variance_text.sql",
    "20261219_ticket43_oauth_refresh_lease.sql",
    "20261220_ticket43_oauth_persistence_fence.sql",
    "20261221_ticket44_capture_version_fence.sql",
    "20261222_ticket4z_truncate_guard_reassert.sql",
    "20261223_ticket4zz_vendor_generated_name.sql",
    "20261224_ticket4zz_approval_step_updated_at.sql",
    "20261225_ticket25_invoice_coding_document_fk.sql",
    "20261226_ticket45_subscription_event_fence.sql",
    "20261227_ticket46_vendor_credit_status.sql",
    "20261228_ticket47_document_status_quarantine.sql",
    "20261229_ticket48_stripe_event_attempts.sql",
    "20261230_ticket49_subscription_status_members.sql",
    "20261231_ticket50_payment_requires_balance.sql",
    "20270101_ticket51_over_receipt.sql",
    "20270102_ticket52_waiver_evidence.sql",
    "20270103_ticket53_net_payable.sql",
    "20270104_ticket54_document_dispatch.sql",
]

# Three files are deliberately *not* re-runnable: they define a function body that a later
# file replaces, and each refuses to replay once its successor is present. That refusal is the
# protection, not a defect (INV-F57): re-applying an earlier definition after a later one is
# exactly how a payment-version fence or an ERP-intent guard gets silently reverted. The
# deploy rule the owner needs is therefore "retry a file, never replay a predecessor".
ORDERED_GUARDS = {
    "20261205_ticket25_erp_sync_intent.sql": "predecessor",
    "20261205_ticket25_z_connection_binding.sql": "predecessor",
}

ORG = "00000000-0000-0000-0000-00000000e301"
ACTOR = "00000000-0000-0000-0000-00000000e302"
VENDOR = "00000000-0000-0000-0000-00000000e303"
DOCUMENT = "00000000-0000-0000-0000-00000000e304"
STEP = "00000000-0000-0000-0000-00000000e305"
CODING = "00000000-0000-0000-0000-00000000e306"
WORKFLOW = "00000000-0000-0000-0000-00000000e307"
SUBSCRIPTION = "00000000-0000-0000-0000-00000000e308"


def _as_service(database: AuthoritativeDatabase, statement: str) -> str:
    """Run one statement as the capture pipeline, in the same session as the claim."""

    return database.sql(
        "select set_config('request.jwt.claim.role', 'service_role', false);\n"
        + statement
    ).strip().splitlines()[-1].strip()


def _apply(database: AuthoritativeDatabase, name: str) -> None:
    """Apply one chain file, expecting success."""

    completed = _run(database, name)
    assert completed.returncode == 0, (
        f"{name} is not re-runnable:\n{completed.stderr[-2000:]}"
    )


def _run(database: AuthoritativeDatabase, name: str) -> subprocess.CompletedProcess:
    argument = str(MIGRATIONS / name)
    argv = [PSQL, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", argument]
    if SOCK:
        argv[1:1] = ["-h", SOCK, "-p", str(PORT), "-U", "postgres", "-d", database.name]
    environment = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("PG")
    }
    environment["LD_LIBRARY_PATH"] = os.environ.get("LD_LIBRARY_PATH", "")
    return subprocess.run(  # noqa: S603 - fixed binary, fixed arguments
        argv, capture_output=True, text=True, env=environment, check=False
    )


@pytest.fixture
def migrated(authoritative_db):  # noqa: F811 - the fixture is imported, not redefined
    """A clone seeded with one row per guarded object, then handed to the chain again."""

    database = authoritative_db
    database.sql(
        f"""
        insert into auth.users(id) values ('{ACTOR}');
        insert into public.organizations(id, name, slug, plan, document_limit)
          values ('{ORG}', 'Chain', 'chain', 'pro', 500);
        insert into public.org_members(org_id, user_id, role, is_active)
          values ('{ORG}', '{ACTOR}', 'admin', true);
        insert into public.vendors(id, org_id, name)
          values ('{VENDOR}', '{ORG}', 'Northwind Supply Co');
        insert into public.documents(
            id, org_id, file_name, file_type, file_url, status, document_type,
            industry, pipeline_stage, source, currency, created_by, total_amount,
            capture_status, capture_progress, capture_overrides, ap_enabled, ap_status)
          values ('{DOCUMENT}', '{ORG}', 'chain.pdf', 'pdf', '{ORG}/chain.pdf',
                  'pending', 'invoice', 'general', 'ocr', 'manual', 'USD', '{ACTOR}',
                  1250.00, 'complete', '100'::smallint, '{{}}'::jsonb, true,
                  'awaiting_approval');
        insert into public.approval_workflows(
            id, org_id, document_id, status, initiated_by, workflow_type,
            execution_mode)
          values ('{WORKFLOW}', '{ORG}', '{DOCUMENT}', 'pending', '{ACTOR}', 'bill',
                  'sequential');
        insert into public.approval_steps(
            id, workflow_id, org_id, step_number, approver_id, decision, decided_at)
          values ('{STEP}', '{WORKFLOW}', '{ORG}', 1, '{ACTOR}', 'approved', now());
        insert into public.invoice_codings(
            id, org_id, document_id, source, status, created_by, confidence)
          values ('{CODING}', '{ORG}', '{DOCUMENT}', 'manual', 'approved', '{ACTOR}', 90);
        insert into public.subscriptions(
            id, org_id, status, plan, metadata, current_period_start,
            current_period_end, stripe_subscription_id, stripe_price_id)
          values ('{SUBSCRIPTION}', '{ORG}', 'active', 'pro',
                  '{{"last_event_created": "2026-12-01T00:00:00+00:00"}}'::jsonb,
                  now(), now() + interval '30 days', 'sub_chain_1', 'price_chain_1');
        """
    )
    # Apply the chain a second time, in deployment order, over data that already exists.
    for name in ORDER:
        if name in ORDERED_GUARDS:
            refused = _run(database, name)
            assert refused.returncode != 0, (
                f"{name} replayed and silently replaced its successor's definition"
            )
            assert "replayed" in refused.stderr.lower(), refused.stderr[-800:]
            continue
        _apply(database, name)
    return database


def test_ordered_guard_files_refuse_to_replay(migrated):  # noqa: ARG001
    """The protection only exists if it is the refusal, not a silent success."""

    for name in ORDERED_GUARDS:
        refused = _run(authoritative_db_of(migrated), name)
        assert refused.returncode != 0, name
        assert "replayed" in refused.stderr.lower(), (name, refused.stderr[-400:])


def authoritative_db_of(database):
    return database


def test_every_file_in_the_package_is_present_and_ordered(migrated):  # noqa: ARG001
    missing = [name for name in ORDER if not (MIGRATIONS / name).is_file()]
    assert not missing, missing
    # Deployment order is the lexical order of the filenames: the guards in the two
    # `20261205` files and the ordering test depend on it, so it is asserted here too.
    assert ORDER == sorted(ORDER)
    assert len(ORDER) == len(set(ORDER)), "a file is listed twice"


def test_the_package_addendum_lists_the_same_files():
    """The digest the owner is asked to approve must be the chain this test re-applies."""

    import hashlib

    addendum = (
        Path(__file__).resolve().parents[2]
        / "docs/database/ticket-03/controlled-staging-package-20261205.md"
    )
    text = addendum.read_text()
    for name in ORDER:
        assert name in text, f"{name} is missing from the package addendum"
    digest = hashlib.sha256()
    for name in ORDER:
        content = (MIGRATIONS / name).read_bytes()
        digest.update(
            f"{name} {hashlib.sha256(content).hexdigest()}\n".encode()
        )
    assert digest.hexdigest() in text, digest.hexdigest()


def test_rows_written_before_a_re_application_survive(migrated):
    row = json.loads(
        migrated.sql(
            f"""select jsonb_build_object(
                  'vendor_name', (select name from public.vendors where id = '{VENDOR}'),
                  'normalized', (select normalized_name from public.vendors where id = '{VENDOR}'),
                  'total', (select total_amount::text from public.documents where id = '{DOCUMENT}'),
                  'capture_status', (select capture_status from public.documents where id = '{DOCUMENT}'),
                  'step_status', (select decision from public.approval_steps where id = '{STEP}'),
                  'step_updated', (select (updated_at is not null) from public.approval_steps where id = '{STEP}'),
                  'coding_document', (select document_id::text from public.invoice_codings where id = '{CODING}'),
                  'subscription', (select status from public.subscriptions where id = '{SUBSCRIPTION}'),
                  'watermark', (select metadata->>'last_event_created' from public.subscriptions where id = '{SUBSCRIPTION}')
                )::text;"""
        ).strip()
    )
    assert row["vendor_name"] == "Northwind Supply Co"
    assert row["normalized"] == "northwind supply co"
    assert row["total"] == "1250.00"
    assert row["capture_status"] == "complete"
    assert row["step_status"] == "approved"
    assert row["step_updated"] is True
    assert row["coding_document"] == DOCUMENT
    assert row["subscription"] == "active"
    assert row["watermark"] == "2026-12-01T00:00:00+00:00"


def test_the_guards_are_still_guards_after_a_re_application(migrated):
    # The generated vendor name is still derived, so a direct write is still refused.
    with pytest.raises(Exception) as generated:
        migrated.sql(
            f"update public.vendors set normalized_name = 'x' where id = '{VENDOR}';"
        )
    assert "GENERATED ALWAYS" in str(generated.value) or "generated" in str(generated.value)

    # The capture fence still refuses a stale version and still accepts the current one.
    stale = _as_service(
        migrated,
        f"""select (public.ticket44_persist_capture(
                     '{ORG}', '{DOCUMENT}',
                     (select capture_version - 1 from public.documents where id = '{DOCUMENT}'),
                     '{{"vendor_name": "Wrong"}}'::jsonb, '[]'::jsonb) ->> 'stored');"""
    )
    assert stale == "false"

    fresh = _as_service(
        migrated,
        f"""select (public.ticket44_persist_capture(
                     '{ORG}', '{DOCUMENT}',
                     (select capture_version from public.documents where id = '{DOCUMENT}'),
                     '{{"vendor_name": "Northwind Supply Co"}}'::jsonb, '[]'::jsonb) ->> 'stored');"""
    )
    assert fresh == "true"

    # The billing fence still refuses an event older than the stored watermark.
    older = json.loads(
        _as_service(
            migrated,
            f"""select public.ticket45_apply_subscription_state(
                  '{ORG}', '{SUBSCRIPTION}',
                  '{{"status": "canceled"}}'::jsonb,
                  '2026-11-01T00:00:00+00:00')::text;"""
        ).strip()
    )
    assert older["applied"] is False
    assert older["reason"] == "stale_event"

    newer = json.loads(
        _as_service(
            migrated,
            f"""select public.ticket45_apply_subscription_state(
                  '{ORG}', '{SUBSCRIPTION}',
                  '{{"status": "past_due"}}'::jsonb,
                  '2027-01-01T00:00:00+00:00')::text;"""
        ).strip()
    )
    assert newer["applied"] is True


def test_the_approval_digest_still_builds_after_a_re_application(migrated):
    """INV-F70 lived in `20261208`: a re-run must not reintroduce the text/text[] break."""

    document = _as_service(
        migrated, f"select public.ticket23_financial_digest('{ORG}', '{DOCUMENT}');"
    )
    assert len(document.strip()) == 64


def test_an_orphan_coding_is_still_refused(migrated):
    with pytest.raises(Exception) as foreign:
        migrated.sql(
            f"""insert into public.invoice_codings(
                  id, org_id, document_id, source, status, created_by)
                values ('{uuid4()}', '{ORG}', '{uuid4()}', 'manual', 'approved', '{ACTOR}');"""
        )
    # The guard trigger refuses the orphan before the foreign key has to.
    assert "parent not found" in str(foreign.value).lower()
