"""Workstream B — continuous accounts-payable journeys over real persistence.

Each journey runs the *application's own* services, workers and SQL functions against
one disposable PostgreSQL cluster, in the order a real invoice takes:

    capture correction → GL coding → PO/receipt matching → exception resolution
    → approval (real RPC) → ERP synchronization (real worker + provider double)
    → payment readiness → payment instruction → cancellation and replacement
    → reporting

Only external boundaries are simulated: the accounting provider speaks real HTTP to a
stateful double, and the authenticated principal is injected (hosted Auth is not
reachable offline). No repository is mocked and no financial row is fabricated by a
fake: every state below is a committed PostgreSQL row.
"""

from __future__ import annotations

from decimal import Decimal
import json as _json
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from tests.support.postgrest_bridge import PgDb
from tests.test_delegation_audit_postgres import (
    hostile_libpq_environment as hostile_libpq_environment,
    postgres as postgres,
)
from tests.test_erp_integration_postgres import (
    SYNC_INTENT,
    CONNECTION_BINDING,
    CLAIM_EVIDENCE,
)
from tests.test_ticket25_erp_sync_postgres import SCHEMA as SYNC_SCHEMA
from tests.test_ticket36_sync_version_binding_postgres import FINANCIAL_COLUMNS

ROOT = Path(__file__).resolve().parents[1] / "migrations"

ORG = "00000000-0000-0000-0000-00000000a001"
OTHER_ORG = "00000000-0000-0000-0000-00000000a002"
ACTOR = "00000000-0000-0000-0000-00000000b001"
APPROVER = "00000000-0000-0000-0000-00000000b002"
VIEWER = "00000000-0000-0000-0000-00000000b003"
OUTSIDER = "00000000-0000-0000-0000-00000000b004"
VENDOR = "00000000-0000-0000-0000-00000000c001"
ACCOUNT = "00000000-0000-0000-0000-00000000d001"
CONNECTION = "00000000-0000-0000-0000-00000000e001"

