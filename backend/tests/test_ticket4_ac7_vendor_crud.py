"""Atomic vendor create/update/preferred audit in disposable PostgreSQL.

Minimal fixture, not a hosted-parity claim. Proves duplicate serialization,
tenancy/banking-field immutability, audit rollback, preferred idempotency and
the app's preference for the audited RPC with a test-double fallback.
"""

from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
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
    / "migrations/20261202_ticket4_zz_vendor_crud_audit.sql"
)
SCHEMA = """
alter type public.org_role add value if not exists 'ap_manager';
alter type public.org_role add value if not exists 'finance_manager';
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(
    id uuid primary key default gen_random_uuid(), org_id uuid,
    permissions jsonb default '[]'::jsonb, is_active boolean default true
);
create table public.vendors(
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    name text not null,
    normalized_name text,
    aliases text[] not null default '{}',
    email text,
    phone text,
    website text,
    address_line1 text,
    address_line2 text,
    city text,
    state text,
    postal_code text,
    country text,
    tax_id text,
    registration_number text,
    industry text,
    category text,
    is_verified boolean not null default false,
    is_preferred boolean not null default false,
    is_blocked boolean not null default false,
    blocked_reason text,
    blocked_at timestamptz,
    blocked_by uuid,
    verified_at timestamptz,
    verified_by uuid,
    is_active boolean not null default true,
    notes text,
    tags text[] not null default '{}',
    po_required boolean not null default false,
    receipt_required boolean not null default false,
    approval_threshold numeric(18,2),
    default_gl_account_id uuid,
    default_department_id uuid,
    default_cost_center_id uuid,
    requires_w9 boolean not null default false,
    w9_on_file boolean not null default false,
    w9_document_url text,
    payment_hold boolean not null default false,
    payment_hold_reason text,
    bank_account_hash text,
    bank_name text,
    bank_country text,
    bank_account_changed_at timestamptz,
    bank_change_count integer not null default 0,
    bank_change_pending boolean not null default false,
    bank_change_requested_at timestamptz,
    bank_change_verified_at timestamptz,
    provider text,
    external_id text,
    synced_at timestamptz,
    last_modified_external timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create schema if not exists auth;
create or replace function auth.role() returns text language sql stable as $$
    select coalesce(
        nullif(current_setting('request.jwt.claim.role', true), ''),
        'authenticated')
$$;
create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
"""


@pytest.fixture(scope="module")
def vendor_crud(postgres):
    postgres(SCHEMA)
    # Exercise the real shared permission/MFA functions, without the unrelated
    # table lockdown and RPC-rewriting remainder of that migration.
    guards = (MIGRATION.parent / "20261202_ticket4_z_caller_permissions.sql").read_text()
    postgres(guards[guards.index("create or replace function public.ticket4_has_permission"):
                    guards.index("-- Guard the existing function body")])
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


FIXTURE = """
declare
    org uuid := gen_random_uuid(); actor uuid := gen_random_uuid();
    vendor uuid := gen_random_uuid(); other_org uuid := gen_random_uuid();
    other_vendor uuid := gen_random_uuid(); result jsonb;
begin
    insert into public.organizations values (org), (other_org);
    insert into public.org_members(id,org_id,user_id,role,is_active)
        values (gen_random_uuid(),org,actor,'admin',true);
    insert into public.vendors(
        id,org_id,name,normalized_name,email,tax_id,bank_account_hash,
        bank_name,is_preferred)
        values
        (vendor,org,'Synthetic Vendor','synthetic vendor','ap@example.test',
         'TAX-1','hash-1','Bank One',false),
        (other_vendor,other_org,'Foreign Vendor','foreign vendor',
         'foreign@example.test','TAX-2','hash-2','Bank Two',false);
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object(
        'role','authenticated','sub',actor,'aal','aal2',
        'amr',jsonb_build_array(jsonb_build_object('method','totp',
            'timestamp',extract(epoch from clock_timestamp())::bigint)))::text,true);
"""

CREATE = (
    "result:=public.create_vendor_with_audit(org,actor,"
    "jsonb_build_object('name','New Vendor','email','new@example.test',"
    "'tax_id','TAX-NEW','city','Toronto','country','CA'));"
)


def test_create_writes_vendor_and_audit(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + CREATE
        + """
    assert result->>'name'='New Vendor';
    assert result->>'normalized_name'='new vendor';
    assert result->>'email'='new@example.test';
    assert result->>'city'='Toronto';
    assert (select count(*)=1 from public.vendors where org_id=org
        and name='New Vendor' and normalized_name='new vendor');
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and user_id=actor and action='vendor.created'
        and resource_type='vendor'
        and resource_id=(result->>'id')::uuid and old_values='{}'::jsonb
        and new_values=result);
end $$; rollback;"""
    )


