-- ============================================================
-- Ticket 52 — a waiver is bound to the evidence that was reviewed (owner decision 2)
--
-- Waiving an AP exception is a financial decision about a specific set of facts. Until now the
-- waiver recorded *who* and *why* but not *what*: after the bill, its lines, its codings or its
-- allocations changed, the waive row still read `waived`, and anything that asked "are there open
-- exceptions?" was satisfied by a decision about a document that no longer existed.
--
-- This migration makes the binding explicit and unrepresentable otherwise:
--
--   1. `waiver_financial_version` and `waiver_processing_generation` record the material evidence
--      (the approved financial digest) and the processing generation (the extraction capture
--      version) at the moment of the waiver.
--   2. A `before update` trigger stamps both columns when a row becomes `waived`/`resolved`, so a
--      caller cannot claim a waiver without the evidence being taken from the database at that
--      instant.
--   3. `ticket52_stale_waivers(org, document)` reports waivers whose evidence has since moved.
--   4. `ticket25_grant_payment_ready` refuses `payment_ready` while a stale waiver is the only
--      thing covering an exception.
--
-- History is preserved: nothing is deleted, and a stale waiver stays visible as stale rather than
-- quietly disappearing.
-- ============================================================

alter table public.invoice_exceptions
  add column if not exists waiver_financial_version text;
alter table public.invoice_exceptions
  add column if not exists waiver_processing_generation integer;
alter table public.invoice_exceptions
  add column if not exists waiver_stamped_at timestamptz;

comment on column public.invoice_exceptions.waiver_financial_version is
  'The approved financial digest in force when the exception was waived or resolved. When it no '
  'longer matches the document, the decision was made about different evidence.';
comment on column public.invoice_exceptions.waiver_processing_generation is
  'The AP processing generation (documents.ap_processing_generation) in force when the exception '
  'was waived or resolved — the processing run the reviewer actually saw. The same generation the '
  'exception repository already uses to decide whether a preserved finding still applies.';

-- The evidence a waiver is *about*: the document's financial header and line items **plus the
-- purchase-order and receipt evidence the match was decided on**. Editing the bill, recording another
-- delivery or re-quantifying the order after the waiver changes it, so the decision is stale.
--
-- Deliberately not the whole approval digest: that one also covers codings and allocations, which
-- legitimately change *after* a reviewer waives a price or quantity variance, and binding to it would
-- reopen every waiver as soon as someone coded the invoice (INV-F113).
drop function if exists public.ticket52_waiver_evidence_digest(uuid, uuid);
create or replace function public.ticket52_waiver_evidence_digest(
  p_org_id uuid,
  p_document_id uuid
) returns jsonb
language sql stable security definer
set search_path = pg_catalog, public as $body$
  select jsonb_build_object('digest', encode(sha256(convert_to(concat_ws('|',
    (select concat_ws(':', d.total_amount::text, d.subtotal::text, d.tax_amount::text,
                            d.discount_amount::text, upper(coalesce(d.currency, '')),
                            coalesce(d.vendor_id::text, ''))
       from public.documents d where d.org_id = p_org_id and d.id = p_document_id),
    (select coalesce(string_agg(concat_ws(':', l.description, l.quantity::text,
                                          l.unit_price::text, l.amount::text), ',' order by l.id), '')
       from public.document_line_items l
      where l.org_id = p_org_id and l.document_id = p_document_id),
    -- The order the bill is matched against: its quantities and prices are the other half of a
    -- quantity or price variance.
    (select coalesce(string_agg(concat_ws(':', pl.id::text, pl.quantity_ordered::text,
                                          pl.unit_price::text, pl.line_amount::text),
                                ',' order by pl.id), '')
       from public.documents d
       join public.purchase_order_lines pl
         on pl.org_id = d.org_id and pl.purchase_order_id = d.purchase_order_id
      where d.org_id = p_org_id and d.id = p_document_id),
    -- What was physically received, absolutely per order line: a delivery recorded after the
    -- review is new evidence about whether the variance still means what the reviewer thought.
    (select coalesce(string_agg(concat_ws(':', g.purchase_order_line_id::text, g.received::text),
                                ',' order by g.purchase_order_line_id), '')
       from (
         select l.purchase_order_line_id, sum(l.quantity_received) as received
           from public.documents d
           join public.purchase_order_lines pl
             on pl.org_id = d.org_id and pl.purchase_order_id = d.purchase_order_id
           join public.goods_receipt_lines l
             on l.org_id = pl.org_id and l.purchase_order_line_id = pl.id
           join public.goods_receipts r
             on r.id = l.goods_receipt_id and r.org_id = l.org_id
            and r.status::text in ('confirmed', 'partial', 'complete')
          where d.org_id = p_org_id and d.id = p_document_id
          group by l.purchase_order_line_id) g)), 'UTF8')), 'hex'));
$body$;

