"""Invitation/audit transactions in an isolated real PostgreSQL (no hosted DB)."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest

from tests.test_authority_audit_postgres import SCHEMA as AUTHORITY_SCHEMA
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261201_ticket4_invitation_audit.sql"
SCHEMA = """
alter type public.org_role add value 'ap_member';
alter type public.org_role add value 'approver';
alter table public.organizations add column currency text default 'GBP';
alter table public.org_members alter column id set default gen_random_uuid();
alter table public.org_members add column department text;
alter table public.org_members add column spending_limit numeric;
alter table public.org_members add column access_role_id uuid;
alter table public.org_members add column invited_by uuid;
alter table public.org_members add column invite_email text;
alter table public.org_members add column invite_token text unique;
alter table public.org_members add column invite_expires_at timestamptz;
alter table public.org_members add column joined_at timestamptz;
alter table public.org_members add column updated_at timestamptz default now();
create table public.organization_roles (id uuid primary key default gen_random_uuid(),
 org_id uuid not null, role_key text, permissions jsonb default '[]', is_active boolean not null default true);
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
"""
FIXTURE = """
declare
 org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid();
 actor uuid:=gen_random_uuid(); recipient uuid:=gen_random_uuid();
 actor_member uuid:=gen_random_uuid(); profile uuid:=gen_random_uuid();
 result jsonb; saved jsonb; prior jsonb; member uuid;
begin
 insert into public.organizations(id) values(org_a),(org_b);
 insert into auth.users values(actor,'owner@example.test',now()),(recipient,'invitee@example.test',now());
 insert into public.org_members(id,org_id,user_id,role,is_active) values
 (actor_member,org_a,actor,'owner',true);
"""
CREATE = """
 result:=public.mutate_org_invitation_with_audit(org_a,actor,'create',null,
 '{"role":"approver","email":"Invitee@example.test","token":"private-token","expires_at":"2099-01-01T00:00:00Z","spending_limit":"1234.56"}',5);
 member:=(result->>'id')::uuid;
