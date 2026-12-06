"""Durable expiry events, real SQL, including retry and failure rollback."""
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    postgres as postgres,
    hostile_libpq_environment as hostile_libpq_environment,
    FIXTURE, CREATE,
)

MIGRATION = Path(__file__).resolve().parents[1] / "migrations/20261202_ticket4_security_events.sql"


@pytest.fixture(scope="module")
def event_postgres(postgres):
    postgres("alter table public.audit_logs add column metadata jsonb default '{}';")
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_expiry_is_durable_idempotent_and_does_not_touch_other_tenant(event_postgres):
    event_postgres("begin; do $$" + FIXTURE + CREATE + """
 update public.approval_delegations set starts_at=now()-interval '2 days', ends_at=now()-interval '1 day'
 where id=(result->>'id')::uuid;
 assert public.expire_approval_delegations_with_audit(org_b)=0;
 assert public.expire_approval_delegations_with_audit(org_a)=1;
 assert public.expire_approval_delegations_with_audit(org_a)=0;
 assert (select count(*)=1 from public.audit_logs where org_id=org_a
   and action='approval.delegation_expired' and user_id is null
   and metadata->>'actor_type'='system' and metadata->>'source'='delegation_expiry'
   and metadata->>'reason'='effective_interval_elapsed');
end $$; rollback;""")


def test_expiry_audit_failure_rolls_back_expiry_marker(event_postgres):
    event_postgres("""
begin;
create function pg_temp.reject_expiry_audit() returns trigger language plpgsql as $$
begin
 if new.action='approval.delegation_expired' then raise exception 'expiry audit unavailable'; end if;
 return new;
end $$;
create trigger synthetic_expiry_audit_failure before insert on public.audit_logs
for each row execute function pg_temp.reject_expiry_audit();
do $$""" + FIXTURE + CREATE + """
 update public.approval_delegations set starts_at=now()-interval '2 days', ends_at=now()-interval '1 day'
 where id=(result->>'id')::uuid;
 begin
  perform public.expire_approval_delegations_with_audit(org_a);
  raise exception 'Expected audit failure';
 exception when raise_exception then
  if sqlerrm <> 'expiry audit unavailable' then raise; end if;
 end;
 assert (select expiry_recorded_at is null from public.approval_delegations where id=(result->>'id')::uuid);
end $$; rollback;""")

@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_expiry_rpc_cannot_be_invoked_by_ordinary_clients(event_postgres, role):
    event_postgres(f"""do $$ begin
 assert not has_function_privilege('{role}',
  'public.expire_approval_delegations_with_audit(uuid)','execute');
end $$;""")


def test_concurrent_expiry_observers_emit_one_event(event_postgres):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from uuid import uuid4

    org, actor, delegator, delegatee, delegation = [str(uuid4()) for _ in range(5)]
    event_postgres(f"""
insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active) values
 ('{delegator}','{org}','{actor}','owner',true),
 ('{delegatee}','{org}',null,'member',true);
insert into public.approval_delegations(id,org_id,delegator_membership_id,delegatee_membership_id,starts_at,ends_at,created_by)
 values('{delegation}','{org}','{delegator}','{delegatee}',now()-interval '2 days',now()-interval '1 day','{actor}');
""")
    barrier = Barrier(2)

    def observe():
        barrier.wait(timeout=10)
        return event_postgres(f"select public.expire_approval_delegations_with_audit('{org}');").strip()

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(observe) for _ in range(2)]
            assert sorted(future.result(timeout=30) for future in futures) == ["0", "1"]
        event_postgres(f"""do $$ begin
 assert (select count(*)=1 from public.audit_logs where org_id='{org}' and action='approval.delegation_expired');
end $$;""")
    finally:
        event_postgres(f"""
delete from public.audit_logs where org_id='{org}';
delete from public.approval_delegations where org_id='{org}';
delete from public.org_members where org_id='{org}';
delete from public.organizations where id='{org}';
do $$ begin assert not exists(select 1 from public.organizations where id='{org}'); end $$;
""")
