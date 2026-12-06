-- Human intake acceptance is NOT a financial approval. Analysis final_decision,
-- document status/AP status, coding and approval rows are never changed here.
-- Depends on the earlier capture migration's finance-child parent locks.
-- Later finance writes must also honor archival, including writers that were
-- waiting on the action's parent lock. No historical function is rewritten.
create or replace function public.ticket4_document_action_active_parent()
returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $body$
declare archived boolean;
begin
 select is_archived into archived from public.documents
  where org_id=new.org_id and id=new.document_id for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 if coalesce(archived,false) then
  raise exception 'Document action state conflict' using errcode='55000';
 end if;
 return new;
end;
$body$;
revoke all on function public.ticket4_document_action_active_parent() from public,anon,authenticated,service_role;
do $body$
declare relation text;
begin
 foreach relation in array array['approval_workflows','document_match_allocations',
  'document_po_line_allocations','document_receipt_line_allocations',
  'document_purchase_order_allocations',
  'invoice_codings','payment_instructions','vendor_credit_applications'] loop
  -- Allocation storage differs between the repo (Ticket 21/22) and the
  -- deployed design, so an absent relation is skipped, not an error.
  if to_regclass('public.'||relation) is null then continue; end if;
  execute format('drop trigger if exists ticket4_document_action_active_parent on public.%I',relation);
  execute format('create trigger ticket4_document_action_active_parent before insert or update on public.%I for each row execute function public.ticket4_document_action_active_parent()',relation);
 end loop;
end;
$body$;

create or replace function public.ticket4_document_action(
 p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_action text,p_reason text default null
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public
as $body$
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
 -- No status reset, retry counter, audit-success claim or in-process task
 -- scheduling occurs without a durable worker/outbox authorization contract.
 if p_action in ('analyze','retry') then
  if coalesce(previous.is_archived,false) then return null; end if;
  raise exception 'Verified worker dispatch contract required' using errcode='55000';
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
$body$;
revoke all on function public.ticket4_document_action(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_document_action(uuid,uuid,uuid,text,text) to authenticated;
