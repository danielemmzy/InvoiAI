"""Approval aggregate failure injection on real disposable PG, not hosted parity."""

from pathlib import Path
import pytest
from tests.test_delegation_audit_postgres import (
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_ac7_approval_transactions.sql"
)
SCHEMA = """
create type public.test_approval_status as enum ('pending','in_review','approved','rejected','cancelled','expired','escalated');
create table public.documents(id uuid primary key,org_id uuid,created_by uuid,ap_processed_by uuid,currency text,total_amount numeric,vendor_name text,status text default 'received',ap_status text default 'received',pipeline_stage text,processed_by uuid);
create table public.ap_approval_rules(id uuid primary key,org_id uuid,min_amount numeric,max_amount numeric,priority integer);
create table public.approval_authorities(id uuid primary key default gen_random_uuid(),org_id uuid,membership_id uuid,approval_type text,currency text,limit_amount numeric,is_active boolean,effective_from timestamptz,effective_until timestamptz);
create table public.sod_rules(org_id uuid,rule_key text,enabled boolean);
create table public.ap_approval_groups(id uuid primary key,org_id uuid);
create table public.ap_approval_group_members(id uuid primary key,group_id uuid,user_id uuid);
create table public.approval_workflows(id uuid primary key,org_id uuid,document_id uuid,analysis_id uuid,status public.test_approval_status,current_step integer,current_stage integer,total_steps integer,execution_mode text,workflow_type text,document_amount numeric,vendor_name text,document_type text,risk_level text,initiated_by uuid,initiated_at timestamptz,due_date timestamptz,escalation_due timestamptz,completed_at timestamptz,auto_approved boolean default false,auto_rejected boolean default false,is_urgent boolean default false,metadata jsonb default '{}',created_at timestamptz default now(),updated_at timestamptz default now());
create table public.approval_steps(id uuid primary key,org_id uuid,workflow_id uuid references public.approval_workflows,step_number integer,stage_number integer,step_name text,approver_id uuid,approver_role text,approver_group_id uuid,claimed_by uuid,claimed_at timestamptz,auto_escalated boolean default false,spending_limit numeric,decision text,decided_at timestamptz,comment text,delegated_to uuid,delegated_at timestamptz,delegation_reason text,due_date timestamptz,reminder_sent_at timestamptz,escalated_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
create table public.approval_history(id uuid primary key default gen_random_uuid(),org_id uuid,workflow_id uuid references public.approval_workflows,step_id uuid references public.approval_steps,actor_id uuid,action text,comment text,old_status public.test_approval_status,new_status public.test_approval_status,metadata jsonb,created_at timestamptz default now());
"""


@pytest.fixture(scope="module")
def approval(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); member uuid:=gen_random_uuid(); doc uuid:=gen_random_uuid(); wf uuid:=gen_random_uuid(); step uuid:=gen_random_uuid(); result jsonb;
begin
insert into public.organizations values(org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(member,org,actor,'admin',true);
insert into public.documents values(doc,org,gen_random_uuid(),null,'GBP',100,'Vendor');
insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount,is_active) values(org,member,'invoice','GBP',1000,true);
insert into public.approval_workflows(id,org_id,document_id,status,current_step,current_stage,total_steps,execution_mode,workflow_type,document_amount,vendor_name,initiated_by) values(wf,org,doc,'in_review',1,1,1,'sequential','bill',100,'Vendor',actor);
insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,approver_id,decision) values(step,org,wf,1,1,actor,'pending');
insert into public.ap_approval_rules(id,org_id,min_amount) values(step,org,0);
"""


def call(action="decision", data='{"decision":"approved"}'):
    return f"result:=public.mutate_approval_workflow_with_audit(org,wf,actor,'{action}',step,'{data}');"


def test_sod_denial_commits_event_without_changing_decision(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
insert into public.sod_rules values(org,'no_self_approval',true);
update public.documents set created_by=actor where id=doc;
"""
        + call()
        + """
assert (result->>'denied')::boolean;
assert (select decision='pending' from public.approval_steps where id=step);
assert (select count(*)=1 from public.audit_logs where user_id=actor and action='approval.sod_denied' and new_values->>'outcome'='denied');
end $$; rollback;"""
    )


@pytest.mark.parametrize("rule", ["no_self_approval", "processor_cannot_approve"])
def test_standalone_denial_rpc_validates_policy_and_actor(approval, rule):
    approval(
        "begin; do $$"
        + FIXTURE
        + f"insert into public.sod_rules values(org,'{rule}',true);"
        + """
update public.documents set created_by=actor,ap_processed_by=actor where id=doc;
"""
        + f"result:=public.record_approval_sod_denial_with_audit(org,step,actor,'{rule}');"
        + """
assert result->>'action'='approval.sod_denied';
assert result->>'user_id'=actor::text;
assert (select decision='pending' from public.approval_steps where id=step);
end $$; rollback;"""
    )


