"""Exercise the delegation RPC migration in disposable PostgreSQL, never Supabase.

This is a minimal persistence fixture, not a clean-install/schema parity claim.
The hosted staging schema is verified separately. Set INVOIA_TEST_PG_BIN when
PostgreSQL binaries are installed outside /usr/lib/postgresql/<version>/bin.
"""

from pathlib import Path
import os
import subprocess
import tempfile

import pytest


MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations"
    / "20261201_atomic_approval_delegation_audit.sql"
)
SCHEMA = """
create role anon;
create role authenticated;
create role service_role;
create type public.org_role as enum ('owner', 'admin', 'member');
create table public.organizations (id uuid primary key);
create table public.org_members (
    id uuid primary key, org_id uuid not null references public.organizations,
    user_id uuid, role public.org_role not null, is_active boolean,
    unique (org_id, id), unique (org_id, user_id)
);
create table public.approval_delegations (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations,
    delegator_membership_id uuid not null, delegatee_membership_id uuid not null,
    scope jsonb not null default '{"invoice":true,"payment":false}',
    starts_at timestamptz not null, ends_at timestamptz not null,
    reason text, created_by uuid not null, created_at timestamptz not null default now(),
    revoked_at timestamptz,
    foreign key (org_id, delegator_membership_id) references public.org_members(org_id, id),
    foreign key (org_id, delegatee_membership_id) references public.org_members(org_id, id),
    check (delegator_membership_id <> delegatee_membership_id),
    check (ends_at > starts_at)
);
create table public.audit_logs (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations, user_id uuid,
    action text not null, resource_type text, resource_id uuid,
    old_values jsonb, new_values jsonb, ai_triggered boolean default false,
    created_at timestamptz not null default now(),
    foreign key (org_id, user_id) references public.org_members(org_id, user_id)
);
"""


@pytest.fixture(scope="module")
def hostile_libpq_environment():
    # A closed loopback port makes an accidental connection override fail safely.
    # Keep these set for every SQL test so this safety regression runs in CI too.
    with pytest.MonkeyPatch.context() as monkeypatch:
        monkeypatch.setenv("PGHOSTADDR", "127.0.0.1")
        monkeypatch.setenv("PGPORT", "1")
        monkeypatch.setenv("PGCONNECT_TIMEOUT", "1")
        monkeypatch.setenv("PGOPTIONS", "-c plpgsql.check_asserts=off")
        yield


@pytest.fixture(scope="module")
def postgres(hostile_libpq_environment):
    configured = os.getenv("INVOIA_TEST_PG_BIN")
    candidates = (
        [Path(configured)]
        if configured
        else sorted(Path("/usr/lib/postgresql").glob("*/bin"), reverse=True)
    )
    bindir = next(
        (
            p
            for p in candidates
            if all((p / name).is_file() for name in ("initdb", "pg_ctl", "psql"))
        ),
        None,
    )
    if bindir is None:
        if os.getenv("CI"):
            pytest.fail(
                "CI must provide disposable PostgreSQL binaries for audit rollback tests"
            )
        pytest.skip("Disposable PostgreSQL binaries are not installed")
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        if os.getenv("CI"):
            pytest.fail(
                "CI must run disposable PostgreSQL tests as an unprivileged user"
            )
        pytest.skip("initdb must run as an unprivileged user")
    # Use a private socket only: no existing database URL, TCP server, or credentials.
    with tempfile.TemporaryDirectory(prefix="invoiai-delegation-pg-") as temp:
        root = Path(temp)
        data = root / "data"
        sock = root / "socket"
        sock.mkdir()
        share = bindir.parents[3] / "share" / "postgresql" / bindir.parent.name
        # libpq PGHOSTADDR/PGSERVICE/PGOPTIONS can override -h or disable SQL
        # assertions. Neither connection routing nor test behavior may be inherited.
        process_env = {
            key: value for key, value in os.environ.items() if not key.startswith("PG")
        }

        def run(command, **kwargs):
            result = subprocess.run(
                command,
                capture_output=True,
                text=True,
                timeout=60,
                env=process_env,
                **kwargs,
            )
            assert result.returncode == 0, result.stderr
            return result

        run(
            [
                str(bindir / "initdb"),
                "-D",
                str(data),
                "-L",
                str(share),
                "-A",
                "trust",
                "--no-locale",
                "--encoding=UTF8",
                "-U",
                "postgres",
            ]
        )
        run(
            [
                str(bindir / "pg_ctl"),
                "-D",
                str(data),
                "-l",
                str(root / "postgres.log"),
                "-o",
                f"-F -k {sock} -h ''",
                "-w",
                "start",
            ]
        )
        try:

            def sql(query):
                return run(
                    [
                        str(bindir / "psql"),
                        "-X",
                        "-A",
                        "-t",
                        "-w",
                        "-v",
                        "ON_ERROR_STOP=1",
                        "-h",
                        str(sock),
                        "-U",
                        "postgres",
                        "-d",
                        "postgres",
                    ],
                    input=query,
                ).stdout

            identity = sql(
                "select current_setting('data_directory') || '|' || (inet_server_addr() is null)::text;"
            ).strip()
            assert identity == f"{data}|true", (
                "Refusing to write outside the disposable Unix-socket cluster"
            )
            sql(
                "do $$ begin begin assert false; raise exception 'SQL assertions are disabled'; exception when assert_failure then null; end; end $$;"
            )
            sql(SCHEMA)
            if MIGRATION.exists():
                sql(MIGRATION.read_text())
            yield sql
        finally:
            run(
                [
                    str(bindir / "pg_ctl"),
                    "-D",
                    str(data),
                    "-m",
                    "immediate",
                    "-w",
                    "stop",
                ]
            )
        assert not (data / "postmaster.pid").exists()
    assert not root.exists()


