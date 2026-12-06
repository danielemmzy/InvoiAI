"""Disposable proof, NOT a production migration or Supabase JWT verification."""

import pytest
from tests.test_delegation_audit_postgres import (
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
)


@pytest.fixture(scope='module')
def proof(postgres):
    postgres("""
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $f$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
      $f$;
      create table public.proof_documents(id uuid primary key,org_id uuid not null references public.organizations,description text);
      alter table public.proof_documents enable row level security;
      revoke all on public.proof_documents,public.org_members from public,anon,authenticated;
      create function public.proof_caller_document(p_id uuid) returns jsonb
      language sql security definer set search_path=pg_catalog,public,auth as $f$
        select to_jsonb(d) from public.proof_documents d
        where d.id=p_id and exists(select 1 from public.org_members m
          where m.org_id=d.org_id and m.user_id=auth.uid() and m.is_active is true);
      $f$;
      revoke all on function public.proof_caller_document(uuid) from public,anon;
      grant execute on function public.proof_caller_document(uuid) to authenticated;
    """)
    return postgres


def test_caller_rpc_works_without_direct_table_or_service_role_privilege(proof):
    proof("""begin;
      insert into public.organizations(id) values('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
      insert into public.org_members(id,org_id,user_id,role,is_active) values
        ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','member',true);
      insert into public.proof_documents values
        ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Own'),
        ('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','Foreign');
      set local role authenticated;
      set local request.jwt.claim.sub='30000000-0000-0000-0000-000000000001';
      do $$ begin
        assert current_user='authenticated';
        assert (select not rolbypassrls from pg_roles where rolname=current_user);
        assert not has_table_privilege(current_user,'public.proof_documents','select');
        assert public.proof_caller_document('40000000-0000-0000-0000-000000000001')->>'description'='Own';
        assert public.proof_caller_document('40000000-0000-0000-0000-000000000002') is null;
        assert public.proof_caller_document('40000000-0000-0000-0000-000000000003') is null;
        begin perform 1 from public.proof_documents;
          raise exception 'Direct table access unexpectedly permitted' using errcode='XX000';
        exception when insufficient_privilege then null; end;
      end $$;
      reset role;
      update public.org_members set is_active=false where user_id='30000000-0000-0000-0000-000000000001';
      set local role authenticated;
      do $$ begin assert public.proof_caller_document('40000000-0000-0000-0000-000000000001') is null; end $$;
      rollback;
      do $$ begin assert nullif(current_setting('request.jwt.claim.sub',true),'') is null; end $$;
    """)