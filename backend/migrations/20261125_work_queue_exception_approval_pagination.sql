-- Bounded, tenant-scoped AP exception and current-user approval queue reads.
-- Existing array routes and mutation workflows remain unchanged.

begin;

create or replace function public.ap_exception_queue_page(
    p_org_id uuid,
    p_limit integer,
    p_status text default null,
    p_exception_type text default null,
    p_severity text default null,
    p_vendor_id uuid default null,
    p_cursor_created_at timestamptz default null,
    p_cursor_id uuid default null
)
returns table (items jsonb, total bigint, has_more boolean)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
    with filtered as materialized (
        select e.*
        from public.invoice_exceptions as e
        where e.org_id = p_org_id
          and e.status::text in ('open', 'in_review', 'escalated')
          and (p_status is null or e.status::text = p_status)
          and (p_exception_type is null or e.exception_type::text = p_exception_type)
          and (p_severity is null or e.severity = p_severity)
          and (p_vendor_id is null or exists (
              select 1 from public.documents as d
              where d.id = e.document_id
                and d.org_id = p_org_id
                and d.vendor_id = p_vendor_id
          ))
    ),
    counted as (
        select count(*)::bigint as total from filtered
    ),
    candidates as materialized (
        select f.*
        from filtered as f
        where p_cursor_created_at is null
           or (f.created_at, f.id) < (p_cursor_created_at, p_cursor_id)
        order by f.created_at desc, f.id desc
        limit p_limit + 1
    ),
    page_rows as (
        select * from candidates order by created_at desc, id desc limit p_limit
    ),
    page_documents as (
        select
            e.*,
            case when d.id is null then null else jsonb_build_object(
                'id', d.id,
                'document_number', d.document_number,
                'vendor_name', d.vendor_name,
                'file_name', d.file_name,
                'total_amount', d.total_amount,
                'currency', d.currency,
                'ap_status', d.ap_status
            ) end as document
        from page_rows as e
        left join public.documents as d
          on d.id = e.document_id
         and d.org_id = p_org_id
    )
    select
        coalesce((
            select jsonb_agg(to_jsonb(page_documents)
                             order by page_documents.created_at desc, page_documents.id desc)
            from page_documents
        ), '[]'::jsonb),
        counted.total,
        (select count(*) > p_limit from candidates)
    from counted;
$$;

revoke all on function public.ap_exception_queue_page(uuid, integer, text, text, text, uuid, timestamptz, uuid)
    from public, anon, authenticated;
grant execute on function public.ap_exception_queue_page(uuid, integer, text, text, text, uuid, timestamptz, uuid)
    to service_role;

