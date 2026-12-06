"""Ticket 5 retention boundaries in an identity-verified disposable cluster."""

from importlib.util import find_spec
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261204_ticket5_retention_boundaries.sql"
SCHEMA = """
create schema storage;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
create function auth.role() returns text language sql stable as $$
 select nullif(current_setting('request.jwt.claim.role',true),'');
$$;
alter table public.org_members add column access_role_id uuid;
create table public.organization_roles(id uuid primary key, org_id uuid not null, permissions jsonb, is_active boolean);
alter table public.audit_logs add column metadata jsonb, add column request_id text;
grant usage on schema auth to authenticated;
create table public.documents (
 id uuid primary key, org_id uuid not null references public.organizations,
 file_url text not null, is_archived boolean,
 unique (id,org_id)
);
create table public.approval_workflows (
 id uuid primary key default gen_random_uuid(), org_id uuid not null,
 document_id uuid not null, status text not null,
 foreign key (document_id,org_id) references public.documents(id,org_id) on delete cascade
);
create table storage.objects (
 id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null,
 version text, unique (bucket_id,name)
);
-- Model a permissive legacy/trusted SQL path. The retention guards must
-- still protect rows when ordinary grants or RLS do not stop the operation.
-- Confirm the storage guard can see persisted references without granting
-- the storage mutation principal any application document reads.
create role test_storage_mutator;
grant usage on schema storage to test_storage_mutator;
grant select,update,delete,truncate on storage.objects to test_storage_mutator;
grant usage on schema storage to service_role;
grant select,update,delete,truncate on public.documents,storage.objects to service_role;
"""


@pytest.fixture(scope="module")
def retention_db(postgres):
    postgres(SCHEMA)
    guards = (ROOT / "migrations/20261202_ticket4_z_caller_permissions.sql").read_text()
    postgres(guards[guards.index("create or replace function public.ticket4_has_permission"):
                    guards.index("-- Guard the existing function body")])
    postgres((ROOT / "migrations/20261202_ticket4_audit_envelope.sql").read_text())
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


@pytest.fixture
def verify(retention_db):
    """Use isolated transactions even when deliberately probing destructive SQL."""
    def run(body):
        return retention_db(f"""
        begin;
        do $test$
        declare
            tenant uuid := gen_random_uuid(); doc uuid := gen_random_uuid();
            actor uuid := gen_random_uuid(); hold uuid := gen_random_uuid();
            second_hold uuid := gen_random_uuid(); reply jsonb;
            object_key text := tenant::text || '/legacy/' || doc::text || '/record.pdf';
        begin
            insert into public.organizations values (tenant);
            insert into public.documents values (doc,tenant,object_key,true);
            insert into storage.objects(bucket_id,name,version) values ('documents',object_key,'v1');
            {body}
        end $test$;
        rollback;
        """)
    return run


@pytest.mark.parametrize("dependency", ["none", "approval", "audit"])
def test_hard_delete_denied_without_approved_policy(verify, dependency):
    setup = {
        "none": "",
        "approval": "insert into public.approval_workflows(org_id,document_id,status) values (tenant,doc,'pending');",
        "audit": "insert into public.audit_logs(org_id,action,resource_id,resource_type) values (tenant,'document.exported',doc,'document');",
    }[dependency]
    verify(setup + """
        set local role service_role;
        begin
            delete from public.documents where id=doc;
            raise exception 'hard deletion was allowed';
        exception when object_not_in_prerequisite_state then null;
        end;
        reset role;
        assert exists(select 1 from public.documents where id=doc);
    """)


@pytest.mark.parametrize("mutation", [
    "delete from storage.objects where name=object_key and bucket_id='documents'",
    "update storage.objects set name=name||'.moved' where name=object_key and bucket_id='documents'",
    "update storage.objects set version='overwrite' where name=object_key and bucket_id='documents'",
    "truncate storage.objects",
    "update public.documents set file_url=file_url||'.moved' where id=doc",
])
def test_retained_object_cannot_be_removed_replaced_or_detached(verify, mutation):
    role = "service_role" if "public.documents" in mutation else "test_storage_mutator"
    verify(f"""
        assert not has_table_privilege('test_storage_mutator','public.documents','SELECT');
        set local role {role};
        begin
            {mutation};
            raise exception 'retained object change was allowed';
        exception when object_not_in_prerequisite_state then null;
        end;
        reset role;
        assert exists(select 1 from public.documents where id=doc and file_url=object_key);
        assert exists(select 1 from storage.objects where name=object_key and bucket_id='documents' and version='v1');
    """)


