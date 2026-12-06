from pathlib import Path

import pytest
from tests.test_ticket4_caller_permissions_postgres import caller_db as caller_db, FIXTURE
from tests.test_delegation_audit_postgres import hostile_libpq_environment as hostile_libpq_environment, postgres as postgres

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261202_ticket4_y_document_caller.sql"


@pytest.fixture(scope="module")
def document_db(caller_db):
    caller_db("""
alter table public.documents add column file_url text;
alter table public.documents add column file_name text;
alter table public.documents add column status text default 'pending';
alter table public.documents add column pipeline_stage text default 'intake';
alter table public.documents add column created_by uuid;
alter table public.documents add column ap_enabled boolean default false;
alter table public.documents add column erp_bill_id text;
alter table public.documents add column total_amount numeric default 0;
alter table public.documents add column last_exported_format text;
alter table public.documents add column last_exported_by uuid;
alter table public.documents add column last_exported_at timestamptz;
""")
    if MIGRATION.exists():
        caller_db(MIGRATION.read_text())
    return caller_db


def test_intake_cannot_forge_financial_state_or_owner(document_db):
    document_db("begin; do $$" + FIXTURE + """
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
 result:=public.ticket4_intake_document(org_a,actor,jsonb_build_object('id',gen_random_uuid(),'org_id',org_b,
 'created_by',gen_random_uuid(),'file_url',org_a::text||'/'||actor::text||'/fixture.pdf',
 'status','approved','ap_enabled',true,'erp_bill_id','forged','total_amount',999));
 assert result->>'org_id'=org_a::text and result->>'created_by'=actor::text;
 assert result->>'status'='pending' and result->>'ap_enabled'='false';
 assert result->>'erp_bill_id' is null and (result->>'total_amount')::numeric=0;
 assert (select count(*)=1 from public.audit_logs where org_id=org_a and action='document.uploaded');
end $$; rollback;""")


def test_export_metadata_is_atomic_actor_attributed_and_foreign_missing_equivalent(document_db):
    document_db("begin; do $$" + FIXTURE + """
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
 insert into public.documents(org_id,document_number) values(org_a,'OWN') returning id into invitation;
 result:=public.ticket4_record_document_export(invitation,actor,'csv');
 assert result->>'last_exported_by'=actor::text and result->>'last_exported_format'='csv';
 assert (select count(*)=1 from public.audit_logs where org_id=org_a and action='document.exported' and user_id=actor);
 insert into public.documents(org_id,document_number) values(org_b,'FOREIGN') returning id into invitation;
 assert public.ticket4_record_document_export(invitation,actor,'csv') is null;
 assert public.ticket4_record_document_export(gen_random_uuid(),actor,'csv') is null;
end $$; rollback;""")
