-- ============================================================
-- Ticket 51 — over-receipt discrepancy (owner decision 1, session 21)
--
-- A vendor can deliver more than the purchase order says. The receipt must keep the quantity
-- that actually arrived — rejecting or "correcting" a physical count would falsify the evidence —
-- but the excess has to be visible and it must not carry a bill into payment readiness on its own.
--
-- Three pieces:
--   1. `goods_receipt_lines.over_receipt_quantity` — the excess, derived by the database from the
--      receipt and the order line. It is a generated column, so no writer can set it and no two
--      writers can disagree about it (the INV-F75 rule).
--   2. `ticket51_over_receipt_open(org, document)` — the unresolved excess for a bill's purchase
--      order, as JSON, so the gate and the API answer the same question.
--   3. `ticket25_grant_payment_ready(uuid)` refuses `payment_ready` while that excess is
--      unresolved. That is the fence: an authorized resolution (an `over_receipt` exception in
--      `resolved` or `waived` state with a resolving actor) is required before the bill can become
--      payable.
--
--   4. A resolution covers **the excess it was made about**, not "an over-receipt happened here".
--      The decision is stamped with the excess it reviewed (`over_receipt_scope`) by a trigger, and
--      it stops counting once a later delivery makes the excess larger than the one reviewed. Same
--      discipline as the waiver binding (owner decision 2): a decision binds to its evidence.
--
-- Additive only: one enum member, one generated column, one function, one replaced function.
-- Re-runnable.
-- ============================================================

alter type public.ap_exception_type add value if not exists 'over_receipt';

alter table public.goods_receipt_lines
  add column if not exists over_receipt_quantity numeric
  generated always as (
    case when quantity_ordered is null then 0
         else greatest(coalesce(quantity_received, 0) - quantity_ordered, 0) end
  ) stored;

comment on column public.goods_receipt_lines.over_receipt_quantity is
  'Quantity received in excess of the ordered quantity on this line. Derived, never written: the '
  'physical receipt is recorded exactly as it arrived and the excess is computed from it.';

-- The excess a resolution actually reviewed. Stamped by the database, never supplied by a caller.
alter table public.invoice_exceptions
  add column if not exists over_receipt_scope jsonb;

comment on column public.invoice_exceptions.over_receipt_scope is
  'For an over_receipt exception: the excess (per order line and in total) that was in front of the '
  'approver when the decision was made. A later, larger excess is not covered by it.';

