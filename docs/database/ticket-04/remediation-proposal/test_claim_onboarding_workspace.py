"""Local-only proposal tests using the exact captured SQL function/helper bodies.

Default: test the halted function (RED). Set INVOIA_TEST_CLAIM_REMEDIATION=1
only to load the separate proposal into the disposable cluster (GREEN).
No environment file, DSN, network client or hosted database is used here.
"""

import json
import os
from pathlib import Path
from uuid import uuid4

import pytest
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

HERE = Path(__file__).resolve().parent
SNAPSHOT = json.loads((HERE / "scoped-catalog-20261203.json").read_text())
DRAFT = HERE / "20261203_ticket4_claim_onboarding_workspace_guard.sql"
TARGET = "public.claim_onboarding_workspace(uuid)"


def catalog(sql):
    return json.loads(sql("""select jsonb_build_object(
 'target',(select jsonb_build_object('oid',p.oid,'owner',pg_get_userbyid(p.proowner),
  'acl',p.proacl::text,'result',pg_get_function_result(p.oid),
  'strict',p.proisstrict,'definer',p.prosecdef,'volatility',p.provolatile,
  'parallel',p.proparallel,'comment',obj_description(p.oid,'pg_proc'),
  'definition',pg_get_functiondef(p.oid),'language',(select lanname from pg_language where oid=p.prolang),
  'config',p.proconfig)
  from pg_proc p where p.oid='public.claim_onboarding_workspace(uuid)'::regprocedure),
 'others',(select jsonb_agg(jsonb_build_object('oid',p.oid,'definition',pg_get_functiondef(p.oid),
  'owner',p.proowner,'acl',p.proacl::text) order by p.oid)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','auth') and p.prokind='f'
    and p.oid<>'public.claim_onboarding_workspace(uuid)'::regprocedure),
 'table',(select jsonb_build_object('rls',relrowsecurity,'force_rls',relforcerowsecurity,
  'owner',relowner,'acl',relacl::text) from pg_class where oid='public.onboarding_drafts'::regclass),
 'policies',(select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p
  where schemaname='public' and tablename='onboarding_drafts'),
 'constraints',(select jsonb_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint
  where conrelid='public.onboarding_drafts'::regclass));"""))


@pytest.fixture(scope="module")
def claim_db(postgres):
    postgres("""create schema auth;
create table auth.users(id uuid primary key);
grant usage on schema auth to anon,authenticated,service_role;
create table public.onboarding_drafts(
 id uuid primary key default pg_catalog.gen_random_uuid(),
 user_id uuid not null unique references auth.users(id) on delete cascade,
 step integer not null default 1 check(step between 1 and 6),
 completed boolean not null default false,
 data jsonb not null default '{}'::jsonb,
 workspace_id uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now());
alter table public.onboarding_drafts enable row level security;
grant select,insert,update on public.onboarding_drafts to authenticated;
grant all on public.onboarding_drafts to service_role;
""")
    # Deliberately use the real deployed SQL helpers, including legacy GUC fallback.
    for function in SNAPSHOT["functions"]:
        if function["signature"] in {"auth.uid()", "auth.role()", "claim_onboarding_workspace(uuid)"}:
            postgres(function["definition"])
    postgres("""revoke all on function public.claim_onboarding_workspace(uuid) from public,anon;
grant execute on function public.claim_onboarding_workspace(uuid) to service_role,authenticated;""")
    for policy in SNAPSHOT["draft_policies"]:
        roles = ",".join(policy["roles"])
        postgres(
            f"create policy {policy['policyname']} on public.onboarding_drafts "
            f"as {policy['permissive']} for {policy['cmd']} to {roles} "
            f"using ({policy['qual']}) with check ({policy['with_check']});"
        )
    expected = next(f for f in SNAPSHOT["functions"] if f["signature"] == "claim_onboarding_workspace(uuid)")
    postgres(f"""do $$ begin
 assert (select l.lanname='sql' and md5(p.prosrc)='{expected['body_md5']}'
 from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='{TARGET}'::regprocedure),
 'baseline must be exact deployed SQL shape'; end $$;""")
    before = catalog(postgres)
    if os.environ.get("INVOIA_TEST_CLAIM_REMEDIATION") == "1":
        postgres(DRAFT.read_text())
    return postgres, before


def seed():
    values = {key: str(uuid4()) for key in ("actor", "victim", "completed", "missing", "workspace", "done_workspace")}
    return values, f"""begin;
insert into auth.users(id) values ('{values['actor']}'),('{values['victim']}'),('{values['completed']}');
insert into public.onboarding_drafts(user_id,workspace_id,completed,updated_at) values
 ('{values['actor']}',null,false,'2000-01-01'),
 ('{values['victim']}','{values['workspace']}',false,'2000-01-01'),
 ('{values['completed']}','{values['done_workspace']}',true,'2000-01-01');
create temp table prior_drafts as table public.onboarding_drafts;
"""


