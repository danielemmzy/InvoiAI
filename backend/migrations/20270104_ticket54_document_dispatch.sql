-- Ticket 54 — durable document processing dispatch and stalled-work recovery.
--
-- Session 21 closed the last "deliberately not implemented" item (Workstream A9) by establishing
-- the dispatch contract instead of inventing one: the OCR worker polls `documents.status='pending'`
-- and the analysis worker polls `documents.status='ocr_complete'` (see
-- `app/repositories/document/document_repository.py`). A dispatch is therefore a committed state
-- transition, and nothing needs to be scheduled in the request process.
--
-- Two consequences this migration makes explicit:
--   * `analyze` and `retry` are allowed again, but only from states the queue can act on, never for
--     a document that has entered AP, and never while a run is in flight;
--   * a run that died mid-flight (status left at 'ocr_running'/'analysis_running') is requeued by
--     `ticket54_requeue_stalled_processing`, whose update is fenced on the state it observed.
--
-- Nothing here changes money, approval, coding or provider behaviour.

CREATE OR REPLACE FUNCTION public.ticket4_document_action(p_org_id uuid, p_document_id uuid, p_actor_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
 previous public.documents%rowtype;
 saved public.documents%rowtype;
 actor public.org_members%rowtype;
 event text;
begin
 -- The shared helper deliberately permits trusted workers; this interactive
 -- contract does not. Bind the real JWT subject as well as router org/actor.
 if auth.role() is distinct from 'authenticated' or auth.uid() is null
  or auth.uid() is distinct from p_actor_id then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 select * into actor from public.org_members
  where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=actor.access_role_id for share;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,
  case when p_action='archive' then 'documents:delete'
   when p_action in ('analyze','retry') then 'documents:upload' else 'documents:edit' end);
 if p_action='decline' then
  perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:delete');
 end if;
 select * into previous from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 -- Durable dispatch. The workers poll public.documents.status (ocr: 'pending', analysis:
 -- 'ocr_complete'), so the state transition into the queue state *is* the dispatch: there is no
 -- in-process task and no timer. A dispatcher that dies right after this commit leaves the row
 -- exactly where the next poll finds it; a stale worker is refused by capture_version, not by a
 -- lease. Nothing financial is reset, and a document that has entered AP is never re-processed.
 if p_action in ('analyze','retry') then
  if coalesce(previous.is_archived,false) then return null; end if;
  if p_action in ('analyze','retry')
   and (coalesce(previous.ap_enabled,false)
    or coalesce(previous.ap_status::text,'received')<>'received'
    or nullif(previous.erp_bill_id,'') is not null
    or exists(select 1 from public.approval_workflows where org_id=p_org_id and document_id=p_document_id)
    or public.ticket4_document_has_allocations(p_org_id,p_document_id)
    or exists(select 1 from public.invoice_codings where org_id=p_org_id and document_id=p_document_id)
    or exists(select 1 from public.payment_instructions where org_id=p_org_id and document_id=p_document_id)
    or exists(select 1 from public.vendor_credit_applications where org_id=p_org_id and document_id=p_document_id)) then
   raise exception 'Document action state conflict' using errcode='55000';
  end if;
  if previous.status::text in ('ocr_running','analysis_running') then
   raise exception 'Document processing is already running' using errcode='55000';
  end if;
  if previous.status::text='quarantined' then
   raise exception 'Quarantined documents are not re-processed' using errcode='55000';
  end if;
  if p_action='retry' then
   -- A failed document is reprocessed from extraction.
   if previous.status::text<>'failed' then
    raise exception 'Only a failed document can be retried' using errcode='55000';
   end if;
   update public.documents set
    status='pending',intelligence_status='not_requested',error_message=null,
    processing_step='queued',processing_message='Retry queued.',processing_progress=0,
    updated_at=clock_timestamp()
    where org_id=p_org_id and id=p_document_id and status::text='failed'
    returning * into saved;
  else
   -- Analysis only: the extracted text is kept, so the document re-enters at the analysis queue.
   if coalesce(previous.capture_status,'')<>'complete' then
    raise exception 'Capture must be complete before analysis' using errcode='55000';
   end if;
   update public.documents set
    status='ocr_complete',intelligence_status='queued',
    analysis_queued_at=clock_timestamp(),error_message=null,
    processing_step='queued',processing_message='Analysis queued.',processing_progress=0,
    updated_at=clock_timestamp()
    where org_id=p_org_id and id=p_document_id and status::text=previous.status::text
    returning * into saved;
  end if;
  if saved.id is null then
   raise exception 'Document action state conflict' using errcode='55000';
  end if;
  insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
  values(p_org_id,p_actor_id,'document.processing_dispatched','document',p_document_id,
   jsonb_build_object('status',previous.status,'intelligence_status',previous.intelligence_status,
    'processing_step',previous.processing_step,'error_message',previous.error_message),
   jsonb_build_object('status',saved.status,'intelligence_status',saved.intelligence_status,
    'processing_step',saved.processing_step,'queue',
    case when p_action='retry' then 'ocr' else 'analysis' end),false);
  return to_jsonb(saved) || jsonb_build_object('dispatch',
   jsonb_build_object('queue',case when p_action='retry' then 'ocr' else 'analysis' end,
    'document_status',saved.status::text,
    'redispatch_after_seconds',null));
 end if;
 if p_action is null or p_action not in ('accept','decline','archive') then
  raise exception 'Invalid document action' using errcode='22023';
 end if;
 if p_action in ('decline','archive') and
  (nullif(btrim(p_reason),'') is null or length(p_reason)>1000) then
  raise exception 'An archival reason is required' using errcode='22023';
 end if;
 if coalesce(previous.is_archived,false) then
  if p_action='archive' or (p_action='decline' and previous.human_review_status='declined') then
   return to_jsonb(previous);
  end if;
  return null;
 end if;
 -- Conservative early, quiescent intake-only contract. Advanced records need
 -- a separately specified revocation/void/provider contract, not a local reset.
 if coalesce(previous.status::text,'') not in ('needs_review','ocr_complete','failed')
  or coalesce(previous.capture_status,'') not in ('complete','failed')
  or coalesce(previous.intelligence_status,'not_requested') not in ('complete','not_requested','failed')
  or coalesce(previous.ap_enabled,false)
  or coalesce(previous.ap_status::text,'received')<>'received'
  or nullif(previous.erp_bill_id,'') is not null
  or exists(select 1 from public.approval_workflows where org_id=p_org_id and document_id=p_document_id)
  or public.ticket4_document_has_allocations(p_org_id,p_document_id)
  or exists(select 1 from public.invoice_codings where org_id=p_org_id and document_id=p_document_id)
  or exists(select 1 from public.payment_instructions where org_id=p_org_id and document_id=p_document_id)
  or exists(select 1 from public.vendor_credit_applications where org_id=p_org_id and document_id=p_document_id) then
  raise exception 'Document action state conflict' using errcode='55000';
 end if;
 if p_action='accept' then
  if previous.capture_status<>'complete' then
   raise exception 'Capture must be complete before acceptance' using errcode='55000';
  end if;
  if previous.human_review_status='accepted' then return to_jsonb(previous); end if;
  update public.documents set human_review_status='accepted',updated_at=clock_timestamp()
   where org_id=p_org_id and id=p_document_id returning * into saved;
  event:='document.intake_accepted';
 else
  update public.documents set
   human_review_status=case when p_action='decline' then 'declined' else human_review_status end,
   is_archived=true,archived_at=clock_timestamp(),archived_by=p_actor_id,
   archive_reason=btrim(p_reason),updated_at=clock_timestamp()
   where org_id=p_org_id and id=p_document_id returning * into saved;
  event:=case when p_action='decline' then 'document.intake_declined' else 'document.archived' end;
 end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,event,'document',p_document_id,
  jsonb_build_object('human_review_status',previous.human_review_status,'is_archived',previous.is_archived,
   'archived_at',previous.archived_at,'archived_by',previous.archived_by,'archive_reason',previous.archive_reason),
  jsonb_build_object('human_review_status',saved.human_review_status,'is_archived',saved.is_archived,
   'archived_at',saved.archived_at,'archived_by',saved.archived_by,'archive_reason',saved.archive_reason,
   'reason',case when p_action='accept' then 'Human intake acceptance only; not financial approval' else btrim(p_reason) end),false);
 return to_jsonb(saved);