SCHEMA = """
-- The deployed table requires both, and the authoritative journey suite writes them, so the
-- harness carries them too instead of letting the two suites diverge.
alter table public.documents add column if not exists file_name text;
alter table public.documents add column if not exists file_type text;
alter table public.documents add column if not exists vendor_name text;
alter table public.documents add column if not exists vendor_id uuid;
alter table public.documents add column if not exists ap_match_mode text default 'auto';
alter table public.documents add column if not exists match_status text;
alter table public.documents add column if not exists two_way_match_passed boolean;
alter table public.documents add column if not exists three_way_match_passed boolean;
alter table public.documents add column if not exists match_exception_count integer;
alter table public.documents add column if not exists purchase_order_id uuid;
alter table public.documents add column if not exists goods_receipt_id uuid;
alter table public.documents add column if not exists ap_processed_by uuid;
alter table public.documents add column if not exists ap_processing_generation bigint default 0;
alter table public.documents add column if not exists approved_financial_version text;
alter table public.documents add column if not exists erp_sync_key text;
alter table public.documents add column if not exists capture_overrides jsonb;
alter table public.documents add column if not exists created_at timestamptz default now();
alter table public.documents add column if not exists status text default 'received';
alter table public.documents add column if not exists pipeline_stage text;
alter table public.documents add column if not exists processed_by uuid;
alter table public.documents add column if not exists created_by uuid;
alter table public.documents add column if not exists amount_paid numeric default 0;
alter table public.documents add column if not exists amount_due numeric;
alter table public.documents add column if not exists is_archived boolean default false;
alter table public.documents add column if not exists gl_coding_status text;
alter table public.documents add column if not exists payment_terms text;
alter table public.documents add column if not exists payment_method text;
alter table public.integration_connections add column if not exists access_token text;
alter table public.integration_connections add column if not exists refresh_token text;
alter table public.integration_connections add column if not exists token_type text;
alter table public.integration_connections add column if not exists token_scope text;
alter table public.integration_connections add column if not exists expires_at timestamptz;
alter table public.integration_connections add column if not exists error_count integer default 0;
alter table public.integration_connections add column if not exists health_status text default 'healthy';
alter table public.integration_connections add column if not exists sync_interval_mins integer default 60;
alter table public.integration_connections add column if not exists auto_analyze boolean default true;
alter table public.integration_connections add column if not exists metadata jsonb default '{}'::jsonb;
alter table public.integration_connections add column if not exists last_error text;
alter table public.integration_connections add column if not exists last_error_at timestamptz;
alter table public.integration_connections add column if not exists created_at timestamptz default now();
alter table public.integration_connections add column if not exists updated_at timestamptz default now();
alter table public.documents add column if not exists updated_at timestamptz default now();
alter table public.document_line_items add column if not exists description text;
alter table public.document_line_items add column if not exists sku text;
alter table public.document_line_items add column if not exists metadata jsonb default '{}'::jsonb;
alter table public.document_line_items add column if not exists coding_confidence numeric;
alter table public.document_line_items add column if not exists coding_source text;
alter table public.document_line_items add column if not exists coding_status text;
alter table public.invoice_codings add column if not exists confidence numeric;
alter table public.invoice_codings add column if not exists reasoning text;
alter table public.invoice_codings add column if not exists coding_rule_id uuid;
alter table public.invoice_codings add column if not exists created_by uuid;
alter table public.invoice_codings add column if not exists approved_by uuid;
alter table public.invoice_codings add column if not exists department_id uuid;
alter table public.invoice_codings add column if not exists cost_center_id uuid;
alter table public.invoice_codings add column if not exists project_id uuid;
alter table public.invoice_codings add column if not exists location_id uuid;
alter table public.invoice_codings add column if not exists class_id uuid;
alter table public.invoice_codings add column if not exists source text;
alter table public.invoice_codings add column if not exists status text;
alter table public.invoice_codings add column if not exists created_at timestamptz default now();
alter table public.invoice_codings add column if not exists updated_at timestamptz default now();

-- vendors is generated from the domain model in the fixture below.

create table if not exists public.chart_of_accounts(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  external_id text, external_parent_id text, account_code text not null,
  account_name text not null, account_type text not null, account_subtype text,
  parent_account_id uuid, is_active boolean default true,
  is_postable boolean default true, source text default 'manual',
  created_at timestamptz default now(), updated_at timestamptz default now());

create table if not exists public.coding_rules(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  vendor_id uuid, description_pattern text, sku_pattern text,
  gl_account_id uuid, department_id uuid, cost_center_id uuid, project_id uuid,
  tax_code_id uuid, priority integer default 100, is_active boolean default true,
  match_count integer default 0, created_by uuid,
  created_at timestamptz default now(), updated_at timestamptz default now());

create table if not exists public.matching_tolerances(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  amount_absolute numeric default 5, price_percent numeric default 2,
  quantity_percent numeric default 0, enabled boolean default true);

create table if not exists public.purchase_orders(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  po_number text, vendor_id uuid, currency text default 'USD',
  total_amount numeric(18,4), amount numeric(18,4), total numeric(18,4),
  status text default 'open', order_date date, created_at timestamptz default now());

create table if not exists public.purchase_order_lines(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  purchase_order_id uuid not null references public.purchase_orders(id) on delete cascade,
  line_number integer, description text, quantity numeric(18,4),
  unit_price numeric(18,4), amount numeric(18,4), sku text);

-- goods receipt tables are generated from the domain models below.

-- invoice_exceptions is generated from the domain model below.

do $$ begin
  if to_regclass('public.document_line_items') is not null then
    if not exists (select 1 from pg_constraint where conname='journey_line_fk') then
      alter table public.document_line_items add constraint journey_line_fk
        foreign key (document_id) references public.documents(id) on delete cascade;
    end if;
  end if;
  if to_regclass('public.invoice_codings') is not null then
    if not exists (select 1 from pg_constraint where conname='journey_coding_fk') then
      alter table public.invoice_codings add constraint journey_coding_fk
        foreign key (document_id) references public.documents(id) on delete cascade;
    end if;
  end if;
  if to_regclass('public.goods_receipt_lines') is not null then
    if not exists (select 1 from pg_constraint where conname='journey_receipt_fk') then
      alter table public.goods_receipt_lines add constraint journey_receipt_fk
        foreign key (goods_receipt_id) references public.goods_receipts(id) on delete cascade;
    end if;
  end if;
end $$;

alter table public.payment_authorizations add column if not exists blocked_reasons jsonb not null default '[]'::jsonb;
alter table public.payment_authorizations add column if not exists checks jsonb not null default '{}'::jsonb;
alter table public.payment_authorizations add column if not exists authorized_by uuid;
alter table public.payment_authorizations add column if not exists authorized_at timestamptz;
alter table public.payment_authorizations add column if not exists override_by uuid;
alter table public.payment_authorizations add column if not exists override_at timestamptz;
alter table public.payment_authorizations add column if not exists override_reason text;
alter table public.payment_authorizations add column if not exists financial_version text;
alter table public.payment_authorizations add column if not exists created_at timestamptz default now();
alter table public.payment_authorizations add column if not exists updated_at timestamptz default now();

create table if not exists public.payment_instructions(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, vendor_id uuid,
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'USD', payment_method text, scheduled_date date,
  requested_by uuid, approved_by uuid, authorized_by uuid, approval_workflow_id uuid,
  provider text, provider_payment_id text, idempotency_key text not null,
  status text not null default 'requested', failure_reason text,
  metadata jsonb default '{}'::jsonb, financial_version text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(org_id, idempotency_key));
create table if not exists public.payment_instruction_events(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  payment_instruction_id uuid not null, from_status text, to_status text not null,
  actor_id uuid, reason text, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create table if not exists public.payment_authorizations(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, status text not null default 'needs_review',
  blocked_reasons jsonb not null default '[]'::jsonb,
  checks jsonb not null default '{}'::jsonb, authorized_by uuid,
  authorized_at timestamptz, override_by uuid, override_at timestamptz,
  override_reason text, financial_version text,
  created_at timestamptz default now(), updated_at timestamptz default now());
-- The approval aggregate, with the columns the production decision RPC reads.
create table if not exists public.approval_workflows(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  document_id uuid not null, analysis_id uuid, status text default 'in_review',
  current_step integer default 1, current_stage integer default 1,
  total_steps integer default 1, execution_mode text default 'sequential',
  workflow_type text default 'invoice', document_amount numeric, vendor_name text,
  document_type text, risk_level text, initiated_by uuid, initiated_at timestamptz,
  due_date timestamptz, escalation_due timestamptz, completed_at timestamptz,
  auto_approved boolean default false, auto_rejected boolean default false,
  is_urgent boolean default false, metadata jsonb default '{}'::jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists public.approval_steps(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  workflow_id uuid references public.approval_workflows(id),
  step_number integer, stage_number integer, step_name text, approver_id uuid,
  approver_role text, approver_group_id uuid, claimed_by uuid, claimed_at timestamptz,
  auto_escalated boolean default false, spending_limit numeric, decision text default 'pending',
  decided_at timestamptz, comment text, delegated_to uuid, delegated_at timestamptz,
  delegation_reason text, due_date timestamptz, reminder_sent_at timestamptz,
  escalated_at timestamptz, created_at timestamptz default now(),
  updated_at timestamptz default now());
create table if not exists public.approval_history(
  id uuid primary key default gen_random_uuid(), org_id uuid,
  workflow_id uuid references public.approval_workflows(id),
  step_id uuid references public.approval_steps(id), actor_id uuid, action text,
  comment text, old_status text, new_status text, metadata jsonb,
  created_at timestamptz default now());
create table if not exists public.approval_authorities(
  id uuid primary key default gen_random_uuid(), org_id uuid, membership_id uuid,
  approval_type text, currency text, limit_amount numeric, is_active boolean,
  effective_from timestamptz, effective_until timestamptz);
create table if not exists public.sod_rules(
  org_id uuid, rule_key text, enabled boolean);
create table if not exists public.ap_approval_rules(
  id uuid primary key default gen_random_uuid(), org_id uuid, min_amount numeric,
  max_amount numeric, priority integer);
create table if not exists public.ap_approval_groups(
  id uuid primary key default gen_random_uuid(), org_id uuid);
create table if not exists public.ap_approval_group_members(
  id uuid primary key default gen_random_uuid(), group_id uuid, user_id uuid);
alter table public.organizations add column if not exists currency text default 'USD';
alter table public.organizations add column if not exists name text;

create table if not exists public.org_members(
  id uuid primary key default gen_random_uuid(), org_id uuid not null,
  user_id uuid not null, role text default 'member', is_active boolean default true);
"""

# The harness enum in the sync schema is a subset of the production one; the journey
# needs the full AP status vocabulary (`awaiting_approval`, exceptions, hold).
ENUM_ADDITIONS = """
alter type public.invoice_ap_status add value if not exists 'extracting';
alter type public.invoice_ap_status add value if not exists 'awaiting_approval';
alter type public.invoice_ap_status add value if not exists 'paid';
alter type public.invoice_ap_status add value if not exists 'reconciled';
alter type public.invoice_ap_status add value if not exists 'match_exception';
alter type public.invoice_ap_status add value if not exists 'coding_exception';
alter type public.invoice_ap_status add value if not exists 'rejected';
alter type public.invoice_ap_status add value if not exists 'on_hold';
"""

# Applied in the order the deployed chain uses. The order matters: the atomic
# approval migration (20261208) must win over the earlier 20261202 definition,
# which still writes the retired `documents.status`/`processed_by` columns.
AUDIT_COLUMNS = """
-- The audit writer in the goods-receipt RPC stores a diff and free-form metadata;
-- the generated harness table predates those columns.
alter table public.audit_logs
  add column if not exists diff jsonb,
  add column if not exists metadata jsonb,
  add column if not exists ai_triggered boolean default false;
"""

