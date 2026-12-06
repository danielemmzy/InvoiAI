-- INV-F32/F44 payment half: a payment authorization, a payment instruction and
-- its release are bound to the exact financial record that was approved.
--
-- Rationale for triggers instead of replacing the existing RPC bodies:
--   * the guard must hold for every writer, not only the service-role RPC
--     (direct table writes, future callers, background jobs);
--   * a predecessor migration cannot "restore" an older trigger-based guard by
--     replaying an earlier CREATE OR REPLACE of a function body.
--
-- Requires 20261207 (documents.approved_financial_version) and 20261208
-- (ticket23_financial_digest). A missing digest function fails closed rather than
-- silently degrading to "no version check".

alter table public.payment_authorizations
  add column if not exists financial_version text;
alter table public.payment_instructions
  add column if not exists financial_version text;

comment on column public.payment_authorizations.financial_version is
  'Approved financial digest this authorization decision was made against (INV-F32).';
comment on column public.payment_instructions.financial_version is
  'Approved financial digest the instruction was created from; rechecked at release.';

-- ── Authorization: only an unchanged approved record may be authorized ───────
create or replace function public.ticket31_guard_payment_authorization()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  doc public.documents%rowtype;
  current_version text;
  reason constant text :=
    'Payment approval evidence is stale; the financial record changed after approval and must be reapproved.';
begin
  if to_regprocedure('public.ticket23_financial_digest(uuid,uuid)') is null then
    raise exception 'Payment version binding requires ticket23_financial_digest'
      using errcode = '55000';
  end if;

  select * into doc from public.documents
    where org_id = NEW.org_id and id = NEW.document_id for share;
  if not found then
    raise exception 'Payment authorization parent document not found' using errcode = '22023';
  end if;

  if NEW.status::text <> 'authorized' then
    -- A blocked/needs-review decision carries no approval evidence.
    NEW := jsonb_populate_record(NEW, jsonb_build_object('financial_version', null));
    return NEW;
  end if;

  current_version := public.ticket23_financial_digest(NEW.org_id, NEW.document_id);

  if nullif(btrim(coalesce(doc.approved_financial_version, '')), '') is null
     or doc.approved_financial_version is distinct from current_version then
    NEW := jsonb_populate_record(NEW, jsonb_build_object(
      'status', 'blocked',
      'financial_version', null,
      'blocked_reasons',
      (coalesce(to_jsonb(NEW) -> 'blocked_reasons', '[]'::jsonb)
        || to_jsonb(reason))));
    return NEW;
  end if;

  if doc.ap_status::text not in ('approved', 'syncing_to_erp', 'payment_ready', 'paid', 'reconciled') then
    NEW := jsonb_populate_record(NEW, jsonb_build_object(
      'status', 'blocked',
      'financial_version', null,
      'blocked_reasons',
      (coalesce(to_jsonb(NEW) -> 'blocked_reasons', '[]'::jsonb)
        || to_jsonb('Bill has not completed approval.'::text))));
    return NEW;
  end if;

  NEW := jsonb_populate_record(NEW, jsonb_build_object(
    'financial_version', doc.approved_financial_version));
  return NEW;
end $$;

revoke all on function public.ticket31_guard_payment_authorization()
  from public, anon, authenticated, service_role;
drop trigger if exists ticket31_guard_payment_authorization on public.payment_authorizations;
create trigger ticket31_guard_payment_authorization
  before insert or update on public.payment_authorizations
  for each row execute function public.ticket31_guard_payment_authorization();

-- ── Instruction: created from an unchanged, authorized record; one live row ──
create or replace function public.ticket31_guard_payment_instruction()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  doc public.documents%rowtype;
  current_version text;
  auth_row public.payment_authorizations%rowtype;
