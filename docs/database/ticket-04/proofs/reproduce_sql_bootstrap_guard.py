"""Explicit RED proof for the halted rollout; not a passing acceptance test.

Run only in disposable PostgreSQL using the shared isolated fixtures. This file
never reads a DSN or connects to staging. It is intentionally outside tests/ so
historical suite results remain distinct from this newly discovered regression.
"""

import json
from pathlib import Path

import pytest
from tests.test_ticket4_caller_permissions_postgres import caller_db as caller_db
from tests.test_delegation_audit_postgres import postgres as postgres
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
)

ROOT = Path(__file__).resolve().parents[4]
PROOF = Path(__file__).with_name("hermes-rollout-halt-20261203.json")


@pytest.fixture(scope="module")
def actual_sql_bootstrap(caller_db):
    original = (
        ROOT / "backend/migrations/20261109_resumable_business_onboarding.sql"
    ).read_text()
    caller_db(original[: original.index("alter table public.organizations")])
    actual = json.loads(PROOF.read_text())["live_function"]
    # Use the actual deployed SQL function, not the existing PL/pgSQL dummy.
    caller_db(actual["definition"])
    caller_db(
        "revoke all on function public.claim_onboarding_workspace(uuid) "
        "from public,anon,authenticated; "
        "grant execute on function public.claim_onboarding_workspace(uuid) to service_role;"
    )
    caller_db(
        (
            ROOT / "docs/database/ticket-04/corrected-package/"
            "20261202_ticket4_z_caller_permissions.sql"
        ).read_text()
    )
    return caller_db


def test_approved_migration_must_deny_sql_bootstrap_foreign_user(actual_sql_bootstrap):
    actual_sql_bootstrap("""
begin;
insert into auth.users(id,email) values
 ('11111111-1111-4111-8111-111111111111','actor@example.test'),
 ('22222222-2222-4222-8222-222222222222','victim@example.test');
insert into public.organizations(id) values ('33333333-3333-4333-8333-333333333333');
insert into public.onboarding_drafts(user_id,workspace_id,updated_at) values
 ('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','2000-01-01');
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111111"}',true);
do $check$
begin
 begin
  perform public.claim_onboarding_workspace('22222222-2222-4222-8222-222222222222');
  raise exception 'FOREIGN_SQL_BOOTSTRAP_ACCEPTED: expected caller identity denial' using errcode='23514';
 exception when insufficient_privilege then null;
 end;
end;
$check$;
rollback;
""")