def test_create_rejects_duplicate_name_email_and_tax_id(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    begin
        perform public.create_vendor_with_audit(org,actor,
            jsonb_build_object('name','Synthetic Vendor'));
        raise exception 'Expected duplicate name denial';
    exception when unique_violation then null; end;
    begin
        perform public.create_vendor_with_audit(org,actor,
            jsonb_build_object('name','Other Name','email','ap@example.test'));
        raise exception 'Expected duplicate email denial';
    exception when unique_violation then null; end;
    begin
        perform public.create_vendor_with_audit(org,actor,
            jsonb_build_object('name','Other Name','tax_id','TAX-1'));
        raise exception 'Expected duplicate tax id denial';
    exception when unique_violation then null; end;
    assert (select count(*)=1 from public.vendors where org_id=org);
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='vendor.created');
end $$; rollback;"""
    )


def test_create_requires_a_name(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    begin
        perform public.create_vendor_with_audit(org,actor,
            jsonb_build_object('name','   '));
        raise exception 'Expected required-name denial';
    exception when invalid_parameter_value then null; end;
    assert not exists(select 1 from public.vendors where name='');
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='vendor.created');
end $$; rollback;"""
    )


def test_update_changes_reviewed_fields_and_rejects_tenancy_or_banking(
    vendor_crud,
):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    result:=public.update_vendor_with_audit(
        org,vendor,actor,
        jsonb_build_object('name','Renamed Vendor','city','Montreal',
                           'is_preferred',true,'org_id',other_org,
                           'bank_account_hash','hacked','bank_name','Hacked Bank',
                           'is_blocked',true,'blocked_reason','bypass',
                           'provider','hacked','external_id','hacked'));
    assert result->>'name'='Renamed Vendor';
    assert result->>'normalized_name'='renamed vendor';
    assert result->>'city'='Montreal';
    assert (result->>'is_preferred')::boolean;
    assert (select org_id=org and bank_account_hash='hash-1'
        and bank_name='Bank One' and is_blocked is false
        and blocked_reason is null and provider is null and external_id is null
        from public.vendors where id=vendor);
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and user_id=actor and action='vendor.updated'
        and resource_id=vendor and old_values->>'name'='Synthetic Vendor'
        and new_values->>'name'='Renamed Vendor');
end $$; rollback;"""
    )


def test_update_rejects_blank_name(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    begin
        perform public.update_vendor_with_audit(
            org,vendor,actor,jsonb_build_object('name','   '));
        raise exception 'Expected blank-name denial';
    exception when invalid_parameter_value then null; end;
    assert (select name='Synthetic Vendor' from public.vendors where id=vendor);
    assert not exists(select 1 from public.audit_logs where org_id=org
        and action='vendor.updated');
end $$; rollback;"""
    )


def test_update_foreign_and_missing_return_the_same_null(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.update_vendor_with_audit(
        org,other_vendor,actor,jsonb_build_object('city','X')) is null;
    assert public.update_vendor_with_audit(
        org,gen_random_uuid(),actor,jsonb_build_object('city','X')) is null;
    begin
        perform public.update_vendor_with_audit(
            other_org,other_vendor,actor,jsonb_build_object('city','X'));
        raise exception 'Expected cross-tenant actor denial';
    exception when insufficient_privilege then null; end;
    assert (select city is null from public.vendors where id=other_vendor);
    assert not exists(select 1 from public.audit_logs where org_id in (org,other_org)
        and action='vendor.updated');
end $$; rollback;"""
    )


def test_preferred_is_idempotent_and_audited(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    result:=public.set_vendor_preferred_with_audit(org,vendor,actor,true);
    assert (result->>'is_preferred')::boolean;
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and user_id=actor and action='vendor.preferred'
        and resource_id=vendor and (new_values->>'is_preferred')::boolean);
    assert public.set_vendor_preferred_with_audit(org,vendor,actor,true)
        = result;
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and action='vendor.preferred');
    result:=public.set_vendor_preferred_with_audit(org,vendor,actor,false);
    assert not (result->>'is_preferred')::boolean;
    assert (select count(*)=1 from public.audit_logs where org_id=org
        and action='vendor.unpreferred');
end $$; rollback;"""
    )


