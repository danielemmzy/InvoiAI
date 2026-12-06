"""INV-F38/F44 — the caller-safe intake RPC accepts a bounded operation identity.

`20261212_ticket12_allowance_ownership.sql` replaces `ticket4_intake_document` so
an authenticated upload can carry its ingestion identity. The whitelist must stay
closed to financial and approval fields.
"""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_caller_permissions_postgres import caller_db as caller_db
from tests.test_ticket4_document_caller_postgres import (
    FIXTURE as CALLER_FIXTURE,
    document_db as document_db,
)

ROOT = Path(__file__).resolve().parents[1] / "migrations"
RESERVATIONS = ROOT / "20261211_ticket12_allowance_reservation_identity.sql"
OWNERSHIP = ROOT / "20261212_ticket12_allowance_ownership.sql"


@pytest.fixture(scope="module")
def identity_db(document_db):
    # The ledger migrations reference these two counter functions; the caller
    # suite does not apply the billing migration, so stand them in.
    document_db(
        """
create or replace function public.usage_consume_document_allowance(
  p_org_id uuid, p_month date, p_user_id uuid, p_storage_bytes bigint
) returns jsonb language sql as $$ select '{"documents_processed": 1}'::jsonb $$;
create or replace function public.usage_release_document_allowance(
  p_org_id uuid, p_month date, p_storage_bytes bigint
) returns jsonb language sql as $$ select '{"documents_processed": 0}'::jsonb $$;
alter table public.organizations add column if not exists document_limit integer;
alter table public.documents add column if not exists ingestion_identity text;
"""
    )
    document_db(RESERVATIONS.read_text())
    document_db(OWNERSHIP.read_text())
    return document_db


def test_intake_persists_a_bounded_ingestion_identity(identity_db):
    identity_db(
        "begin; do $$"
        + CALLER_FIXTURE
        + """
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
 result:=public.ticket4_intake_document(org_a,actor,jsonb_build_object(
  'id',gen_random_uuid(),
  'file_url',org_a::text||'/'||actor::text||'/fixture.pdf',
  'ingestion_identity','upload:abc123',
  'total_amount',999,'erp_bill_id','forged'));
 assert result->>'ingestion_identity'='upload:abc123';
 assert result->>'total_amount'='0' and result->>'erp_bill_id' is null;
end $$; rollback;"""
    )


def test_intake_refuses_a_forged_or_unbounded_ingestion_identity(identity_db):
    identity_db(
        "begin; do $$"
        + CALLER_FIXTURE
        + """
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::text,true);
 begin
  perform public.ticket4_intake_document(org_a,actor,jsonb_build_object(
   'id',gen_random_uuid(),
   'file_url',org_a::text||'/'||actor::text||'/fixture.pdf',
   'ingestion_identity',repeat('x',201)));
  assert false, 'an unbounded identity must be refused';
 exception when sqlstate '22023' then null;
 end;
 begin
  perform public.ticket4_intake_document(org_a,actor,jsonb_build_object(
   'id',gen_random_uuid(),
   'file_url',org_a::text||'/'||actor::text||'/fixture.pdf',
   'ingestion_identity',jsonb_build_object('forged',true)));
  assert false, 'a non-string identity must be refused';
 exception when sqlstate '22023' then null;
 end;
end $$; rollback;"""
    )
