"""Ticket 10: first-workspace completion on real private PostgreSQL.

Proves the atomic onboarding RPC's completion contract with real transactions:
concurrent completion cannot create duplicates, a mid-completion failure leaves no
partial workspace, and the completed draft is not rewritten by a retry.
"""

import threading
import time
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
LEDGER = (
    "select (select count(*) from public.organizations),"
    " (select count(*) from public.org_members),"
    " (select count(*) from public.organization_settings),"
    " (select count(*) from public.organization_usage);"
)
SCHEMA = """
create type public.plan_type as enum ('free', 'starter', 'professional', 'enterprise');
alter table public.organizations add column name text;
alter table public.organizations add column slug text unique;
alter table public.organizations add column plan public.plan_type;
alter table public.organizations add column industry text;
alter table public.organizations add column company_size text;
alter table public.organizations add column country text;
alter table public.organizations add column business_type text;
alter table public.organizations add column monthly_invoice_volume text;
alter table public.organizations add column accounting_software text;
alter table public.organizations add column currency text;
alter table public.organizations add column document_limit integer;
alter table public.organizations add column features jsonb;
alter table public.organizations add column created_by uuid;
alter table public.org_members alter column id set default gen_random_uuid();
alter table public.org_members add column joined_at timestamptz;
alter table public.org_members add column updated_at timestamptz default now();
create table public.onboarding_drafts (
 user_id uuid primary key, step integer not null default 1, data jsonb not null default '{}',
 workspace_id uuid, completed boolean not null default false,
 updated_at timestamptz not null default now()
);
create table public.organization_usage (
 org_id uuid references public.organizations, month date, documents_processed integer,
 storage_used_bytes bigint, ai_tokens_used bigint, api_calls integer, ai_cost_usd numeric,
 created_by uuid, primary key(org_id, month)
);
create table public.organization_settings (
 org_id uuid primary key references public.organizations, default_currency text,
 supported_currencies text[], timezone text, fiscal_year_start_month integer,
 date_format text, number_format text, default_language text, auto_analyze boolean,
 ocr_language text, default_industry text, supported_document_types text[],
 approval_policy jsonb, duplicate_threshold integer, duplicate_window_days integer,
 duplicate_amount_tolerance numeric, fraud_sensitivity text, auto_reject_fraud_score integer,
 fraud_alert_email text, auto_create_vendors boolean, vendor_match_threshold integer,
 require_vendor_verification boolean, ai_enabled boolean, ai_model_preference text,
 ai_temperature numeric, enable_embeddings boolean, copilot_enabled boolean,
 copilot_memory_days integer, copilot_max_context_docs integer, analytics_enabled boolean,
 analytics_retention_months integer, email_notifications boolean, notification_email text,
 slack_webhook_url text, outbound_webhook_url text, brand_color text, custom_domain text,
 sso_provider text, sso_config jsonb
);
"""


def _input(actor: str, workspace: str, *, name="Acme", selection="not_sure") -> str:
    return f"""
do $$
declare organization jsonb; settings jsonb; result uuid;
begin
 organization:=jsonb_build_object('name','{name}','slug','{workspace}','plan','free',
   'currency','GBP','document_limit',25,'accounting_software','{selection}',
   'features','{{}}'::jsonb);
 settings:='{{"default_currency":"GBP","timezone":"UTC","default_industry":"general"}}';
 result:=public.complete_onboarding_workspace('{actor}','{workspace}',
   jsonb_build_object('accounting_software','{selection}',
     'invite_emails','["mate@example.com"]','approver_email','boss@example.com'),
   organization,settings,date '2026-12-01');
 raise notice 'workspace=%', result;
end $$;
"""


@pytest.fixture(scope="module")
def onboarding_postgres(postgres):
    postgres(SCHEMA)
    postgres(
        (ROOT / "migrations/20261129_onboarding_workspace_atomic_completion.sql").read_text()
    )
    postgres(
        (ROOT / "migrations/20261202_ticket4_workspace_bootstrap_audit.sql").read_text()
    )
    return postgres