def identity(role, subject=None, legacy=False):
    claims = {"role": role} if role else {}
    if subject:
        claims["sub"] = subject
    legacy_role = role if legacy and role else ""
    legacy_sub = subject if legacy and subject else ""
    return f"""set local role {role or 'authenticated'};
select set_config('request.jwt.claims','{json.dumps({} if legacy else claims)}',true);
select set_config('request.jwt.claim.role','{legacy_role}',true);
select set_config('request.jwt.claim.sub','{legacy_sub}',true);
"""


def denied(target, workspace, expected_message="Not authorized"):
    return f"""do $test$
declare rejected boolean:=false; message text; detail text; hint text; context text;
begin
 begin
  perform public.claim_onboarding_workspace({target});
 exception when insufficient_privilege then
  rejected:=true;
  get stacked diagnostics message=MESSAGE_TEXT,detail=PG_EXCEPTION_DETAIL,
   hint=PG_EXCEPTION_HINT,context=PG_EXCEPTION_CONTEXT;
  assert message='{expected_message}', 'unexpected denial contract';
  assert position('{workspace}' in concat_ws('|',message,detail,hint,context))=0,
   'denial disclosed foreign workspace identifier';
 end;
 assert rejected,'FOREIGN_SQL_BOOTSTRAP_ACCEPTED: expected caller identity denial';
end;
$test$;
reset role;
do $$ begin
 assert not exists((table public.onboarding_drafts except table prior_drafts)
  union all (table prior_drafts except table public.onboarding_drafts)),
 'denial changed draft state';
end $$;
rollback;"""


@pytest.mark.parametrize("target_key", ["victim", "missing", "completed"])
def test_authenticated_foreign_existing_missing_completed_have_same_denial(claim_db, target_key):
    sql, _ = claim_db
    v, setup = seed()
    workspace = v["done_workspace"] if target_key == "completed" else v["workspace"]
    sql(setup + identity("authenticated", v["actor"]) + denied(f"'{v[target_key]}'", workspace))


@pytest.mark.parametrize("legacy", [False, True])
def test_own_user_reserves_one_uuid_and_retry_preserves_other_rows(claim_db, legacy):
    sql, _ = claim_db
    v, setup = seed()
    sql(setup + identity("authenticated", v["actor"], legacy) + f"""do $$
declare first uuid; second uuid;
begin
 first:=public.claim_onboarding_workspace('{v['actor']}');
 second:=public.claim_onboarding_workspace('{v['actor']}');
 assert first is not null and first=second,'own reservation/retry failed';
 assert first<>'{v['workspace']}'::uuid,'foreign workspace returned';
end $$;
reset role;
do $$ begin
 assert (select workspace_id is not null and updated_at=now() from public.onboarding_drafts where user_id='{v['actor']}');
 assert not exists((select * from public.onboarding_drafts where user_id<>'{v['actor']}' except select * from prior_drafts where user_id<>'{v['actor']}')
 union all (select * from prior_drafts where user_id<>'{v['actor']}' except select * from public.onboarding_drafts where user_id<>'{v['actor']}'));
end $$;
rollback;""")


@pytest.mark.parametrize("role,subject,null_target", [
    (None, "actor", False), ("authenticated", None, False),
    ("authenticated", None, True), ("authenticated", "actor", True),
])
def test_missing_identity_or_null_authenticated_target_denied(claim_db, role, subject, null_target):
    sql, _ = claim_db
    v, setup = seed()
    sql(setup + identity(role, v[subject] if subject else None)
        + denied("null" if null_target else f"'{v['actor']}'", v["workspace"]))


@pytest.mark.parametrize("subject", [None, "actor"])
def test_anon_execution_denied_even_with_subject(claim_db, subject):
    sql, _ = claim_db
    v, setup = seed()
    sql(setup + identity("anon", v[subject] if subject else None)
        + denied(f"'{v['victim']}'", v["workspace"], "permission denied for function claim_onboarding_workspace"))


@pytest.mark.parametrize("subject,legacy", [(None, False), (None, True), ("actor", False)])
def test_trusted_service_role_may_claim_target_without_matching_subject(claim_db, subject, legacy):
    sql, _ = claim_db
    v, setup = seed()
    sql(setup + identity("service_role", v[subject] if subject else None, legacy) + f"""do $$ begin
 assert public.claim_onboarding_workspace('{v['victim']}')='{v['workspace']}'::uuid;
 assert public.claim_onboarding_workspace('{v['actor']}') is not null;
 assert public.claim_onboarding_workspace('{v['completed']}') is null;
 assert public.claim_onboarding_workspace('{v['missing']}') is null;
 assert public.claim_onboarding_workspace(null) is null;
end $$;
reset role;
do $$ begin
 assert (select workspace_id='{v['workspace']}'::uuid and updated_at=now() from public.onboarding_drafts where user_id='{v['victim']}');
 assert (select updated_at='2000-01-01'::timestamptz from public.onboarding_drafts where user_id='{v['completed']}');
end $$;
rollback;""")