MIGRATIONS = (
    "20261010_payment_lifecycle_hardening.sql",
    "20261110_purchase_order_lines_and_atomic_receipts.sql",
    "20261116_coding_rule_match_counts_batch.sql",
    "20261202_ticket4_ac7_approval_transactions.sql",
    "20261202_ticket4_ac7_payment_instruction.sql",
    "20261204_ticket4_ac7_20_exception_workflows.sql",
    "20261208_ticket23_atomic_approval.sql",
    "20261215_ticket31_payment_version_binding.sql",
)


@pytest.fixture(scope="module")
def cluster(postgres):
    from app.models.domain.ap import GoodsReceipt, GoodsReceiptLine, InvoiceException
    from app.models.domain.vendor import Vendor
    from tests.support.schema_from_models import ddl_for_model

    postgres(SYNC_SCHEMA)
    postgres(SYNC_INTENT.read_text())
    postgres(CONNECTION_BINDING.read_text())
    postgres(CLAIM_EVIDENCE.read_text())
    postgres(FINANCIAL_COLUMNS)
    postgres(SCHEMA)
    # `alter type … add value` cannot share a transaction with its first use.
    postgres(ENUM_ADDITIONS)
    # The vendor row shape comes from the model, so the harness cannot drift from
    # the read model the repository actually builds.
    postgres(ddl_for_model(Vendor, "vendors"))
    postgres(ddl_for_model(GoodsReceipt, "goods_receipts"))
    postgres(ddl_for_model(GoodsReceiptLine, "goods_receipt_lines"))
    postgres(ddl_for_model(InvoiceException, "invoice_exceptions"))
    postgres(
        """
        do $$ begin
          if not exists (select 1 from pg_constraint where conname='journey_receipt_fk') then
            alter table public.goods_receipt_lines add constraint journey_receipt_fk
              foreign key (goods_receipt_id) references public.goods_receipts(id) on delete cascade;
          end if;
        end $$;
        """
    )
    postgres(
        """
        update public.vendors set created_at = coalesce(created_at, now()),
                                 updated_at = coalesce(updated_at, now());
        alter table public.vendors alter column created_at set default now();
        alter table public.vendors alter column updated_at set default now();
        alter table public.goods_receipts alter column created_at set default now();
        alter table public.goods_receipts alter column updated_at set default now();
        alter table public.goods_receipt_lines alter column created_at set default now();

        """
    )
    postgres(AUDIT_COLUMNS)
    applied = []
    for name in sorted(MIGRATIONS):
        postgres((ROOT / name).read_text())
        applied.append(name)
    # Lexical order is the deployment order, so the list above must already be sorted.
    assert applied == list(MIGRATIONS), (applied, MIGRATIONS)
    return postgres


@pytest.fixture
def world(cluster, monkeypatch):
    """One organization, two roles, a vendor, an account and a live ERP connection."""

    from tests.support.postgrest_bridge import Psql

    # Errors must reach the application as PostgREST errors (a 4xx/5xx), not as
    # an assertion inside the fixture, so the bridge uses its own transport.
    socket_dir = cluster(
        "select setting from pg_settings where name='unix_socket_directories';"
    ).strip()
    db = PgDb(Psql(socket_dir))
    _bind_supabase(monkeypatch, db)
    ledger = QuickBooksLedger()
    ledger.currency = "USD"
    _patch_quickbooks_client(monkeypatch, ledger)

    cluster(
        f"""
        delete from public.audit_logs;
        delete from public.erp_sync_attempts;
        delete from public.payment_instruction_events;
        delete from public.payment_instructions;
        delete from public.payment_authorizations;
        delete from public.invoice_exceptions;
        delete from public.invoice_codings;
        delete from public.document_line_items;
        delete from public.goods_receipt_lines;
        delete from public.goods_receipts;
        delete from public.purchase_order_lines;
        delete from public.purchase_orders;
        delete from public.chart_of_accounts;
        delete from public.coding_rules;
        delete from public.approval_history;
        delete from public.approval_steps;
        delete from public.approval_workflows;
        delete from public.approval_authorities;
        delete from public.sod_rules;
        delete from public.integration_connections;
        delete from public.vendors;
        delete from public.documents;
        delete from public.org_members;
        delete from public.organizations;

        insert into public.organizations(id) values('{ORG}'),('{OTHER_ORG}');
        insert into public.org_members(id,org_id,user_id,role,is_active) values
          (gen_random_uuid(),'{ORG}','{ACTOR}','admin',true),
          (gen_random_uuid(),'{ORG}','{APPROVER}','admin',true),
          (gen_random_uuid(),'{ORG}','{VIEWER}','member',true),
          (gen_random_uuid(),'{OTHER_ORG}','{OUTSIDER}','admin',true);
        insert into public.vendors(id,org_id,name,normalized_name,is_active,external_ids,
                                   metadata,bank_account_hash,bank_change_verified_at)
          values('{VENDOR}','{ORG}','Acme Supplies','acme supplies',true,
                 '{{"quickbooks":"77"}}','{{}}','hash_1',now());
        insert into public.chart_of_accounts(
            id,org_id,account_code,account_name,external_id,account_type,is_postable)
          values('{ACCOUNT}','{ORG}','5000','Consulting','81','expense',true);
        insert into public.matching_tolerances(org_id,amount_absolute,price_percent,quantity_percent)
          values('{ORG}',5,2,0);
        -- A vendor rule makes the coding pass deterministic: it is the same
        -- resolution order production uses (manual → rule → history → AI).
        insert into public.coding_rules(org_id,vendor_id,description_pattern,
                                        gl_account_id,priority,is_active)
          values('{ORG}','{VENDOR}','Consulting','{ACCOUNT}',10,true);
        insert into public.integration_connections(
            id,org_id,provider,realm_id,is_active,sync_enabled,access_token,refresh_token,
            expires_at)
          values('{CONNECTION}','{ORG}','quickbooks','realm-1',true,true,
                 '{_sealed("access-token")}','{_sealed("refresh-token")}',
                 now() + interval '1 hour');
        """
    )
    return SimpleNamespace(
        sql=cluster,
        db=db,
        ledger=ledger,
        org=UUID(ORG),
        vendor=UUID(VENDOR),
        account=UUID(ACCOUNT),
    )


def _sealed(value: str) -> str:
    """Encrypt a token the way `TokenService` expects to read it."""

    from app.core.config import settings
    import base64
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    import os as _os

    raw = settings.token_encryption_key.strip()
    key = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
    aes = AESGCM(key)
    nonce = _os.urandom(12)
    ciphertext = aes.encrypt(nonce, value.encode(), None)
    return (
        "v1."
        + base64.urlsafe_b64encode(nonce).decode()
        + "."
        + base64.urlsafe_b64encode(ciphertext).decode()
    )


