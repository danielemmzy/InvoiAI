"""Atomic vendor deactivate/block/unblock audit in disposable PostgreSQL.

The fixture is minimal and not a hosted-parity claim. It proves the RPC's
actor/tenant checks and that audit failure aborts the vendor change.
"""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261202_ticket4_ac7_vendor_lifecycle.sql"
)
SCHEMA = """
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(id uuid primary key,org_id uuid,permissions jsonb,is_active boolean);
create table public.vendors(
 id uuid primary key,org_id uuid,name text,is_active boolean not null default true,
 is_blocked boolean not null default false,blocked_reason text,
 updated_at timestamptz not null default now()
);
"""


@pytest.fixture(scope="module")
def vendor_lifecycle(postgres):
    postgres(SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); vendor uuid:=gen_random_uuid(); result jsonb;
 other_org uuid; other_vendor uuid;
begin
insert into public.organizations values(org);
insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org,actor,'admin',true);
insert into public.vendors(id,org_id,name) values(vendor,org,'Synthetic Vendor');
"""


def test_deactivate_writes_real_before_after_and_actor(vendor_lifecycle):
    vendor_lifecycle(
        "begin; do $$"
        + FIXTURE
        + "result:=public.mutate_vendor_with_audit(org,vendor,actor,'deactivate',null);"
        + """
 assert (result->>'is_active')::boolean is false;
 assert (select not is_active from public.vendors where id=vendor);
 assert (select count(*)=1 from public.audit_logs where org_id=org and user_id=actor
   and action='vendor.deactivated' and resource_type='vendor' and resource_id=vendor
   and (old_values->>'is_active')::boolean is true
   and (new_values->>'is_active')::boolean is false);
end $$; rollback;"""
    )


def test_block_and_unblock_require_reason_and_persist_audit(vendor_lifecycle):
    vendor_lifecycle(
        "begin; do $$"
        + FIXTURE
        + "result:=public.mutate_vendor_with_audit(org,vendor,actor,'block','Fraud review');"
        + """
assert (result->>'is_blocked')::boolean;
assert (select is_blocked and blocked_reason='Fraud review' from public.vendors where id=vendor);
assert (select count(*)=1 from public.audit_logs where org_id=org
  and action='vendor.blocked' and (new_values->>'is_blocked')::boolean);
result:=public.mutate_vendor_with_audit(org,vendor,actor,'unblock',null);
assert not (result->>'is_blocked')::boolean;
assert (select not is_blocked and blocked_reason is null from public.vendors where id=vendor);
assert (select count(*)=1 from public.audit_logs where org_id=org
  and action='vendor.unblocked' and (old_values->>'is_blocked')::boolean);
end $$; rollback;"""
    )


def test_block_without_reason_is_rejected_without_change(vendor_lifecycle):
    vendor_lifecycle(
        "begin; do $$"
        + FIXTURE
        + """
begin
 perform public.mutate_vendor_with_audit(org,vendor,actor,'block','   ');
 raise exception 'Expected reason denial';
exception when invalid_parameter_value then null; end;
assert (select not is_blocked from public.vendors where id=vendor);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_duplicate_lifecycle_action_does_not_duplicate_audit(vendor_lifecycle):
    vendor_lifecycle(
        "begin; do $$"
        + FIXTURE
        + "result:=public.mutate_vendor_with_audit(org,vendor,actor,'deactivate',null);"
        + "assert public.mutate_vendor_with_audit(org,vendor,actor,'deactivate',null)=result;"
        + """
assert (select count(*)=1 from public.audit_logs where org_id=org and action='vendor.deactivated');
end $$; rollback;"""
    )


def test_audit_failure_rolls_back_vendor_block(vendor_lifecycle):
    vendor_lifecycle(
        """begin;
create function pg_temp.reject_vendor_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_vendor_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_vendor_audit();
do $$"""
        + FIXTURE
        + """begin
 result:=public.mutate_vendor_with_audit(org,vendor,actor,'block','Review');
 raise exception 'Expected audit failure';
exception when raise_exception then
 if sqlerrm<>'audit unavailable' then raise; end if;
end;
assert (select not is_blocked and blocked_reason is null from public.vendors where id=vendor);
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_foreign_and_missing_vendors_return_the_same_null(vendor_lifecycle):
    vendor_lifecycle(
        "begin; do $$"
        + FIXTURE
        + "other_org:=gen_random_uuid(); other_vendor:=gen_random_uuid(); "
        + "insert into public.organizations values(other_org);"
        + "insert into public.vendors(id,org_id,name) values(other_vendor,other_org,'Foreign');"
        + """
assert public.mutate_vendor_with_audit(org,other_vendor,actor,'deactivate',null) is null;
assert public.mutate_vendor_with_audit(org,gen_random_uuid(),actor,'deactivate',null) is null;
assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;"""
    )


def test_inactive_actor_cannot_change_vendor(vendor_lifecycle):
    vendor_lifecycle(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor; begin "
        + "perform public.mutate_vendor_with_audit(org,vendor,actor,'deactivate',null);"
        + """
raise exception 'Expected denial';
exception when insufficient_privilege then null; end;
assert (select is_active from public.vendors where id=vendor);
end $$; rollback;"""
    )


def test_rpc_is_service_only_security_definer_with_pinned_search_path(
    vendor_lifecycle,
):
    row = vendor_lifecycle(
        "select p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig,','),'')"
        " || '|' || has_function_privilege('anon',p.oid,'execute')::text"
        " || '|' || has_function_privilege('authenticated',p.oid,'execute')::text"
        " || '|' || has_function_privilege('service_role',p.oid,'execute')::text"
        " from pg_proc p join pg_namespace n on n.oid=p.pronamespace"
        " where n.nspname='public' and p.proname='mutate_vendor_with_audit';"
    ).strip()
    assert row == (
        "true|search_path=pg_catalog, public|false|false|true"
    )


async def test_vendor_service_uses_atomic_repository_when_actor_is_supplied():
    from app.services.vendor.vendor_service import VendorService

    org, vendor_id, actor = uuid4(), uuid4(), uuid4()
    saved = SimpleNamespace(id=vendor_id, is_blocked=True)
    service = VendorService.__new__(VendorService)
    service.repository = SimpleNamespace(
        get=AsyncMock(return_value=SimpleNamespace(org_id=org, is_blocked=False)),
        mutate_with_audit=AsyncMock(return_value=saved),
        block=AsyncMock(side_effect=AssertionError("plain write")),
    )

    assert (
        await service.block_vendor(vendor_id, "Review", actor_id=actor) is saved
    )
    service.repository.mutate_with_audit.assert_awaited_once_with(
        org_id=org,
        vendor_id=vendor_id,
        actor_id=actor,
        action="block",
        reason="Review",
    )