def test_overdue_escalation_has_atomic_history_and_audit(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + "update public.approval_steps set due_date=now()-interval '1 minute' where id=step;"
        + call("auto_escalate", '{"reason":"Overdue"}')
        + """
assert result->>'status'='escalated';
assert (select count(*)=1 from public.audit_logs where user_id=actor);
assert (select count(*)=1 from public.approval_history where actor_id=actor);
end $$; rollback;"""
    )


def test_step_delegation_keeps_step_decidable_and_audits_grant(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,doc,'member',true);
result:=public.mutate_approval_workflow_with_audit(org,wf,actor,'delegate',step,jsonb_build_object('delegated_to',doc,'reason','Cover'));
assert (select decision='pending' and delegated_to=doc from public.approval_steps where id=step);
assert (select count(*)=1 from public.audit_logs where user_id=actor and action='approval.step_delegated');
end $$; rollback;"""
    )


def test_group_claim_commits_step_history_and_audit(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
insert into public.ap_approval_groups values(doc,org);
insert into public.ap_approval_group_members values(gen_random_uuid(),doc,actor);
update public.approval_steps set approver_id=null,approver_group_id=doc where id=step;
"""
        + call("claim", "{}")
        + """
assert (select claimed_by=actor and approver_id=actor from public.approval_steps where id=step);
assert (select count(*)=1 from public.audit_logs where user_id=actor and action='approval.step_claimed');
assert (select count(*)=1 from public.approval_history where actor_id=actor);
end $$; rollback;"""
    )


def test_rule_auto_decision_only_places_a_nonterminal_review_hold(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
update public.documents set status='received',ap_status='awaiting_approval' where id=doc;
result:=public.apply_approval_auto_decision_with_audit(org,doc,actor,'block','Rule matched',step,null);
assert (result->>'action')='document.auto_block';
assert (select ap_status='on_hold' and status='received' from public.documents where id=doc);
assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor and action='document.auto_block' and ai_triggered);
end $$; rollback;"""
    )


@pytest.mark.parametrize("decision", ["approve", "reject"])
def test_rule_auto_decision_refuses_a_human_financial_decision(
    approval, decision
):
    approval(
        "begin; do $$"
        + FIXTURE
        + f"""
update public.documents set status='received',ap_status='awaiting_approval' where id=doc;
begin perform public.apply_approval_auto_decision_with_audit(org,doc,actor,'{decision}','Rule matched',step,null);
raise exception 'Expected refusal'; exception when insufficient_privilege then
  if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if; end;