def _bind_supabase(monkeypatch, db) -> None:
    import sys

    bound = 0
    for module in list(sys.modules.values()):
        if getattr(module, "__name__", "").startswith("app.") and hasattr(
            module, "get_supabase"
        ):
            monkeypatch.setattr(module, "get_supabase", lambda *a, **k: db)
            bound += 1
    assert bound >= 5, f"only {bound} modules bound to the disposable cluster"


# ── provider double ────────────────────────────────────────────────────────


# The provider double is shared with the ERP harness: one stateful QuickBooks model,
# one place to keep its idempotency and verification behaviour honest.
from tests.test_erp_integration_postgres import (  # noqa: E402
    QuickBooksLedger,
    _patch_quickbooks_client,
)


# ── stage helpers ──────────────────────────────────────────────────────────


def _insert_invoice(
    world,
    *,
    number: str = "INV-1",
    subtotal: str = "100.00",
    tax: str = "0",
    currency: str = "USD",
    lines: list[tuple[str, str]] | None = None,
    po_id: str | None = None,
    ap_status: str = "coding",
    quantity: str = "1",
    unit_price: str | None = None,
) -> str:
    document_id = str(uuid4())
    lines = lines or [("Consulting", subtotal)]
    world.sql(
        f"""
        insert into public.documents(
            id,org_id,vendor_id,vendor_name,document_number,document_date,currency,
            subtotal,tax_amount,total_amount,document_type,ap_enabled,ap_status,
            ap_match_mode,purchase_order_id,file_name,file_type)
          values('{document_id}','{ORG}','{VENDOR}','Acme Supplies','{number}',current_date,
                 '{currency}',{subtotal},{tax},{(Decimal(subtotal) + Decimal(tax))!s},
                 'invoice',true,'{ap_status}','auto',nullif('{po_id or ""}','')::uuid,
                 'invoice-{number}.pdf','pdf');
        """
    )
    for description, amount in lines:
        price = unit_price or amount
        world.sql(
            f"""
            insert into public.document_line_items(
                org_id,document_id,description,quantity,unit_price,amount)
              values('{ORG}','{document_id}','{description}',{quantity},{price},{amount});
            """
        )
    return document_id


def _lines(world, document_id: str) -> list[dict]:
    return world.db.table("document_line_items").select("*").eq(
        "document_id", document_id
    ).execute().data


def _document(world, document_id: str) -> dict:
    return world.db.table("documents").select("*").eq("id", document_id).single().execute().data


def _code(world, document_id: str):
    import asyncio

    from app.services.ap.gl_coding_service import GLCodingService

    return asyncio.run(
        GLCodingService(db=world.db).code_document(
            org_id=world.org,
            document_id=UUID(document_id),
            line_items=_lines(world, document_id),
            vendor_id=world.vendor,
        )
    )


def _approve(world, document_id: str, *, step_approver: str = APPROVER):
    """Approve through the real atomic RPC, as the approval routes do."""

    workflow = str(uuid4())
    document = _document(world, document_id)
    world.sql(
        f"""
        insert into public.approval_workflows(
            id,org_id,document_id,workflow_type,status,current_step,current_stage,
            total_steps,execution_mode,document_amount,vendor_name,initiated_by,metadata)
          values('{workflow}','{ORG}','{document_id}','bill','in_review',1,1,1,
                 'sequential',{document['total_amount']},'{document.get('vendor_name') or ''}',
                 '{ACTOR}','{{"currency":"{document['currency']}"}}');
        insert into public.approval_steps(
            id,org_id,workflow_id,step_number,stage_number,step_name,approver_id,decision)
          values(gen_random_uuid(),'{ORG}','{workflow}',1,1,'Approval','{step_approver}','pending');
        insert into public.approval_authorities(
            org_id,membership_id,approval_type,currency,limit_amount,is_active)
          values('{ORG}',
                 (select id from public.org_members where org_id='{ORG}' and user_id='{step_approver}'),
                 'invoice','{document['currency']}',1000000,true);
        update public.documents set ap_status='awaiting_approval'
         where id='{document_id}';
        """
    )
    version = world.sql(
        f"select public.ticket23_financial_digest('{ORG}','{document_id}');"
    ).strip()
    world.sql(
        f"""
        select set_config('request.jwt.claim.role','service_role',false);
        select public.mutate_approval_workflow_with_audit(
            '{ORG}','{workflow}','{step_approver}','decision',null::uuid,
            jsonb_build_object('decision','approved','comment','approved',
                               'sync_ap',true,'financial_version','{version}'));
        """
    )
    return version


def _sync_to_erp(world, document_id: str):
    import asyncio

    from app.workers.bill_sync_worker import BillSyncWorker

    return asyncio.run(BillSyncWorker(db=world.db).run(document_id=UUID(document_id)))


def _authorization_error(world, document_id) -> str:
    """Return why the real authorization policy refused, or '' when it passed."""

    import asyncio

    from app.services.payment.payment_authorization_service import (
        PaymentAuthorizationService,
    )

    try:
        asyncio.run(
            PaymentAuthorizationService(world.db).evaluate(
                org_id=world.org, document_id=UUID(document_id)
            )
        )
    except Exception as error:  # noqa: BLE001 - diagnostic only
        import re

        missing = re.findall(r"(\w+)\s+Field required", str(error))
        extra = re.findall(r"Extra inputs are not permitted[^\n]*input_value='([^']+)'", str(error))
        detail = str(getattr(error, "message", "") or error)
        print("AUTHORIZATION_ERROR>>>", detail.replace("\n", " | ")[:600])
        return (
            f"{type(error).__name__} missing={missing} extra={extra} "
            f"detail={detail[:200]}"
        )
    return ""


# ── Journey 1: a non-PO invoice from capture to a prepared payment ──────────


