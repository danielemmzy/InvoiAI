-- Selection only enrolls an early invoice. It never dispatches, approves,
-- resets coding/matching, or changes financial values/references/history.
create or replace function public.ticket4_select_ap_invoice(p_org_id uuid,p_actor_id uuid,p_document_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
declare actor public.org_members%rowtype; previous public.documents%rowtype; saved public.documents%rowtype;
begin
 if auth.role() is distinct from 'authenticated' then raise exception 'Not authorized' using errcode='42501'; end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=actor.access_role_id for share;
 select * into previous from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 if coalesce((to_jsonb(previous)->>'is_archived')::boolean,false)
  or previous.status::text in ('quarantined','archived','deleted','voided')
  or previous.document_type::text is distinct from 'invoice' then
  raise exception 'Invoice cannot be selected in its current state' using errcode='55000';
 end if;
 if coalesce(previous.ap_enabled,false) and previous.ap_status is not null then
  return jsonb_build_object('selected',true,'document_id',previous.id,'ap_enabled',true,'ap_status',previous.ap_status);
 end if;
 if coalesce(previous.status::text,'') not in ('pending','needs_review','ocr_complete','failed')
  or coalesce(previous.ap_status::text,'received')<>'received'
  or nullif(to_jsonb(previous)->>'erp_bill_id','') is not null
  or exists(select 1 from public.approval_workflows where org_id=p_org_id and document_id=p_document_id)
  or public.ticket4_document_has_allocations(p_org_id,p_document_id)
  or exists(select 1 from public.invoice_codings where org_id=p_org_id and document_id=p_document_id)
  or exists(select 1 from public.payment_instructions where org_id=p_org_id and document_id=p_document_id)
  or exists(select 1 from public.vendor_credit_applications where org_id=p_org_id and document_id=p_document_id) then
  raise exception 'Verified enrollment/reset contract required' using errcode='55000';
 end if;
 -- Existing capture finance-child triggers lock this same parent, serializing
 -- initial selection against concurrent financial dependency insertion.
 update public.documents set ap_enabled=true,ap_status=coalesce(ap_status,'received')
  where org_id=p_org_id and id=p_document_id returning * into saved;
 if not found or saved.id is null or saved.ap_enabled is not true then raise exception 'Invoice selection persistence unavailable'; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'ap.invoice_selected','document',saved.id,to_jsonb(previous),to_jsonb(saved),false);
 if not found then raise exception 'Required invoice selection audit unavailable'; end if;
 return jsonb_build_object('selected',true,'document_id',saved.id,'ap_enabled',true,'ap_status',saved.ap_status);
end;
$body$;
revoke all on function public.ticket4_select_ap_invoice(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.ticket4_select_ap_invoice(uuid,uuid,uuid) to authenticated;