@pytest.mark.parametrize("rewrite", ["id=gen_random_uuid()", "org_id=other_tenant"])
def test_document_identity_cannot_be_rewritten_away_from_audit_trail(verify, rewrite):
    verify(f"""
        declare other_tenant uuid := gen_random_uuid();
        begin
        insert into public.organizations values (other_tenant);
        insert into public.audit_logs(org_id,action,resource_id,resource_type)
        values (tenant,'document.exported',doc,'document');
        set local role service_role;
        begin
            update public.documents set {rewrite} where id=doc;
            assert false, 'document identity could be detached from audit';
        exception when object_not_in_prerequisite_state then null;
        end;
        reset role;
        assert exists(select 1 from public.documents where id=doc and org_id=tenant);
        end;
    """)


def test_storage_guard_preserves_uncommitted_upload_cleanup_and_other_buckets(verify):
    verify("""
        insert into storage.objects(bucket_id,name)
        values ('documents',object_key||'.orphan'), ('unrelated',object_key);
        set local role service_role;
        delete from storage.objects where name=object_key||'.orphan' or bucket_id='unrelated';
        reset role;
        assert (select count(*)=1 from storage.objects);
    """)


def test_archive_is_allowed_but_blind_restore_is_denied(verify):
    verify("""
        insert into public.documents values (gen_random_uuid(),tenant,object_key||'.live',false);
        set local role service_role;
        update public.documents set is_archived=true where file_url=object_key||'.live';
        begin
            update public.documents set is_archived=false where id=doc;
            raise exception 'blind archive recovery was allowed';
        exception when object_not_in_prerequisite_state then null;
        end;
        begin
            update public.documents set is_archived=null where id=doc;
            raise exception 'null bypassed the archive recovery boundary';
        exception when object_not_in_prerequisite_state then null;
        end;
        reset role;
        assert (select count(*)=2 from public.documents where org_id=tenant and is_archived);
    """)


HOLD_RPC = "public.ticket5_set_document_legal_hold(uuid,uuid,uuid,uuid,boolean,text)"
OWNER_CONTEXT = """
    insert into public.org_members(id,org_id,user_id,role,is_active)
    values(gen_random_uuid(),tenant,actor,'owner',true);
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','aal','aal2',
        'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from now()))))::text,true);
    assert to_regprocedure('""" + HOLD_RPC + """') is not null, 'legal hold RPC missing';
"""


def test_exact_legal_hold_released_without_releasing_other_hold_or_purging(verify):
    verify(OWNER_CONTEXT + """
        set local role authenticated;
        reply := public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,true,'Preserve for matter one');
        assert reply = jsonb_build_object('org_id',tenant,'document_id',doc,'hold_id',hold,'held',true);
        assert reply = public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,true,'Preserve for matter one');
        perform public.ticket5_set_document_legal_hold(tenant,doc,actor,second_hold,true,'Preserve for matter two');
        reply := public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,false,'Matter one released');
        assert reply->>'held' = 'false';
        assert reply = public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,false,'Matter one released');
        reset role;
        assert exists(select 1 from public.document_legal_holds where hold_id=second_hold and released_at is null);
        assert exists(select 1 from public.document_legal_holds where hold_id=hold and released_by=actor);
        assert (select count(*)=3 from public.audit_logs where user_id=actor and org_id=tenant and resource_id=doc);
        assert exists(select 1 from public.audit_logs where org_id=tenant and user_id=actor
            and resource_id=doc and action='document.legal_hold_released' and new_values->>'hold_id'=hold::text
            and old_values->>'held'='true' and new_values->>'held'='false' and metadata->>'reason'='Matter one released');
        begin
            delete from public.documents where id=doc;
            raise exception 'legal hold release authorized a purge';
        exception when object_not_in_prerequisite_state then null;
        end;
    """)


@pytest.mark.parametrize("fault", ["raise exception 'audit unavailable';", "return null;"])
def test_legal_hold_state_and_release_roll_back_when_audit_is_not_persisted(verify, fault):
    verify(OWNER_CONTEXT + f"""
        set local role authenticated;
        perform public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,true,'Preserve');
        reset role;
        create function public.reject_hold_audit() returns trigger language plpgsql
            as $fault$ begin {fault} end $fault$;
        create trigger reject_hold_audit before insert on public.audit_logs
            for each row execute function public.reject_hold_audit();
        set local role authenticated;
        begin
            perform public.ticket5_set_document_legal_hold(tenant,doc,actor,second_hold,true,'Second matter');
            assert false, 'hold placement committed without audit';
        exception when raise_exception then null;
        end;
        begin
            perform public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,false,'Release');
            assert false, 'hold release committed without audit';
        exception when raise_exception then null;
        end;
        reset role;
        assert (select count(*)=1 from public.document_legal_holds where document_id=doc and released_at is null);
        assert (select count(*)=1 from public.audit_logs where resource_id=doc);
    """)