FIXTURE = """
declare
    org_a uuid := gen_random_uuid(); org_b uuid := gen_random_uuid();
    actor uuid := gen_random_uuid(); other_actor uuid := gen_random_uuid();
    admin_member uuid := gen_random_uuid(); delegator uuid := gen_random_uuid();
    delegatee uuid := gen_random_uuid(); foreign_member uuid := gen_random_uuid();
    result jsonb; revoked jsonb; first_revoked_at text;
begin
    insert into public.organizations values (org_a), (org_b);
    insert into public.org_members (id,org_id,user_id,role,is_active) values
        (admin_member,org_a,actor,'admin',true),
        (delegator,org_a,null,'member',true),
        (delegatee,org_a,null,'member',true),
        (foreign_member,org_b,other_actor,'owner',true);
"""
CREATE = """
    result := public.create_approval_delegation_with_audit(
        org_a, actor, delegator, delegatee, '{"invoice":true,"payment":false}',
        now() - interval '1 minute', now() + interval '1 day', 'Holiday cover');
"""


def test_create_writes_same_tenant_actor_attributed_before_after_audit(postgres):
    postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    assert result->>'org_id' = org_a::text;
    assert result->>'created_by' = actor::text;
    assert exists (select 1 from public.approval_delegations where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs
        where org_id=org_a and user_id=actor and action='approval.delegation_created'
        and resource_type='approval_delegation' and resource_id=(result->>'id')::uuid
        and old_values='{}'::jsonb and new_values=result and not ai_triggered);
end $$; rollback;"""
    )


def test_revoke_records_before_after_once_and_preserves_retry_timestamp(postgres):
    postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    revoked := public.revoke_approval_delegation_with_audit(org_a, (result->>'id')::uuid, actor);
    assert revoked->>'revoked_at' is not null;
    assert (select count(*)=1 from public.audit_logs
        where org_id=org_a and user_id=actor and action='approval.delegation_revoked'
        and resource_id=(result->>'id')::uuid and old_values=result and new_values=revoked);
    first_revoked_at := revoked->>'revoked_at';
    revoked := public.revoke_approval_delegation_with_audit(org_a, (result->>'id')::uuid, actor);
    assert revoked->>'revoked_at' = first_revoked_at;
    assert (select count(*)=1 from public.audit_logs
        where action='approval.delegation_revoked' and resource_id=(result->>'id')::uuid);
end $$; rollback;"""
    )


AUDIT_FAILURE = """
create function public.reject_test_delegation_audit() returns trigger language plpgsql as $$
begin
    raise exception 'Injected audit failure' using errcode = 'P0001';
end $$;
create trigger reject_test_delegation_audit before insert on public.audit_logs
    for each row execute function public.reject_test_delegation_audit();
"""