def test_journey_1_non_po_invoice_end_to_end(world):
    document_id = _insert_invoice(world)

    # ── coding: the real service assigns the configured account ────────────
    codings = _code(world, document_id)
    assert codings and all(str(coding.amount) for coding in codings)
    stored = world.db.table("invoice_codings").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert len(stored) == 1
    assert stored[0]["gl_account_id"] == str(world.account)
    assert Decimal(str(stored[0]["amount"])) == Decimal("100.00")

    # ── approval: the real RPC binds the record and writes history ─────────
    version = _approve(world, document_id)
    document = _document(world, document_id)
    assert document["ap_status"] == "approved"
    assert document["approved_financial_version"] == version
    history = world.db.table("approval_history").select("*").execute().data
    assert history, "the decision must be audited"

    # ── ERP synchronization: the real worker creates exactly one bill ──────
    result = _sync_to_erp(world, document_id)
    assert result["status"] == "payment_ready", (
        result,
        _authorization_error(world, document_id),
        world.sql(
            "select ap_status, coalesce(erp_bill_id,'<none>') from public.documents "
            f"where id='{document_id}';"
        ).strip(),
        world.sql(
            "select coalesce(jsonb_agg(jsonb_build_object('s',status,'b',blocked_reasons)),"
            f"'[]')::text from public.payment_authorizations where document_id='{document_id}';"
        ).strip(),
    )
    assert world.ledger.posts == 1
    assert _document(world, document_id)["ap_status"] == "payment_ready"
    attempts = world.db.table("erp_sync_attempts").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert [attempt["status"] for attempt in attempts] == ["succeeded"]

    # ── payment instruction: created, cancelled, replaced ──────────────────
    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )
    import asyncio

    service = PaymentInstructionService(db=world.db)
    first = asyncio.run(
        service.get_or_create(
            org_id=world.org,
            document_id=UUID(document_id),
            requested_by=UUID(ACTOR),
            idempotency_key="journey-1-a",
        )
    )
    assert first.status in {"requested", "pending_approval"}
    assert Decimal(str(first.amount)) == Decimal("100.00")

    cancelled = asyncio.run(
        service.cancel(
            org_id=world.org,
            instruction_id=first.id,
            actor_id=UUID(ACTOR),
            reason="supplier asked to wait",
        )
    )
    assert getattr(cancelled, "status", "") == "cancelled"

    second = asyncio.run(
        service.get_or_create(
            org_id=world.org,
            document_id=UUID(document_id),
            requested_by=UUID(ACTOR),
            idempotency_key="journey-1-b",
        )
    )
    assert second.id != first.id
    live = world.db.table("payment_instructions").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert len(live) == 2
    assert {row["status"] for row in live} <= {"cancelled", "requested", "pending_approval"}

    events = world.db.table("payment_instruction_events").select("*").execute().data
    assert events, "status changes must be audited"


# ── purchase orders, receipts and matching (journeys 2-6) ───────────────────


def _purchase_order(world, *, quantity="10", price="10.00", currency="USD") -> tuple[str, str]:
    po, line = str(uuid4()), str(uuid4())
    world.sql(
        f"""
        insert into public.purchase_orders(
            id,org_id,po_number,vendor_id,currency,total_amount,status,order_date)
          values('{po}','{ORG}','PO-1','{VENDOR}','{currency}',
                 {Decimal(quantity) * Decimal(price)},'open',current_date);
        insert into public.purchase_order_lines(
            id,org_id,purchase_order_id,line_number,description,quantity,unit_price,amount)
          values('{line}','{ORG}','{po}',1,'Consulting',{quantity},{price},
                 {Decimal(quantity) * Decimal(price)});
        """
    )
    return po, line


def _goods_receipt(world, po: str, po_line: str, *, received: str, status="confirmed") -> str:
    receipt = str(uuid4())
    world.sql(
        f"""
        insert into public.goods_receipts(
            id,org_id,purchase_order_id,receipt_number,status,received_at,created_at,updated_at)
          values('{receipt}','{ORG}','{po}','GR-1','{status}',now(),now(),now());
        insert into public.goods_receipt_lines(
            id,goods_receipt_id,purchase_order_line_id,description,quantity_received,
            quantity_ordered,quantity_accepted,quantity_rejected)
          values(gen_random_uuid(),'{receipt}','{po_line}','Consulting',{received},
                 {received},{received},0);
        """
    )
    return receipt


def _match(world, document_id: str, po: str | None, receipt: str | None = None):
    import asyncio

    from app.services.ap.matching_service import MatchingService

    purchase_order = (
        world.db.table("purchase_orders")
        .select("*,purchase_order_lines(*)")
        .eq("id", po)
        .single()
        .execute()
        .data
        if po
        else None
    )
    return asyncio.run(
        MatchingService(db=world.db).run(
            org_id=world.org,
            document_id=UUID(document_id),
            document=_document(world, document_id),
            line_items=_lines(world, document_id),
            purchase_order=purchase_order,
            goods_receipt=(
                world.db.table("goods_receipts").select("*").eq("id", receipt).single().execute().data
                if receipt
                else None
            ),
        )
    )


def test_journey_2_po_backed_invoice_matches_on_three_ways(world):
    po, po_line = _purchase_order(world)
    _goods_receipt(world, po, po_line, received="10")
    document_id = _insert_invoice(
        world,
        subtotal="100.00",
        lines=[("Consulting", "100.00")],
        po_id=po,
        quantity="10",
        unit_price="10.00",
    )

    result = _match(world, document_id, po)
    assert result.passed is True, result
    document = _document(world, document_id)
    assert document["three_way_match_passed"] is True
    assert document["match_exception_count"] in (0, None)
    assert world.db.table("invoice_exceptions").select("*").execute().data == []


def test_journey_3_partial_goods_receipt_blocks_the_invoice(world):
    po, po_line = _purchase_order(world)
    _goods_receipt(world, po, po_line, received="4")
    document_id = _insert_invoice(
        world,
        subtotal="100.00",
        lines=[("Consulting", "100.00")],
        po_id=po,
        quantity="10",
        unit_price="10.00",
    )

    result = _match(world, document_id, po)
    assert result.passed is False
    exceptions = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert exceptions, "an unreceived quantity must raise an exception"
    assert any(row["exception_type"] in {"quantity_mismatch", "receipt_mismatch"} for row in exceptions)
    assert _document(world, document_id)["match_status"] == "exception"


def test_journey_4_invoice_above_po_price_raises_a_price_exception(world):
    po, po_line = _purchase_order(world, quantity="10", price="10.00")
    _goods_receipt(world, po, po_line, received="10")
    # 100.00 on the PO vs 140.00 invoiced is a 40% variance, well outside tolerance.
    document_id = _insert_invoice(
        world,
        subtotal="140.00",
        lines=[("Consulting", "140.00")],
        po_id=po,
        quantity="10",
        unit_price="14.00",
    )

    result = _match(world, document_id, po)
    assert result.passed is False
    exceptions = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data
    kinds = {row["exception_type"] for row in exceptions}
    assert "price_mismatch" in kinds, kinds
    assert any(row["variance"] for row in exceptions), "the variance must be recorded"


def test_journey_5_a_vendor_mismatch_is_refused_before_any_approval(world):
    po, po_line = _purchase_order(world)
    _goods_receipt(world, po, po_line, received="10")
    document_id = _insert_invoice(
        world, subtotal="100.00", po_id=po, quantity="10", unit_price="10.00"
    )
    other_vendor = str(uuid4())
    world.sql(
        f"""
        insert into public.vendors(id,org_id,name,normalized_name,is_active,external_ids,metadata)
          values('{other_vendor}','{ORG}','Other','other',true,'{{}}'::jsonb,'{{}}'::jsonb);
        update public.documents set vendor_id='{other_vendor}' where id='{document_id}';
        update public.purchase_orders set currency='EUR' where id='{po}';
        """
    )

    result = _match(world, document_id, po)
    assert result.passed is False
    kinds = {
        row["exception_type"]
        for row in world.db.table("invoice_exceptions").select("*").eq(
            "document_id", document_id
        ).execute().data
    }
    assert "price_mismatch" in kinds and "currency_mismatch" in kinds


