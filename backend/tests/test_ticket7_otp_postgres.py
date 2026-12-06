"""Run Ticket 7's real persistence changes in the private disposable cluster."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
HARDENING = MIGRATIONS / "20261203_email_otp_hardening.sql"
SIGNATURE = "public.reserve_auth_email_otp(uuid,text,text,integer,integer,integer,integer,integer)"
A = "00000000-0000-0000-0000-0000000000a7"
B = "00000000-0000-0000-0000-0000000000b7"


@pytest.fixture(scope="module")
def auth_db(postgres):
    postgres(f"""
      create schema auth;
      create table auth.users (id uuid primary key, email text not null unique, raw_app_meta_data jsonb);
      insert into auth.users values ('{A}', 'a@example.com', '{{"invoiai_otp_required":true}}'),
        ('{B}', 'b@example.com', '{{}}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create role supabase_auth_admin;
      grant usage on schema auth to authenticated;
    """)
    postgres((MIGRATIONS / "20261013_auth_email_otp_verification.sql").read_text())
    if HARDENING.exists():
        # Snapshot synthetic rows under each status allowed by the old constraint.
        # Keep the temporary comparison table in the same SQL session across COMMIT.
        postgres(f"""
          insert into public.auth_email_verifications(user_id,email,code_hash,status,expires_at)
            select '{B}', 'b@example.com', repeat('a',64), status, clock_timestamp()
            from unnest(array['pending','verified','expired','locked']) as legacy(status);
          create temp table legacy_otp_rows as select * from public.auth_email_verifications;
          {HARDENING.read_text()}
          do $$ begin
            assert (select count(*)=4 from public.auth_email_verifications);
            assert not exists (
                select * from legacy_otp_rows except select * from public.auth_email_verifications
            );
          end $$;
          begin;
          update public.auth_email_verifications set status='confirming' where status='pending';
          do $$ begin
            assert (select count(*)=1 from public.auth_email_verifications where status='confirming');
          end $$;
          rollback;
          begin;
          alter table public.auth_email_verifications drop constraint auth_email_verifications_status_check;
          alter table public.auth_email_verifications add constraint auth_email_verifications_status_check
            check (status in ('pending','verified','expired','locked'));
          do $$ begin
            assert not exists (
                select * from legacy_otp_rows except select * from public.auth_email_verifications
            );
          end $$;
          rollback;
          delete from public.auth_email_verifications where user_id='{B}';
        """)
        postgres(HARDENING.read_text())
    return postgres


def _reserve(email="a@example.com", user="null", letter="a", cooldown=60, hourly_limit=5):
    return (f"public.reserve_auth_email_otp({user}, '{email}', repeat('{letter}',64), "
            f"600, 5, {cooldown}, {hourly_limit}, 180)")


def test_catalog_grants_status_view_and_no_hash_exposure(auth_db):
    assert auth_db(f"select to_regprocedure('{SIGNATURE}') is not null;").strip() == "t"
    auth_db(f"""
      do $$ begin
        assert not has_function_privilege('anon', '{SIGNATURE}', 'execute');
        assert not has_function_privilege('authenticated', '{SIGNATURE}', 'execute');
        assert has_function_privilege('service_role', '{SIGNATURE}', 'execute');
        assert not has_table_privilege('authenticated', 'public.auth_email_verifications', 'select');
        assert not has_table_privilege('anon', 'public.api_auth_email_verifications', 'select');
        assert has_column_privilege('authenticated', 'public.api_auth_email_verifications', 'status', 'select');
        assert (select count(*)=3 from information_schema.columns
                where table_schema='public' and table_name='api_auth_email_verifications');
      end $$;
      begin;
      insert into public.auth_email_verifications(user_id,email,code_hash,expires_at) values
        ('{A}','a@example.com',repeat('a',64),clock_timestamp()),
        ('{B}','b@example.com',repeat('b',64),clock_timestamp());
      set local role authenticated;
      set local request.jwt.claim.sub = '{A}';
      do $$ begin assert (select array_agg(user_id) = array['{A}'::uuid]
        from public.api_auth_email_verifications); end $$;
      rollback;
    """)


def test_signup_hook_only_accepts_google_or_backend_owned_otp_metadata(auth_db):
    sql = "public.hook_invoiai_gate_signup(jsonb)"
    assert auth_db(f"select to_regprocedure('{sql}') is not null;").strip() == "t"
    auth_db(f"""
      do $$ begin
        assert has_function_privilege('supabase_auth_admin', '{sql}', 'execute');
        assert not has_function_privilege('service_role', '{sql}', 'execute');
        assert not has_function_privilege('authenticated', '{sql}', 'execute');
        assert not has_function_privilege('anon', '{sql}', 'execute');
      end $$;
      set role supabase_auth_admin;
      do $$ begin
        assert public.hook_invoiai_gate_signup('{{"user":{{"app_metadata":{{"provider":"google"}}}}}}') = '{{}}';
        assert public.hook_invoiai_gate_signup('{{"user":{{"app_metadata":{{"provider":"email","invoiai_otp_required":true}}}}}}') = '{{}}';
        assert public.hook_invoiai_gate_signup('{{"user":{{"app_metadata":{{"provider":"email"}},"user_metadata":{{"invoiai_otp_required":true}}}}}}') ? 'error';
        assert public.hook_invoiai_gate_signup('{{"user":{{"app_metadata":{{"provider":"email","invoiai_otp_required":"true"}}}}}}') ? 'error';
        assert public.hook_invoiai_gate_signup('{{}}') ? 'error';
      end $$;
    """)


def test_issue_requires_current_identity_and_serializes_initial_send_and_resend(auth_db):
    assert auth_db(f"set role service_role; select count(*) from {_reserve('b@example.com')};").strip().endswith("0")
    assert auth_db(f"set role service_role; select count(*) from {_reserve(user=repr(B))};").strip().endswith("0")

    barrier = Barrier(2)

    def reserve_under_contention(letter):
        barrier.wait(timeout=5)
        return auth_db(f"set role service_role; select count(*) from {_reserve(letter=letter)};").splitlines()[-1]

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(reserve_under_contention, ("a", "b"))) == ["0", "1"]
    assert auth_db("select count(*) from public.auth_email_verifications where status='pending';").strip() == "1"

    auth_db("""update public.auth_email_verifications
      set status='confirming', last_sent_at=clock_timestamp()-interval '61 seconds', updated_at=clock_timestamp();""")
    assert auth_db(f"select count(*) from {_reserve(letter='c')};").strip() == "0"
    auth_db("update public.auth_email_verifications set updated_at=clock_timestamp()-interval '181 seconds';")
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(reserve_under_contention, ("c", "d"))) == ["0", "1"]
    assert auth_db("select string_agg(status, ',' order by created_at) from public.auth_email_verifications;").strip() == "expired,pending"
    auth_db("update public.auth_email_verifications set last_sent_at=clock_timestamp()-interval '61 seconds';")
    assert auth_db(f"select count(*) from {_reserve(letter='e', hourly_limit=2)};").strip() == "0"
    auth_db("update public.auth_email_verifications set status='verified' where status='pending';")
    assert auth_db(f"select count(*) from {_reserve(letter='e')};").strip() == "0"
    auth_db("delete from public.auth_email_verifications;")
