"""Exercise the durable analysis-queue transition on disposable PostgreSQL."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = Path(__file__).resolve().parents[1] / "migrations/20261204_ticket6_analysis_queue_timestamp.sql"


@pytest.mark.parametrize("status_type", ["text", "public.document_status"])
def test_ocr_complete_transition_owns_analysis_enqueue_timestamp(postgres, status_type):
    postgres(f"""
        create type public.document_status as enum ('pending', 'ocr_complete', 'failed');
        create table public.documents (
            id integer primary key,
            status {status_type} not null,
            created_at timestamptz not null default '2000-01-01Z',
            updated_at timestamptz not null default '2001-01-01Z',
            intelligence_status text not null default 'processing'
        );
        grant select, insert, update on public.documents to service_role;
        insert into public.documents(id, status) values (1, 'ocr_complete'), (2, 'pending');
    """)
    try:
        # The predecessor has only the generic timestamps. Do not initialize
        # the new column here: only the real migration must create it.
        if MIGRATION.exists():
            postgres(MIGRATION.read_text())
        postgres("""
            begin;
            set local role service_role;
            do $$
            declare
                before_transition timestamptz;
                first_entry timestamptz;
                second_entry timestamptz;
            begin
                assert (select analysis_queued_at is null from public.documents where id = 1), 'no backfill';
                update public.documents set status = 'ocr_complete' where id = 1;
                assert (select analysis_queued_at is null from public.documents where id = 1), 'no legacy restamp';

                before_transition := clock_timestamp();
                update public.documents set status = 'ocr_complete' where id = 2 returning analysis_queued_at into first_entry;
                assert first_entry between before_transition and clock_timestamp(), 'database clock at transition';
                update public.documents set status = 'ocr_complete', updated_at = clock_timestamp(),
                    analysis_queued_at = '1999-01-01Z' where id = 2;
                assert (select analysis_queued_at = first_entry from public.documents where id = 2), 'preserve across edits';
                update public.documents set status = 'failed' where id = 2;
                assert (select analysis_queued_at is null from public.documents where id = 2), 'clear on leave';
                update public.documents set status = 'ocr_complete' where id = 2 returning analysis_queued_at into second_entry;
                assert second_entry > first_entry, 're-entry has a new timestamp';

                before_transition := clock_timestamp();
                insert into public.documents(id, status, analysis_queued_at, intelligence_status)
                    values (3, 'ocr_complete', '1999-01-01Z', 'not_requested'), (4, 'pending', '1999-01-01Z', 'processing');
                assert (select analysis_queued_at between before_transition and clock_timestamp()
                    from public.documents where id = 3), 'insertion matches the existing status-only scheduler predicate';
                assert (select analysis_queued_at is null from public.documents where id = 4), 'non-queued insert';
            end $$;
            rollback;
        """)
        assert postgres("select status from public.documents where id = 2").strip() == "pending"
        assert postgres("select analysis_queued_at is null from public.documents where id = 2").strip() == "t"
    finally:
        postgres("drop table public.documents; drop type public.document_status;")
