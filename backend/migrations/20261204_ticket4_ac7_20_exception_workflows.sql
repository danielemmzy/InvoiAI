-- Local AC7: human exception correction/waiver, audit and durable recheck.
-- Depends on 20261204_ticket4_ac7_00_dispatch.sql. Never dispatch before commit.
create or replace function public.ticket4_transition_ap_exception(
 p_org_id uuid,p_exception_id uuid,p_actor_id uuid,p_note text,p_waive boolean default false
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,auth as $body$
declare
 before_row public.invoice_exceptions%rowtype;
 after_row public.invoice_exceptions%rowtype;
 doc public.documents%rowtype;
 request jsonb;
 request_id uuid;
 audit_id uuid;
 permission text:=case when p_waive then 'approvals:approve' else 'finance:manage' end;
 target_status text:=case when p_waive then 'waived' else 'resolved' end;
 reason text:=regexp_replace(p_note,'^\s+|\s+$','','g');
 claims jsonb;
 mfa_ok boolean;
begin
 -- This interactive boundary deliberately excludes the helper's worker bypass.
 if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from p_actor_id
    or p_actor_id is null or p_waive is null then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,permission,p_waive);
 if reason is null or length(reason) not between 10 and 1000 or length(regexp_replace(reason,'[^[:alnum:]]','','g'))<5 then
  raise exception 'A meaningful reason of at least 10 characters is required' using errcode='22023';
 end if;
 select * into before_row from public.invoice_exceptions where id=p_exception_id and org_id=p_org_id;
 if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
 -- Same document lock/order as dispatch and input reset. Re-read exception under lock.
 select * into doc from public.documents where id=before_row.document_id and org_id=p_org_id for update;
 if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
 select * into before_row from public.invoice_exceptions
 where id=p_exception_id and org_id=p_org_id and document_id=doc.id for update;
 if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
 perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id for share;
 perform 1 from public.organization_roles r join public.org_members m on m.access_role_id=r.id and m.org_id=r.org_id
 where m.org_id=p_org_id and m.user_id=p_actor_id for share of r;
 -- Check current permissions/freshness again after any lock wait.
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,permission,p_waive);
 if p_waive then
  -- Elevated waiver requires fresh MFA even for non-admin approvers. The canonical
  -- helper additionally enforces its current role policy; it is not replaced here.
  claims:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
  select claims->>'aal'='aal2' and exists (
   select 1 from jsonb_array_elements(coalesce(claims->'amr','[]')) a
   where a->>'method'='totp' and jsonb_typeof(a->'timestamp')='number'
   and (a->>'timestamp')::numeric between extract(epoch from clock_timestamp())-300
                                            and extract(epoch from clock_timestamp())+30
  ) into mfa_ok;
  if not coalesce(mfa_ok,false) and to_regclass('public.auth_mfa_recovery_step_ups') is not null then
   select exists(select 1 from public.auth_mfa_recovery_step_ups
    where user_id=p_actor_id and session_id::text=claims->>'session_id' and expires_at>clock_timestamp()) into mfa_ok;
  end if;
  if not coalesce(mfa_ok,false) then raise exception 'MFA_STEP_UP_REQUIRED' using errcode='42501'; end if;
 end if;
 if before_row.status::text not in ('open','in_review','escalated') or before_row.status is null then
  raise exception 'Exception is no longer open' using errcode='55000';
 end if;
 -- Only measured matching variances are waivable here. Missing prerequisites,
 -- compliance, vendor/bank controls and absent coding must be corrected.
 if p_waive and (before_row.exception_type::text not in('price_mismatch','quantity_mismatch','amount_exceeds_po')
                 or before_row.severity::text='critical') then
  raise exception 'This exception must be corrected' using errcode='55000';
 end if;
 if doc.ap_enabled is distinct from true or doc.ap_status is null
 or doc.ap_status::text not in ('coding','match_exception','coding_exception')
 or (doc.ap_status::text='coding' and coalesce(doc.gl_coding_status::text,'pending')='pending')
 or doc.document_type::text is distinct from 'invoice'
 or doc.status::text in ('approved','paid','synced','archived','voided','processing') then
  raise exception 'Document cannot be rechecked' using errcode='55000';
 end if;
 -- Enqueue validates financial references/workflows and active jobs under this lock.
 request:=public.ticket4_enqueue_ap_request(p_org_id,doc.id,p_actor_id,
  jsonb_build_object('exception_id',p_exception_id,'action',target_status,
                    'input_generation',doc.ap_processing_generation),
  'recheck','exception:'||p_exception_id::text||':'||target_status||':'||doc.ap_processing_generation::text);
 request_id:=(request->>'request_id')::uuid;
 if request_id is null or not exists(select 1 from public.ap_processing_requests
  where id=request_id and org_id=p_org_id and document_id=doc.id and kind='recheck' and status='queued') then
  raise exception 'Durable recheck was not queued' using errcode='55000';
 end if;
 after_row:=jsonb_populate_record(before_row,jsonb_build_object('status',target_status));
 update public.invoice_exceptions set status=after_row.status,resolved_by=p_actor_id,
  resolved_at=clock_timestamp(),resolution_note=reason,updated_at=clock_timestamp(),
  details=coalesce(before_row.details,'{}')||jsonb_build_object('input_generation',doc.ap_processing_generation,
   'recheck_request_id',request_id)
 where id=p_exception_id and org_id=p_org_id returning * into after_row;
 if not found then raise exception 'Exception transition suppressed' using errcode='55000'; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'ap.exception_'||target_status,'invoice_exception',p_exception_id,
  to_jsonb(before_row),to_jsonb(after_row),false) returning id into audit_id;
 if audit_id is null then raise exception 'Required exception audit suppressed' using errcode='55000'; end if;
 return jsonb_build_object('updated',true,'exception_id',p_exception_id,'document_id',doc.id,'org_id',p_org_id,
  'actor_id',p_actor_id,'status',target_status,'resolved',not p_waive,'waived',p_waive,
  'queued',true,'request_id',request_id,'input_generation',doc.ap_processing_generation);
end;
$body$;
revoke all on function public.ticket4_transition_ap_exception(uuid,uuid,uuid,text,boolean) from public,anon,service_role;
grant execute on function public.ticket4_transition_ap_exception(uuid,uuid,uuid,text,boolean) to authenticated;
