"""Database grants must not expose backend-only membership/profile mutations."""

from pathlib import Path

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261201_ticket4_api_table_privileges.sql"
)
TABLE_WIDE_GUARD = MIGRATION.with_name("20261203_ticket4_public_truncate_guard.sql")


def test_backend_only_access_tables_deny_all_direct_untrusted_role_privileges(postgres):
    postgres("""
      create table public.organization_roles(id uuid primary key);
      grant all privileges on public.org_members,public.organization_roles to anon,authenticated;
    """)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    postgres("""begin; do $$
      declare role_name text; table_name text; privilege_name text;
      begin
        foreach role_name in array array['anon','authenticated'] loop
          foreach table_name in array array['org_members','organization_roles'] loop
            foreach privilege_name in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
              assert not has_table_privilege(role_name,'public.'||table_name,privilege_name),
                role_name||' retains '||privilege_name||' on '||table_name;
            end loop;
          end loop;
        end loop;
      end $$;
      set local role anon;
      do $$ begin
        begin truncate public.organization_roles;
          raise exception 'Direct truncate unexpectedly permitted' using errcode='XX000';
        exception when insufficient_privilege then null; end;
      end $$;
      rollback;
    """)


def test_table_wide_guard_removes_truncate_without_changing_row_policies_or_service_access(postgres):
    postgres("""
      create table public.ap_fixture(id integer primary key);
      alter table public.ap_fixture enable row level security;
      create policy fixture_select on public.ap_fixture for select to authenticated using (false);
      grant truncate on public.ap_fixture to public, anon, authenticated, service_role;
      grant select, update on public.ap_fixture to authenticated;
      create table public.ap_fixture_partitions(id integer primary key) partition by range(id);
      create table public.ap_fixture_child partition of public.ap_fixture_partitions for values from (0) to (10);
      grant truncate on public.ap_fixture_partitions, public.ap_fixture_child to public;
    """)
    if TABLE_WIDE_GUARD.exists():
        for _ in range(2):
            postgres(TABLE_WIDE_GUARD.read_text())
    postgres("""
      do $$ begin
        assert not has_table_privilege('anon','public.ap_fixture','truncate');
        assert not has_table_privilege('authenticated','public.ap_fixture','truncate');
        assert not has_table_privilege('authenticated','public.ap_fixture_partitions','truncate');
        assert not has_table_privilege('anon','public.ap_fixture_child','truncate');
        assert has_table_privilege('authenticated','public.ap_fixture','select');
        assert has_table_privilege('authenticated','public.ap_fixture','update');
        assert has_table_privilege('service_role','public.ap_fixture','truncate');
        assert (select relrowsecurity from pg_class where oid='public.ap_fixture'::regclass);
        assert (select qual='false' from pg_policies where policyname='fixture_select');
      end $$;
    """)