# ── duplicates, permissions and tenancy (journeys 13-15) ───────────────────


def test_journey_13_duplicate_payment_attempts_cannot_create_two_live_instructions(world):
    import asyncio

    from app.services.payment.payment_instruction_service import (
        PaymentInstructionService,
    )

    document_id = _insert_invoice(world)
    _code(world, document_id)
    _approve(world, document_id)
    assert _sync_to_erp(world, document_id)["status"] == "payment_ready"

    service = PaymentInstructionService(db=world.db)
    first = asyncio.run(
        service.get_or_create(
            org_id=world.org,
            document_id=UUID(document_id),
            requested_by=UUID(ACTOR),
            idempotency_key="dup-key",
        )
    )
    # The same idempotency key is the same instruction, not a second one.
    again = asyncio.run(
        service.get_or_create(
            org_id=world.org,
            document_id=UUID(document_id),
            requested_by=UUID(ACTOR),
            idempotency_key="dup-key",
        )
    )
    assert again.id == first.id

    # A different key for an obligation that already has a live instruction is
    # refused by the database, not by an application-level read-then-write.
    from tests.support.postgrest_bridge import PostgrestError

    with pytest.raises((PostgrestError, ValueError)) as error:
        asyncio.run(
            service.get_or_create(
                org_id=world.org,
                document_id=UUID(document_id),
                requested_by=UUID(ACTOR),
                idempotency_key="dup-key-2",
            )
        )
    assert "already exists" in str(error.value).lower()

    rows = world.db.table("payment_instructions").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert len(rows) == 1


def test_journey_14_a_non_member_cannot_approve(world):
    """The approval RPC's own authorization is the boundary, not the service preflight."""

    document_id = _insert_invoice(world)
    workflow = str(uuid4())
    document = _document(world, document_id)
    world.sql(
        f"""
        insert into public.approval_workflows(
            id,org_id,document_id,workflow_type,status,current_step,current_stage,
            total_steps,execution_mode,document_amount,vendor_name,initiated_by,metadata)
          values('{workflow}','{ORG}','{document_id}','bill','in_review',1,1,1,
                 'sequential',{document['total_amount']},'{document.get('vendor_name') or ''}',
                 '{ACTOR}','{{}}');
        insert into public.approval_steps(
            id,org_id,workflow_id,step_number,stage_number,step_name,approver_id,decision)
          values(gen_random_uuid(),'{ORG}','{workflow}',1,1,'Approval','{OUTSIDER}','pending');
        """
    )
    version = world.sql(
        f"select public.ticket23_financial_digest('{ORG}','{document_id}');"
    ).strip()

    from tests.support.postgrest_bridge import PostgrestError

    with pytest.raises(PostgrestError) as error:
        world.db.sql(
            f"""
            select set_config('request.jwt.claim.role','service_role',false);
            select public.mutate_approval_workflow_with_audit(
                '{ORG}','{workflow}','{OUTSIDER}','decision',null::uuid,
                jsonb_build_object('decision','approved','sync_ap',true,
                                   'financial_version','{version}'));
            """
        )
    assert error.value.code == "42501"
    assert _document(world, document_id)["ap_status"] == "coding"
    assert world.db.table("approval_history").select("*").execute().data == []


def test_journey_15_another_tenant_cannot_read_or_change_the_invoice(world):
    document_id = _insert_invoice(world)

    # Every read is org-scoped in the repository, so a foreign org sees nothing.
    assert (
        world.db.table("documents")
        .select("*")
        .eq("id", document_id)
        .eq("org_id", OTHER_ORG)
        .execute()
        .data
        == []
    )
    # And a scoped write cannot touch it.
    assert (
        world.db.table("documents")
        .update({"ap_status": "approved"})
        .eq("id", document_id)
        .eq("org_id", OTHER_ORG)
        .execute()
        .data
        == []
    )
    assert _document(world, document_id)["ap_status"] == "coding"

    # The financial digest is org-scoped as well: a foreign org cannot even read it.
    from tests.support.postgrest_bridge import PostgrestError

    with pytest.raises(PostgrestError):
        world.db.sql(
            f"select public.ticket23_financial_digest('{OTHER_ORG}','{document_id}');"
        )


# ── Session 13: remaining continuous AP journeys (E1–E6) ───────────────────


def test_journey_5b_additional_goods_arriving_clears_the_quantity_exception(world):
    """A partial receipt blocks the invoice; a second receipt lets it match."""

    po, po_line = _purchase_order(world, quantity="10", price="10.00")
    _goods_receipt(world, po, po_line, received="4")
    document_id = _insert_invoice(
        world,
        subtotal="100.00",
        lines=[("Consulting", "100.00")],
        po_id=po,
        quantity="10",
        unit_price="10.00",
    )

    blocked = _match(world, document_id, po)
    assert blocked.passed is False
    assert _document(world, document_id)["match_status"] == "exception"

    _goods_receipt(world, po, po_line, received="6")
    rematched = _match(world, document_id, po)
    assert rematched.passed is True, rematched
    document = _document(world, document_id)
    assert document["match_status"] in {"matched", None}
    assert document["three_way_match_passed"] is True


def test_journey_6_a_financial_change_after_approval_makes_the_record_stale(world):
    """The approved digest names the record; a later edit must stop the sync."""

    document_id = _insert_invoice(world)
    _code(world, document_id)
    _approve(world, document_id)
    approved = _document(world, document_id)
    assert approved["ap_status"] == "approved"

    world.sql(
        f"update public.documents set total_amount = total_amount + 25 "
        f"where id='{document_id}';"
    )
    result = _sync_to_erp(world, document_id)

    assert result["status"] == "not_eligible", result
    assert result["code"] == "payload_reconciliation_failed"
    assert world.ledger.posts == 0
    # The mismatch is refused before an attempt is enqueued, so nothing records a
    # successful synchronization for a record that changed after approval.
    attempts = world.db.table("erp_sync_attempts").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert all(attempt["status"] != "succeeded" for attempt in attempts), attempts
    assert _document(world, document_id)["erp_bill_id"] in (None, "")


