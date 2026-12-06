"""Guard, rollback and contention verification for the actual group audit RPC."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    FIXTURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_group_role_postgres import (
    CREATE,
    group_postgres as group_postgres,
)


@pytest.mark.parametrize("action", ["create", "add_member", "remove_member", "delete"])
def test_audit_failure_rolls_back_groups_and_cascaded_members(group_postgres, action):
    seed = "" if action == "create" else CREATE
    if action in ("remove_member", "delete"):
        seed += """
        update public.org_members set user_id=delegatee where id=delegatee;
        perform public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{}',delegatee);
        """
    invocation = (
        CREATE
        if action == "create"
        else f"""
      perform public.mutate_approval_group_with_audit(org_a,actor,'{action}',(result->>'id')::uuid,'{{}}',delegatee);
    """
    )
    if action == "add_member":
        seed += "update public.org_members set user_id=delegatee where id=delegatee;"
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + seed
        + """
      select jsonb_build_object(
        'groups',(select coalesce(jsonb_agg(to_jsonb(g) order by g.id),'[]') from public.ap_approval_groups g),
        'members',(select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]') from public.ap_approval_group_members m),
        'audits',(select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]') from public.audit_logs a)
      ) into revoked;
      execute 'create function public.reject_group_audit() returns trigger language plpgsql as $f$ begin raise exception ''Injected group audit failure''; end $f$';
      execute 'create trigger reject_group_audit before insert on public.audit_logs for each row execute function public.reject_group_audit()';
      begin
    """
        + invocation
        + """
        raise exception 'test: audit failure was swallowed' using errcode='XX000';
      exception when raise_exception then
        assert sqlerrm='Injected group audit failure',sqlerrm;
      end;
      assert revoked=jsonb_build_object(
        'groups',(select coalesce(jsonb_agg(to_jsonb(g) order by g.id),'[]') from public.ap_approval_groups g),
        'members',(select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]') from public.ap_approval_group_members m),
        'audits',(select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]') from public.audit_logs a)
      );
    end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["create", "add_member", "remove_member", "delete"])
@pytest.mark.parametrize(
    "scenario",
    [
        "inactive",
        "foreign",
        "unprivileged",
        "inactive_profile",
        "foreign_profile",
        "revoked_profile",
    ],
)
def test_every_mutation_checks_current_active_same_tenant_permission(
    group_postgres, action, scenario
):
    setup = {
        "inactive": "update public.org_members set is_active=false where id=admin_member;",
        "foreign": "actor:=other_actor;",
        "unprivileged": "update public.org_members set role='member' where id=admin_member;",
        "inactive_profile": """
          insert into public.organization_roles(org_id,role_key,name,permissions,is_active)
          values(org_a,'custom','Custom','["ap_rules:manage","*"]',false);
          update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;
        """,
        "foreign_profile": """
          insert into public.organization_roles(org_id,role_key,name,permissions)
          values(org_b,'custom','Custom','["ap_rules:manage","*"]');
          update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_b) where id=admin_member;
        """,
        "revoked_profile": """
          insert into public.organization_roles(org_id,role_key,name,permissions)
          values(org_a,'custom','Custom','[]');
          update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;
        """,
    }[scenario]
    call = (
        CREATE.replace("Review", "Another")
        if action == "create"
        else f"""
      perform public.mutate_approval_group_with_audit(org_a,actor,'{action}',(result->>'id')::uuid,'{{}}',delegatee);
    """
    )
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
      update public.org_members set user_id=delegatee where id=delegatee;
      perform public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{}',delegatee);
    """
        + setup
        + """
      begin
    """
        + call
        + """
        raise exception 'test: unauthorized mutation succeeded' using errcode='XX000';
      exception when insufficient_privilege then null; end;
      assert (select count(*)=1 from public.ap_approval_groups where org_id=org_a);
      assert (select count(*)=1 from public.ap_approval_group_members where org_id=org_a);
      assert (select count(*)=2 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["add_member", "remove_member", "delete"])