def test_preferred_foreign_and_missing_return_the_same_null(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    assert public.set_vendor_preferred_with_audit(
        org,other_vendor,actor,true) is null;
    assert public.set_vendor_preferred_with_audit(
        org,gen_random_uuid(),actor,true) is null;
    begin
        perform public.set_vendor_preferred_with_audit(
            other_org,other_vendor,actor,true);
        raise exception 'Expected cross-tenant actor denial';
    exception when insufficient_privilege then null; end;
    assert (select not is_preferred from public.vendors where id=other_vendor);
    assert not exists(select 1 from public.audit_logs where org_id in (org,other_org)
        and action in ('vendor.preferred','vendor.unpreferred'));
end $$; rollback;"""
    )


def test_audit_failure_rolls_back_create_update_and_preferred(vendor_crud):
    vendor_crud(
        """begin;
create function pg_temp.reject_vendor_audit() returns trigger language plpgsql as $$
begin raise exception 'audit unavailable'; end $$;
create trigger reject_vendor_audit before insert on public.audit_logs
for each row execute function pg_temp.reject_vendor_audit();
do $$"""
        + FIXTURE
        + """begin
"""
        + CREATE
        + """
    raise exception 'Expected create audit failure';
    exception when raise_exception then
        if sqlerrm<>'audit unavailable' then raise; end if;
    end;
    assert not exists(select 1 from public.vendors where org_id=org
        and name='New Vendor');
    begin
        perform public.update_vendor_with_audit(
            org,vendor,actor,jsonb_build_object('city','Montreal'));
        raise exception 'Expected update audit failure';
    exception when raise_exception then
        if sqlerrm<>'audit unavailable' then raise; end if;
    end;
    assert (select city is null from public.vendors where id=vendor);
    begin
        perform public.set_vendor_preferred_with_audit(org,vendor,actor,true);
        raise exception 'Expected preferred audit failure';
    exception when raise_exception then
        if sqlerrm<>'audit unavailable' then raise; end if;
    end;
    assert (select not is_preferred from public.vendors where id=vendor);
end $$; rollback;"""
    )


def test_inactive_actor_and_missing_permission_are_denied(vendor_crud):
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + "update public.org_members set is_active=false where user_id=actor;"
        + "begin "
        + CREATE
        + """
    raise exception 'Expected inactive denial';
    exception when insufficient_privilege then null; end;
    assert not exists(select 1 from public.vendors where name='New Vendor');
end $$; rollback;"""
    )
    vendor_crud(
        "begin; do $$"
        + FIXTURE
        + """
    update public.org_members set role='member' where user_id=actor;
    begin
        perform public.update_vendor_with_audit(
            org,vendor,actor,jsonb_build_object('city','Montreal'));
        raise exception 'Expected permission denial';
    exception when insufficient_privilege then null; end;
    assert (select city is null from public.vendors where id=vendor);
end $$; rollback;"""
    )


def test_rpcs_are_security_definer_with_pinned_search_path_and_reviewed_acl(
    vendor_crud,
):
    rows = vendor_crud(
        "select p.proname || '|' || p.prosecdef::text || '|'"
        " || coalesce(array_to_string(p.proconfig,','),'') || '|'"
        " || has_function_privilege('anon',p.oid,'execute')::text || '|'"
        " || has_function_privilege('authenticated',p.oid,'execute')::text || '|'"
        " || has_function_privilege('service_role',p.oid,'execute')::text"
        " from pg_proc p join pg_namespace n on n.oid=p.pronamespace"
        " where n.nspname='public' and p.proname in ("
        "'create_vendor_with_audit','update_vendor_with_audit',"
        "'set_vendor_preferred_with_audit') order by p.proname;"
    )
    lines = rows.strip().splitlines()
    assert len(lines) == 3
    for line in lines:
        assert line.endswith("|true|search_path=pg_catalog, public|false|true|true")


@pytest.mark.parametrize("operation", [
    "public.create_vendor_with_audit(org,actor,'{\"name\":\"New Vendor\"}')",
    "public.update_vendor_with_audit(org,vendor,actor,'{\"city\":\"X\"}')",
    "public.set_vendor_preferred_with_audit(org,vendor,actor,true)",
])
@pytest.mark.parametrize("denial", ["forged_actor", "aal1", "stale_mfa", "ap_manager"])
def test_current_identity_permission_and_fresh_mfa_are_required(vendor_crud, operation, denial):
    setup = {
        "forged_actor": "perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);",
        "aal1": "perform set_config('request.jwt.claims','{\"aal\":\"aal1\"}',true);",
        "stale_mfa": "perform set_config('request.jwt.claims','{\"aal\":\"aal2\",\"amr\":[{\"method\":\"totp\",\"timestamp\":0}]}',true);",
        "ap_manager": "update public.org_members set role='ap_manager' where user_id=actor;",
    }[denial]
    vendor_crud("begin; do $$" + FIXTURE + setup + f"""
    begin
        perform {operation};
        raise exception 'Expected authorization denial';
    exception when insufficient_privilege then null; end;
    assert (select count(*)=1 from public.vendors where org_id=org);
    assert (select city is null and not is_preferred from public.vendors where id=vendor);
    assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_finance_manager_uses_canonical_vendor_permission(vendor_crud):
    vendor_crud("begin; do $$" + FIXTURE + """
    update public.org_members set role='finance_manager' where user_id=actor;
    result:=public.update_vendor_with_audit(org,vendor,actor,'{"city":"X"}');
    assert result->>'city'='X';
end $$; rollback;""")


def test_current_custom_permission_is_rechecked_after_revocation(vendor_crud):
    vendor_crud("begin; do $$" + FIXTURE + """
    insert into public.organization_roles(id,org_id,permissions,is_active)
        values(other_vendor,org,'["vendors:manage"]',true);
    update public.org_members set role='member',access_role_id=other_vendor
        where user_id=actor;
    result:=public.update_vendor_with_audit(org,vendor,actor,'{"city":"Allowed"}');
    assert result->>'city'='Allowed';
    update public.organization_roles set is_active=false where id=other_vendor;
    begin
        perform public.update_vendor_with_audit(org,vendor,actor,'{"city":"Denied"}');
        raise exception 'Expected revoked permission denial';
    exception when insufficient_privilege then null; end;
    assert (select city='Allowed' from public.vendors where id=vendor);
    assert (select count(*)=1 from public.audit_logs where org_id=org);
end $$; rollback;""")


@pytest.mark.parametrize("field", ["default_gl_account_id", "default_department_id", "default_cost_center_id"])
def test_unverified_financial_references_fail_closed(vendor_crud, field):
    vendor_crud("begin; do $$" + FIXTURE + f"""
    begin
        perform public.update_vendor_with_audit(org,vendor,actor,
            jsonb_build_object('{field}',gen_random_uuid()));
        raise exception 'Expected unverified financial reference denial';
    exception when invalid_parameter_value then null; end;
    assert not exists(select 1 from public.audit_logs where org_id=org);
end $$; rollback;""")


def test_financial_defaults_can_be_preserved_or_explicitly_cleared(vendor_crud):
    vendor_crud("begin; do $$" + FIXTURE + """
    update public.vendors set default_gl_account_id=other_vendor,
        default_department_id=other_vendor,default_cost_center_id=other_vendor
        where id=vendor;
    result:=public.update_vendor_with_audit(org,vendor,actor,'{"city":"X"}');
    assert result->>'default_gl_account_id'=other_vendor::text;
    result:=public.update_vendor_with_audit(org,vendor,actor,
        '{"default_gl_account_id":null,"default_department_id":null,
          "default_cost_center_id":null}');
    assert result->>'default_gl_account_id' is null;
    assert result->>'default_department_id' is null;
    assert result->>'default_cost_center_id' is null;
end $$; rollback;""")


@pytest.mark.parametrize("duplicate", ["name", "email", "tax_id"])
def test_concurrent_duplicate_creates_commit_one_vendor_and_audit(vendor_crud, duplicate):
    org, actor = uuid4(), uuid4()
    vendor_crud(f"""
insert into public.organizations values('{org}');
insert into public.org_members(id,org_id,user_id,role,is_active)
    values(gen_random_uuid(),'{org}','{actor}','finance_manager',true);
""")
    barrier = Barrier(2)

    def create(index):
        name = "Same Supplier" if duplicate == "name" else f"Supplier {index}"
        email = "same@example.test" if duplicate == "email" else f"{index}@example.test"
        tax_id = "SAME-TAX" if duplicate == "tax_id" else f"TAX-{index}"
        barrier.wait(timeout=10)
        try:
            vendor_crud(f"""begin;
set local lock_timeout='5s';
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','{actor}',true);
select public.create_vendor_with_audit('{org}','{actor}',
    jsonb_build_object('name','{name}','email','{email}','tax_id','{tax_id}'));
select pg_sleep(0.15);
commit;""")
            return "created"
        except AssertionError as exc:
            assert "already exists" in str(exc), str(exc)
            return "duplicate"

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(create, index) for index in range(2)]
            assert sorted(f.result(timeout=15) for f in futures) == ["created", "duplicate"]
        vendor_crud(f"""do $$ begin
assert (select count(*)=1 from public.vendors where org_id='{org}');
assert (select count(*)=1 from public.audit_logs where org_id='{org}'
    and action='vendor.created');
end $$;""")
    finally:
        vendor_crud(f"""
delete from public.audit_logs where org_id='{org}';
delete from public.vendors where org_id='{org}';
delete from public.org_members where org_id='{org}';
delete from public.organizations where id='{org}';
do $$ begin assert not exists(select 1 from public.organizations where id='{org}'); end $$;
""")