begin
  if to_regprocedure('public.ticket23_financial_digest(uuid,uuid)') is null then
    raise exception 'Payment version binding requires ticket23_financial_digest'
      using errcode = '55000';
  end if;

  if TG_OP = 'UPDATE' then
    if NEW.org_id is distinct from OLD.org_id
       or NEW.document_id is distinct from OLD.document_id
       or NEW.idempotency_key is distinct from OLD.idempotency_key
       or NEW.amount is distinct from OLD.amount
       or btrim(NEW.currency::text) is distinct from btrim(OLD.currency::text)
       or NEW.vendor_id is distinct from OLD.vendor_id
       or NEW.financial_version is distinct from OLD.financial_version then
      raise exception 'Payment instruction financial identity is immutable'
        using errcode = '55000';
    end if;

    -- Release (and any other value moving) re-reads the approved record.
    if NEW.status::text is distinct from OLD.status::text
       and NEW.status::text in ('approved_for_payment', 'authorized', 'processing', 'paid') then
      select * into doc from public.documents
        where org_id = NEW.org_id and id = NEW.document_id for share;
      if not found then
        raise exception 'Payment instruction parent document not found' using errcode = '22023';
      end if;
      current_version := public.ticket23_financial_digest(NEW.org_id, NEW.document_id);
      if nullif(btrim(coalesce(NEW.financial_version, '')), '') is null
         or NEW.financial_version is distinct from doc.approved_financial_version
         or current_version is distinct from doc.approved_financial_version then
        raise exception 'Financial record changed after payment authorization; reapproval is required'
          using errcode = '55000';
      end if;
    end if;
    return NEW;
  end if;

  -- The parent row lock serializes concurrent creators for one bill; a share
  -- lock is not enough, because two inserters would both see "no instruction".
  select * into doc from public.documents
    where org_id = NEW.org_id and id = NEW.document_id for update;
  if not found then
    raise exception 'Payment instruction parent document not found' using errcode = '22023';
  end if;

  if nullif(btrim(coalesce(doc.approved_financial_version, '')), '') is null then
    raise exception 'Approved financial version is required before a payment instruction exists'
      using errcode = '55000';
  end if;

  current_version := public.ticket23_financial_digest(NEW.org_id, NEW.document_id);
  if current_version is distinct from doc.approved_financial_version then
    raise exception 'Financial record changed after approval; reapproval is required'
      using errcode = '55000';
  end if;

  if NEW.amount is distinct from doc.total_amount
     or upper(btrim(NEW.currency::text))
        is distinct from upper(coalesce(nullif(btrim(doc.currency), ''), 'USD'))
     or NEW.vendor_id is distinct from doc.vendor_id then
    raise exception 'Payment instruction does not match the approved financial record'
      using errcode = '55000';
  end if;

  select * into auth_row from public.payment_authorizations
    where org_id = NEW.org_id and document_id = NEW.document_id for share;
  if not found or auth_row.status::text <> 'authorized' then
    raise exception 'Payment authorization is not satisfied for this bill'
      using errcode = '55000';
  end if;
  if auth_row.financial_version is distinct from doc.approved_financial_version then
    raise exception 'Payment authorization predates the current approval; re-evaluate it'
      using errcode = '55000';
  end if;

  -- One live instruction per underlying obligation, independent of the
  -- idempotency key the caller chose. Replacement/cancellation releases it.
  perform 1 from public.payment_instructions p
    where p.org_id = NEW.org_id and p.document_id = NEW.document_id
      and p.status::text not in ('cancelled', 'failed', 'returned')
      and p.id is distinct from NEW.id
    for share;
  if found then
    raise exception 'An active payment instruction already exists for this bill'
      using errcode = '23505';
  end if;

  NEW := jsonb_populate_record(NEW, jsonb_build_object(
    'financial_version', doc.approved_financial_version));
  return NEW;
end $$;

revoke all on function public.ticket31_guard_payment_instruction()
  from public, anon, authenticated, service_role;
drop trigger if exists ticket31_guard_payment_instruction on public.payment_instructions;
create trigger ticket31_guard_payment_instruction
  before insert or update on public.payment_instructions
  for each row execute function public.ticket31_guard_payment_instruction();

-- Second, independent guarantee for the same invariant: the database itself
-- refuses two live instructions for one obligation, whatever the lock timing.
create unique index if not exists uq_payment_instruction_live_document
  on public.payment_instructions(org_id, document_id)
  where status::text not in ('cancelled', 'failed', 'returned');

-- ── Readiness: payment_ready/paid imply an unchanged approved record ─────────
create or replace function public.ticket31_guard_payment_readiness()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if NEW.ap_status::text is not distinct from OLD.ap_status::text
     or NEW.ap_status::text not in ('payment_ready', 'paid') then
    return NEW;
  end if;
  if to_regprocedure('public.ticket23_financial_digest(uuid,uuid)') is null then
    raise exception 'Payment version binding requires ticket23_financial_digest'
      using errcode = '55000';
  end if;
  if nullif(btrim(coalesce(NEW.approved_financial_version, '')), '') is null
     or public.ticket23_financial_digest(NEW.org_id, NEW.id)
        is distinct from NEW.approved_financial_version then
    raise exception 'Financial record changed after approval; reapproval is required'
      using errcode = '55000';
  end if;
  return NEW;
end $$;

revoke all on function public.ticket31_guard_payment_readiness()
  from public, anon, authenticated, service_role;
drop trigger if exists ticket31_guard_payment_readiness on public.documents;
create trigger ticket31_guard_payment_readiness
  before update of ap_status on public.documents
  for each row execute function public.ticket31_guard_payment_readiness();