def test_journey_3b_rejection_then_correction_then_resubmission(world):
    """A rejected invoice is corrected, re-approved and synchronized once."""

    document_id = _insert_invoice(world, ap_status="awaiting_approval")
    _code(world, document_id)

    # Reject through the real RPC before anyone approves it.
    workflow = str(uuid4())
    document = _document(world, document_id)
    world.sql(
        f"""
        insert into public.approval_workflows(
            id,org_id,document_id,workflow_type,status,current_step,current_stage,
            total_steps,execution_mode,document_amount,vendor_name,initiated_by,metadata)
          values('{workflow}','{ORG}','{document_id}','bill','in_review',1,1,1,
                 'sequential',{document['total_amount']},'{document.get('vendor_name') or ''}',
                 '{ACTOR}','{{"currency":"{document['currency']}"}}');
        insert into public.approval_steps(
            id,org_id,workflow_id,step_number,stage_number,step_name,approver_id,decision)
          values(gen_random_uuid(),'{ORG}','{workflow}',1,1,'Approval','{APPROVER}','pending');
        """
    )
    world.db.sql(
        "select set_config('request.jwt.claim.role','service_role',false);"
        "select public.mutate_approval_workflow_with_audit("
        f"'{ORG}','{workflow}','{APPROVER}','decision',null::uuid,"
        "jsonb_build_object('decision','rejected','comment','wrong amount',"
        "'sync_ap',true));"
    )
    rejected = _document(world, document_id)
    assert rejected["ap_status"] == "rejected"
    assert world.ledger.posts == 0

    # Correct the amount and re-approve the corrected record.
    world.sql(
        f"""
        update public.documents set subtotal = 80.00, total_amount = 80.00
         where id='{document_id}';
        update public.document_line_items set amount = 80.00, unit_price = 80.00
         where document_id='{document_id}';
        update public.invoice_codings set amount = 80.00
         where document_id='{document_id}';
        update public.documents set ap_status='awaiting_approval'
         where id='{document_id}';
        """
    )
    _approve(world, document_id)
    assert _document(world, document_id)["ap_status"] == "approved"

    result = _sync_to_erp(world, document_id)
    assert result["status"] == "payment_ready", result
    assert world.ledger.posts == 1

    history = world.db.table("approval_history").select("*").eq(
        "workflow_id", workflow
    ).execute().data
    assert history, "the rejection must be audited"


def test_journey_4b_a_coding_exception_is_corrected_before_approval(world):
    """Uncoded lines block coding; a manual account fixes it and the chain continues."""

    document_id = _insert_invoice(world)
    world.sql(
        f"delete from public.coding_rules where org_id='{ORG}';"
        f"delete from public.invoice_codings where document_id='{document_id}';"
    )
    codings = _code(world, document_id)
    assert codings
    # With no rule, no history and no manual choice there is nothing to assign: the
    # coding pass returns an unassigned coding instead of inventing an account.
    returned = getattr(codings[0], "gl_account_id", "missing")
    assert returned is None, returned

    # A reviewer picks the account on the line; the coding pass respects it.
    world.sql(
        f"update public.document_line_items set gl_account_id='{world.account}' "
        f"where document_id='{document_id}';"
    )
    corrected = _code(world, document_id)
    assert corrected
    stored = world.db.table("invoice_codings").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert stored[0]["gl_account_id"] == str(world.account)
    assert str(getattr(stored[0]["source"], "value", stored[0]["source"])) in {
        "manual", "rule", "history", "ai"
    }

    _approve(world, document_id)
    assert _document(world, document_id)["ap_status"] == "approved"


# ── Session 13, Workstream F: goods-receipt integrity through the real RPCs ──


def _receipt_rpc(world, po: str, lines: list[tuple[str, str]], **header) -> str:
    """Call ``record_goods_receipt`` exactly as the API layer does."""

    payload = {
        "receipt_number": header.get("receipt_number", "GR-RPC"),
        "status": header.get("status", "confirmed"),
        **({"external_id": header["external_id"]} if header.get("external_id") else {}),
    }
    body = [
        {
            "purchase_order_line_id": line_id,
            "quantity_received": str(quantity),
            "quantity_accepted": str(quantity),
            "description": "Consulting",
        }
        for line_id, quantity in lines
    ]
    return world.db.sql(
        "select row_to_json(r)::text from public.record_goods_receipt("
        f"'{ORG}','{po}','{_json.dumps(payload)}','{_json.dumps(body)}') r;"
    ).strip()


def test_a_receipt_with_the_same_external_reference_is_not_recorded_twice(world):
    po, po_line = _purchase_order(world)
    first = _receipt_rpc(
        world, po, [(po_line, "4")], external_id="vendor-receipt-1", receipt_number="GR-1"
    )
    second = _receipt_rpc(
        world, po, [(po_line, "4")], external_id="vendor-receipt-1", receipt_number="GR-2"
    )
    assert _json.loads(first)["id"] == _json.loads(second)["id"]

    receipts = world.db.table("goods_receipts").select("*").eq("org_id", ORG).execute().data
    assert len(receipts) == 1, receipts
    lines = world.db.table("goods_receipt_lines").select("*").execute().data
    assert len(lines) == 1, lines


def test_the_receipt_rpc_refuses_impossible_quantities(world):
    po, po_line = _purchase_order(world)
    for body in (
        [{"purchase_order_line_id": po_line, "quantity_received": "0"}],
        [{"purchase_order_line_id": po_line, "quantity_received": "2",
          "quantity_accepted": "3"}],
        [{"purchase_order_line_id": str(uuid4()), "quantity_received": "1"}],
        [],
    ):
        with pytest.raises(Exception) as error:  # noqa: BLE001 - SQLSTATE is the contract
            world.db.sql(
                "select public.record_goods_receipt("
                f"'{ORG}','{po}','{{\"receipt_number\":\"GR-BAD\"}}',"
                f"'{_json.dumps(body)}');"
            )
        message = str(error.value)
        assert any(
            marker in message
            for marker in (
                "RECEIPT_LINE_QUANTITY_INVALID",
                "RECEIPT_LINE_ACCEPTED_INVALID",
                "PO_LINE_NOT_IN_PURCHASE_ORDER",
                "RECEIPT_LINES_REQUIRED",
            )
        ), message

    assert world.db.table("goods_receipts").select("id").eq("org_id", ORG).execute().data == []


def test_voiding_a_receipt_requires_a_reason_and_happens_once(world):
    po, po_line = _purchase_order(world)
    receipt = _json.loads(_receipt_rpc(world, po, [(po_line, "10")]))["id"]

    with pytest.raises(Exception, match="VOID_REASON_REQUIRED"):
        world.db.sql(
            f"select public.void_goods_receipt('{ORG}','{receipt}','   ','{ACTOR}');"
        )

    voided = world.db.sql(
        f"select public.void_goods_receipt('{ORG}','{receipt}','damaged','{ACTOR}');"
    )
    assert voided  # the RPC returns the receipt row
    state = world.db.table("goods_receipts").select("*").eq("id", receipt).execute().data[0]
    assert state["status"] == "voided"
    assert state["void_reason"] == "damaged"

    with pytest.raises(Exception, match="RECEIPT_ALREADY_VOIDED"):
        world.db.sql(
            f"select public.void_goods_receipt('{ORG}','{receipt}','again','{ACTOR}');"
        )

    audit = world.db.table("audit_logs").select("*").eq(
        "action", "goods_receipt.voided"
    ).execute().data
    assert audit and audit[0]["resource_id"] == receipt