assert (select ap_status='awaiting_approval' and status='received' from public.documents where id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_rule_auto_decision_audit_failure_leaves_document_untouched(approval):
    approval(
        "begin;create function pg_temp.reject_auto() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$;create trigger reject_auto before insert on public.audit_logs for each row execute function pg_temp.reject_auto();do $$"
        + FIXTURE
        + """
update public.documents set ap_status='awaiting_approval' where id=doc;
begin perform public.apply_approval_auto_decision_with_audit(org,doc,actor,'block','Rule matched',step,null);
raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
assert (select ap_status='awaiting_approval' from public.documents where id=doc);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_ap_sync_document_transition_commits_with_terminal_history_and_audit(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
update public.documents set ap_status='awaiting_approval' where id=doc;
result:=public.mutate_approval_workflow_with_audit(org,wf,actor,'decision',step,'{"decision":"approved","sync_ap":true}');
assert (result->>'status')='approved';
assert (select ap_status='approved' and status='approved' from public.documents where id=doc);
assert (select count(*)=1 from public.audit_logs where org_id=org and action='document.approved');
end $$; rollback;"""
    )


def test_ap_sync_failure_rolls_back_workflow_and_document_together(approval):
    approval(
        "begin;do $$"
        + FIXTURE
        + """
update public.documents set ap_status='awaiting_approval' where id=doc;
"""
        + """end $$;
create function pg_temp.reject_sync() returns trigger language plpgsql as $$ begin raise exception 'sync unavailable'; end $$;
create trigger reject_sync before update on public.documents for each row execute function pg_temp.reject_sync();
do $$ declare org uuid; actor uuid; doc uuid; wf uuid; step uuid;
begin
select o.id,a.user_id,d.id,w.id,s.id into org,actor,doc,wf,step from public.organizations o
join public.org_members a on a.org_id=o.id join public.documents d on d.org_id=o.id
join public.approval_workflows w on w.org_id=o.id join public.approval_steps s on s.workflow_id=w.id limit 1;
begin perform public.mutate_approval_workflow_with_audit(org,wf,actor,'decision',step,'{"decision":"approved","sync_ap":true}');
raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'sync unavailable' then raise; end if; end;
assert (select status='in_review' from public.approval_workflows where id=wf);
assert (select decision='pending' from public.approval_steps where id=step);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_start_aggregate_audit_failure_cannot_leave_orphan_workflow(approval):
    approval(
        "begin; create function pg_temp.reject_start() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$;create trigger reject_start before insert on public.audit_logs for each row execute function pg_temp.reject_start(); do $$"
        + FIXTURE
        + """
 delete from public.approval_steps where workflow_id=wf;
 delete from public.approval_workflows where id=wf;
 begin
 result:=public.start_approval_workflow_with_audit(org,actor,jsonb_build_object('id',wf,'document_id',doc,'document_amount',100,'vendor_name','Vendor','workflow_type','bill','execution_mode','sequential'),jsonb_build_array(jsonb_build_object('id',step,'step_number',1,'stage_number',1,'approver_id',actor)));
 raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
 assert not exists(select 1 from public.approval_workflows where id=wf);
 assert not exists(select 1 from public.approval_steps where workflow_id=wf);
 assert not exists(select 1 from public.approval_history where workflow_id=wf);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "action,data,setup",
    [
        (
            "delegate",
            '{"reason":"Cover"}',
            "insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,doc,'member',true);",
        ),
        (
            "claim",
            "{}",
            "insert into public.ap_approval_groups values(doc,org);insert into public.ap_approval_group_members values(gen_random_uuid(),doc,actor);update public.approval_steps set approver_id=null,approver_group_id=doc where id=step;",
        ),
        ("escalate", '{"reason":"Reviewed"}', ""),
        ("reminder", "{}", ""),
    ],
)
def test_every_approval_action_rolls_back_if_compliance_audit_fails(
    approval, action, data, setup
):
    operation = call(action, data)
    if action == "delegate":
        operation = "result:=public.mutate_approval_workflow_with_audit(org,wf,actor,'delegate',step,jsonb_build_object('reason','Cover','delegated_to',doc));"
    approval(
        "begin;create function pg_temp.reject_action() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$;create trigger reject_action before insert on public.audit_logs for each row execute function pg_temp.reject_action();do $$"
        + FIXTURE
        + setup
        + "begin "
        + operation
        + """
raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
assert (select status='in_review' from public.approval_workflows where id=wf);
assert (select decision='pending' and claimed_by is null and delegated_to is null and reminder_sent_at is null and escalated_at is null from public.approval_steps where id=step);
assert not exists(select 1 from public.approval_history where workflow_id=wf);
end $$; rollback;"""
    )


def test_workflow_auto_actions_refuse_human_financial_decisions(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
begin perform public.mutate_approval_workflow_with_audit(org,wf,actor,'auto_approve',step,'{"reason":"Legacy"}');
raise exception 'Expected refusal'; exception when insufficient_privilege then
  if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if; end;
begin perform public.mutate_approval_workflow_with_audit(org,wf,actor,'auto_reject',step,'{"reason":"Legacy"}');
raise exception 'Expected refusal'; exception when insufficient_privilege then
  if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if; end;
assert (select status='in_review' from public.approval_workflows where id=wf);
assert (select decision='pending' from public.approval_steps where id=step);
assert not exists(select 1 from public.audit_logs where org_id=org);
assert not exists(select 1 from public.approval_history where workflow_id=wf);
end $$; rollback;"""
    )


def test_new_approval_functions_are_service_only_until_parent_guard_migration(approval):
    approval("""do $$ declare fn regprocedure; begin
foreach fn in array array[
 'public.mutate_approval_workflow_with_audit(uuid,uuid,uuid,text,uuid,jsonb)'::regprocedure,
 'public.start_approval_workflow_with_audit(uuid,uuid,jsonb,jsonb)'::regprocedure,
 'public.record_approval_sod_denial_with_audit(uuid,uuid,uuid,text)'::regprocedure
] loop
 assert has_function_privilege('service_role',fn,'execute');
 assert not has_function_privilege('anon',fn,'execute');
 assert not has_function_privilege('authenticated',fn,'execute');
 assert (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid=fn);
end loop; end $$;""")


def test_concurrent_terminal_decisions_commit_exactly_one_history_and_audit(approval):
    from concurrent.futures import ThreadPoolExecutor
    from uuid import uuid4

    org, actor, member, doc, wf, step = [str(uuid4()) for _ in range(6)]
    approval(f"""insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active) values('{member}','{org}','{actor}','admin',true);
insert into public.documents values('{doc}','{org}',null,null,'GBP',100,'Vendor');
insert into public.approval_authorities(org_id,membership_id,approval_type,currency,limit_amount,is_active) values('{org}','{member}','invoice','GBP',1000,true);
insert into public.approval_workflows(id,org_id,document_id,status,current_step,current_stage,total_steps,execution_mode,workflow_type,document_amount,vendor_name,initiated_by) values('{wf}','{org}','{doc}','in_review',1,1,1,'sequential','bill',100,'Vendor','{actor}');
insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,approver_id,decision) values('{step}','{org}','{wf}',1,1,'{actor}','pending');""")

    def decide(_):
        # Terminal loser is a denial, not another mutation or audit event.
        approval(f"""do $$ begin begin