class _RpcCall:
    def __init__(self, db, name, payload):
        self.db = db
        self.name = name
        self.payload = payload

    def execute(self):
        self.db.calls.append((self.name, self.payload))
        return SimpleNamespace(data=self.db.data)


class _RpcDB:
    def __init__(self, data):
        self.data = data
        self.calls = []

    def rpc(self, name, payload):
        return _RpcCall(self, name, payload)


@pytest.mark.parametrize("operation,rpc", [
    ("create", "create_vendor_with_audit"),
    ("update", "update_vendor_with_audit"),
    ("preferred", "set_vendor_preferred_with_audit"),
])
@pytest.mark.parametrize("shape", ["row", "list", "wrapped", "null"])
async def test_repository_maps_rpc_responses_and_preserves_explicit_scope(operation, rpc, shape):
    from app.repositories.document.vendor_repository import VendorRepository

    org, actor, vendor_id = uuid4(), uuid4(), uuid4()
    row = {"id": str(vendor_id), "org_id": str(org),
           "name": "Supplier", "normalized_name": "supplier"}
    data = {"row": row, "list": [row], "wrapped": [{rpc: row}], "null": None}[shape]
    db = _RpcDB(data)
    repository = VendorRepository.__new__(VendorRepository)
    repository.db = db
    scope = {"org_id": org, "actor_id": actor}
    expected: dict[str, object] = {"p_org_id": str(org), "p_actor_id": str(actor)}
    if operation == "create":
        result = await repository.create_vendor_with_audit(**scope, payload={"name": "Supplier"})
        expected["p_payload"] = {"name": "Supplier"}
    elif operation == "update":
        result = await repository.update_vendor_with_audit(**scope, vendor_id=vendor_id, changes={"city": "X"})
        expected.update(p_vendor_id=str(vendor_id), p_changes={"city": "X"})
    else:
        result = await repository.set_preferred_with_audit(**scope, vendor_id=vendor_id, preferred=True)
        expected.update(p_vendor_id=str(vendor_id), p_preferred=True)
    assert db.calls == [(rpc, expected)]
    if shape == "null":
        assert result is None
    else:
        assert result is not None
        assert result.id == vendor_id
        assert result.org_id == org


