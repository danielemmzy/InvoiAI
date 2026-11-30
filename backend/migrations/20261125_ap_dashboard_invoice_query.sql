-- Database-side filtering, exact counting, sorting, and pagination for AP invoices.
-- Returns one envelope row so an empty page still carries the exact filtered total.
-- The service-role backend supplies p_org_id from verified organization context;
-- documents and joined vendors are also scoped explicitly to that organization.

begin;

create or replace function public.ap_dashboard_invoice_query(
    p_org_id uuid,
    p_date_from date,
    p_date_to date,
    p_vendor_id uuid,
    p_currency text,
    p_today date,
    p_status text,
    p_ap_status text,
    p_priority text,
    p_search text,
    p_limit integer,
    p_offset integer,
    p_sort_by text,
    p_sort_order text
)
returns table (items jsonb, total bigint)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
    v_projection_sql text := $projection$
        with base as (
            select
                d.id,
                d.org_id,
                d.vendor_id,
                coalesce(nullif(d.vendor_name, ''), v.name, 'Unknown vendor')::text as vendor_name,
                d.document_number::text as document_number,
                d.document_date::date as document_date,
                d.due_date::date as due_date,
                d.currency::text as currency,
                d.total_amount::numeric as total_amount,
                d.amount_paid::numeric as amount_paid,
                d.amount_due::numeric as amount_due,
                d.payment_terms::text as payment_terms,
                d.payment_method::text as payment_method,
                d.ap_enabled,
                d.ap_status::text as ap_status,
                d.match_status::text as match_status,
                d.gl_coding_status::text as gl_coding_status,
                d.is_archived,
                d.created_at::timestamptz as created_at,
                case
                    when lower(coalesce(d.ap_status::text, '')) = 'rejected' then 'rejected'
                    when lower(coalesce(d.ap_status::text, '')) = 'match_exception' then 'match_exception'
                    when lower(coalesce(d.ap_status::text, '')) = 'coding_exception' then 'coding_exception'
                    when lower(coalesce(d.ap_status::text, '')) = 'awaiting_approval' then 'awaiting_approval'
                    when lower(coalesce(d.ap_status::text, '')) = 'approved' then 'approved'
                    when lower(coalesce(d.ap_status::text, '')) = 'payment_ready' then 'payment_ready'
                    when lower(coalesce(d.ap_status::text, '')) in ('paid', 'reconciled') then 'paid'
                    when coalesce(d.amount_due, 0) <= 0
                         and (coalesce(d.total_amount, 0) > 0 or coalesce(d.amount_paid, 0) > 0) then 'paid'
                    when coalesce(d.amount_paid, 0) > 0 then 'partially_paid'
                    when d.due_date is not null
                         and coalesce(d.amount_due, 0) > 0
                         and d.due_date::date < $6 then 'overdue'
                    else 'open'
                end::text as computed_status
            from public.documents as d
            left join public.vendors as v
              on v.id = d.vendor_id
             and v.org_id = d.org_id
            where d.org_id = $1
              and d.document_type = 'invoice'
              and d.ap_enabled is true
              and d.is_archived is false
              and ($2 is null or d.document_date >= $2)
              and ($3 is null or d.document_date <= $3)
              and ($4 is null or d.vendor_id = $4)
              and ($5 is null or upper(d.currency::text) = upper($5))
        )
        select
            base.*,
            case
                when base.computed_status = 'overdue' then
                    case
                        when ($6 - base.due_date) >= 60 then 'urgent'
                        when ($6 - base.due_date) >= 30 then 'high'
                        else 'medium'
                    end
                when base.computed_status in ('match_exception', 'coding_exception') then 'high'
                when base.computed_status = 'awaiting_approval' then 'medium'
                else 'low'
            end::text as computed_priority
        from base
    $projection$;
    v_filter_sql text := $filters$
        where ($7 is null or q.computed_status = $7 or (
            $7 in ('received', 'extracting', 'validating', 'matching', 'coding', 'syncing_to_erp', 'reconciled', 'on_hold')
            and q.ap_status = $7
        ))
          and ($8 is null or q.ap_status = $8)
          and ($9 is null or q.computed_priority = $9)
          and (
              $10 is null
              or btrim($10) = ''
              or strpos(
                  lower(concat_ws(' ', q.vendor_name, coalesce(q.document_number, ''))),
                  lower(btrim($10))
              ) > 0
          )
    $filters$;
    v_order_sql text;
    v_aggregate_order_sql text;
    v_direction text;
    v_total bigint;
    v_items jsonb;