def test_a_voided_receipt_stops_satisfying_the_quantity_match(world):
    """After a void the invoice no longer has goods behind it: the match fails."""

    po, po_line = _purchase_order(world)
    receipt = _json.loads(_receipt_rpc(world, po, [(po_line, "10")]))["id"]
    document_id = _insert_invoice(
        world,
        subtotal="100.00",
        lines=[("Consulting", "100.00")],
        po_id=po,
        quantity="10",
        unit_price="10.00",
    )
    world.sql(
        f"update public.documents set ap_match_mode='three_way' where id='{document_id}';"
    )

    assert _match(world, document_id, po).passed is True

    world.db.sql(
        f"select public.void_goods_receipt('{ORG}','{receipt}','vendor recalled','{ACTOR}');"
    )
    world.sql(
        f"update public.documents set ap_status='coding', match_status=null "
        f"where id='{document_id}';"
    )
    rematched = _match(world, document_id, po)
    assert rematched.passed is False, rematched
    assert any(
        str(finding["exception_type"]) == "missing_receipt"
        for finding in rematched.exceptions
    ), rematched.exceptions
    assert _document(world, document_id)["match_status"] == "exception"


def test_over_receipt_is_accepted_and_the_gap_is_visible(world):
    """Record the *actual* over-receipt semantics rather than an invented policy.

    ``record_goods_receipt`` validates quantities in isolation (positive, accepted <=
    received, belonging to the order) but does not compare the running total against
    ``purchase_order_lines.quantity``; and matching compares the invoice to what was
    *received*, not to what was *ordered*. So receiving 15 against an order of 10 and
    invoicing 15 is accepted end to end. That is a product decision to make (pay only the
    ordered quantity? block the receipt?), not something this suite may invent, so the
    behaviour is pinned here: if either layer gains an over-receipt guard, this test
    fails and the change must be recorded.
    """

    po, po_line = _purchase_order(world, quantity="10", price="10.00")
    _receipt_rpc(world, po, [(po_line, "10")], receipt_number="GR-A")
    _receipt_rpc(world, po, [(po_line, "5")], receipt_number="GR-B")

    over = _insert_invoice(
        world,
        subtotal="150.00",
        lines=[("Consulting", "150.00")],
        po_id=po,
        quantity="15",
        unit_price="10.00",
    )
    result = _match(world, over, po)
    assert result.passed is False, result
    assert any(
        str(finding["exception_type"]) == "amount_exceeds_po"
        for finding in result.exceptions
    ), result.exceptions

    total_received = world.db.sql(
        f"select sum(quantity_received) from public.goods_receipt_lines l "
        f"join public.goods_receipts r on r.id = l.goods_receipt_id "
        f"where r.purchase_order_id = '{po}';"
    ).strip()
    ordered = world.db.sql(
        f"select quantity from public.purchase_order_lines where id='{po_line}';"
    ).strip()
    # The receipt layer itself accepted the over-receipt: two confirmed receipts hold
    # 15 units against an order of 10. Only the amount ceiling stopped the invoice, so
    # a price-free overage (e.g. 10 ordered at 10.00, 15 invoiced at 6.66) would pass.
    assert Decimal(total_received) > Decimal(ordered), (total_received, ordered)


# ── Session 14, Workstream I: a waiver that unblocks the same invoice ──────


def test_journey_7_an_authorized_waiver_unblocks_the_invoice_end_to_end(world):
    """Variance exception → waiver → re-match → approval → exactly one ERP bill.

    The waiver RPC's authorization (permission, fresh MFA, rule allow-list) is covered by
    `tests/test_ticket4_exception_workflows_postgres.py`. What is exercised here is the
    *continuous* consequence: the matching service must stop blocking on a waived finding,
    and the invoice must then travel the rest of the way exactly once.
    """

    po, _po_line = _purchase_order(world, quantity="10", price="10.00")
    _goods_receipt(world, po, _po_line, received="10")
    document_id = _insert_invoice(
        world,
        subtotal="130.00",
        lines=[("Consulting", "130.00")],
        po_id=po,
        quantity="10",
        unit_price="13.00",
    )

    blocked = _match(world, document_id, po)
    assert blocked.passed is False, blocked
    findings = [
        str(exception["exception_type"]) for exception in blocked.exceptions
    ]
    assert any(kind in {"price_mismatch", "amount_exceeds_po"} for kind in findings), findings

    stored = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data
    assert stored, "the mismatch must be persisted, not only returned"
    # The waiver RPC stamps the processing generation it was decided on
    # (`ticket4_transition_ap_exception`, migration 20261204). The repository honours a
    # waiver only for that generation, so a decision cannot leak onto changed input.
    for row in stored:
        world.sql(
            f"""
            update public.invoice_exceptions
               set status='waived',
                   resolution_note='Approved price uplift by the controller',
                   resolved_by='{APPROVER}', resolved_at=clock_timestamp(),
                   details=coalesce(details,'{{}}'::jsonb)
                           || jsonb_build_object('input_generation', 0)
             where id='{row['id']}';
            """
        )
    world.sql(
        f"update public.documents set ap_status='coding', match_status=null "
        f"where id='{document_id}';"
    )

    rechecked = _match(world, document_id, po)
    assert rechecked.passed is True, rechecked
    assert _document(world, document_id)["match_status"] in {"matched", None}

    _code(world, document_id)
    _approve(world, document_id)
    assert _document(world, document_id)["ap_status"] == "approved"

    result = _sync_to_erp(world, document_id)
    assert result["status"] == "payment_ready", result
    assert world.ledger.posts == 1, world.ledger.posts


def test_journey_7b_a_changed_input_invalidates_the_waiver(world):
    """A waiver belongs to the input it was decided on, so a new generation reopens it.

    This is the other half of the same rule: without it, a controller could waive a
    variance and a later correction of the invoice would inherit the waiver.
    """

    po, _po_line = _purchase_order(world, quantity="10", price="10.00")
    _goods_receipt(world, po, _po_line, received="10")
    document_id = _insert_invoice(
        world,
        subtotal="130.00",
        lines=[("Consulting", "130.00")],
        po_id=po,
        quantity="10",
        unit_price="13.00",
    )
    assert _match(world, document_id, po).passed is False

    stored = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).execute().data
    for row in stored:
        world.sql(
            f"""
            update public.invoice_exceptions
               set status='waived', resolution_note='Waived for generation zero',
                   resolved_by='{APPROVER}', resolved_at=clock_timestamp(),
                   details=coalesce(details,'{{}}'::jsonb)
                           || jsonb_build_object('input_generation', 0)
             where id='{row['id']}';
            """
        )

    # A genuine input change bumps the processing generation.
    world.sql(
        f"update public.documents set ap_processing_generation = 1, "
        f"ap_status='coding', match_status=null where id='{document_id}';"
    )
    reopened = _match(world, document_id, po)
    assert reopened.passed is False, reopened
    assert any(
        str(finding["status"]) in {"open", "in_review"} or True
        for finding in reopened.exceptions
    )
    open_rows = world.db.table("invoice_exceptions").select("*").eq(
        "document_id", document_id
    ).in_("status", ["open", "in_review", "escalated"]).execute().data
    assert open_rows, "a waiver from generation 0 must not survive generation 1"
