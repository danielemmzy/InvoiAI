-- AC7: every GL coding mutation, not only approval revocation, is audited.
-- Add scoped line/document/account checks without rewriting the earlier RPC
-- migration. Labels come from the current tenant account, never the caller.
create or replace function public.override_gl_coding_with_audit(
 p_org_id uuid,p_document_id uuid,p_line_item_id uuid,p_actor_id uuid,
 p_gl_account_id uuid,p_gl_account_code text,p_gl_account_name text,p_source text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
declare
 doc public.documents%rowtype;
 previous public.invoice_codings%rowtype;
 saved public.invoice_codings%rowtype;
 account public.chart_of_accounts%rowtype;
 actor public.org_members%rowtype;
 before_line jsonb;
 before_document jsonb;
 revoked boolean:=false;
begin
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:edit',true);
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=actor.access_role_id for share;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:edit',true);
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 if nullif(to_jsonb(doc)->>'erp_bill_id','') is not null
    or doc.ap_status::text in ('syncing_to_erp','payment_ready','paid','reconciled') then
  raise exception 'Coding cannot change in its current state' using errcode='55000';
 end if;
 select to_jsonb(l) into before_line from public.document_line_items l
 where org_id=p_org_id and document_id=p_document_id and id=p_line_item_id for update;
 if not found then raise exception 'Invalid coding reference' using errcode='22023'; end if;
 select * into account from public.chart_of_accounts
 where org_id=p_org_id and id=p_gl_account_id and is_active and is_postable for share;
 if not found then raise exception 'Invalid coding reference' using errcode='22023'; end if;
 select * into previous from public.invoice_codings where org_id=p_org_id
 and document_id=p_document_id and line_item_id=p_line_item_id for update;
 if not found and (doc.status::text='approved' or doc.ap_status::text='approved') then
  raise exception 'Initial coding cannot bypass an existing approval' using errcode='55000';
 end if;
 revoked:=previous.gl_account_id is distinct from account.id
   and (coalesce(previous.status::text='approved',false) or doc.status::text='approved' or doc.ap_status::text='approved');
 before_document:=jsonb_build_object('status',doc.status,'ap_status',doc.ap_status,'gl_coding_status',doc.gl_coding_status);
 if previous.id is not null then
  update public.invoice_codings set gl_account_id=account.id,gl_account_code=account.account_code,
  gl_account_name=account.account_name,source='manual',
  status=case when revoked then 'needs_review' else previous.status end,
  approved_by=case when revoked then null else previous.approved_by end
  where id=previous.id and org_id=p_org_id returning * into saved;
 else
  insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,gl_account_code,gl_account_name,source,status,created_by)
  values(p_org_id,p_document_id,p_line_item_id,account.id,account.account_code,account.account_name,'manual','approved',p_actor_id)
  returning * into saved;
 end if;
 update public.document_line_items set gl_account_id=account.id,
 gl_account_code=account.account_code,gl_account_name=account.account_name
 where org_id=p_org_id and document_id=p_document_id and id=p_line_item_id;
 if revoked then
  update public.documents set status='needs_review',ap_status='coding',gl_coding_status='needs_review',processed_by=coalesce(processed_by,p_actor_id)
  where org_id=p_org_id and id=p_document_id;
  update public.approval_workflows set status='cancelled',updated_at=clock_timestamp()
  where org_id=p_org_id and document_id=p_document_id and status::text in('pending','in_review','approved');
 end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,case when revoked then 'ap.gl_coding_changed_after_approval' else 'ap.gl_coding_changed' end,
 'document',p_document_id,
 jsonb_build_object('gl_account_id',previous.gl_account_id,'coding',case when previous.id is null then '{}'::jsonb else to_jsonb(previous) end,'line',before_line,'document',before_document),
 jsonb_build_object('gl_account_id',account.id,'coding',to_jsonb(saved),'line',(select to_jsonb(l) from public.document_line_items l where org_id=p_org_id and id=p_line_item_id),
 'document',(select jsonb_build_object('status',d.status,'ap_status',d.ap_status,'gl_coding_status',d.gl_coding_status) from public.documents d where org_id=p_org_id and id=p_document_id),
 'approval_revoked',coalesce(revoked,false)),false);
 return jsonb_build_object('coded',to_jsonb(saved),'approval_revoked',coalesce(revoked,false));
end;
$body$;
revoke all on function public.override_gl_coding_with_audit(uuid,uuid,uuid,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.override_gl_coding_with_audit(uuid,uuid,uuid,uuid,uuid,text,text,text) to authenticated,service_role;