begin
    if p_limit is null or p_limit < 1 or p_limit > 200 or p_offset is null or p_offset < 0 then
        raise exception 'Invalid invoice pagination';
    end if;
    if p_sort_by is null or p_sort_by not in ('issue_date', 'created_at', 'due_date', 'amount') then
        raise exception 'Invalid invoice sort field';
    end if;
    if p_sort_order is null or p_sort_order not in ('asc', 'desc') then
        raise exception 'Invalid invoice sort order';
    end if;

    v_direction := upper(p_sort_order);
    v_order_sql := case p_sort_by
        when 'issue_date' then format('q.document_date %s nulls last, q.created_at desc nulls last, q.id desc', v_direction)
        when 'created_at' then format('q.created_at %s nulls last, q.document_date desc nulls last, q.id desc', v_direction)
        when 'due_date' then format('q.due_date %s nulls last, q.document_date desc nulls last, q.created_at desc nulls last, q.id desc', v_direction)
        when 'amount' then format('q.total_amount %s nulls last, q.document_date desc nulls last, q.created_at desc nulls last, q.id desc', v_direction)
    end;
    v_aggregate_order_sql := replace(v_order_sql, 'q.', 'page_row.');

    execute 'select count(*) from (' || v_projection_sql || ') as q ' || v_filter_sql
        into v_total
        using p_org_id, p_date_from, p_date_to, p_vendor_id, p_currency, p_today,
              p_status, p_ap_status, p_priority, p_search;

    execute
        'select coalesce(jsonb_agg(to_jsonb(page_row) order by ' || v_aggregate_order_sql || '), ''[]''::jsonb) '
        || 'from (select q.* from (' || v_projection_sql || ') as q ' || v_filter_sql
        || ' order by ' || v_order_sql || ' limit $11 offset $12) as page_row'
        into v_items
        using p_org_id, p_date_from, p_date_to, p_vendor_id, p_currency, p_today,
              p_status, p_ap_status, p_priority, p_search, p_limit, p_offset;

    return query select v_items, v_total;
end;
$$;

revoke all on function public.ap_dashboard_invoice_query(
    uuid, date, date, uuid, text, date, text, text, text, text, integer, integer, text, text
) from public;
revoke all on function public.ap_dashboard_invoice_query(
    uuid, date, date, uuid, text, date, text, text, text, text, integer, integer, text, text
) from anon, authenticated;
grant execute on function public.ap_dashboard_invoice_query(
    uuid, date, date, uuid, text, date, text, text, text, text, integer, integer, text, text
) to service_role;

-- Each supported sort has an organization-leading partial index matching its
-- descending/nulls-last order and deterministic tie-break columns.
create index if not exists idx_documents_ap_invoice_queue_order
    on public.documents (org_id, document_date desc nulls last, created_at desc nulls last, id desc)
    where document_type = 'invoice' and ap_enabled is true and is_archived is false;
create index if not exists idx_documents_ap_invoice_created_order
    on public.documents (org_id, created_at desc nulls last, document_date desc nulls last, id desc)
    where document_type = 'invoice' and ap_enabled is true and is_archived is false;
create index if not exists idx_documents_ap_invoice_due_order
    on public.documents (org_id, due_date desc nulls last, document_date desc nulls last, created_at desc nulls last, id desc)
    where document_type = 'invoice' and ap_enabled is true and is_archived is false;
create index if not exists idx_documents_ap_invoice_amount_order
    on public.documents (org_id, total_amount desc nulls last, document_date desc nulls last, created_at desc nulls last, id desc)
    where document_type = 'invoice' and ap_enabled is true and is_archived is false;

commit;

notify pgrst, 'reload schema';
