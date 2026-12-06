"""AC2 caller-identity guard foundation, tested in disposable PostgreSQL only."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (Path(__file__).resolve().parents[1] / 'migrations' /
             '20261202_ticket4_request_actor_guard.sql')
ACTOR = '00000000-0000-0000-0000-000000000001'
FOREIGN = '00000000-0000-0000-0000-000000000002'


@pytest.fixture(scope='module')
def caller_postgres(postgres):
    postgres("""
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.role() returns text language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.role',true),'') $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid(),auth.role() to authenticated;
    """)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_guard_accepts_only_matching_authenticated_actor(caller_postgres):
    caller_postgres(f"""
      begin;
      set local role authenticated;
      set local request.jwt.claim.role='authenticated';
      set local request.jwt.claim.sub='{ACTOR}';
      do $$ begin
        assert public.ticket4_require_request_actor('{ACTOR}')='{ACTOR}'::uuid;
        begin
          perform public.ticket4_require_request_actor('{FOREIGN}');
          raise exception 'forged actor accepted' using errcode='XX000';
        exception when insufficient_privilege then null; end;
        begin
          perform public.ticket4_require_request_actor(null);
          raise exception 'null actor accepted' using errcode='XX000';
        exception when insufficient_privilege then null; end;
      end $$;
      rollback;
    """)


@pytest.mark.parametrize('claim_role, subject', [('authenticated', ''), ('service_role', ACTOR), ('anon', ACTOR)])
def test_guard_fails_closed_for_absent_or_non_user_identity(caller_postgres, claim_role, subject):
    caller_postgres(f"""
      begin;
      set local role authenticated;
      set local request.jwt.claim.role='{claim_role}';
      set local request.jwt.claim.sub='{subject}';
      do $$ begin
        begin
          perform public.ticket4_require_request_actor('{ACTOR}');
          raise exception 'invalid identity accepted' using errcode='XX000';
        exception when insufficient_privilege then null; end;
      end $$;
      rollback;
    """)


def test_guard_grants_no_table_writes_and_does_not_bypass_rls(caller_postgres):
    caller_postgres("""
      do $$ begin
        assert not (select prosecdef from pg_proc where oid='public.ticket4_require_request_actor(uuid)'::regprocedure);
        assert has_function_privilege('authenticated','public.ticket4_require_request_actor(uuid)','execute');
        assert not has_function_privilege('anon','public.ticket4_require_request_actor(uuid)','execute');
        assert not has_table_privilege('authenticated','public.org_members','insert,update,delete,truncate');
      end $$;
    """)
