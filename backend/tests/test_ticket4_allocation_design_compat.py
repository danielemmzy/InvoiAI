"""The Ticket 4 capture/action guards must not require a table staging never had.

The repo's Ticket 21/22 package defines ``public.document_match_allocations``,
but the deployed design (and the isolated staging restore) exposes
``document_po_line_allocations``, ``document_receipt_line_allocations`` and
``document_purchase_order_allocations`` instead. Before this regression the
capture migration created a trigger on the repo-only name unconditionally and
the action/selection RPCs selected from it, so the whole pending migration set
aborted on the real target.

Disposable PostgreSQL only; this is not hosted schema parity.
"""
from pathlib import Path
import os
import subprocess
import tempfile

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"
CAPTURE = MIGRATIONS / "20261202_ticket4_zzz_document_capture_audit.sql"
ACTIONS = MIGRATIONS / "20261202_ticket4_zzzz_document_actions.sql"
SELECT_INVOICE = MIGRATIONS / "20261203_ticket4_select_invoice.sql"

# The deployed allocation design, plus the four other finance children the
# capture lock targets. document_match_allocations is deliberately absent.
SCHEMA = """
create role anon;
create role authenticated;
create role service_role;
create type public.org_role as enum ('owner','admin','member','viewer','approver');
create schema if not exists auth;
create or replace function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'authenticated') $$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table public.organizations(id uuid primary key);
create table public.org_members(
  id uuid primary key, org_id uuid not null, user_id uuid, role public.org_role not null,
  is_active boolean, access_role_id uuid);
create table public.organization_roles(
  id uuid primary key default gen_random_uuid(), org_id uuid, permissions jsonb default '[]', is_active boolean default true);
create table public.audit_logs(
  id uuid primary key default gen_random_uuid(), org_id uuid not null, user_id uuid, action text not null,
  resource_type text, resource_id uuid, old_values jsonb, new_values jsonb, ai_triggered boolean default false,
  created_at timestamptz default now());
create table public.documents(id uuid primary key, org_id uuid not null);
create table public.vendors(id uuid primary key, org_id uuid not null, name text);
create table public.purchase_orders(id uuid primary key, org_id uuid not null);
create table public.document_line_items(
  id uuid primary key default gen_random_uuid(), org_id uuid not null, document_id uuid not null,
  position integer, description text, quantity numeric, unit_price numeric, amount numeric,
  tax_rate numeric, tax_amount numeric, discount numeric, metadata jsonb, created_at timestamptz default now());
create table public.chart_of_accounts(
  id uuid primary key, org_id uuid not null, account_code text, account_name text, is_active boolean default true);
create table public.approval_workflows(id uuid primary key, org_id uuid, document_id uuid);
create table public.invoice_codings(id uuid primary key, org_id uuid, document_id uuid);
create table public.payment_instructions(id uuid primary key, org_id uuid, document_id uuid);
create table public.vendor_credit_applications(id uuid primary key, org_id uuid, document_id uuid);
create table public.document_po_line_allocations(
  id uuid primary key default gen_random_uuid(), org_id uuid not null, document_id uuid not null);
create table public.document_receipt_line_allocations(
  id uuid primary key default gen_random_uuid(), org_id uuid not null, document_id uuid not null);
create table public.document_purchase_order_allocations(
  org_id uuid not null, document_id uuid not null, primary key (org_id, document_id));
"""


@pytest.fixture(scope="module")
def capture_db(hostile_libpq_environment):
    """A private cluster containing only the deployed allocation design.

    The shared delegation fixture builds a fixed schema, so this module owns its
    cluster to model a target where document_match_allocations never existed.
    """
    configured = os.getenv("INVOIA_TEST_PG_BIN")
    candidates = (
        [Path(configured)]
        if configured
        else sorted(Path("/usr/lib/postgresql").glob("*/bin"), reverse=True)
    )
    bindir = next(
        (p for p in candidates if all((p / n).is_file() for n in ("initdb", "pg_ctl", "psql"))),
        None,
    )
    if bindir is None:
        if os.getenv("CI"):
            pytest.fail("CI must provide disposable PostgreSQL binaries for this test")
        pytest.skip("Disposable PostgreSQL binaries are not installed")
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        if os.getenv("CI"):
            pytest.fail("CI must run disposable PostgreSQL tests as an unprivileged user")
        pytest.skip("initdb must run as an unprivileged user")

    with tempfile.TemporaryDirectory(prefix="invoiai-alloc-pg-") as temp:
        root = Path(temp)
        data = root / "data"
        sock = root / "socket"
        sock.mkdir()
        share = bindir.parents[3] / "share" / "postgresql" / bindir.parent.name
        env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}

        def run(command, **kwargs):
            result = subprocess.run(command, capture_output=True, text=True, timeout=60, env=env, **kwargs)
            assert result.returncode == 0, result.stderr
            return result

        run([str(bindir / "initdb"), "-D", str(data), "-L", str(share), "-A", "trust",
             "--no-locale", "-U", "postgres"])
        run([str(bindir / "pg_ctl"), "-D", str(data), "-l", str(root / "postgres.log"),
             "-o", f"-F -k {sock} -h ''", "-w", "start"])
        try:
            def sql(query):
                return run([str(bindir / "psql"), "-X", "-A", "-t", "-w", "-v",
                            "ON_ERROR_STOP=1", "-h", str(sock), "-U", "postgres",
                            "-d", "postgres"], input=query).stdout

            identity = sql(
                "select current_setting('data_directory') || '|' || (inet_server_addr() is null)::text;"
            ).strip()
            assert identity == f"{data}|true", "Refusing to write outside the disposable cluster"
            sql(SCHEMA)
            sql(CAPTURE.read_text())
            yield sql
        finally:
            run([str(bindir / "pg_ctl"), "-D", str(data), "-m", "immediate", "-w", "stop"])
        assert not (data / "postmaster.pid").exists()
    assert not root.exists()