create or replace function public.approval_queue_page_for_user(
    p_org_id uuid,
    p_user_id uuid,
    p_limit integer,
    p_due text,
    p_now timestamptz,
    p_cursor_due_is_null boolean default false,
    p_cursor_due timestamptz default null,
    p_cursor_initiated_at timestamptz default null,
    p_cursor_step_id uuid default null
)
returns table (items jsonb, total bigint, has_more boolean)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
    with visible as materialized (
        select
            s.id as step_id,
            s.org_id,
            s.workflow_id,
            s.step_name,
            s.step_number,
            s.approver_id,
            s.approver_group_id,
            s.claimed_by,
            coalesce(s.due_date, w.due_date) as due_date,
            w.initiated_at,
            coalesce(w.is_urgent, false) as is_urgent,
            w.document_id
        from public.approval_steps as s
        join public.approval_workflows as w
          on w.id = s.workflow_id
         and w.org_id = s.org_id
        where s.org_id = p_org_id
          and w.org_id = p_org_id
          and s.decision::text = 'pending'
          and (
              s.approver_id = p_user_id
              or s.claimed_by = p_user_id
              or (
                  s.approver_group_id is not null
                  and s.claimed_by is null
                  and exists (
                      select 1
                      from public.ap_approval_group_members as gm
                      join public.ap_approval_groups as g
                        on g.id = gm.group_id
                       and g.org_id = p_org_id
                      where gm.group_id = s.approver_group_id
                        and gm.user_id = p_user_id
                  )
              )
          )
          and (p_due = 'all' or (p_due = 'overdue' and coalesce(s.due_date, w.due_date) < p_now))
    ),
    counted as (
        select count(*)::bigint as total from visible
    ),
    after_cursor as materialized (
        select v.*
        from visible as v
        where p_cursor_step_id is null
           or (
               p_cursor_due_is_null
               and v.due_date is null
               and (v.initiated_at, v.step_id) > (p_cursor_initiated_at, p_cursor_step_id)
           )
           or (
               not p_cursor_due_is_null
               and (
                   v.due_date is null
                   or v.due_date > p_cursor_due
                   or (v.due_date = p_cursor_due and (v.initiated_at, v.step_id) > (p_cursor_initiated_at, p_cursor_step_id))
               )
           )
        order by v.due_date asc nulls last, v.initiated_at asc, v.step_id asc
        limit p_limit + 1
    ),
    page_rows as (
        select * from after_cursor order by due_date asc nulls last, initiated_at asc, step_id asc limit p_limit
    ),
    page_enriched as (
        select
            p.*,
            d.document_number,
            d.vendor_name,
            coalesce(d.total_amount, 0) as total_amount,
            coalesce(d.currency, 'USD') as currency,
            coalesce(d.document_type::text, 'invoice') as document_type,
            a.health_score,
            a.risk_level,
            a.recommendation
        from page_rows as p
        left join public.documents as d
          on d.id = p.document_id
         and d.org_id = p.org_id
        left join lateral (
            select da.health_score, da.risk_level, da.recommendation
            from public.document_analyses as da
            where da.org_id = p.org_id and da.document_id = p.document_id
            order by da.created_at desc, da.id desc
            limit 1
        ) as a on true
    )
    select
        coalesce((
            select jsonb_agg(to_jsonb(page_enriched) order by page_enriched.due_date asc nulls last,
                                                      page_enriched.initiated_at asc,
                                                      page_enriched.step_id asc)
            from page_enriched
        ), '[]'::jsonb),
        counted.total,
        (select count(*) > p_limit from after_cursor)
    from counted;
$$;

revoke all on function public.approval_queue_page_for_user(uuid, uuid, integer, text, timestamptz, boolean, timestamptz, timestamptz, uuid)
    from public, anon, authenticated;
grant execute on function public.approval_queue_page_for_user(uuid, uuid, integer, text, timestamptz, boolean, timestamptz, timestamptz, uuid)
    to service_role;

create index if not exists idx_invoice_exceptions_org_queue_cursor
    on public.invoice_exceptions (org_id, created_at desc, id desc)
    where status in ('open', 'in_review', 'escalated');
create index if not exists idx_invoice_exceptions_org_type_queue_cursor
    on public.invoice_exceptions (org_id, exception_type, created_at desc, id desc)
    where status in ('open', 'in_review', 'escalated');
create index if not exists idx_approval_steps_org_pending_due_cursor
    on public.approval_steps (org_id, due_date, workflow_id, id)
    where decision = 'pending';
create index if not exists idx_approval_steps_org_pending_approver_due
    on public.approval_steps (org_id, approver_id, due_date, id)
    where decision = 'pending';
create index if not exists idx_approval_steps_org_pending_claim_due
    on public.approval_steps (org_id, claimed_by, due_date, id)
    where decision = 'pending';
create index if not exists idx_approval_steps_org_pending_group_due
    on public.approval_steps (org_id, approver_group_id, due_date, id)
    where decision = 'pending';
create index if not exists idx_approval_group_members_user_group
    on public.ap_approval_group_members (user_id, group_id);
create index if not exists idx_document_analyses_org_document_latest
    on public.document_analyses (org_id, document_id, created_at desc, id desc);

commit;

notify pgrst, 'reload schema';
