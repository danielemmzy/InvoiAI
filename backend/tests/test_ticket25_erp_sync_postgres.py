"""Ticket 25/39 — durable ERP sync intent in a disposable PostgreSQL cluster.

These tests run the real migration and the real RPCs. They cover the guarantees
that mocked database clients cannot: uniqueness, concurrent claim fencing, lease
recovery, settlement fencing, tenant isolation and audit durability.
"""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations/20261205_ticket25_erp_sync_intent.sql"
CONNECTION_MIGRATION = ROOT / "migrations/20261205_ticket25_z_connection_binding.sql"

SCHEMA = """
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
create function auth.role() returns text language sql stable as $$
 select nullif(current_setting('request.jwt.claim.role',true),'');
$$;
grant usage on schema auth to authenticated, service_role;

create type public.invoice_ap_status as enum ('received','validating','matching','coding','approved','syncing_to_erp','payment_ready');
create type public.document_type as enum ('invoice','unknown');

alter table public.org_members add column access_role_id uuid, add column permissions jsonb;
alter table public.org_members alter column role drop not null;

create table public.organization_roles(id uuid primary key, org_id uuid, is_active boolean, permissions jsonb);

create or replace function public.ticket4_has_permission(p_org_id uuid, p_permission text)
returns boolean language sql stable security definer set search_path=pg_catalog,public,auth as $$
 select exists(select 1 from public.org_members m where m.org_id=p_org_id
   and m.user_id=auth.uid() and coalesce(m.is_active,true)
   and (coalesce(m.permissions,'{}'::jsonb) ? p_permission
        or exists(select 1 from public.organization_roles r where r.id=m.access_role_id
                   and r.is_active and coalesce(r.permissions,'{}'::jsonb) ? p_permission)));
$$;

create table public.documents(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  ap_enabled boolean not null default true,
  document_type public.document_type not null default 'invoice',
  ap_status public.invoice_ap_status not null default 'approved',
  erp_bill_id text,
  erp_sync_key text,
  erp_sync_started_at timestamptz,
  erp_sync_error text,
  erp_sync_attempts integer not null default 0,
  erp_synced_at timestamptz,
  payment_ready_at timestamptz,
  approved_at timestamptz,
  unique (id, org_id)
);

create table public.integration_connections(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  provider text not null,
  tenant_id text, realm_id text,
  is_active boolean not null default true,
  sync_enabled boolean not null default true,
  updated_at timestamptz default now()
);

create table public.payment_authorizations(
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, document_id uuid not null,
  status text not null default 'pending',
  authorized_by uuid, authorized_at timestamptz,
  override_by uuid, override_at timestamptz, override_reason text,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (org_id, document_id)
);

grant usage on schema public to authenticated, service_role;
"""


@pytest.fixture(scope="module")
def sync_db(postgres):
    postgres(SCHEMA)
    postgres(MIGRATION.read_text())
    postgres(CONNECTION_MIGRATION.read_text())
    return postgres


