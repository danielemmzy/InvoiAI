"""Real disposable PostgreSQL guard/rollback proofs, not hosted integration."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4
import json

import pytest

from tests.test_delegation_audit_postgres import (
    FIXTURE,
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_ticket4_group_role_postgres import group_postgres as group_postgres
from tests.test_ticket4_approval_rule_postgres import (
    CREATE,
    rules_postgres as rules_postgres,
)


@pytest.mark.parametrize("action", ["create", "update", "delete"])
def test_audit_failure_rolls_back_rule_and_audit(rules_postgres, action):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + f"""
      create function public.reject_rule_audit() returns trigger language plpgsql as $f$
        begin raise exception 'forced rule audit failure'; end $f$;
      create trigger reject_rule_audit before insert on public.audit_logs for each row execute function public.reject_rule_audit();
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'{action}',(result->>'id')::uuid,
          '{{"name":"Changed","approver_type":"role","approver_role":"approver"}}');
        raise exception 'test: success despite audit failure' using errcode='XX000';
      exception when raise_exception then assert sqlerrm='forced rule audit failure'; end;
      assert (select count(*)=1 from public.ap_approval_rules where org_id=org_a);
      assert (select to_jsonb(r)=result from public.ap_approval_rules r where id=(result->>'id')::uuid);
      assert (select count(*)=1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["create", "update", "delete"])
@pytest.mark.parametrize(
    "state",
    [
        "inactive",
        "removed",
        "member",
        "foreign_actor",
        "missing_actor",
        "inactive_profile",
        "foreign_profile",
    ],
)
def test_current_authority_is_rechecked_before_mutation(rules_postgres, action, state):
    setup = {
        "inactive": "update public.org_members set is_active=false where id=admin_member;",
        "removed": "delete from public.org_members where id=admin_member;",
        "member": "update public.org_members set role='member' where id=admin_member;",
        "foreign_actor": "actor:=other_actor;",
        "missing_actor": "actor:=gen_random_uuid();",
        "inactive_profile": "insert into public.organization_roles(org_id,role_key,name,permissions,is_active) values(org_a,'custom','Custom','[\"ap_rules:manage\"]',false); update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_a) where id=admin_member;",
        "foreign_profile": "insert into public.organization_roles(org_id,role_key,name,permissions) values(org_b,'custom','Custom','[\"*\"]'); update public.org_members set role='member',access_role_id=(select id from public.organization_roles where org_id=org_b) where id=admin_member;",
    }[state]
    # Removed-member setup must remove the synthetic audit before deleting its FK target.
    if state == "removed":
        setup = "delete from public.audit_logs where org_id=org_a;" + setup
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + setup
        + f"""
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'{action}',(result->>'id')::uuid,
          '{{"name":"Changed","approver_type":"role","approver_role":"approver"}}');
        raise exception 'test: unauthorized mutation accepted' using errcode='XX000';
      exception when insufficient_privilege then assert sqlerrm='Not authorized'; end;
      assert (select count(*)=1 from public.ap_approval_rules where org_id=org_a);
      assert (select to_jsonb(r)=result from public.ap_approval_rules r where id=(result->>'id')::uuid);
      assert (select count(*)={0 if state == "removed" else 1} from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("action", ["update", "delete"])
def test_foreign_and_missing_rule_targets_have_identical_result(rules_postgres, action):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + f"""
      revoked:=public.mutate_approval_rule_with_audit(org_b,other_actor,'{action}',(result->>'id')::uuid,'{{"name":"Bad"}}');
      assert revoked is null;
      revoked:=public.mutate_approval_rule_with_audit(org_b,other_actor,'{action}',gen_random_uuid(),'{{"name":"Bad"}}');
      assert revoked is null;
      assert (select to_jsonb(r)=result from public.ap_approval_rules r where id=(result->>'id')::uuid);
      assert not exists(select 1 from public.audit_logs where org_id=org_b);
    end $$; rollback;"""
    )


@pytest.mark.parametrize("field", ["vendor_id", "approver_id", "approver_group_id"])
@pytest.mark.parametrize("embedded", [False, True])
@pytest.mark.parametrize("missing", [False, True])
def test_update_rejects_foreign_or_missing_references_without_changing_row(
    rules_postgres, field, embedded, missing
):
    value = (
        "gen_random_uuid()"
        if missing
        else "other_actor"
        if field == "approver_id"
        else "foreign_member"
    )
    data = f"jsonb_build_object('{field}',{value})"
    if embedded:
        data = f"jsonb_build_object('actions',jsonb_build_array(jsonb_build_object('type','require_approver','{field}',{value})))"
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + f"""
      insert into public.vendors(id,org_id) values(foreign_member,org_b);
      insert into public.ap_approval_groups(id,org_id,name) values(foreign_member,org_b,'Foreign');
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'update',(result->>'id')::uuid,{data});
        raise exception 'test: bad reference accepted' using errcode='XX000';
      exception when invalid_parameter_value then assert sqlerrm='Invalid AP rule reference'; end;
      assert (select to_jsonb(r)=result from public.ap_approval_rules r where id=(result->>'id')::uuid);
      assert (select count(*)=1 from public.audit_logs where org_id=org_a);
    end $$; rollback;"""
    )


def test_identity_fields_are_authoritative_and_null_clears_are_preserved(
    rules_postgres,
):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      result:=public.mutate_approval_rule_with_audit(org_a,actor,'create',null,
        jsonb_build_object('name','Original','approver_role','approver','description','Clear me',
          'org_id',org_b,'created_by',other_actor,'id',foreign_member,'created_at','2000-01-01'));
      assert result->>'org_id'=org_a::text and result->>'created_by'=actor::text;
      assert result->>'id'<>foreign_member::text;
      revoked:=public.mutate_approval_rule_with_audit(org_a,actor,'update',(result->>'id')::uuid,
        jsonb_build_object('description',null,'org_id',org_b,'created_by',other_actor,'id',foreign_member));
      assert revoked->'description'='null'::jsonb;
      assert revoked->>'org_id'=org_a::text and revoked->>'created_by'=actor::text;
      assert revoked->>'id'=result->>'id' and revoked->>'created_at'=result->>'created_at';
      assert (select count(*)=1 from public.audit_logs where old_values=result and new_values=revoked and user_id=actor);
    end $$; rollback;"""
    )


