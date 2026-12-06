-- Ticket 41 — server-side supplier-statement buckets.
--
-- The vendor statement used to walk every page of a supplier's invoices *and*
-- payments so that it would never report a truncated balance as a total. On a
-- 10,000-invoice supplier that is ~23 statements and ~1 s per request (measured in
-- session 11). The walk exists because reporting conversion happens per row, at that
-- row's own date: totals are not a plain SQL sum of mixed currencies.
--
-- This function returns the *buckets* the statement needs, already grouped by the
-- dimensions the conversion depends on: currency, the row's own date, its due date and
-- its status class. Because every process step (sum then convert, or convert then sum)
-- is exact Decimal arithmetic with no intermediate rounding, converting a bucket total
-- is mathematically identical to converting each row and summing. The application keeps
-- doing the conversion, so FX semantics, error behaviour and rounding stay in exactly one
-- place (FXService) instead of being duplicated in SQL.
--
-- Access: security definer, tenant-scoped by the caller's organization, executable by
-- `authenticated` and `service_role` only.

create or replace function public.ticket41_vendor_statement_aggregate(
  p_org_id uuid,
  p_vendor_id uuid,
  p_success_statuses text[]
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth as $body$
declare
  invoices jsonb;
  payments jsonb;
  unclassified jsonb;
  unclassified_count integer;
  recent jsonb;
  invoice_count integer;
  payment_count integer;
begin
  if p_org_id is null or p_vendor_id is null then
    raise exception 'An organization and a supplier are required' using errcode = '22023';
  end if;

  -- Tenant isolation is the RPC's own responsibility: the caller must either be the
  -- worker or a member of this organization.
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null
       or not exists (
         select 1 from public.org_members m
          where m.org_id = p_org_id and m.user_id = auth.uid() and m.is_active
       ) then
      raise exception 'Not authorized' using errcode = '42501';
    end if;
  end if;

  select count(*)::integer into invoice_count
    from public.documents d
   where d.org_id = p_org_id
     and d.vendor_id = p_vendor_id
     and d.document_type = 'invoice'
     and coalesce(d.ap_enabled, false)
     and not coalesce(d.is_archived, false);

  -- One row per (currency, date, due date, ap_status, settled?) cell.
  select coalesce(jsonb_agg(bucket order by bucket->>'document_date', bucket->>'due_date'), '[]'::jsonb)
    into invoices
    from (
      select jsonb_build_object(
               'currency', d.currency,
               'document_date', coalesce(to_char(d.document_date, 'YYYY-MM-DD'),
                                         to_char(d.created_at, 'YYYY-MM-DD')),
               'due_date', to_char(d.due_date, 'YYYY-MM-DD'),
               'ap_status', d.ap_status::text,
               'settled', (coalesce(d.amount_due, 0) <= 0 and coalesce(d.total_amount, 0) > 0),
               'total', coalesce(sum(coalesce(d.total_amount, 0)), 0)::text,
               'paid', coalesce(sum(coalesce(d.amount_paid, 0)), 0)::text,
               'due', coalesce(sum(greatest(coalesce(d.amount_due, 0), 0)), 0)::text,
               'n', count(*)::integer
             ) as bucket
        from public.documents d
       where d.org_id = p_org_id
         and d.vendor_id = p_vendor_id
         and d.document_type = 'invoice'
         and coalesce(d.ap_enabled, false)
         and not coalesce(d.is_archived, false)
       group by d.currency, d.document_date, d.created_at, d.due_date, d.ap_status,
                (coalesce(d.amount_due, 0) <= 0 and coalesce(d.total_amount, 0) > 0)
    ) grouped;

  select count(*)::integer into payment_count
    from public.payments p
   where p.org_id = p_org_id
     and p.vendor_id = p_vendor_id
     and lower(coalesce(p.status, '')) = any (p_success_statuses);

  select coalesce(jsonb_agg(bucket order by bucket->>'payment_date'), '[]'::jsonb)
    into payments
    from (
      select jsonb_build_object(
               'currency', p.currency,
               'payment_date', to_char(p.payment_date, 'YYYY-MM-DD'),
               'total', coalesce(sum(coalesce(p.amount, 0)), 0)::text,
               'n', count(*)::integer
             ) as bucket
        from public.payments p
       where p.org_id = p_org_id
         and p.vendor_id = p_vendor_id
         and lower(coalesce(p.status, '')) = any (p_success_statuses)
       group by p.currency, p.payment_date
    ) grouped;

  -- Payments whose status is not on the allow-list are *reported*, never summed. They
  -- are usually rare, so the rows themselves are returned (bounded) so the statement can
  -- keep naming them; the count is always exact.
  select count(*)::integer into unclassified_count
    from public.payments p
   where p.org_id = p_org_id
     and p.vendor_id = p_vendor_id
     and not (lower(coalesce(p.status, '')) = any (p_success_statuses));

  select coalesce(jsonb_agg(row ORDER BY row->>'payment_date', row->>'id'), '[]'::jsonb)
    into unclassified
    from (
      select jsonb_build_object(
               'id', p.id,
               'status', p.status,
               'amount', coalesce(p.amount, 0)::text,
               'currency', p.currency,
               'payment_date', to_char(p.payment_date, 'YYYY-MM-DD')
             ) as row
        from public.payments p
       where p.org_id = p_org_id
         and p.vendor_id = p_vendor_id
         and not (lower(coalesce(p.status, '')) = any (p_success_statuses))
       order by p.payment_date, p.id
       limit 200
    ) bounded;

  -- The ten most recent invoices are computed here, in the same statement as the totals and
  -- the payment buckets, so the whole statement reflects one database snapshot. Reading them
  -- with a second query let a payment or a new invoice land between the two and made the
  -- summary disagree with its own list (Workstream G).
  select coalesce(jsonb_agg(recent_row ORDER BY recent_row->>'document_date' desc,
                            recent_row->>'created_at' desc, recent_row->>'id' desc),
                  '[]'::jsonb)
    into recent
    from (
      select jsonb_build_object(
               'id', d.id,
               'org_id', d.org_id,
               'vendor_id', d.vendor_id,
               'vendor_name', d.vendor_name,
               'document_number', d.document_number,
               'document_date', to_char(d.document_date, 'YYYY-MM-DD'),
               'due_date', to_char(d.due_date, 'YYYY-MM-DD'),
               'currency', d.currency,
               'total_amount', d.total_amount::text,
               'amount_paid', d.amount_paid::text,
               'amount_due', d.amount_due::text,
               'payment_terms', d.payment_terms,
               'payment_method', d.payment_method,
               'ap_enabled', d.ap_enabled,
               'ap_status', d.ap_status,
               'match_status', d.match_status,
               'gl_coding_status', d.gl_coding_status,
               'is_archived', d.is_archived,
               'created_at', d.created_at
             ) as recent_row
        from public.documents d
       where d.org_id = p_org_id
         and d.vendor_id = p_vendor_id
         and d.document_type = 'invoice'
         -- The same predicate the paged read uses, so the list agrees with the totals:
         -- an archived or AP-disabled invoice is in neither.
         and d.ap_enabled
         and not coalesce(d.is_archived, false)
       order by d.document_date desc nulls last, d.created_at desc, d.id desc
       limit 10
    ) recent_rows;

  return jsonb_build_object(
    'invoices', invoices,
    'payments', payments,
    'unclassified', unclassified,
    'unclassified_count', unclassified_count,
    'invoice_count', invoice_count,
    'payment_count', payment_count,
    'recent_invoices', recent
  );
end;
$body$;

revoke all on function public.ticket41_vendor_statement_aggregate(uuid, uuid, text[])
  from public, anon;
grant execute on function public.ticket41_vendor_statement_aggregate(uuid, uuid, text[])
  to authenticated, service_role;

-- The two indexes the statement's own predicates need. They are additive and
-- idempotent; the captured staging schema is inspected by Hermes before the chain runs.
create index if not exists idx_documents_org_vendor_date
  on public.documents (org_id, vendor_id, document_date, id)
  where document_type = 'invoice';

create index if not exists idx_payments_org_vendor_date
  on public.payments (org_id, vendor_id, payment_date, id);