def test_create_audit_failure_rolls_back_delegation(postgres):
    postgres(
        "begin; "
        + AUDIT_FAILURE
        + "do $$"
        + FIXTURE
        + """
    begin
        """
        + CREATE
        + """
        raise exception 'Expected injected failure';
    exception when sqlstate 'P0001' then
        if sqlerrm <> 'Injected audit failure' then raise; end if;
    end;
    assert not exists (select 1 from public.approval_delegations where org_id=org_a);
    assert not exists (select 1 from public.audit_logs where org_id=org_a);
end $$; rollback;"""
    )


def test_revoke_audit_failure_preserves_active_delegation(postgres):
    # The trigger is created after the initial audited mutation, in this same
    # disposable test transaction; it never touches a hosted database.
    postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    execute 'create function public.reject_test_delegation_audit() returns trigger language plpgsql as $f$ begin raise exception ''Injected audit failure'' using errcode = ''P0001''; end $f$';
    execute 'create trigger reject_test_delegation_audit before insert on public.audit_logs for each row execute function public.reject_test_delegation_audit()';
    begin
        perform public.revoke_approval_delegation_with_audit(org_a, (result->>'id')::uuid, actor);
        raise exception 'Expected injected failure';
    exception when sqlstate 'P0001' then
        if sqlerrm <> 'Injected audit failure' then raise; end if;
    end;
    assert (select revoked_at is null from public.approval_delegations where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where resource_id=(result->>'id')::uuid);
end $$; rollback;"""
    )


def test_cross_tenant_references_and_revoke_return_no_existence_details(postgres):
    postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    revoked := public.revoke_approval_delegation_with_audit(org_b, (result->>'id')::uuid, other_actor);
    assert revoked is null;
    assert public.revoke_approval_delegation_with_audit(org_b, gen_random_uuid(), other_actor) is null;
    assert public.create_approval_delegation_with_audit(org_a, actor, delegator, foreign_member,
        '{"invoice":true}', now(), now()+interval '1 day', null) is null;
    assert public.create_approval_delegation_with_audit(org_a, actor, foreign_member, delegatee,
        '{"invoice":true}', now(), now()+interval '1 day', null) is null;
    assert (select revoked_at is null from public.approval_delegations where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where org_id in (org_a,org_b));
end $$; rollback;"""
    )


@pytest.mark.parametrize("actor_state", ["foreign", "inactive", "member", "missing"])
def test_rpc_rechecks_current_actor_authority(postgres, actor_state):
    change = {
        "foreign": "actor := other_actor;",
        "inactive": "update public.org_members set is_active=false where id=admin_member;",
        "member": "update public.org_members set role='member' where id=admin_member;",
        "missing": "actor := gen_random_uuid();",
    }[actor_state]
    postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + change
        + """
    begin
        perform public.revoke_approval_delegation_with_audit(org_a, (result->>'id')::uuid, actor);
        raise exception 'Expected authority denial';
    exception when insufficient_privilege then null;
    end;
    begin
        perform public.create_approval_delegation_with_audit(org_a, actor, delegator, delegatee,
            '{"invoice":true}', now(), now()+interval '1 day', null);
        raise exception 'Expected authority denial';
    exception when insufficient_privilege then null;
    end;
    assert (select revoked_at is null from public.approval_delegations where id=(result->>'id')::uuid);
    assert (select count(*)=1 from public.audit_logs where org_id=org_a);
    assert (select count(*)=1 from public.approval_delegations where org_id=org_a);
end $$; rollback;"""
    )


def test_rpc_execute_grants_are_service_role_only(postgres):
    postgres("""do $$
    declare fn regprocedure; role_name text;
    begin
        foreach fn in array array[
            'public.create_approval_delegation_with_audit(uuid,uuid,uuid,uuid,jsonb,timestamptz,timestamptz,text)'::regprocedure,
            'public.revoke_approval_delegation_with_audit(uuid,uuid,uuid)'::regprocedure
        ] loop
            assert has_function_privilege('service_role',fn,'execute');
            foreach role_name in array array['anon','authenticated'] loop
                assert not has_function_privilege(role_name,fn,'execute');
            end loop;
            assert not exists (select 1 from pg_proc p, aclexplode(p.proacl) acl
                where p.oid=fn and acl.grantee=0 and acl.privilege_type='EXECUTE');
        end loop;
    end $$;""")