def test_own_references_are_accepted_but_inactive_approver_is_rejected(rules_postgres):
    rules_postgres(
        "begin; do $$"
        + FIXTURE
        + """
      insert into public.vendors(id,org_id) values(delegator,org_a);
      insert into public.ap_approval_groups(id,org_id,name) values(delegator,org_a,'Own');
      update public.org_members set user_id=delegatee where id=delegatee;
      result:=public.mutate_approval_rule_with_audit(org_a,actor,'create',null,
        jsonb_build_object('name','Own','approver_type','user','approver_id',delegatee,
          'vendor_id',delegator,'approver_group_id',delegator,
          'actions',jsonb_build_array(jsonb_build_object('type','route_to_group','approver_group_id',delegator))));
      assert result->>'approver_id'=delegatee::text;
      update public.org_members set is_active=false where id=delegatee;
      begin
        perform public.mutate_approval_rule_with_audit(org_a,actor,'update',(result->>'id')::uuid,'{"name":"Bad"}');
        raise exception 'test: inactive approver accepted' using errcode='XX000';
      exception when invalid_parameter_value then assert sqlerrm='Invalid AP rule reference'; end;
      assert (select to_jsonb(r)=result from public.ap_approval_rules r where id=(result->>'id')::uuid);
    end $$; rollback;"""
    )


def test_rpc_acl_search_path_and_definer_are_restricted(rules_postgres):
    rules_postgres("""begin; do $$ declare f regprocedure:='public.mutate_approval_rule_with_audit(uuid,uuid,text,uuid,jsonb)'::regprocedure; begin
      assert not has_function_privilege('anon',f,'execute');
      assert not has_function_privilege('authenticated',f,'execute');
      assert has_function_privilege('service_role',f,'execute');
      assert (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid=f);
    end $$;
    set local role authenticated;
    do $$ begin
      begin perform public.mutate_approval_rule_with_audit(null,null,'create',null,'{}');
        raise exception 'test: authenticated execute permitted' using errcode='XX000';
      exception when insufficient_privilege then null; end;
    end $$; rollback;""")


def test_concurrent_updates_preserve_actual_audit_chain(rules_postgres):
    org, actor, member = (str(uuid4()) for _ in range(3))
    rules_postgres(
        f"insert into public.organizations values('{org}'); insert into public.org_members(id,org_id,user_id,role,is_active) values('{member}','{org}','{actor}','admin',true);"
    )
    row = json.loads(
        rules_postgres(
            f"select public.mutate_approval_rule_with_audit('{org}','{actor}','create',null,'{{\"name\":\"Original\",\"approver_role\":\"approver\"}}');"
        ).strip()
    )
    rule = row["id"]
    barrier = Barrier(2)

    def update(data):
        barrier.wait(timeout=10)
        return json.loads(
            rules_postgres(
                f"begin; select public.mutate_approval_rule_with_audit('{org}','{actor}','update','{rule}','{json.dumps(data)}'); select pg_sleep(0.1); commit;"
            ).splitlines()[1]
        )

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [
                pool.submit(update, {"name": "Changed"}),
                pool.submit(update, {"description": "Retained"}),
            ]
            results = [future.result(timeout=30) for future in futures]
        final = json.loads(
            rules_postgres(
                f"select to_jsonb(r) from public.ap_approval_rules r where id='{rule}';"
            ).strip()
        )
        assert final["name"] == "Changed" and final["description"] == "Retained"
        # Exactly one update sees the creation snapshot; the other sees its commit.
        audits = json.loads(
            rules_postgres(
                f"select jsonb_agg(to_jsonb(a)) from public.audit_logs a where resource_id='{rule}' and action='approval.rule_updated';"
            ).strip()
        )
        assert len(audits) == 2 and len(results) == 2
        first = next(a for a in audits if a["old_values"] == row)
        second = next(a for a in audits if a is not first)
        assert second["old_values"] == first["new_values"]
        assert second["new_values"] == final
    finally:
        rules_postgres(
            f"delete from public.audit_logs where org_id='{org}'; delete from public.ap_approval_rules where org_id='{org}'; delete from public.org_members where org_id='{org}'; delete from public.organizations where id='{org}';"
        )
