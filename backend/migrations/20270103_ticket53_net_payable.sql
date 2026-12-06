-- ============================================================
-- Ticket 53 — payment preparation uses the remaining payable balance (owner decision 4)
--
-- The bill keeps its gross total and every credit application stays an individual record. What the
-- payment workflow prepares is the *remaining payable*: `documents.amount_due` once a credit has
-- touched the bill, otherwise the approved gross total.
--
-- Two rules, both enforced in the database because a service-level check is not a fence:
--
--   1. `payment_instructions.amount` must equal the remaining payable at insert time. #31 already
--      refused a bill with no balance; this fixes the amount itself, so a partly credited bill is
--      prepared for what is actually owed.
--   2. An instruction may only move to a released state (`approved_for_payment`, `authorized`,
--      `processing`, `paid`) while its amount still equals the payable. If a credit landed after
--      the instruction was prepared, the release is refused rather than silently paying the gross
--      amount — the fix is an authorized cancellation and a replacement instruction. Existing rows
--      are never rewritten.
--
-- The approval digest is deliberately untouched: it is the record of what was approved, and
-- `amount_due` is not part of the approved financial identity. Binding the release to the payable
-- is the correct place for this rule, and re-digesting the document would silently invalidate
-- every approval in flight.
--
-- Locking: this function takes the same `for update` row lock on `documents` that
-- `apply_vendor_credit_with_audit` takes, so a credit and an instruction cannot interleave between
-- their read of the balance and their write.
-- ============================================================

-- The remaining payable for a document, as the payment paths must read it.
create or replace function public.ticket53_remaining_payable(
  p_org_id uuid,
  p_document_id uuid
) returns numeric
language sql stable security definer
set search_path = pg_catalog, public as $body$
  select coalesce(d.amount_due, d.total_amount, 0)
    from public.documents d
   where d.org_id = p_org_id and d.id = p_document_id;
$body$;

revoke all on function public.ticket53_remaining_payable(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ticket53_remaining_payable(uuid, uuid) to service_role;

-- Balance guard, now also covering the release path.
create or replace function public.ticket50_guard_payment_balance()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  v_balance numeric;
  v_payable numeric;
begin
  if TG_OP = 'UPDATE' then
    -- Only the transitions that commit money are re-checked. A cancellation or a failure is
    -- always allowed: refusing those would trap a wrong instruction.
    if NEW.status::text is not distinct from OLD.status::text
       or NEW.status::text not in ('approved_for_payment','authorized','processing','paid') then
      return NEW;
    end if;
  end if;

  select d.amount_due into v_balance
    from public.documents d
   where d.org_id = NEW.org_id and d.id = NEW.document_id;

  if v_balance is not null and v_balance <= 0 then
    raise exception 'This bill has no outstanding balance; a fully credited bill cannot be paid'
      using errcode = '55000';
  end if;

  v_payable := public.ticket53_remaining_payable(NEW.org_id, NEW.document_id);
  if v_payable is null or NEW.amount > v_payable then
    raise exception
      'The payment amount no longer matches the outstanding balance (% of %)', NEW.amount, v_payable
      using errcode = '55000';
  end if;

  return NEW;
end $$;

revoke all on function public.ticket50_guard_payment_balance()
  from public, anon, authenticated, service_role;
drop trigger if exists ticket50_guard_payment_balance on public.payment_instructions;
create trigger ticket50_guard_payment_balance
  before insert or update on public.payment_instructions
  for each row execute function public.ticket50_guard_payment_balance();

-- Amount rule inside the version-binding guard: the instruction records the payable, not the gross.
create or replace function public.ticket31_guard_payment_instruction()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  doc public.documents%rowtype;
  current_version text;
  auth_row public.payment_authorizations%rowtype;
  v_payable numeric;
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
      -- …and the amount must still be what is owed (owner decision 4).
      v_payable := public.ticket53_remaining_payable(NEW.org_id, NEW.document_id);
      if v_payable is null or NEW.amount > v_payable then
        raise exception
          'Payment instruction amount % no longer matches the outstanding balance %; cancel and replace it',
          NEW.amount, v_payable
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

  v_payable := public.ticket53_remaining_payable(NEW.org_id, NEW.document_id);
  if upper(btrim(NEW.currency::text))
       is distinct from upper(coalesce(nullif(btrim(doc.currency), ''), 'USD'))
     or NEW.vendor_id is distinct from doc.vendor_id
     or NEW.amount is distinct from v_payable then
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

-- The instruction-creation RPC wrote `documents.total_amount`. It now writes what is owed, keeping
-- every other rule of the shipped definition (20261202_ticket4_ac7_payment_instruction.sql).
create or replace function public.create_payment_instruction_with_event(
    p_org_id uuid,
    p_document_id uuid,
    p_actor_id uuid,
    p_idempotency_key text,
    p_payment_method text default null,
    p_scheduled_date date default null
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public as $body$
declare
    v_document public.documents%rowtype;
    v_instruction public.payment_instructions%rowtype;
    v_payable numeric;
    v_existing public.payment_instructions%rowtype;
begin
    if coalesce(auth.role(), '') <> 'service_role' then
        raise exception 'Only the service role may create payment instructions'
            using errcode = '42501';
    end if;

    select * into v_document from public.documents
     where org_id = p_org_id and id = p_document_id
     for update;
    if not found then
        raise exception 'Document not found' using errcode = '22023';
    end if;

    if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
        raise exception 'An idempotency key is required' using errcode = '22023';
    end if;

    select * into v_existing from public.payment_instructions
     where org_id = p_org_id and idempotency_key = p_idempotency_key;
    if found then
        if v_existing.document_id is distinct from p_document_id then
            raise exception 'This idempotency key is already associated with a different bill'
                using errcode = '22023';
        end if;
        return to_jsonb(v_existing);
    end if;

    if v_document.ap_status is distinct from 'payment_ready' then
        raise exception 'Only bills approved and marked ready for payment can enter the payment workflow'
            using errcode = '22023';
    end if;

    v_payable := public.ticket53_remaining_payable(p_org_id, p_document_id);
    if coalesce(v_payable, 0) <= 0 then
        raise exception 'Payment amount must be greater than zero'
            using errcode = '22023';
    end if;

    insert into public.payment_instructions (
        org_id, document_id, vendor_id, amount, currency,
        payment_method, scheduled_date, requested_by,
        idempotency_key, status
    ) values (
        p_org_id,
        p_document_id,
        v_document.vendor_id,
        v_payable,
        coalesce(nullif(v_document.currency, ''), 'USD'),
        nullif(btrim(p_payment_method), ''),
        p_scheduled_date,
        p_actor_id,
        p_idempotency_key,
        'requested'
    ) returning * into v_instruction;

    insert into public.payment_instruction_events (
        org_id, payment_instruction_id, from_status, to_status, actor_id, reason
    ) values (
        p_org_id, v_instruction.id, null, v_instruction.status::text, p_actor_id,
        'instruction created'
    );

    return to_jsonb(v_instruction);
end;
$body$;

revoke all on function public.create_payment_instruction_with_event(uuid, uuid, uuid, text, text, date)
  from public, anon, authenticated;
grant execute on function public.create_payment_instruction_with_event(uuid, uuid, uuid, text, text, date)
  to service_role;