@pytest.mark.asyncio
async def test_service_prefers_audited_create_update_and_preferred():
    from app.models.domain.vendor import Vendor
    from app.schemas.vendor import VendorUpdate
    from app.services.vendor.vendor_service import VendorService

    org, actor, vendor_id = uuid4(), uuid4(), uuid4()
    vendor = Vendor(
        id=vendor_id,
        org_id=org,
        name="Synthetic Vendor",
        normalized_name="synthetic vendor",
    )
    service = VendorService.__new__(VendorService)
    created = SimpleNamespace(id=vendor_id, org_id=org, name="Synthetic Vendor")
    service.repository = SimpleNamespace(
        get=AsyncMock(return_value=vendor),
        get_by_name=AsyncMock(return_value=None),
        get_by_email=AsyncMock(return_value=None),
        get_by_tax_id=AsyncMock(return_value=None),
        create_vendor_with_audit=AsyncMock(return_value=created),
        update_vendor_with_audit=AsyncMock(return_value=created),
        set_preferred_with_audit=AsyncMock(return_value=created),
    )
    assert await service.create_vendor(vendor, actor_id=actor) is created
    assert (
        await service.update_vendor(
            vendor_id, VendorUpdate(city="Montreal"), actor_id=actor
        )
        is created
    )
    assert await service.mark_preferred(vendor_id, actor_id=actor) is created
    assert await service.remove_preferred(vendor_id, actor_id=actor) is created
    assert (
        service.repository.create_vendor_with_audit.await_args.kwargs["actor_id"]
        == actor
    )
    assert (
        service.repository.update_vendor_with_audit.await_args.kwargs["actor_id"]
        == actor
    )
    assert (
        service.repository.set_preferred_with_audit.await_args.kwargs["preferred"]
        is False
    )