"""


@pytest.fixture(scope="module")
def invitation_postgres(postgres):
    postgres(SCHEMA + AUTHORITY_SCHEMA)
    if MIGRATION.exists():
        postgres(MIGRATION.read_text())
    return postgres


def test_create_commits_invitation_initial_authority_and_redacted_audits(invitation_postgres):
    invitation_postgres("begin; do $$" + FIXTURE + CREATE + """
 assert result->>'invited_by'=actor::text;
 assert result->>'invite_email'='invitee@example.test';
 assert (select spending_limit=1234.56 from public.org_members where id=member);
 assert (select limit_amount=1234.56 and currency='GBP' and not can_self_approve
   and can_approve_exceptions from public.approval_authorities where membership_id=member);
 assert (select count(*)=1 from public.audit_logs where user_id=actor and org_id=org_a
   and resource_id=member and action='membership.invitation_created'
   and old_values='{}' and new_values= result-'invite_token');
 assert (select count(*)=1 from public.audit_logs where user_id=actor and org_id=org_a
   and action='approval.authority_created');
 assert not exists(select 1 from public.audit_logs where old_values::text like '%private-token%'
   or new_values::text like '%private-token%');
 end $$; rollback;""")


def test_resend_rotates_token_and_audits_before_after_once_per_token(invitation_postgres):
    invitation_postgres("begin; do $$" + FIXTURE + CREATE + """
 prior:=result;
 result:=public.mutate_org_invitation_with_audit(org_a,actor,'resend',member,
   '{"token":"rotated-private","expires_at":"2099-02-01T00:00:00Z"}',2);
 assert result->>'invite_token'='rotated-private';
 assert (select count(*)=1 from public.audit_logs where user_id=actor and org_id=org_a
   and resource_id=member and action='membership.invitation_resent'
   and old_values=prior-'invite_token' and new_values=result-'invite_token');
 saved:=public.mutate_org_invitation_with_audit(org_a,actor,'resend',member,
   '{"token":"rotated-private","expires_at":"2099-02-01T00:00:00Z"}',2);
 assert saved=result;
 assert (select count(*)=1 from public.audit_logs where action='membership.invitation_resent');
 end $$; rollback;""")


def test_accept_verified_email_consumes_token_and_attributes_audit_to_recipient(invitation_postgres):
    invitation_postgres("begin; do $$" + FIXTURE + CREATE + """
 prior:=result;
 result:=public.mutate_org_invitation_with_audit(org_a,recipient,'accept',member,
   '{"token":"private-token"}',2);
 assert (result->>'is_active')::boolean and result->>'user_id'=recipient::text;
 assert result->>'invite_token' is null and result->>'invite_email' is null;
 assert (select count(*)=1 from public.audit_logs where user_id=recipient and org_id=org_a
   and resource_id=member and action='membership.invitation_accepted'
   and old_values=prior-'invite_token' and new_values=result-'invite_token');
 begin
   perform public.mutate_org_invitation_with_audit(org_a,recipient,'accept',member,
     '{"token":"private-token"}',2);
   raise exception 'retry unexpectedly accepted';
 exception when no_data_found then null; end;
 assert (select count(*)=1 from public.audit_logs where action='membership.invitation_accepted');
 end $$; rollback;""")


def test_cancel_is_audited_and_retry_is_noop(invitation_postgres):
    invitation_postgres("begin; do $$" + FIXTURE + CREATE + """
 prior:=result;
 result:=public.mutate_org_invitation_with_audit(org_a,actor,'cancel',member,'{}',null);
 assert result->>'invite_token' is null and result->>'invite_email' is null;
 assert (select count(*)=1 from public.audit_logs where user_id=actor and org_id=org_a
   and resource_id=member and action='membership.invitation_cancelled'
   and old_values=prior-'invite_token' and new_values=result-'invite_token');
 saved:=public.mutate_org_invitation_with_audit(org_a,actor,'cancel',member,'{}',null);
 assert saved=result;
 assert (select count(*)=1 from public.audit_logs where action='membership.invitation_cancelled');
 end $$; rollback;""")


@pytest.mark.parametrize('action,audit_action', [
    ('create', 'membership'), ('create', 'approval.authority_created'),
    ('resend', 'membership'), ('cancel', 'membership'), ('accept', 'membership'),
])
def test_audit_failure_rolls_back_every_invitation_and_initial_authority_write(invitation_postgres, action, audit_action):
    seed = '' if action == 'create' else CREATE
    invocation = CREATE if action == 'create' else f"""
 result:=public.mutate_org_invitation_with_audit(org_a,{'recipient' if action == 'accept' else 'actor'},
   '{action}',member,'{{"token":"{'private-token' if action == 'accept' else 'rotated'}","expires_at":"2099-02-01T00:00:00Z"}}',5);
"""
    invitation_postgres("begin; do $$" + FIXTURE + seed + f"""
 execute 'create function public.reject_invitation_audit() returns trigger language plpgsql as $f$
 begin if new.action like ''{audit_action}%'' then raise exception ''Injected invitation audit failure''; end if; return new; end $f$';
 execute 'create trigger reject_invitation_audit before insert on public.audit_logs for each row execute function public.reject_invitation_audit()';
 select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]') into prior from public.org_members m;
 select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]') into saved from public.approval_authorities a;
 begin
 {invocation}
 raise exception 'test: expected injected failure';
 exception when raise_exception then
   assert sqlerrm='Injected invitation audit failure',sqlerrm;
 end;
 assert (select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]')=prior from public.org_members m);
 assert (select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]')=saved from public.approval_authorities a);
 assert (select count(*)={0 if action == 'create' else 2} from public.audit_logs);
 end $$; rollback;""")


@pytest.mark.parametrize('scenario', ['wrong_email', 'unverified', 'expired', 'null_expiry', 'duplicate', 'wrong_tenant', 'wrong_token', 'full'])
def test_accept_rejections_leave_token_membership_authority_and_audit_unchanged(invitation_postgres, scenario):
    setup = {
        'wrong_email': "update auth.users set email='other@example.test' where id=recipient;",
        'unverified': 'update auth.users set email_confirmed_at=null where id=recipient;',
        'expired': "update public.org_members set invite_expires_at=now()-interval '1 second' where id=member;",
        'null_expiry': 'update public.org_members set invite_expires_at=null where id=member;',
        'duplicate': "insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org_a,recipient,'member',false);",
        'wrong_tenant': '', 'wrong_token': '', 'full': '',
    }[scenario]
    expected = {'wrong_email':'42501', 'unverified':'42501', 'expired':'P0001', 'null_expiry':'P0001',
                'duplicate':'P0001', 'wrong_tenant':'P0002', 'wrong_token':'P0002', 'full':'P0001'}[scenario]
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + setup + f"""
 select to_jsonb(m) into prior from public.org_members m where id=member;
 begin
 result:=public.mutate_org_invitation_with_audit({'org_b' if scenario == 'wrong_tenant' else 'org_a'},recipient,
   'accept',member,'{{"token":"{'wrong-token' if scenario == 'wrong_token' else 'private-token'}"}}',{1 if scenario == 'full' else 5});
 raise exception 'test: rejected acceptance succeeded' using errcode='XX000';
 exception when sqlstate '{expected}' then null; end;
 assert (select to_jsonb(m)=prior from public.org_members m where id=member);
 assert (select count(*)=2 from public.audit_logs);
 assert (select count(*)=1 from public.approval_authorities where membership_id=member);
 end $$; rollback;""")


@pytest.mark.parametrize('action', ['create', 'resend', 'cancel'])
@pytest.mark.parametrize('scenario', ['inactive_actor', 'foreign_actor', 'revoked_permission', 'foreign_profile', 'owner_escalation', 'wrong_tenant'])
def test_invitation_management_rechecks_current_actor_and_tenant(invitation_postgres, action, scenario):
    setup = {
        'inactive_actor': 'update public.org_members set is_active=false where id=actor_member;',
        'foreign_actor': "actor:=gen_random_uuid(); insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org_b,actor,'owner',true);",
        'revoked_permission': "update public.org_members set role='member' where id=actor_member;",
        'foreign_profile': "insert into public.organization_roles(id,org_id,permissions) values(profile,org_b,'[\"members:invite\"]'); update public.org_members set role='member',access_role_id=profile where id=actor_member;",
        'owner_escalation': "update public.org_members set role='admin' where id=actor_member; update public.org_members set role='owner' where id=member;",
        'wrong_tenant': '',
    }[scenario]
    if action == 'create' and scenario == 'owner_escalation':
        call = "perform public.mutate_org_invitation_with_audit(org_a,actor,'create',null,'{\"role\":\"owner\",\"email\":\"new@example.test\",\"token\":\"new-token\",\"expires_at\":\"2099-01-01\"}',5);"
    elif action == 'create':
        call = CREATE.replace('private-token','another-token').replace('Invitee@example.test','another@example.test')
    else:
        call = f"perform public.mutate_org_invitation_with_audit(org_a,actor,'{action}',{'actor_member' if scenario == 'wrong_tenant' else 'member'},'{{\"token\":\"rotated\",\"expires_at\":\"2099-01-01\"}}',5);"
    # Wrong-tenant targets must be rejected even when the actor manages both orgs.
    if scenario == 'wrong_tenant':
        setup = "insert into public.org_members(id,org_id,user_id,role,is_active) values(gen_random_uuid(),org_b,actor,'owner',true); member:=gen_random_uuid(); insert into public.org_members(id,org_id,role,is_active,invite_email,invite_token) values(member,org_b,'approver',false,'foreign@example.test','foreign-private');"
        if action == 'create':
            # Creation has no target id; a foreign actor cannot create in org B.
            setup = ''
            call = call.replace('org_a,actor', 'org_b,actor')
        else:
            call = call.replace('actor_member,', 'member,')
    expected = 'P0002' if scenario == 'wrong_tenant' and action != 'create' else '42501'
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + setup + f"""
 begin
 {call}
 raise exception 'test: unauthorized mutation succeeded' using errcode='XX000';
 exception when sqlstate '{expected}' then null; end;
 assert (select count(*)=2 from public.audit_logs);
 end $$; rollback;""")


@pytest.mark.parametrize('action', ['resend', 'cancel'])
def test_rotated_or_cancelled_token_cannot_be_accepted(invitation_postgres, action):
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + f"""
 perform public.mutate_org_invitation_with_audit(org_a,actor,'{action}',member,
   '{{"token":"rotated-private","expires_at":"2099-01-01"}}',5);
 begin
 perform public.mutate_org_invitation_with_audit(org_a,recipient,'accept',member,'{{"token":"private-token"}}',5);
 raise exception 'test: obsolete token accepted' using errcode='XX000';
 exception when no_data_found then null; end;
 assert (select count(*)=3 from public.audit_logs);
 assert not exists(select 1 from public.audit_logs where action='membership.invitation_accepted');
 end $$; rollback;""")


def test_create_retry_conflicts_without_duplicate_invitation_authority_or_audit(invitation_postgres):
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + """
 begin
 """ + CREATE + """
 raise exception 'test: duplicate invitation created' using errcode='XX000';
 exception when raise_exception then assert sqlerrm='INVITATION_ALREADY_EXISTS'; end;
 assert (select count(*)=2 from public.org_members);
 assert (select count(*)=1 from public.approval_authorities);
 assert (select count(*)=2 from public.audit_logs);
 end $$; rollback;""")


def test_invitation_without_spending_limit_does_not_invent_an_authority(invitation_postgres):
    invitation_postgres('begin; do $$' + FIXTURE + CREATE.replace('"1234.56"', 'null') + """
 assert result->>'spending_limit' is null;
 assert not exists(select 1 from public.approval_authorities);
 assert (select count(*)=1 from public.audit_logs where action='membership.invitation_created');
 end $$; rollback;""")


def test_accept_rechecks_expiry_against_wall_clock_after_wait(invitation_postgres):
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + """
 update public.org_members set invite_expires_at=clock_timestamp()+interval '20 milliseconds' where id=member;
 perform pg_sleep(0.04);
 begin
 perform public.mutate_org_invitation_with_audit(org_a,recipient,'accept',member,'{"token":"private-token"}',5);
 raise exception 'test: expired token accepted after wait' using errcode='XX000';
 exception when raise_exception then assert sqlerrm='INVITATION_EXPIRED'; end;
 assert (select count(*)=2 from public.audit_logs);
 end $$; rollback;""")


def test_initial_legacy_limit_matches_authority_currency_precision(invitation_postgres):
    invitation_postgres('begin; do $$' + FIXTURE + CREATE.replace('1234.56', '1234.567') + """
 assert (select m.spending_limit=a.limit_amount and a.limit_amount=1234.57
   from public.org_members m join public.approval_authorities a on a.membership_id=m.id where m.id=member);
 end $$; rollback;""")


def test_resend_expired_invitation_cannot_duplicate_new_live_invitation(invitation_postgres):
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + """
 update public.org_members set invite_expires_at=now()-interval '1 second' where id=member;
 insert into public.org_members(org_id,role,is_active,invite_email,invite_token,invite_expires_at)
 values(org_a,'approver',false,'INVITEE@example.test','newer-token',now()+interval '1 day');
 begin
 perform public.mutate_org_invitation_with_audit(org_a,actor,'resend',member,
   '{"token":"rotated","expires_at":"2099-01-01"}',5);
 raise exception 'test: duplicate invitation resent' using errcode='XX000';
 exception when raise_exception then assert sqlerrm='INVITATION_ALREADY_EXISTS'; end;
 assert (select count(*)=2 from public.audit_logs);
 end $$; rollback;""")


@pytest.mark.parametrize('permissions', ['["members:invite","approval_authority:manage"]', '["*"]'])
@pytest.mark.parametrize('action', ['create', 'resend', 'cancel'])
def test_inactive_access_profile_cannot_grant_invitation_or_authority_permissions(invitation_postgres, permissions, action):
    call = CREATE.replace('private-token', 'new-private').replace('Invitee@example.test', 'new@example.test') if action == 'create' else f"""
 perform public.mutate_org_invitation_with_audit(org_a,actor,'{action}',member,
   '{{"token":"rotated-private","expires_at":"2099-01-01"}}',5);
 """
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + f"""
 insert into public.organization_roles(id,org_id,permissions,is_active) values(profile,org_a,'{permissions}',false);
 update public.org_members set role='member',access_role_id=profile where id=actor_member;
 begin
 {call}
 raise exception 'test: inactive profile granted authority' using errcode='XX000';
 exception when insufficient_privilege then null; end;
 assert (select count(*)=2 from public.audit_logs);
 assert (select count(*)=2 from public.org_members);
 assert (select count(*)=1 from public.approval_authorities);
 end $$; rollback;""")


@pytest.mark.parametrize('permission,allowed', [
    ('members:invite', False), ('members:invite","approval_authority:manage', True), ('*', True),
])
def test_custom_profile_requires_separate_initial_authority_permission(invitation_postgres, permission, allowed):
    call = CREATE if allowed else """
 begin
 """ + CREATE + """
 raise exception 'test: unauthorized authority creation succeeded' using errcode='XX000';
 exception when insufficient_privilege then null; end;
 """
    invitation_postgres('begin; do $$' + FIXTURE + f"""
 insert into public.organization_roles(id,org_id,permissions) values(profile,org_a,'["{permission}"]');
 update public.org_members set role='member',access_role_id=profile where id=actor_member;
 {call}
 assert (select count(*)={2 if allowed else 0} from public.audit_logs);
 end $$; rollback;""")


@pytest.mark.parametrize('amount', ['-0.001', 'NaN', 'Infinity', '-Infinity'])
def test_invalid_initial_authority_leaves_no_invitation_or_audit(invitation_postgres, amount):
    invitation_postgres('begin; do $$' + FIXTURE + """
 begin
 """ + CREATE.replace('1234.56', amount) + """
 raise exception 'test: invalid limit accepted' using errcode='XX000';
 exception when invalid_parameter_value then null; end;
 assert (select count(*)=1 from public.org_members);
 assert not exists(select 1 from public.audit_logs);
 assert not exists(select 1 from public.approval_authorities);
 end $$; rollback;""")


@pytest.mark.parametrize('action', ['create', 'resend'])
def test_capacity_rejection_does_not_mutate_or_emit_audit(invitation_postgres, action):
    call = CREATE if action == 'create' else """
 perform public.mutate_org_invitation_with_audit(org_a,actor,'resend',member,
   '{"token":"rotated","expires_at":"2099-01-01"}',1);
 """
    invitation_postgres('begin; do $$' + FIXTURE + CREATE + """
 begin
 """ + call.replace('5);', '1);').replace('Invitee@example.test','another@example.test').replace('private-token','another-token') + """
 raise exception 'test: capacity overbooked' using errcode='XX000';
 exception when raise_exception then assert sqlerrm='SEAT_LIMIT_REACHED'; end;
 assert (select count(*)=2 from public.org_members);
 assert (select count(*)=2 from public.audit_logs);
 end $$; rollback;""")


def test_concurrent_creates_cannot_overbook_last_seat(invitation_postgres):
    org, actor = uuid4(), uuid4()
    invitation_postgres(f"""
 insert into public.organizations(id) values('{org}');
 insert into auth.users values('{actor}','concurrency-owner@example.test',now());
 insert into public.org_members(org_id,user_id,role,is_active) values('{org}','{actor}','owner',true);
 """)
    barrier = Barrier(2)

    def create(index):
        barrier.wait(timeout=10)
        try:
            invitation_postgres(f"""
 begin;
 select public.mutate_org_invitation_with_audit('{org}','{actor}','create',null,
 '{{"role":"approver","email":"concurrent-{index}@example.test","token":"concurrent-{index}","expires_at":"2099-01-01","spending_limit":"10"}}',2);
 select pg_sleep(0.1);
 commit;
 """)
            return 'created'
        except AssertionError as exc:
            assert 'SEAT_LIMIT_REACHED' in str(exc), str(exc)
            return 'capacity'

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(create, [1, 2]))
        assert sorted(results) == ['capacity', 'created']
        invitation_postgres(f"""
 do $$ begin
 assert (select count(*)=1 from public.org_members where org_id='{org}' and not is_active);
 assert (select count(*)=1 from public.audit_logs where org_id='{org}' and action='membership.invitation_created');
 assert (select count(*)=1 from public.approval_authorities where org_id='{org}');
 end $$;
 """)
    finally:
        invitation_postgres(f"""
 delete from public.audit_logs where org_id='{org}';
 delete from public.approval_authorities where org_id='{org}';
 delete from public.org_members where org_id='{org}';
 delete from auth.users where id='{actor}';
 delete from public.organizations where id='{org}';
 do $$ begin assert not exists(select 1 from public.organizations where id='{org}'); end $$;
 """)


def test_only_service_role_can_execute_hardened_rpc(invitation_postgres):
    invitation_postgres("""
 do $$ declare signature text:='public.mutate_org_invitation_with_audit(uuid,uuid,text,uuid,jsonb,integer)'; begin
 assert not has_function_privilege('anon',signature,'execute');
 assert not has_function_privilege('authenticated',signature,'execute');
 assert has_function_privilege('service_role',signature,'execute');
 assert (select prosecdef and proconfig @> array['search_path=pg_catalog, public']
   from pg_proc where oid=signature::regprocedure);
 end $$;
 """)



def test_concurrent_acceptance_activates_one_membership_and_one_audit(invitation_postgres):
    """Two simultaneous accepts of one token must not create two memberships."""
    org, owner, actor = uuid4(), uuid4(), uuid4()
    invitation_postgres(f"""
 insert into public.organizations(id) values('{org}');
 insert into auth.users values('{owner}','concurrent-owner@example.test',now()),
   ('{actor}','concurrent-invitee@example.test',now());
 insert into public.org_members(id,org_id,user_id,role,is_active)
   values(gen_random_uuid(),'{org}','{owner}','owner',true);
 """)
    invitation_postgres(f"""
 do $$ declare created jsonb; begin
 created:=public.mutate_org_invitation_with_audit('{org}','{owner}','create',null,
   '{{"role":"approver","email":"concurrent-invitee@example.test","token":"concurrent-accept","expires_at":"2099-01-01"}}',2);
 assert (created->>'invite_token')='concurrent-accept';
 end $$;
 """)
    barrier = Barrier(2)

    def accept(index):
        barrier.wait(timeout=10)
        try:
            invitation_postgres(f"""
 begin;
 select public.mutate_org_invitation_with_audit('{org}','{actor}','accept',
   (select id from public.org_members where org_id='{org}' and invite_token='concurrent-accept'),
   '{{"token":"concurrent-accept"}}',2);
 select pg_sleep(0.1);
 commit;
 """)
            return 'accepted'
        except AssertionError as exc:
            assert 'INVITATION_NOT_FOUND' in str(exc) or 'P0002' in str(exc), str(exc)
            return 'already_consumed'

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(accept, [1, 2]))
        assert sorted(results) == ['accepted', 'already_consumed']
        invitation_postgres(f"""
 do $$ begin
 assert (select count(*)=2 from public.org_members where org_id='{org}');
 assert (select count(*)=1 from public.org_members where org_id='{org}' and is_active and user_id='{actor}'
   and invite_token is null);
 assert (select count(*)=1 from public.audit_logs where org_id='{org}'
   and action='membership.invitation_accepted');
 end $$;
 """)
    finally:
        invitation_postgres(f"""
 delete from public.audit_logs where org_id='{org}';
 delete from public.org_members where org_id='{org}';
 delete from auth.users where id in ('{owner}','{actor}');
 delete from public.organizations where id='{org}';
 """)
