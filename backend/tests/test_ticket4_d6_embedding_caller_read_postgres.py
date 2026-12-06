"""D6: embedding tables have minimum caller grants and tenant-scoped RLS.

The document-intelligence endpoint reads ``document_embeddings`` and
``vendor_embeddings`` as the authenticated caller. The caller-permission
migration omitted them, so PostgREST returned 42501 (403). The additive
migration grants SELECT only, gated by the same ``documents:view`` permission
and active membership used everywhere else.
"""

import json
from pathlib import Path
from uuid import uuid4

import pytest

from tests.test_ticket4_membership_postgres import (
    AUTHORITY_SCHEMA,
    SCHEMA,
)
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "migrations/20261202_ticket4_z_caller_permissions.sql"
EMBEDDINGS = ROOT / "migrations/20261204_ticket4_embedding_caller_read.sql"


@pytest.fixture(scope="module")
def embedding_db(postgres):
    postgres(SCHEMA + AUTHORITY_SCHEMA)
    postgres(
        """
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
create table public.document_embeddings(
    id uuid primary key default gen_random_uuid(), org_id uuid, document_id uuid,
    model_used text, created_at timestamptz default now());
create table public.vendor_embeddings(
    id uuid primary key default gen_random_uuid(), org_id uuid, vendor_id uuid,
    model_used text, created_at timestamptz default now());
"""
    )
    postgres(BASE.read_text())
    postgres(EMBEDDINGS.read_text())
    return postgres


def claims(actor):
    return json.dumps({"role": "authenticated", "sub": str(actor)})


def test_embedding_tables_expose_only_select_to_authenticated(embedding_db):
    embedding_db(
        """
do $$ begin
  assert has_table_privilege('authenticated','public.document_embeddings','select');
  assert has_table_privilege('authenticated','public.vendor_embeddings','select');
  assert not has_table_privilege('authenticated','public.document_embeddings','insert,update,delete,truncate');
  assert not has_table_privilege('authenticated','public.vendor_embeddings','insert,update,delete,truncate');
  assert not has_table_privilege('anon','public.document_embeddings','select,insert,update,delete,truncate');
  assert not has_table_privilege('anon','public.vendor_embeddings','select,insert,update,delete,truncate');
end $$;"""
    )


def test_member_reads_own_embeddings_and_not_another_tenant(embedding_db):
    org_a, org_b, actor, foreign_actor = [str(uuid4()) for _ in range(4)]
    embedding_db(
        f"""begin;
insert into public.organizations(id) values('{org_a}'),('{org_b}');
insert into public.org_members(id,org_id,user_id,role,is_active) values
 (gen_random_uuid(),'{org_a}','{actor}','member',true),
 (gen_random_uuid(),'{org_b}','{foreign_actor}','member',true);
insert into public.document_embeddings(id,org_id,document_id) values
 (gen_random_uuid(),'{org_a}',gen_random_uuid()),
 (gen_random_uuid(),'{org_b}',gen_random_uuid());
insert into public.vendor_embeddings(id,org_id,vendor_id) values
 (gen_random_uuid(),'{org_a}',gen_random_uuid()),
 (gen_random_uuid(),'{org_b}',gen_random_uuid());
set local role authenticated;
select set_config('request.jwt.claims','{claims(actor)}',true);
do $$ begin
  assert (select count(*)=1 from public.document_embeddings);
  assert not exists(select 1 from public.document_embeddings where org_id='{org_b}');
  assert (select count(*)=1 from public.vendor_embeddings);
  assert not exists(select 1 from public.vendor_embeddings where org_id='{org_b}');
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{claims(foreign_actor)}',true);
do $$ begin
  assert (select count(*)=1 from public.document_embeddings);
  assert not exists(select 1 from public.document_embeddings where org_id='{org_a}');
end $$;
rollback;"""
    )


def test_inactive_member_cannot_read_embeddings(embedding_db):
    org, actor = str(uuid4()), str(uuid4())
    embedding_db(
        f"""begin;
insert into public.organizations(id) values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active) values
 (gen_random_uuid(),'{org}','{actor}','member',false);
insert into public.document_embeddings(id,org_id,document_id) values
 (gen_random_uuid(),'{org}',gen_random_uuid());
set local role authenticated;
select set_config('request.jwt.claims','{claims(actor)}',true);
do $$ begin assert not exists(select 1 from public.document_embeddings); end $$;
rollback;"""
    )