def test_legal_hold_authority_non_disclosure_and_no_direct_write(verify):
    verify(OWNER_CONTEXT + """
        assert not has_function_privilege('anon','""" + HOLD_RPC + """','EXECUTE');
        assert not has_function_privilege('service_role','""" + HOLD_RPC + """','EXECUTE');
        assert not has_table_privilege('authenticated','public.document_legal_holds','INSERT');
        assert not has_table_privilege('service_role','public.document_legal_holds','UPDATE');
        assert not has_table_privilege('service_role','public.document_legal_holds','TRUNCATE');
        set local role authenticated;
        assert public.ticket5_set_document_legal_hold(tenant,gen_random_uuid(),actor,hold,true,'Missing') is null;
        assert public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,false,'No such hold') is null;
        begin
            perform public.ticket5_set_document_legal_hold(gen_random_uuid(),doc,actor,hold,true,'Foreign tenant');
            assert false, 'foreign tenant was authorized';
        exception when insufficient_privilege then null;
        end;
        begin
            perform public.ticket5_set_document_legal_hold(tenant,doc,gen_random_uuid(),hold,true,'Spoofed actor');
            assert false, 'spoofed actor was authorized';
        exception when insufficient_privilege then null;
        end;
        perform set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1"}',true);
        begin
            perform public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,true,'Without fresh MFA');
            assert false, 'weak authentication was authorized';
        exception when insufficient_privilege then null;
        end;
        reset role;
        update public.org_members set is_active=false where user_id=actor;
        set local role authenticated;
        begin
            perform public.ticket5_set_document_legal_hold(tenant,doc,actor,hold,true,'Inactive owner');
            assert false, 'revoked membership was authorized';
        exception when insufficient_privilege then null;
        end;
        reset role;
        assert not exists (select 1 from public.document_legal_holds where document_id=doc);
        assert not exists (select 1 from public.audit_logs where resource_id=doc);
    """)


def test_truncate_cascade_cannot_bypass_document_retention(verify):
    verify("""
        begin
            truncate public.organizations cascade;
            raise exception 'document truncation was allowed';
        exception when object_not_in_prerequisite_state then null;
        end;
        assert exists(select 1 from public.documents where id=doc);
    """)


@pytest.mark.parametrize("mode", ["valid", "missing", "malformed", "wrong_org", "wrong_doc",
                                  "wrong_hold", "wrong_state", "rpc_denied", "no_caller"])
async def test_retention_service_uses_only_the_caller_rpc_and_validates_acknowledgement(monkeypatch, mode):
    from app.core.error_handler import NotFoundError, PlatformError
    from app.core.supabase import CallerWriteDenied, request_database_scope
    from postgrest.exceptions import APIError

    assert find_spec("app.services.document.retention_service") is not None, "retention service missing"
    from app.services.document import retention_service

    org, doc, hold, actor = (uuid4() for _ in range(4))
    expected = {"org_id": str(org), "document_id": str(doc), "hold_id": str(hold), "held": True}
    invalid = {
        "missing": None, "malformed": [expected],
        "wrong_org": {**expected, "org_id": str(uuid4())},
        "wrong_doc": {**expected, "document_id": str(uuid4())},
        "wrong_hold": {**expected, "hold_id": str(uuid4())},
        "wrong_state": {**expected, "held": 1},
    }
    calls = []

    def run_rpc():
        if mode == "rpc_denied":
            raise APIError({"code": "42501", "message": "denied"})
        return SimpleNamespace(data=invalid.get(mode, expected))

    def rpc(name, payload):
        calls.append((name, payload))
        return SimpleNamespace(execute=run_rpc)

    monkeypatch.setattr(retention_service, "get_supabase", lambda: SimpleNamespace(rpc=rpc))
    service = retention_service.DocumentRetentionService()

    async def perform():
        return await service.set_legal_hold(
            org_id=org, document_id=doc, hold_id=hold, actor_id=actor, held=True, reason="Preserve",
        )

    if mode == "no_caller":
        with pytest.raises(CallerWriteDenied):
            await perform()
        assert calls == []
        return
    with request_database_scope("synthetic-caller"):
        if mode == "valid":
            assert await perform() == expected
        else:
            error = {"missing": NotFoundError, "rpc_denied": APIError}.get(mode, PlatformError)
            with pytest.raises(error):
                await perform()
    assert calls == [("ticket5_set_document_legal_hold", {
        "p_org_id": str(org), "p_document_id": str(doc), "p_hold_id": str(hold),
        "p_actor_id": str(actor), "p_held": True, "p_reason": "Preserve",
    })]