@pytest.mark.parametrize("target", ["foreign", "missing"])
def test_foreign_and_missing_groups_are_indistinguishable_and_unmodified(
    group_postgres, action, target
):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + f"""
      insert into public.ap_approval_groups(id,org_id,name) values(foreign_member,org_b,'Foreign');
      assert public.mutate_approval_group_with_audit(org_a,actor,'{action}',
        {"foreign_member" if target == "foreign" else "gen_random_uuid()"},'{{}}',other_actor) is null;
      assert exists(select 1 from public.ap_approval_groups where id=foreign_member and name='Foreign');
      assert (select count(*)=1 from public.audit_logs);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("target", ["foreign", "inactive", "missing", "null"])
def test_add_requires_an_active_same_organization_user(group_postgres, target):
    setup = (
        "update public.org_members set user_id=delegatee,is_active=false where id=delegatee;"
        if target == "inactive"
        else ""
    )
    user = {
        "foreign": "other_actor",
        "inactive": "delegatee",
        "missing": "gen_random_uuid()",
        "null": "null",
    }[target]
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + setup
        + f"""
      assert public.mutate_approval_group_with_audit(org_a,actor,'add_member',(result->>'id')::uuid,'{{}}',{user}) is null;
      assert not exists(select 1 from public.ap_approval_group_members);
      assert (select count(*)=1 from public.audit_logs);
    end $$; rollback;"""
    )


def test_rpc_grants_search_path_and_payload_identity_are_pinned(group_postgres):
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      assert has_function_privilege('service_role','public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)','execute');
      assert not has_function_privilege('anon','public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)','execute');
      assert not has_function_privilege('authenticated','public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)','execute');
      assert not exists(select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where p.oid='public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)'::regprocedure
          and a.grantee=0 and a.privilege_type='EXECUTE');
      assert (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc
        where oid='public.mutate_approval_group_with_audit(uuid,uuid,text,uuid,jsonb,uuid)'::regprocedure);
      result:=public.mutate_approval_group_with_audit(org_a,actor,'create',null,
        jsonb_build_object('name','  Review  ','org_id',org_b,'id',foreign_member,'created_by',other_actor),null);
      assert result->>'org_id'=org_a::text and result->>'created_by'=actor::text;
      assert result->>'id'<>foreign_member::text and result->>'name'='Review';
      begin
        set local role authenticated;
        perform public.mutate_approval_group_with_audit(org_a,actor,'create',null,'{"name":"Forbidden"}',null);
        raise exception 'test: direct authenticated execution succeeded' using errcode='XX000';
      exception when insufficient_privilege then null; end;
      reset role;
    end $$; rollback;"""
    )


@pytest.mark.parametrize("name", [None, "", "   "])
def test_invalid_names_cannot_create_group_or_audit(group_postgres, name):
    import json

    data = json.dumps({"name": name})
    group_postgres(
        "begin; do $$"
        + FIXTURE
        + f"""
      begin
        perform public.mutate_approval_group_with_audit(org_a,actor,'create',null,'{data}',null);
        raise exception 'test: invalid name accepted' using errcode='XX000';
      exception when invalid_parameter_value then null; end;
      assert not exists(select 1 from public.ap_approval_groups);
      assert not exists(select 1 from public.audit_logs);
    end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "operation", ["duplicate_add", "duplicate_delete", "delete_vs_add"]
)
def test_concurrent_group_mutations_preserve_rows_and_actual_audit_history(
    group_postgres, operation
):
    org, actor, actor_member, user, user_member, group = (
        str(uuid4()) for _ in range(6)
    )
    group_postgres(f"""
      insert into public.organizations(id) values('{org}');
      insert into public.org_members(id,org_id,user_id,role,is_active) values
        ('{actor_member}','{org}','{actor}','admin',true),('{user_member}','{org}','{user}','member',true);
      select public.mutate_approval_group_with_audit('{org}','{actor}','create',null,'{{"name":"Concurrent"}}',null);
    """)
    group = group_postgres(
        f"select id from public.ap_approval_groups where org_id='{org}';"
    ).strip()
    barrier = Barrier(2)

    def mutate(action):
        barrier.wait(timeout=10)
        group_postgres(f"""begin;
          select public.mutate_approval_group_with_audit('{org}','{actor}','{action}','{group}','{{}}','{user}');
          select pg_sleep(0.1); commit;
        """)

    actions = (
        ["add_member", "add_member"]
        if operation == "duplicate_add"
        else ["delete", "delete"]
        if operation == "duplicate_delete"
        else ["delete", "add_member"]
    )
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(mutate, action) for action in actions]
            for future in futures:
                future.result(timeout=30)
        if operation == "duplicate_add":
            group_postgres(f"""do $$ begin
              assert (select count(*)=1 from public.ap_approval_group_members where org_id='{org}');
              assert (select count(*)=1 from public.audit_logs where org_id='{org}' and action='approval.group_member_added');
            end $$;""")
        else:
            group_postgres(f"""do $$ begin
              assert not exists(select 1 from public.ap_approval_groups where org_id='{org}');
              assert not exists(select 1 from public.ap_approval_group_members where org_id='{org}');
              assert (select count(*)=1 from public.audit_logs where org_id='{org}' and action='approval.group_deleted');
              assert (select jsonb_array_length(old_values->'members') from public.audit_logs where org_id='{org}' and action='approval.group_deleted')
                = (select count(*) from public.audit_logs where org_id='{org}' and action='approval.group_member_added');
            end $$;""")
    finally:
        group_postgres(f"""
          delete from public.ap_approval_group_members where org_id='{org}';
          delete from public.ap_approval_groups where org_id='{org}';
          delete from public.audit_logs where org_id='{org}';
          delete from public.org_members where org_id='{org}';
          delete from public.organizations where id='{org}';
        """)