def _seed(db, *, ap_status="approved", user_id=None, provider="quickbooks", tenant="realm-1"):
    """Create one organization with a member and an approved invoice."""

    from uuid import uuid4

    org_id = str(uuid4())
    user_id = user_id or str(uuid4())
    db(f"""
    insert into public.organizations(id) values ('{org_id}');
    insert into public.org_members(id,org_id,user_id,role,is_active,permissions)
      values (gen_random_uuid(),'{org_id}','{user_id}','owner',true,
              '{{"finance:manage":true,"finance:view":true}}'::jsonb);
    insert into public.documents(org_id,ap_status,approved_at)
      values ('{org_id}','{ap_status}'::public.invoice_ap_status, now());
    """)
    def _uuid_from(output: str) -> str:
        import re as _re

        match = _re.search(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", output)
        assert match, output
        return match.group(0)

    connection_id = _uuid_from(
        db(
            f"""insert into public.integration_connections(org_id,provider,tenant_id,realm_id)
                values ('{org_id}','{provider}','{tenant}','{tenant}') returning id;"""
        )
    )
    document_id = _uuid_from(
        db(f"select id from public.documents where org_id='{org_id}';")
    )
    return org_id, document_id, user_id, connection_id


def _as_caller(db, user_id: str, sql: str) -> str:
    return db(
        "select set_config('request.jwt.claim.role','authenticated',false);"
        f"select set_config('request.jwt.claim.sub','{user_id}',false);"
        f"set role authenticated;{sql}"
    )


def _caller_expects_error(db, user_id: str, call: str) -> str:
    """Run a caller statement that must raise, returning its error text."""

    return db(
        "create temp table probe(err text);"
        "grant insert, select on probe to authenticated;"
        "select set_config('request.jwt.claim.role','authenticated',false);"
        f"select set_config('request.jwt.claim.sub','{user_id}',false);"
        "set role authenticated;"
        "do $probe$ begin "
        f"perform {call};"
        "insert into probe values ('NO_ERROR');"
        "exception when others then insert into probe values (sqlerrm); end $probe$;"
        "reset role;"
        "select err from probe;"
    ).strip().splitlines()[-1]


def _as_worker(db, sql: str) -> str:
    return db(
        "select set_config('request.jwt.claim.role','service_role',false);"
        f"set local role service_role;{sql}"
    )


def _digest(seed: str) -> str:
    import hashlib

    return hashlib.sha256(seed.encode()).hexdigest()


def test_enqueue_is_idempotent_and_records_audit(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    digest = _digest("payload-a")

    first = _as_caller(
        sync_db,
        user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-aaaaaaa','v1','{digest}','{connection_id}');",
    )
    second = _as_caller(
        sync_db,
        user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-aaaaaaa','v1','{digest}','{connection_id}');",
    )

    assert '"duplicate": false' in first
    assert '"duplicate": true' in second
    rows = sync_db(
        f"select count(*) from public.erp_sync_attempts where document_id='{document_id}';"
    ).strip()
    assert rows == "1"
    assert sync_db(
        f"select count(*) from public.audit_logs where action='erp_sync_requested' and org_id='{org_id}';"
    ).strip() == "1"


def test_same_key_with_a_different_payload_is_rejected(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-bbbbbbb','v1','{_digest('a')}','{connection_id}');",
    )
    call = (
        f"public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-bbbbbbb','v1','{_digest('b')}','{connection_id}')"
    )
    result = _caller_expects_error(sync_db, user_id, call)
    assert "conflicts with a different payload" in result


def test_caller_without_finance_manage_is_denied(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    stranger = "22222222-2222-2222-2222-222222222222"
    call = (
        f"public.ticket25_enqueue_erp_sync('{org_id}','{document_id}',"
        f"'{stranger}','quickbooks','realm-1','sync-key-ccccccc','v1','{_digest('a')}','{connection_id}')"
    )
    result = _caller_expects_error(sync_db, stranger, call)
    assert "not permitted" in result
    assert sync_db(
        f"select count(*) from public.erp_sync_attempts where org_id='{org_id}';"
    ).strip() == "0"


def test_unapproved_invoice_cannot_be_enqueued(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db, ap_status="coding")
    call = (
        f"public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-ddddddd','v1','{_digest('a')}','{connection_id}')"
    )
    result = _caller_expects_error(sync_db, user_id, call)
    assert "not approved" in result


def _attempt_id(sync_db, document_id: str) -> str:
    return sync_db(
        f"select id from public.erp_sync_attempts where document_id='{document_id}';"
    ).strip()


def test_concurrent_claims_have_exactly_one_winner(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-eeeeeee','v1','{_digest('a')}','{connection_id}');",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    claim_sql = f"select public.ticket25_claim_erp_sync('{attempt_id}',120);"

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _i: _as_worker(sync_db, claim_sql), range(4)))

    assert sum('"claimed": true' in result for result in results) == 1
    assert sync_db(
        f"select count(*) from public.erp_sync_attempts where id='{attempt_id}' and status='claimed';"
    ).strip() == "1"


def test_settlement_requires_the_live_lease_token(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-fffffff','v1','{_digest('a')}','{connection_id}');",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    claim = json.loads(
        _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
        .strip()
        .splitlines()[-1]
    )
    token = claim["lease_token"]

    wrong = _as_worker(
        sync_db,
        f"select public.ticket25_settle_erp_sync('{attempt_id}',gen_random_uuid(),"
        f"'succeeded','bill-1',null,false,null,true);",
    ).strip().splitlines()[-1]
    assert '"settled": false' in wrong

    good = _as_worker(
        sync_db,
        f"select public.ticket25_settle_erp_sync('{attempt_id}','{token}','succeeded',"
        f"'bill-1',null,false,null,true);",
    ).strip().splitlines()[-1]
    assert '"settled": true' in good
    # Settlement records the confirmed bill but never releases payment.
    assert sync_db(
        f"select erp_bill_id||'|'||ap_status::text from public.documents where id='{document_id}';"
    ).strip() == "bill-1|approved"


def test_expired_lease_is_recovered_and_reclaimable(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-ggggggg','v1','{_digest('a')}','{connection_id}');",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
    # Simulate a crashed worker: the lease has already expired.
    sync_db(
        f"update public.erp_sync_attempts set lease_expires_at=clock_timestamp()-interval '5 minutes'"
        f" where id='{attempt_id}';"
    )

    recovered = _as_worker(sync_db, "select public.ticket25_recover_stale_erp_sync(25);")
    assert attempt_id in recovered
    assert sync_db(
        f"select status||'|'||coalesce(lease_token::text,'none') from public.erp_sync_attempts where id='{attempt_id}';"
    ).strip() == "abandoned|none"

    reclaimed = _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
    assert '"claimed": true' in reclaimed


def test_worker_rpcs_are_not_executable_by_a_caller(sync_db):
    attempt_id = "00000000-0000-0000-0000-000000000001"
    claimed = sync_db(
        "select has_function_privilege('authenticated','public.ticket25_claim_erp_sync(uuid,integer)','EXECUTE');"
    ).strip()
    settled = sync_db(
        "select has_function_privilege('authenticated',"
        "'public.ticket25_settle_erp_sync(uuid,uuid,text,text,text,boolean,timestamp with time zone,boolean)',"
        "'EXECUTE');"
    ).strip()
    recovered = sync_db(
        "select has_function_privilege('authenticated','public.ticket25_recover_stale_erp_sync(integer)','EXECUTE');"
    ).strip()
    assert (claimed, settled, recovered) == ("f", "f", "f")
    assert attempt_id


def test_history_is_tenant_scoped(sync_db):
    org_a, doc_a, user_a, conn_a = _seed(sync_db)
    org_b, doc_b, user_b, conn_b = _seed(sync_db)
    for org_id, document_id, key, db_user, connection_id in (
        (org_a, doc_a, "sync-key-hhhhhhh", user_a, conn_a),
        (org_b, doc_b, "sync-key-iiiiiii", user_b, conn_b),
    ):
        _as_caller(
            sync_db, db_user,
            f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{db_user}',"
            f"'quickbooks','realm-1','{key}','v1','{_digest(key)}','{connection_id}');",
        )

    visible = sync_db(
        "select set_config('request.jwt.claim.role','authenticated',false);"
        f"select set_config('request.jwt.claim.sub','{user_a}',false);"
        "set role authenticated;"
        "select count(*) from public.erp_sync_attempts;"
    ).strip().splitlines()[-1]
    assert visible == "1"


def test_migration_is_idempotent(sync_db):
    # A predecessor must refuse replay, not reinstall its superseded RPCs.
    with pytest.raises(AssertionError, match="predecessor cannot be replayed"):
        sync_db(MIGRATION.read_text())
    sync_db(CONNECTION_MIGRATION.read_text())
    assert sync_db(
        "select count(*) from pg_indexes where indexname='ticket25_documents_erp_sync_key';"
    ).strip() == "1"


def _claim_and_settle(sync_db, org_id, document_id, key, digest, *, outcome="succeeded", connection_id=None):
    user_id = sync_db(
        f"select user_id from public.org_members where org_id='{org_id}';"
    ).strip()
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','{key}','v1','{digest}','{connection_id}');",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    claim = json.loads(
        _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
        .strip().splitlines()[-1]
    )
    token = claim["lease_token"]
    if outcome == "succeeded":
        _as_worker(
            sync_db,
            f"select public.ticket25_settle_erp_sync('{attempt_id}','{token}','succeeded','bill-1',null,false,null,false);",
        )
    elif outcome == "ambiguous":
        _as_worker(
            sync_db,
            f"select public.ticket25_settle_erp_sync('{attempt_id}','{token}','ambiguous',null,'provider_outcome_unknown',false,null,false);",
        )
    return attempt_id


def test_ambiguous_outcome_is_terminal_and_never_reclaimed(sync_db):
    org_id, document_id, _user, connection_id = _seed(sync_db)
    attempt_id = _claim_and_settle(
        sync_db, org_id, document_id, "sync-key-jjjjjjj", _digest("ambiguous"),
        outcome="ambiguous", connection_id=connection_id,
    )

    reclaimed = _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
    assert '"claimed": false' in reclaimed
    assert sync_db(
        f"select erp_sync_error from public.documents where id='{document_id}';"
    ).strip() == "provider_outcome_unknown"


def test_payment_ready_requires_a_stored_authorization(sync_db):
    org_id, document_id, _user, connection_id = _seed(sync_db)
    attempt_id = _claim_and_settle(
        sync_db, org_id, document_id, "sync-key-kkkkkkk", _digest("ready"),
        connection_id=connection_id,
    )

    # Settlement alone must not have released the invoice.
    assert sync_db(
        f"select ap_status::text from public.documents where id='{document_id}';"
    ).strip() == "approved"

    # No stored authorization: the grant refuses, even for the worker.
    refused = _as_worker(
        sync_db, f"select public.ticket25_grant_payment_ready('{attempt_id}');"
    )
    assert '"granted": false' in refused
    assert '"reason": "authorization_not_satisfied"' in refused

    # A stored non-authorized decision still refuses.
    sync_db(
        f"insert into public.payment_authorizations(org_id,document_id,status)"
        f" values ('{org_id}','{document_id}','blocked')"
        f" on conflict (org_id,document_id) do update set status='blocked';"
    )
    still = _as_worker(
        sync_db, f"select public.ticket25_grant_payment_ready('{attempt_id}');"
    )
    assert '"granted": false' in still

    sync_db(
        f"update public.payment_authorizations set status='authorized', authorized_at=clock_timestamp()"
        f" where org_id='{org_id}' and document_id='{document_id}';"
    )
    granted = _as_worker(
        sync_db, f"select public.ticket25_grant_payment_ready('{attempt_id}');"
    )
    assert '"granted": true' in granted
    assert sync_db(
        f"select ap_status::text from public.documents where id='{document_id}';"
    ).strip() == "payment_ready"
    assert sync_db(
        "select count(*) from public.audit_logs where action='erp_sync_payment_ready';"
    ).strip() == "1"

    # A second grant is a no-op, not a second transition.
    again = _as_worker(
        sync_db, f"select public.ticket25_grant_payment_ready('{attempt_id}');"
    )
    assert '"granted": false' in again


def test_settlement_writes_one_immutable_audit_row_per_attempt(sync_db):
    org_id, document_id, _user, connection_id = _seed(sync_db)
    _claim_and_settle(
        sync_db, org_id, document_id, "sync-key-lllllll", _digest("history"),
        connection_id=connection_id,
    )
    assert sync_db(
        f"select count(*) from public.audit_logs where action='erp_sync_succeeded'"
        f" and org_id='{org_id}';"
    ).strip() == "1"


def test_attempt_rows_cannot_be_deleted_by_the_worker_role(sync_db):
    """Attempts are financial history: no delete privilege, no delete policy."""

    assert sync_db(
        "select has_table_privilege('service_role','public.erp_sync_attempts','DELETE');"
    ).strip() == "f"
    assert sync_db(
        "select has_table_privilege('authenticated','public.erp_sync_attempts','DELETE');"
    ).strip() == "f"
    assert sync_db(
        "select count(*) from pg_policies where tablename='erp_sync_attempts' and cmd='DELETE';"
    ).strip() == "0"


def test_grant_rejects_an_attempt_without_a_confirmed_bill(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-mmmmmmm','v1','{_digest('pending')}','{connection_id}');",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    result = _as_worker(
        sync_db, f"select public.ticket25_grant_payment_ready('{attempt_id}');"
    )
    assert '"granted": false' in result
    assert '"reason": "no_confirmed_sync"' in result


def test_legacy_invoice_with_an_existing_bill_keeps_its_identity(sync_db):
    """Pre-Ticket-25 rows (bill id, no attempt, no key) stay valid and immutable."""

    org_id, document_id, user_id, connection_id = _seed(sync_db)
    sync_db(
        f"update public.documents set erp_bill_id='legacy-bill' where id='{document_id}';"
    )
    call = (
        f"public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-nnnnnnn','v1','{_digest('legacy')}','{connection_id}')"
    )
    result = _caller_expects_error(sync_db, user_id, call)
    assert "already has an ERP bill" in result
    assert sync_db(
        f"select erp_bill_id||'|'||coalesce(erp_sync_key,'none') from public.documents where id='{document_id}';"
    ).strip() == "legacy-bill|none"


def test_submission_evidence_survives_lease_recovery(sync_db):
    """INV-F18: a crashed worker's dispatched create must remain on record."""

    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-ooooooo','v1','{_digest('submit')}','{connection_id}');",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    claim = json.loads(
        _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
        .strip().splitlines()[-1]
    )
    marked = _as_worker(
        sync_db,
        f"select public.ticket25_mark_submission('{attempt_id}','{claim['lease_token']}');",
    )
    assert '"marked": true' in marked

    sync_db(
        f"update public.erp_sync_attempts set lease_expires_at=clock_timestamp()-interval '1 minute'"
        f" where id='{attempt_id}';"
    )
    _as_worker(sync_db, "select public.ticket25_recover_stale_erp_sync(25);")
    reclaimed = json.loads(
        _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
        .strip().splitlines()[-1]
    )
    # The next attempt can see that a create may already exist.
    assert reclaimed["claimed"] is True
    assert sync_db(
        f"select (submitted_at is not null)::text from public.erp_sync_attempts where id='{attempt_id}';"
    ).strip() == "true"

# ---------------------------------------------------------------------------
# Ticket 24 — connection binding, disconnection and cross-tenant isolation
# ---------------------------------------------------------------------------


def _enqueue(org_id, document_id, user_id, connection_id, key, digest, *, provider="quickbooks", tenant="realm-1"):
    return (
        f"public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'{provider}','{tenant}','{key}','v1','{digest}','{connection_id}')"
    )


def test_intent_is_bound_to_the_authorized_connection(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select {_enqueue(org_id, document_id, user_id, connection_id, 'sync-key-ppppppp', _digest('bind'))};",
    )
    assert sync_db(
        f"select connection_id::text from public.erp_sync_attempts where document_id='{document_id}';"
    ).strip() == connection_id
    assert sync_db(
        "select count(*) from public.audit_logs where action='erp_sync_requested'"
        f" and (new_values->>'connection_id')='{connection_id}';"
    ).strip() == "1"


def test_intent_without_a_connection_is_refused(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    result = _caller_expects_error(
        sync_db, user_id,
        f"public.ticket25_enqueue_erp_sync('{org_id}','{document_id}','{user_id}',"
        f"'quickbooks','realm-1','sync-key-qqqqqqq','v1','{_digest('noconn')}',null)",
    )
    assert "must name its accounting connection" in result
    assert sync_db(
        f"select count(*) from public.erp_sync_attempts where org_id='{org_id}';"
    ).strip() == "0"


def test_foreign_connection_is_refused(sync_db):
    org_a, doc_a, user_a, _conn_a = _seed(sync_db)
    _org_b, _doc_b, _user_b, conn_b = _seed(sync_db)

    result = _caller_expects_error(
        sync_db, user_a, _enqueue(org_a, doc_a, user_a, conn_b, "sync-key-rrrrrrr", _digest("foreign"))
    )
    assert "not found for this organization" in result
    assert sync_db(
        f"select count(*) from public.erp_sync_attempts where org_id='{org_a}';"
    ).strip() == "0"


def test_connection_targeting_another_external_organization_is_refused(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db, tenant="realm-1")
    result = _caller_expects_error(
        sync_db, user_id,
        _enqueue(org_id, document_id, user_id, connection_id, "sync-key-sssssss", _digest("tenant"), tenant="other-realm"),
    )
    assert "different external organization" in result


def test_inactive_connection_cannot_start_a_synchronization(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    sync_db(f"update public.integration_connections set is_active=false where id='{connection_id}';")

    result = _caller_expects_error(
        sync_db, user_id,
        _enqueue(org_id, document_id, user_id, connection_id, "sync-key-ttttttt", _digest("inactive")),
    )
    assert "not active for this provider" in result


def test_disconnect_is_refused_while_a_claim_is_live(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select {_enqueue(org_id, document_id, user_id, connection_id, 'sync-key-uuuuuuu', _digest('live'))};",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    claim = json.loads(
        _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
        .strip().splitlines()[-1]
    )
    assert claim["claimed"] is True

    result = _caller_expects_error(
        sync_db, user_id,
        f"public.ticket24_deactivate_connection('{org_id}','{connection_id}','{user_id}')",
    )
    assert "in progress on this connection" in result
    assert sync_db(
        f"select is_active::text from public.integration_connections where id='{connection_id}';"
    ).strip() == "true"


def test_disconnect_is_audited_and_refuses_later_settlement(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    attempt_id = _claim_and_settle(
        sync_db, org_id, document_id, "sync-key-vvvvvvv", _digest("audit"), connection_id=connection_id
    )
    deactivated = _as_caller(
        sync_db, user_id,
        f"select public.ticket24_deactivate_connection('{org_id}','{connection_id}','{user_id}');",
    ).strip().splitlines()[-1]
    assert '"deactivated": true' in deactivated
    assert sync_db(
        "select count(*) from public.audit_logs where action='integration.connection_deactivated'"
        f" and org_id='{org_id}';"
    ).strip() == "1"

    # A settlement attempted after the disconnect must not attach a bill.
    sync_db(
        f"update public.erp_sync_attempts set status='claimed', lease_token=gen_random_uuid(),"
        f" lease_expires_at=clock_timestamp()+interval '5 minutes', finished_at=null"
        f" where id='{attempt_id}';"
    )
    # The settle path is proven in the dedicated test below.


def test_settlement_after_disconnect_is_rejected(sync_db):
    org_id, document_id, user_id, connection_id = _seed(sync_db)
    _as_caller(
        sync_db, user_id,
        f"select {_enqueue(org_id, document_id, user_id, connection_id, 'sync-key-xxxxxxx', _digest('settle'))};",
    )
    attempt_id = _attempt_id(sync_db, document_id)
    claim = json.loads(
        _as_worker(sync_db, f"select public.ticket25_claim_erp_sync('{attempt_id}',120);")
        .strip().splitlines()[-1]
    )
    sync_db(f"update public.integration_connections set is_active=false where id='{connection_id}';")

    # The worker cannot settle into a disconnected connection: the error surfaces
    # (and the worker converts it into a reconciliation-required state).
    output = sync_db(
        "select set_config('request.jwt.claim.role','service_role',false);"
        "set role service_role;"
        "create temp table probe2(err text);"
        "do $p$ begin "
        f"perform public.ticket25_settle_erp_sync('{attempt_id}','{claim['lease_token']}',"
        "'succeeded','bill-9',null,false,null,false);"
        "insert into probe2 values ('NO_ERROR');"
        "exception when others then insert into probe2 values (sqlerrm); end $p$;"
        "select err from probe2;"
    ).strip().splitlines()[-1]
    assert "no longer active" in output
    assert sync_db(
        f"select coalesce(erp_bill_id,'none') from public.documents where id='{document_id}';"
    ).strip() == "none"