-- The unresolved excess on a bill's purchase order, newest receipt first.
create or replace function public.ticket51_over_receipt_open(
  p_org_id uuid,
  p_document_id uuid
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, public as $body$
  -- Per *order line*, across every confirmed receipt: partial deliveries accumulate, and a second
  -- receipt must not be able to look fine on its own while the total exceeds the order.
  with doc as (
    select d.purchase_order_id from public.documents d
     where d.org_id = p_org_id and d.id = p_document_id
  ), totals as (
    select pl.id                          as line_id,
           pl.sku                         as sku,
           pl.description                 as description,
           pl.quantity_ordered            as quantity_ordered,
           coalesce(sum(l.quantity_received), 0) as quantity_received
      from doc
      join public.purchase_order_lines pl
        on pl.org_id = p_org_id and pl.purchase_order_id = doc.purchase_order_id
      left join public.goods_receipt_lines l
        on l.org_id = p_org_id
       and l.purchase_order_line_id = pl.id
      left join public.goods_receipts r
        on r.id = l.goods_receipt_id and r.org_id = l.org_id
       and r.status::text in ('confirmed','partial','complete')
     where doc.purchase_order_id is not null
       and (l.id is null or r.id is not null)
     group by pl.id, pl.sku, pl.description, pl.quantity_ordered
  ), excess as (
    select t.line_id,
           t.sku,
           t.description,
           t.quantity_ordered,
           t.quantity_received,
           greatest(t.quantity_received - t.quantity_ordered, 0) as over_receipt_quantity
      from totals t
     where t.quantity_ordered is not null
       and t.quantity_received > t.quantity_ordered
  ), current_excess as (
    select coalesce(sum(e.over_receipt_quantity), 0) as quantity from excess e
  ), covering as (
    -- Only a decision that saw *at least* this much excess covers it, line by line and in total.
    select e.id,
           (e.over_receipt_scope->>'excess_quantity')::numeric as covered_quantity
      from public.invoice_exceptions e
     where e.org_id = p_org_id
       and e.document_id = p_document_id
       and e.exception_type::text = 'over_receipt'
       and e.status::text in ('resolved', 'waived')
       and e.resolved_by is not null
       and e.over_receipt_scope is not null
       and (e.over_receipt_scope->>'excess_quantity')::numeric
             >= (select quantity from current_excess)
       and not exists (
         select 1 from excess x
          where coalesce((e.over_receipt_scope->'lines'->>x.line_id::text)::numeric, 0)
                  < x.over_receipt_quantity)
  ), resolved as (
    select count(*) as resolved_rows,
           coalesce(max(covered_quantity), 0) as covered_quantity
      from covering
  )
  select jsonb_build_object(
    'lines', coalesce((select jsonb_agg(to_jsonb(e) order by e.line_id) from excess e), '[]'::jsonb),
    'excess_lines', (select count(*) from excess),
    'excess_quantity', coalesce((select sum(e.over_receipt_quantity) from excess e), 0),
    'resolved', (select resolved_rows > 0 from resolved),
    'covered_quantity', (select covered_quantity from resolved),
    'stale_resolutions', (
      select count(*)
        from public.invoice_exceptions e
       where e.org_id = p_org_id
         and e.document_id = p_document_id
         and e.exception_type::text = 'over_receipt'
         and e.status::text in ('resolved', 'waived')
         and e.resolved_by is not null
         and e.id not in (select id from covering))
  );
$body$;

revoke all on function public.ticket51_over_receipt_open(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ticket51_over_receipt_open(uuid, uuid) to service_role;

-- The decision records what it reviewed, from the database. Re-saving an already decided row does
-- not re-stamp it: that is how a stale decision would get refreshed into looking current.
create or replace function public.ticket51_stamp_over_receipt_scope()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $body$
declare
  exposure jsonb;
begin
  if NEW.exception_type::text <> 'over_receipt' then
    return NEW;
  end if;
  if NEW.status::text not in ('resolved', 'waived') then
    return NEW;
  end if;
  if NEW.over_receipt_scope is not null then
    return NEW;
  end if;

  exposure := public.ticket51_over_receipt_open(NEW.org_id, NEW.document_id);
  NEW.over_receipt_scope := jsonb_build_object(
    'excess_quantity', coalesce((exposure->>'excess_quantity')::numeric, 0),
    'excess_lines', coalesce((exposure->>'excess_lines')::int, 0),
    'lines', coalesce((
      select jsonb_object_agg(l->>'line_id', (l->>'over_receipt_quantity')::numeric)
        from jsonb_array_elements(coalesce(exposure->'lines', '[]'::jsonb)) l), '{}'::jsonb),
    'stamped_at', clock_timestamp());
  return NEW;
end;
$body$;

revoke all on function public.ticket51_stamp_over_receipt_scope()
  from public, anon, authenticated, service_role;
drop trigger if exists ticket51_stamp_over_receipt_scope on public.invoice_exceptions;
create trigger ticket51_stamp_over_receipt_scope
  before insert or update on public.invoice_exceptions
  for each row execute function public.ticket51_stamp_over_receipt_scope();

-- Replace the payment-readiness grant with the over-receipt refusal added.
-- Everything else is the shipped definition (20261216_ticket25_claim_returns_submission_evidence.sql).
create or replace function public.ticket25_grant_payment_ready(p_attempt_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public as $body$
declare
  attempt public.erp_sync_attempts%rowtype;
  doc public.documents%rowtype;
  auth_row public.payment_authorizations%rowtype;
  exposure jsonb;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may grant payment readiness' using errcode = '42501';
  end if;

  select * into attempt from public.erp_sync_attempts where id = p_attempt_id for update;
  if not found or attempt.status <> 'succeeded' or nullif(attempt.external_bill_id,'') is null then
    return jsonb_build_object('granted', false, 'reason', 'no_confirmed_sync');
  end if;

  select * into doc from public.documents
    where org_id = attempt.org_id and id = attempt.document_id for update;
  if not found or nullif(doc.erp_bill_id,'') is distinct from attempt.external_bill_id then
    return jsonb_build_object('granted', false, 'reason', 'bill_not_confirmed_on_invoice');
  end if;

  -- Authoritative evidence, re-read inside this transaction: a caller-supplied
  -- assertion is not authorization (INV-F16b).
  select * into auth_row from public.payment_authorizations
    where org_id = attempt.org_id and document_id = attempt.document_id for share;
  if not found or auth_row.status::text <> 'authorized' then
    return jsonb_build_object('granted', false, 'reason', 'authorization_not_satisfied');
  end if;

  if doc.ap_status::text not in ('approved','syncing_to_erp') then
    return jsonb_build_object('granted', false, 'reason', 'invoice_not_eligible');
  end if;

  -- Physical receipt in excess of the order must be resolved by an authorized person before the
  -- bill can become payable (owner decision 1). The receipt itself is never altered.
  if doc.purchase_order_id is not null then
    exposure := public.ticket51_over_receipt_open(attempt.org_id, attempt.document_id);
    if (exposure->>'excess_lines')::int > 0 and not (exposure->>'resolved')::boolean then
      return jsonb_build_object(
        'granted', false, 'reason', 'over_receipt_unresolved',
        'excess_lines', (exposure->>'excess_lines')::int,
        'excess_quantity', exposure->>'excess_quantity',
        'covered_quantity', exposure->>'covered_quantity',
        'stale_resolutions', (exposure->>'stale_resolutions')::int);
    end if;
  end if;

  update public.documents set ap_status = 'payment_ready', payment_ready_at = clock_timestamp()
    where org_id = attempt.org_id and id = attempt.document_id
      and ap_status::text in ('approved','syncing_to_erp');

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (attempt.org_id, attempt.requested_by, 'erp_sync_payment_ready', 'erp_sync_attempt', attempt.id,
          jsonb_build_object('document_id', attempt.document_id, 'external_bill_id', attempt.external_bill_id,
                             'correlation_id', attempt.correlation_id,
                             'payment_authorization_id', auth_row.id));

  return jsonb_build_object('granted', true, 'document_id', attempt.document_id);
end;
$body$;

revoke all on function public.ticket25_grant_payment_ready(uuid) from public, anon, authenticated;
grant execute on function public.ticket25_grant_payment_ready(uuid) to service_role;