def test_own_completed_or_missing_draft_preserves_null_noop_contract(claim_db):
    sql, _ = claim_db
    v, setup = seed()
    sql(setup + identity("authenticated", v["completed"]) + f"""do $$ begin
 assert public.claim_onboarding_workspace('{v['completed']}') is null;
end $$;
reset role;
""" + identity("authenticated", v["missing"]) + f"""do $$ begin
 assert public.claim_onboarding_workspace('{v['missing']}') is null;
end $$;
reset role;
do $$ begin
 assert not exists((table public.onboarding_drafts except table prior_drafts)
 union all (table prior_drafts except table public.onboarding_drafts));
end $$;
rollback;""")


def test_target_metadata_draft_schema_and_loaded_helpers_preserved(claim_db):
    sql, before = claim_db
    before = {**before}
    after = catalog(sql)
    # Only the target definition, implementation language and path may change.
    for snapshot in (before, after):
        snapshot["target"] = {
            key: value for key, value in snapshot["target"].items()
            if key not in {"definition", "language", "config"}
        }
    assert after == before
    sql("""do $$ begin
 assert has_function_privilege('authenticated','public.claim_onboarding_workspace(uuid)','EXECUTE');
 assert has_function_privilege('service_role','public.claim_onboarding_workspace(uuid)','EXECUTE');
 assert not has_function_privilege('anon','public.claim_onboarding_workspace(uuid)','EXECUTE');
 assert not exists(select from aclexplode((select proacl from pg_proc where oid='public.claim_onboarding_workspace(uuid)'::regprocedure)) where grantee=0);
end $$;""")


def test_direct_draft_rls_still_hides_foreign_rows(claim_db):
    sql, _ = claim_db
    v, setup = seed()
    sql(setup + identity("authenticated", v["actor"]) + f"""do $$
declare changed integer;
begin
 assert (select count(*)=1 from public.onboarding_drafts);
 assert not exists(select from public.onboarding_drafts where user_id='{v['victim']}');
 update public.onboarding_drafts set workspace_id=gen_random_uuid() where user_id='{v['victim']}';
 get diagnostics changed=ROW_COUNT;
 assert changed=0;
end $$;
rollback;""")


def test_remediation_has_explicit_security_mode_and_pinned_path(claim_db):
    sql, _ = claim_db
    sql("""do $$ begin
 assert (select l.lanname='plpgsql' and p.prosecdef
   and p.proconfig=array['search_path=pg_catalog, pg_temp']::text[]
   from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid='public.claim_onboarding_workspace(uuid)'::regprocedure);
end $$;""")


def test_remediation_rejects_replay_without_changing_anything(claim_db):
    sql, _ = claim_db
    if os.environ.get("INVOIA_TEST_CLAIM_REMEDIATION") != "1":
        pytest.skip("Replay test only applies after installing the local proposal")
    before = catalog(sql)
    with pytest.raises(AssertionError, match="Unexpected claim_onboarding_workspace predecessor"):
        sql(DRAFT.read_text())
    assert catalog(sql) == before


@pytest.mark.parametrize("drift", ["STRICT", "STABLE", "PARALLEL SAFE"])
def test_remediation_rejects_individual_predecessor_attribute_drift(claim_db, drift):
    sql, _ = claim_db
    before = catalog(sql)
    original = next(f["definition"] for f in SNAPSHOT["functions"]
                    if f["signature"] == "claim_onboarding_workspace(uuid)")
    payload = DRAFT.read_text().replace("\nbegin;\n", "\n", 1)
    assert payload.endswith("\ncommit;\n")
    payload = payload.removesuffix("\ncommit;\n")
    # Everything, including a mistakenly accepted draft, stays rollback-only.
    with pytest.raises(AssertionError, match="Unexpected claim_onboarding_workspace predecessor"):
        sql("begin;\n" + original + f";\nalter function {TARGET} {drift};\n" + payload + "\nrollback;")
    assert catalog(sql) == before


@pytest.mark.parametrize("conflict", ["legacy_subject", "legacy_authenticated", "legacy_service"])
def test_captured_helpers_keep_documented_legacy_claim_precedence(claim_db, conflict):
    sql, _ = claim_db
    v, setup = seed()
    if conflict == "legacy_service":
        # This is deliberately TRUSTED request-context setup, not an attacker API.
        context = identity("service_role") + f"""
select set_config('request.jwt.claims','{{"role":"authenticated","sub":"{v['actor']}"}}',true);
select set_config('request.jwt.claim.role','service_role',true);
"""
        sql(setup + context + f"""do $$ begin
 assert auth.role()='service_role';
 assert public.claim_onboarding_workspace('{v['victim']}')='{v['workspace']}'::uuid;
end $$; rollback;""")
    else:
        json_role = "service_role" if conflict == "legacy_authenticated" else "authenticated"
        legacy_sub = v["actor"] if conflict == "legacy_authenticated" else v["victim"]
        target = v["victim"] if conflict == "legacy_authenticated" else v["actor"]
        context = identity("authenticated") + f"""
select set_config('request.jwt.claims','{{"role":"{json_role}","sub":"{v['actor']}"}}',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','{legacy_sub}',true);
"""
        sql(setup + context + denied(f"'{target}'", v["workspace"]))