def test_capture_migration_applies_without_repo_only_allocation_table(capture_db):
    assert capture_db(
        "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace "
        "where n.nspname='public' and c.relname='document_match_allocations'"
    ).strip() == "0"
    triggers = capture_db(
        "select tgrelid::regclass::text from pg_trigger "
        "where not tgisinternal and tgname='ticket4_capture_document_lock' order by 1"
    ).split()
    assert triggers == [
        "approval_workflows",
        "document_po_line_allocations",
        "document_purchase_order_allocations",
        "document_receipt_line_allocations",
        "invoice_codings",
        "payment_instructions",
        "vendor_credit_applications",
    ], triggers


def test_helper_reads_the_deployed_allocation_tables(capture_db):
    capture_db(
        """
        do $$
        declare org uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
                doc2 uuid:=gen_random_uuid(); free uuid:=gen_random_uuid();
        begin
          insert into public.documents(id,org_id) values(doc,org),(doc2,org),(free,org);
          assert not public.ticket4_document_has_allocations(org,free);
          insert into public.document_po_line_allocations(org_id,document_id) values(org,doc);
          assert public.ticket4_document_has_allocations(org,doc);
          assert not public.ticket4_document_has_allocations(org,free);
          insert into public.document_receipt_line_allocations(org_id,document_id) values(org,doc2);
          assert public.ticket4_document_has_allocations(org,doc2);
          -- A different tenant with the same document id is not an allocation.
          assert not public.ticket4_document_has_allocations(gen_random_uuid(),doc);
        end $$;
        """
    )


def test_helper_also_sees_the_repo_allocation_table_when_present(capture_db):
    capture_db(
        "create table if not exists public.document_match_allocations("
        "id uuid primary key default gen_random_uuid(), org_id uuid not null, document_id uuid not null)"
    )
    capture_db(
        """
        do $$
        declare org uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid();
        begin
          insert into public.documents(id,org_id) values(doc,org);
          assert not public.ticket4_document_has_allocations(org,doc);
          insert into public.document_match_allocations(org_id,document_id) values(org,doc);
          assert public.ticket4_document_has_allocations(org,doc);
        end $$;
        """
    )


def test_allocation_child_without_owning_document_is_denied(capture_db):
    """The serialization lock is fail-closed on the deployed allocation design."""
    for relation in (
        "document_po_line_allocations",
        "document_receipt_line_allocations",
        "document_purchase_order_allocations",
    ):
        capture_db(
            f"""
            do $$ begin
              begin
                insert into public.{relation}(org_id,document_id)
                values(gen_random_uuid(),gen_random_uuid());
                raise exception 'orphan allocation was accepted';
              exception when insufficient_privilege then null;
              end;
            end $$;
            """
        )


def test_helper_is_not_callable_by_api_roles(capture_db):
    acl = capture_db(
        "select coalesce(p.proacl::text,'') from pg_proc p "
        "join pg_namespace n on n.oid=p.pronamespace "
        "where n.nspname='public' and p.proname='ticket4_document_has_allocations'"
    ).strip()
    assert acl == "{postgres=X/postgres}", acl
    for role in ("anon", "authenticated", "service_role"):
        assert capture_db(
            f"select has_function_privilege('{role}','public.ticket4_document_has_allocations(uuid,uuid)','EXECUTE')"
        ).strip() == "f", role


def test_later_migrations_call_the_helper_instead_of_the_missing_table():
    for path in (ACTIONS, SELECT_INVOICE):
        text = path.read_text()
        assert "from public.document_match_allocations" not in text, path.name
        assert "public.ticket4_document_has_allocations(p_org_id,p_document_id)" in text, path.name
    assert "create or replace function public.ticket4_document_has_allocations" in CAPTURE.read_text()


def test_capture_rpc_body_has_no_static_reference_to_the_missing_table(capture_db):
    """The RPC applies without the repo table, so its body must not select from it.

    A plpgsql body resolves relations at execution time, not at CREATE time, so a
    static reference here was a runtime 42P01 defect that no migration check saw.
    """
    body = capture_db(
        "select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
        "where n.nspname='public' and p.proname='ticket4_update_document_capture'"
    )
    assert "from public.document_match_allocations" not in body
    assert "public.ticket4_document_has_allocations(p_org_id,p_document_id)" in body
    capture_text = CAPTURE.read_text()
    assert "from public.document_match_allocations" not in capture_text.replace(
        "public.%I", ""
    ), "only the dynamic helper may name an optional allocation relation"