end;
$function$;

revoke all on function public.ticket4_document_action(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_document_action(uuid,uuid,uuid,text,text) to authenticated;

-- Stalled-work recovery. A worker that dies between claiming a document and finishing it leaves the
-- status at '(ocr|analysis)_running' forever, because the pollers only look at the queue states.
-- This sweep requeues exactly those rows: the update re-checks the state it observed, so a run that
-- finished concurrently is never clobbered, and a document that has since entered AP is skipped.
--
-- A requeue is itself a new processing generation: it bumps `capture_version`, so the worker that was
-- presumed dead can no longer commit its stale extraction (`superseded_capture`). Without that, the
-- obsolete run would still be "current" and could overwrite the result of the run that replaced it.
create or replace function public.ticket54_requeue_stalled_processing(
 p_max_age interval default '00:15:00',
 p_limit integer default 50
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,public
as $body$
declare
 rows jsonb;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 if p_max_age is null or p_max_age < interval '00:01:00' then
  raise exception 'A stalled-work sweep needs a floor of at least one minute' using errcode='22023';
 end if;
 if p_limit is null or p_limit < 1 or p_limit > 500 then
  raise exception 'Invalid sweep limit' using errcode='22023';
 end if;
 with stale as (
  select d.id, d.org_id, d.status::text as from_status
   from public.documents d
  where d.status::text in ('ocr_running','analysis_running')
    and d.updated_at < clock_timestamp() - p_max_age
    and coalesce(d.is_archived,false) = false
    and coalesce(d.ap_enabled,false) = false
    and coalesce(d.ap_status::text,'received') = 'received'
  order by d.updated_at
  limit p_limit
  for update skip locked
 ), moved as (
  update public.documents d
     set status = case when s.from_status='ocr_running' then 'pending'::public.document_status
                       else 'ocr_complete'::public.document_status end,
         processing_step='queued',
         processing_message='Requeued after a stalled run.',
         analysis_queued_at=case when s.from_status='analysis_running' then clock_timestamp()
                                 else d.analysis_queued_at end,
         -- Supersede every in-flight run: the version they hold is no longer current.
         capture_version=d.capture_version + 1,
         error_message=null,
         updated_at=clock_timestamp()
    from stale s
   where d.id = s.id and d.org_id = s.org_id and d.status::text = s.from_status
  returning d.id, s.from_status, d.status::text as to_status, d.capture_version
 )
 select coalesce(jsonb_agg(jsonb_build_object(
          'document_id', id, 'from', from_status, 'to', to_status,
          'capture_version', capture_version)), '[]'::jsonb)
   into rows
   from moved;
 return jsonb_build_object('requeued', rows, 'count', jsonb_array_length(rows));
end;
$body$;
revoke all on function public.ticket54_requeue_stalled_processing(interval,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.ticket54_requeue_stalled_processing(interval,integer) to service_role;