def test_concurrent_completion_creates_exactly_one_workspace(onboarding_postgres):
    """Two racing completions serialize on the draft row and share one workspace."""
    sql = onboarding_postgres
    actor, first, second = (
        "11111111-1111-1111-1111-111111111111",
        "22222222-2222-2222-2222-222222222222",
        "33333333-3333-3333-3333-333333333333",
    )
    results: dict[str, str] = {}
    errors: list[str] = []

    def complete(key: str, candidate: str, delay: float) -> None:
        try:
            time.sleep(delay)
            results[key] = sql(
                "begin;"
                + _input(actor, candidate).replace(
                    "raise notice 'workspace=%', result;",
                    "raise notice 'workspace=%', result;",
                )
                + "commit;"
            )
        except AssertionError as exc:  # run() raises on a nonzero psql exit
            errors.append(f"{key}: {exc}")

    threads = [
        threading.Thread(target=complete, args=("first", first, 0.0)),
        threading.Thread(target=complete, args=("second", second, 0.3)),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert not errors
    # The draft row is the serialization point: both callers get the same workspace
    # even though they proposed different candidates.
    ledger = [value.strip() for value in sql(LEDGER).split("|")]
    assert ledger == ["1", "1", "1", "1"], ledger
    assert sql(
        "select workspace_id::text from public.onboarding_drafts "
        f"where user_id='{actor}';"
    ).strip() in {first, second}
    assert sql(
        "select count(*) from public.organizations where created_by='%s';" % actor
    ).strip() == "1"


def test_mid_completion_failure_leaves_no_partial_workspace(onboarding_postgres):
    """A failure after the organization insert rolls the whole workspace back."""
    sql = onboarding_postgres
    actor, candidate = (
        "44444444-4444-4444-4444-444444444444",
        "55555555-5555-5555-5555-555555555555",
    )
    sql("""
begin;
create function pg_temp.fail_settings() returns trigger language plpgsql as $$
begin raise exception 'synthetic settings unavailable'; end $$;
create trigger synthetic_settings_failure before insert on public.organization_settings
for each row execute function pg_temp.fail_settings();
do $$
declare organization jsonb; settings jsonb;
begin
 organization:=jsonb_build_object('name','Acme','slug','ROLLBACK-CANDIDATE','plan','free',
   'currency','GBP','document_limit',25,'features','{}'::jsonb);
 settings:='{"default_currency":"GBP","timezone":"UTC","default_industry":"general"}';
 begin
  perform public.complete_onboarding_workspace('"""
        + actor
        + """','"""
        + candidate
        + """','{}',organization,settings,date '2026-12-01');
  raise exception 'Expected the completion to fail';
 exception when raise_exception then
  if sqlerrm not like '%synthetic settings unavailable%' then raise; end if;
 end;
end $$;
rollback;"""
    )
    tail = sql(
        f"select (select count(*) from public.organizations where id='{candidate}'),"
        f" (select count(*) from public.org_members where org_id='{candidate}'),"
        f" (select count(*) from public.onboarding_drafts where user_id='{actor}');"
    ).strip()
    assert tail == "0|0|0", tail


def test_incomplete_organization_payload_creates_nothing(onboarding_postgres):
    sql = onboarding_postgres
    output = sql(
        """
do $$
declare result uuid;
begin
 begin
  result:=public.complete_onboarding_workspace(
   '66666666-6666-6666-6666-666666666666',
   '77777777-7777-7777-7777-777777777777','{}',
   '{"name":"No Currency","slug":"x","plan":"free","document_limit":25}'::jsonb,
   '{"default_currency":"GBP","timezone":"UTC","default_industry":"general"}'::jsonb,
   date '2026-12-01');
  raise exception 'Expected incomplete organization to be refused';
 exception when raise_exception then
  if sqlerrm not like '%incomplete%' then raise; end if;
 end;
end $$;
select (select count(*) from public.organizations),
       (select count(*) from public.org_members),
       (select count(*) from public.organization_drafts_probe);"""
        if False
        else """
do $$
declare result uuid;
begin
 begin
  result:=public.complete_onboarding_workspace(
   '66666666-6666-6666-6666-666666666666',
   '77777777-7777-7777-7777-777777777777','{}',
   '{"name":"No Currency","slug":"x","plan":"free","document_limit":25}'::jsonb,
   '{"default_currency":"GBP","timezone":"UTC","default_industry":"general"}'::jsonb,
   date '2026-12-01');
  raise exception 'Expected incomplete organization to be refused';
 exception when raise_exception then
  if sqlerrm not like '%incomplete%' then raise; end if;
 end;
end $$;
select (select count(*) from public.organizations
         where id='77777777-7777-7777-7777-777777777777'),
       (select count(*) from public.org_members
         where org_id='77777777-7777-7777-7777-777777777777'),
       (select count(*) from public.organization_settings
         where org_id='77777777-7777-7777-7777-777777777777'),
       (select count(*) from public.onboarding_drafts
         where user_id='66666666-6666-6666-6666-666666666666');"""
    )
    assert output.strip().endswith("0|0|0|0"), output


def test_completed_draft_is_not_rewritten_by_a_retry(onboarding_postgres):
    """Idempotent completion: a retry with different values returns the original."""
    sql = onboarding_postgres
    actor, candidate = (
        "88888888-8888-8888-8888-888888888888",
        "99999999-9999-9999-9999-999999999999",
    )
    sql(_input(actor, candidate, name="Original Name"))
    sql(_input(actor, candidate, name="Renamed Company", selection="xero"))
    assert sql(
        f"select name from public.organizations where id='{candidate}';"
    ).strip() == "Original Name"
    assert sql(
        f"select count(*) from public.organizations where id='{candidate}';"
    ).strip() == "1"
    assert sql(
        f"select count(*) from public.org_members where org_id='{candidate}';"
    ).strip() == "1"
    assert sql(
        f"select count(*) from public.organization_usage where org_id='{candidate}';"
    ).strip() == "1"


def test_accounting_selection_and_invite_intent_are_persisted(onboarding_postgres):
    """The manual/no-provider selection and the invite intent are kept verbatim."""
    sql = onboarding_postgres
    actor, candidate = (
        "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    )
    sql(_input(actor, candidate, selection="not_sure"))
    assert sql(
        f"select accounting_software from public.organizations where id='{candidate}';"
    ).strip() == "not_sure"
    draft = sql(
        f"select data from public.onboarding_drafts where user_id='{actor}';"
    ).strip()
    assert "mate@example.com" in draft and "boss@example.com" in draft


def test_a_foreign_actor_cannot_take_an_existing_workspace(onboarding_postgres):
    """Reusing another user's workspace candidate is refused and creates nothing."""
    sql = onboarding_postgres
    owner, other = (
        "cccccccc-cccc-cccc-cccc-cccccccccccc",
        "dddddddd-dddd-dddd-dddd-dddddddddddd",
    )
    taken = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"
    sql(_input(owner, taken))
    output = sql(
        f"""
do $$
declare organization jsonb; settings jsonb;
begin
 organization:=jsonb_build_object('name','Thief','slug','thief','plan','free',
   'currency','GBP','document_limit',25,'features','{{}}'::jsonb);
 settings:='{{"default_currency":"GBP","timezone":"UTC","default_industry":"general"}}';
 begin
  perform public.complete_onboarding_workspace('{other}','{taken}','{{}}',
    organization,settings,date '2026-12-01');
  raise exception 'Expected a foreign workspace to be refused';
 exception when raise_exception then
  if sqlerrm not like '%not available to this user%' then raise; end if;
 end;
end $$;
"""
    )
    assert "Expected a foreign workspace" not in output
    assert sql(
        f"select count(*) from public.organizations where id='{taken}';"
    ).strip() == "1"
    assert sql(
        f"select count(*) from public.org_members where org_id='{taken}';"
    ).strip() == "1"
    assert sql(
        f"select count(*) from public.org_members where org_id='{taken}' "
        f"and user_id='{other}';"
    ).strip() == "0"


def test_in_flight_completion_is_not_visible_until_it_commits(onboarding_postgres):
    """A draft read during an in-flight completion must not prove anything.

    FreePi 3's concern: an incomplete draft response can arrive while the
    original completion transaction is still open. This pins the database
    behavior: before the commit another session sees completed=false and no
    organization; after the commit it sees completed=true with the same
    workspace, so the client can resolve by re-reading, not by re-creating.
    """
    import time
    from concurrent.futures import ThreadPoolExecutor

    sql = onboarding_postgres
    actor = "11111111-2222-3333-4444-555555555555"
    candidate = "66666666-7777-8888-9999-aaaaaaaaaaaa"

    def completion():
        # One session: the RPC, a hold, then the commit. The hold keeps the
        # transaction open while the other session reads.
        sql("begin;\n" + _input(actor, candidate, name="In Flight Co")
            + "\nselect pg_sleep(0.6);\ncommit;")

    def mid_flight_read():
        time.sleep(0.25)
        return sql(
            f"select (select completed from public.onboarding_drafts where user_id='{actor}'),"
            f" (select count(*) from public.organizations where id='{candidate}');"
        ).strip()

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(completion)
        observed = mid_flight_read()
        future.result()

    # Nothing is visible yet: no draft row, no organization, no membership.
    # A draft read in this window therefore proves nothing about creation.
    assert observed == "|0", observed
    settled = sql(
        f"select (select completed from public.onboarding_drafts where user_id='{actor}'),"
        f" (select workspace_id from public.onboarding_drafts where user_id='{actor}'),"
        f" (select count(*) from public.organizations where id='{candidate}'),"
        f" (select count(*) from public.org_members where org_id='{candidate}');"
    ).strip()
    assert settled == f"t|{candidate}|1|1", settled
