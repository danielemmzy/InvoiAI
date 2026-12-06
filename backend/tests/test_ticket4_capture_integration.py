"""Compose new capture locks with real late RPCs and the audit envelope."""
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_late_caller_guards import FIXTURE, late_db as late_db
from tests.test_ticket4_capture_postgres import SCHEMA as CAPTURE_SCHEMA

ROOT = Path(__file__).resolve().parents[1] / "migrations"


@pytest.fixture(scope="module")
def integrated_db(late_db):
    # Extend the existing late-RPC persistence fixture with the capture columns.
    # This still is a composed minimal fixture, not a clean chain replay.
    document_columns = CAPTURE_SCHEMA.split("create table public.documents(", 1)[1].split(
        ");\ncreate table public.document_line_items", 1)[0]
    late_db("create temporary table capture_document_contract(" + document_columns + ");" + """
do $$ declare col record; begin
 for col in select attname,format_type(atttypid,atttypmod) sql_type
 from pg_attribute where attrelid='pg_temp.capture_document_contract'::regclass
 and attnum>0 and not attisdropped loop
 execute format('alter table public.documents add column if not exists %I %s',col.attname,col.sql_type);
 end loop;
end $$;
""")
    for statement in CAPTURE_SCHEMA.split(";"):
        statement = statement.strip()
        if statement.startswith("create table public."):
            late_db(statement.replace("create table public.", "create table if not exists public.", 1) + ";")
    late_db("alter table public.audit_logs add column metadata jsonb,add column request_id text;")
    late_db((ROOT / "20261202_ticket4_audit_envelope.sql").read_text())
    late_db((ROOT / "20261202_ticket4_zzz_document_capture_audit.sql").read_text())
    return late_db


def test_capture_and_late_credit_rpc_share_parent_lock_and_audit_envelope(integrated_db):
    integrated_db("begin; do $$" + FIXTURE + """
 update public.documents set status='needs_review',ap_status='received',ap_enabled=false where id=doc;
 perform set_config('request.headers','{"x-request-id":"capture-integration","x-audit-reason":"Synthetic correction"}',true);
 result:=public.ticket4_update_document_capture(org,doc,actor,
 '{"document_number":"CORRECTED","total_amount":"100","lines":[{"amount":"100"}]}');
 assert result->>'document_number'='CORRECTED';
 assert (select count(*)=1 from public.audit_logs where resource_id=doc and request_id='capture-integration'
 and metadata->>'source'='api' and metadata->>'actor_type'='user'
 and metadata->>'reason'='Synthetic correction');
 update public.documents set ap_status='approved' where id=doc;
 result:=public.apply_vendor_credit_with_audit(org,credit,actor,doc,10);
 assert result is not null;
 assert (select count(*)=1 from public.vendor_credit_applications where document_id=doc);
 begin
 perform public.ticket4_update_document_capture(org,doc,actor,'{"total_amount":1}');
 raise exception 'Expected protected financial state';
 exception when object_not_in_prerequisite_state then null; end;
 assert (select total_amount=100 from public.documents where id=doc);
end $$; rollback;
""")


def test_composed_capture_migration_replay_preserves_late_rpc_bodies(integrated_db):
    integrated_db("""begin;
create temporary table original_bodies as select oid,prosrc,proacl from pg_proc
 where proname in ('apply_vendor_credit_with_audit','create_payment_instruction_with_event');
""" + (ROOT / "20261202_ticket4_zzz_document_capture_audit.sql").read_text() + """
do $$ begin
 assert not exists(select 1 from original_bodies b join pg_proc p using(oid)
 where b.prosrc is distinct from p.prosrc or b.proacl is distinct from p.proacl);
end $$; rollback;
""")