perform public.mutate_approval_workflow_with_audit('{org}','{wf}','{actor}','decision','{step}','{{"decision":"approved"}}');
exception when invalid_parameter_value then null; end; end $$;""")

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(decide, range(2)))
    approval(f"""do $$ begin
assert (select count(*)=1 from public.audit_logs where org_id='{org}' and action='document.approved');
assert (select count(*)=1 from public.approval_history where workflow_id='{wf}');
end $$;""")


def test_terminal_decision_commits_step_workflow_history_and_actor_audit(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + call()
        + """
assert result->>'status'='approved';
assert (select decision='approved' from public.approval_steps where id=step);
assert (select count(*)=1 from public.approval_history where workflow_id=wf and actor_id=actor and new_status='approved');
assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor and resource_id=wf and new_values->'workflow'->>'status'='approved');
end $$; rollback;"""
    )


@pytest.mark.parametrize("boundary", ["audit_logs", "approval_history"])
def test_terminal_failure_rolls_back_whole_approval_aggregate(approval, boundary):
    approval(
        "begin; create function pg_temp.reject_approval() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$;"
        + f"create trigger reject_approval before insert on public.{boundary} for each row execute function pg_temp.reject_approval();do $$"
        + FIXTURE
        + "begin "
        + call()
        + """
raise exception 'Expected failure'; exception when raise_exception then if sqlerrm<>'audit unavailable' then raise; end if; end;
assert (select status='in_review' from public.approval_workflows where id=wf);
assert (select decision='pending' from public.approval_steps where id=step);
assert not exists(select 1 from public.audit_logs where org_id=org);
assert not exists(select 1 from public.approval_history where org_id=org);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "action,data,status",
    [
        ("decision", '{"decision":"rejected"}', "rejected"),
        ("escalate", '{"reason":"Need senior review"}', "escalated"),
    ],
)
def test_other_terminal_mutations_are_audited(approval, action, data, status):
    approval(
        "begin; do $$"
        + FIXTURE
        + call(action, data)
        + f"assert result->>'status'='{status}';"
        + """
assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor);
assert (select count(*)=1 from public.approval_history where workflow_id=wf and step_id=step);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "mode,expected", [("parallel", "in_review"), ("any_one", "approved")]
)
def test_stage_resolution_is_in_same_transaction(approval, mode, expected):
    approval(
        "begin; do $$"
        + FIXTURE
        + f"update public.approval_workflows set execution_mode='{mode}',total_steps=2 where id=wf;"
        + """
insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,approver_id,decision) values(gen_random_uuid(),org,wf,2,1,actor,'pending');
"""
        + call()
        + f"assert result->>'status'='{expected}';"
        + "end $$; rollback;"
    )


def test_next_stage_activation_commits_with_decision(approval):
    approval(
        "begin; do $$"
        + FIXTURE
        + """
update public.approval_workflows set total_steps=2 where id=wf;
insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,approver_id,decision) values(gen_random_uuid(),org,wf,2,2,actor,'skipped');
"""
        + call()
        + """
assert (result->>'current_stage')::int=2;
assert (select decision='pending' from public.approval_steps where workflow_id=wf and stage_number=2);
end $$; rollback;"""
    )


@pytest.mark.parametrize(
    "change",
    [
        "update public.org_members set is_active=false where user_id=actor;",
        "update public.approval_authorities set is_active=false;",
        "update public.documents set total_amount=101 where id=doc;",
        "update public.approval_workflows set status='cancelled' where id=wf;",
    ],
)
def test_revoked_authority_stale_document_and_terminal_state_fail_closed(
    approval, change
):
    approval(
        "begin; do $$"
        + FIXTURE
        + change
        + "begin "
        + call()
        + """
raise exception 'Expected denial'; exception when insufficient_privilege or invalid_parameter_value then null; end;
assert (select decision='pending' from public.approval_steps where id=step);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )
