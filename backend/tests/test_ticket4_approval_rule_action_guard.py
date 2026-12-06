"""Direct-table AP-rule writes cannot store an automatic financial decision."""

from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "migrations/20261203_ticket4_approval_rule_action_guard.sql"
)


@pytest.fixture(scope="module")
def rule_guard(postgres):
    postgres(
        """
        create table public.ap_approval_rules(
            id uuid primary key default gen_random_uuid(),
            org_id uuid,
            actions jsonb
        );
        """
    )
    postgres(MIGRATION.read_text())
    return postgres


def test_direct_insert_refuses_auto_approve_and_auto_reject(rule_guard):
    rule_guard(
        """begin; do $$
        declare org uuid := gen_random_uuid(); rule uuid;
        begin
            begin
                insert into public.ap_approval_rules(org_id, actions)
                values(org, '[{"type":"auto_approve","reason":"legacy"}]');
                raise exception 'test: auto_approve persisted' using errcode='XX000';
            exception when check_violation then
                if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if;
            end;
            begin
                insert into public.ap_approval_rules(org_id, actions)
                values(org, '[{"type":"auto_reject","reason":"legacy"}]');
                raise exception 'test: auto_reject persisted' using errcode='XX000';
            exception when check_violation then
                if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if;
            end;
            assert not exists(select 1 from public.ap_approval_rules where org_id=org);

            insert into public.ap_approval_rules(org_id, actions)
            values(org, '[{"type":"block","reason":"Review evidence"}]')
            returning id into rule;
            assert (select actions->0->>'type'='block'
                    from public.ap_approval_rules where id=rule);
        end $$; rollback;"""
    )


def test_direct_update_refuses_an_automatic_financial_decision(rule_guard):
    rule_guard(
        """begin; do $$
        declare org uuid := gen_random_uuid(); rule uuid;
        begin
            insert into public.ap_approval_rules(org_id, actions)
            values(org, '[{"type":"block","reason":"Review evidence"}]')
            returning id into rule;
            begin
                update public.ap_approval_rules
                set actions='[{"type":"auto_approve","reason":"legacy"}]'
                where id=rule;
                raise exception 'test: auto_approve persisted' using errcode='XX000';
            exception when check_violation then
                if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if;
            end;
            assert (select actions->0->>'type'='block'
                    from public.ap_approval_rules where id=rule);
        end $$; rollback;"""
    )


def test_legitimate_review_rule_and_null_actions_still_work(rule_guard):
    rule_guard(
        """begin; do $$
        declare org uuid := gen_random_uuid();
        begin
            insert into public.ap_approval_rules(org_id, actions)
            values(org, null), (org, '[]'::jsonb),
                   (org, '[{"type":"block","reason":"Review evidence"}]');
            update public.ap_approval_rules set actions=null where org_id=org
                and actions is not null;
            assert (select count(*)=3 from public.ap_approval_rules where org_id=org);
        end $$; rollback;"""
    )


def test_direct_service_role_insert_cannot_store_an_automatic_decision(rule_guard):
    rule_guard(
        """begin;
        grant insert, update on public.ap_approval_rules to service_role;
        set local role service_role;
        do $$
        declare org uuid := gen_random_uuid();
        begin
            begin
                insert into public.ap_approval_rules(org_id, actions)
                values(org, '[{"type":"auto_approve","reason":"legacy"}]');
                raise exception 'test: service role stored auto_approve' using errcode='XX000';
            exception when check_violation then
                if sqlerrm not like 'HUMAN_DECISION_REQUIRED%' then raise; end if;
            end;
            insert into public.ap_approval_rules(org_id, actions)
            values(org, '[{"type":"block","reason":"Review evidence"}]');
        end $$;
        reset role;
        rollback;"""
    )