revoke all on function public.ticket52_waiver_evidence_digest(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ticket52_waiver_evidence_digest(uuid, uuid) to service_role;

create or replace function public.ticket52_stamp_waiver_evidence()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public as $body$
begin
  -- Only the transition into a decision stamps the evidence: re-saving an already waived row does
  -- not silently re-bind it to newer evidence, which would make a stale waiver look current. A row
  -- inserted directly as a decision is stamped too — otherwise a writer could bypass the binding.
  if NEW.status::text in ('waived','resolved')
     and (TG_OP = 'INSERT' or coalesce(OLD.status::text, '') not in ('waived','resolved')) then
    if NEW.document_id is null then
      raise exception 'A waiver must belong to a document' using errcode = '22023';
    end if;
    NEW.waiver_financial_version := public.ticket52_waiver_evidence_digest(NEW.org_id, NEW.document_id)->>'digest';
    select d.ap_processing_generation into NEW.waiver_processing_generation
      from public.documents d
     where d.org_id = NEW.org_id and d.id = NEW.document_id;
    NEW.waiver_stamped_at := clock_timestamp();
  end if;
  return NEW;
end $body$;

revoke all on function public.ticket52_stamp_waiver_evidence()
  from public, anon, authenticated, service_role;
drop trigger if exists ticket52_stamp_waiver_evidence on public.invoice_exceptions;
create trigger ticket52_stamp_waiver_evidence
  before insert or update on public.invoice_exceptions
  for each row execute function public.ticket52_stamp_waiver_evidence();

-- Waivers whose evidence moved since the decision. `[]` means every decision still stands.
create or replace function public.ticket52_stale_waivers(
  p_org_id uuid,
  p_document_id uuid
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public as $body$
declare
  v_current text;
  v_generation integer;
  v_stale jsonb;
begin
  v_current := public.ticket52_waiver_evidence_digest(p_org_id, p_document_id)->>'digest';
  select d.ap_processing_generation into v_generation from public.documents d
   where d.org_id = p_org_id and d.id = p_document_id;

  -- A stale decision is reported only when nothing *current* covers the same finding. A fresh
  -- decision after the change supersedes the old one for that finding; otherwise a document could
  -- never be approved again after any material change.
  select coalesce(jsonb_agg(to_jsonb(t) order by t.exception_id), '[]'::jsonb) into v_stale
    from (
      select e.id                as exception_id,
             e.exception_type::text as exception_type,
             e.status::text      as status,
             e.waiver_financial_version as waiver_financial_version,
             coalesce(e.waiver_processing_generation, -1) as waiver_processing_generation,
             v_current           as current_financial_version,
             coalesce(v_generation, -1) as current_processing_generation
        from public.invoice_exceptions e
       where e.org_id = p_org_id
         and e.document_id = p_document_id
         and e.status::text in ('waived','resolved')
         and (
           e.waiver_financial_version is distinct from v_current
           or coalesce(e.waiver_processing_generation, -1) is distinct from coalesce(v_generation, -1)
         )
         and not exists (
           select 1 from public.invoice_exceptions c
            where c.org_id = p_org_id
              and c.document_id = p_document_id
              and c.exception_type = e.exception_type
              and c.status::text in ('waived','resolved')
              and c.waiver_financial_version is not distinct from v_current
              and coalesce(c.waiver_processing_generation, -1)
                    is not distinct from coalesce(v_generation, -1)
         )
    ) t;

  return v_stale;
end $body$;

revoke all on function public.ticket52_stale_waivers(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ticket52_stale_waivers(uuid, uuid) to service_role;

-- Payment readiness now requires both: no unresolved over-receipt, no stale waiver.
create or replace function public.ticket25_grant_payment_ready(p_attempt_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public as $body$
declare
  attempt public.erp_sync_attempts%rowtype;
  doc public.documents%rowtype;
  auth_row public.payment_authorizations%rowtype;
  exposure jsonb;
  stale_waivers jsonb;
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

  -- A waiver made about different evidence does not cover this bill (owner decision 2).
  stale_waivers := public.ticket52_stale_waivers(attempt.org_id, attempt.document_id);
  if jsonb_array_length(stale_waivers) > 0 then
    return jsonb_build_object('granted', false, 'reason', 'waiver_evidence_stale',
                              'stale_waivers', stale_waivers);
  end if;

  -- Physical receipt in excess of the order must be resolved by an authorized person before the
  -- bill can become payable (owner decision 1). The receipt itself is never altered.
  if doc.purchase_order_id is not null then
    exposure := public.ticket51_over_receipt_open(attempt.org_id, attempt.document_id);
    if (exposure->>'excess_lines')::int > 0 and not (exposure->>'resolved')::boolean then
      return jsonb_build_object('granted', false, 'reason', 'over_receipt_unresolved',
                                'excess_lines', (exposure->>'excess_lines')::int,
                                'excess_quantity', exposure->>'excess_quantity');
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
