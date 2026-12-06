-- ============================================================
-- Ticket 50 / INV-F105
--
-- A bill whose whole remainder has been credited owes nothing. The payment
-- instruction records `documents.total_amount` (gross) because that is the amount
-- the approval authorised, and a credit only reduces `documents.amount_due`. So a
-- fully credited bill could still produce a positive instruction for money that is
-- no longer owed — the credit reduced the balance and nothing looked at it again.
--
-- `amount_due` is NULL for every bill a credit has never touched, so NULL keeps
-- meaning "the gross total is the balance", exactly as before. The guard only
-- refuses a bill whose remainder is known and not positive.
--
-- Which amount a *partially* credited bill should be paid at (gross, or the
-- outstanding balance) is an open product decision; this migration does not
-- decide it and does not block it.
-- ============================================================

create or replace function public.ticket50_guard_payment_balance()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  v_balance numeric;
begin
  if TG_OP = 'UPDATE' then
    return NEW;
  end if;

  select d.amount_due into v_balance
    from public.documents d
   where d.org_id = NEW.org_id and d.id = NEW.document_id;

  if v_balance is not null and v_balance <= 0 then
    raise exception 'This bill has no outstanding balance; a fully credited bill cannot be paid'
      using errcode = '55000';
  end if;

  return NEW;
end $$;

revoke all on function public.ticket50_guard_payment_balance()
  from public, anon, authenticated, service_role;

drop trigger if exists ticket50_guard_payment_balance on public.payment_instructions;
create trigger ticket50_guard_payment_balance
  before insert on public.payment_instructions
  for each row execute function public.ticket50_guard_payment_balance();
