-- Legacy line-save composes the completed GL boundary in one transaction.
-- An amount is a consistency assertion against captured line data, not a way
-- to rewrite financial amounts without capture validation/reapproval.
create or replace function public.ticket4_save_ap_line_coding(
 p_org_id uuid,p_actor_id uuid,p_document_id uuid,p_line_item_id uuid,p_gl_account_id uuid,p_amount numeric default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
declare
 actor public.org_members%rowtype; doc public.documents%rowtype;
 line public.document_line_items%rowtype; account public.chart_of_accounts%rowtype;
 previous public.invoice_codings%rowtype; saved public.invoice_codings%rowtype;
 before_state jsonb; result jsonb; revoked boolean:=false;
begin
 if auth.role() is distinct from 'authenticated' then raise exception 'Not authorized' using errcode='42501'; end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:edit');
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=actor.access_role_id for share;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:edit');
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 if coalesce((to_jsonb(doc)->>'is_archived')::boolean,false)
 or doc.status::text in ('quarantined','archived','deleted','voided','processing','ocr_running')
 or nullif(to_jsonb(doc)->>'erp_bill_id','') is not null
 or doc.ap_status::text in ('syncing_to_erp','payment_ready','paid','reconciled','voided') then
  raise exception 'Coding cannot change in its current state' using errcode='55000';
 end if;
 select * into line from public.document_line_items where org_id=p_org_id
 and document_id=p_document_id and id=p_line_item_id for update;
 if not found then raise exception 'Invalid coding reference' using errcode='22023'; end if;
 if line.amount is null or line.amount<0 or line.amount::text in ('NaN','Infinity','-Infinity')
 or (p_amount is not null and p_amount is distinct from line.amount) then
  raise exception 'Coding amount must match the captured line' using errcode='22023';
 end if;
 select * into account from public.chart_of_accounts where org_id=p_org_id and id=p_gl_account_id for share;
 if not found then return null; end if;
 if not account.is_active or not account.is_postable then
  raise exception 'Account is not available for posting' using errcode='55000';
 end if;
 select * into previous from public.invoice_codings where org_id=p_org_id
 and document_id=p_document_id and line_item_id=p_line_item_id for update;
 if previous.id is not null and previous.gl_account_id=account.id
 and previous.amount is not distinct from line.amount and previous.source='manual' and previous.confidence=100
 and previous.gl_account_code is not distinct from account.account_code
 and previous.gl_account_name is not distinct from account.account_name
 and line.gl_account_id=account.id and line.gl_account_code is not distinct from account.account_code
 and line.gl_account_name is not distinct from account.account_name then
  return jsonb_build_object('saved',true,'gl_account',to_jsonb(account),'approval_revoked',false);
 end if;
 if previous.id is null and exists(select 1 from public.approval_workflows where org_id=p_org_id
 and document_id=p_document_id and status::text in ('pending','in_review','approved')) then
  raise exception 'Initial coding cannot bypass workflow review' using errcode='55000';
 end if;
 revoked:=previous.id is not null and (previous.gl_account_id is distinct from account.id or previous.amount is distinct from line.amount)
 and (previous.status::text='approved' or doc.status::text='approved' or doc.ap_status::text='approved'
 or exists(select 1 from public.approval_workflows where org_id=p_org_id and document_id=p_document_id and status::text in ('pending','in_review','approved')));
 before_state:=jsonb_build_object('document',to_jsonb(doc),'line',to_jsonb(line),
 'coding',case when previous.id is null then '{}'::jsonb else to_jsonb(previous) end,
 'workflows',(select coalesce(jsonb_agg(to_jsonb(w) order by id),'[]') from public.approval_workflows w where org_id=p_org_id and document_id=p_document_id));
 result:=public.override_gl_coding_with_audit(p_org_id,p_document_id,p_line_item_id,p_actor_id,p_gl_account_id,null,null,'manual');
 if result is null then raise exception 'Coding unavailable' using errcode='55000'; end if;
 update public.invoice_codings set amount=line.amount,confidence=100,
 status=case when revoked then 'needs_review' else status end,
 approved_by=case when revoked then null when status::text='approved' then p_actor_id else approved_by end
 where org_id=p_org_id and document_id=p_document_id and line_item_id=p_line_item_id returning * into saved;
 if revoked then
  update public.documents set status='needs_review',ap_status='coding',gl_coding_status='needs_review'
  where org_id=p_org_id and id=p_document_id;
  update public.approval_workflows set status='cancelled',updated_at=clock_timestamp()
  where org_id=p_org_id and document_id=p_document_id and status::text in ('pending','in_review','approved');
 end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'ap.line_coding_saved','document',p_document_id,before_state,
 jsonb_build_object('coding',to_jsonb(saved),'line',(select to_jsonb(l) from public.document_line_items l where org_id=p_org_id and id=p_line_item_id),
 'document',(select to_jsonb(d) from public.documents d where org_id=p_org_id and id=p_document_id),
 'workflows',(select coalesce(jsonb_agg(to_jsonb(w) order by id),'[]') from public.approval_workflows w where org_id=p_org_id and document_id=p_document_id),
 'approval_revoked',coalesce(revoked,false)),false);
 return jsonb_build_object('saved',true,'gl_account',to_jsonb(account),'approval_revoked',coalesce(revoked,false));
end;
$body$;
revoke all on function public.ticket4_save_ap_line_coding(uuid,uuid,uuid,uuid,uuid,numeric) from public,anon,service_role;
grant execute on function public.ticket4_save_ap_line_coding(uuid,uuid,uuid,uuid,uuid,numeric) to authenticated;
