-- AC7: an approved GL coding cannot be replaced while approval stays valid.
create or replace function public.override_gl_coding_with_audit(
 p_org_id uuid,p_document_id uuid,p_line_item_id uuid,p_actor_id uuid,
 p_gl_account_id uuid,p_gl_account_code text,p_gl_account_name text,p_source text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare doc public.documents%rowtype; previous public.invoice_codings%rowtype; saved public.invoice_codings%rowtype; revoked boolean:=false;
begin
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.document_line_items where org_id=p_org_id and id=p_line_item_id for update;
 if not found then raise exception 'Invalid coding line' using errcode='22023'; end if;
 if p_gl_account_id is null or nullif(btrim(p_gl_account_code),'') is null or nullif(btrim(p_gl_account_name),'') is null then
 raise exception 'GL account is incomplete' using errcode='22023'; end if;
 select * into previous from public.invoice_codings where org_id=p_org_id and document_id=p_document_id and line_item_id=p_line_item_id for update;
 if found then
  revoked:=previous.status='approved' and previous.gl_account_id is distinct from p_gl_account_id;
  update public.invoice_codings set gl_account_id=p_gl_account_id,gl_account_code=p_gl_account_code,
  gl_account_name=p_gl_account_name,source=coalesce(nullif(btrim(p_source),''),'manual'),
  status=case when revoked then 'needs_review' else previous.status end,
  approved_by=case when revoked then null else previous.approved_by end
  where id=previous.id and org_id=p_org_id returning * into saved;
 else
  insert into public.invoice_codings(org_id,document_id,line_item_id,gl_account_id,gl_account_code,gl_account_name,source,status,created_by)
  values(p_org_id,p_document_id,p_line_item_id,p_gl_account_id,p_gl_account_code,p_gl_account_name,coalesce(nullif(btrim(p_source),''),'manual'),'approved',p_actor_id)
  returning * into saved;
 end if;
 update public.document_line_items set gl_account_id=p_gl_account_id,gl_account_code=p_gl_account_code,gl_account_name=p_gl_account_name
 where org_id=p_org_id and id=p_line_item_id;
 if revoked then
  update public.documents set status='needs_review',ap_status='coding',gl_coding_status='needs_review',processed_by=coalesce(processed_by,p_actor_id)
  where org_id=p_org_id and id=p_document_id;
  update public.approval_workflows set status='cancelled',updated_at=clock_timestamp()
  where org_id=p_org_id and document_id=p_document_id and status::text in('pending','in_review','approved');
  insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
  values(p_org_id,p_actor_id,'ap.gl_coding_changed_after_approval','document',p_document_id,
  jsonb_build_object('gl_account_id',previous.gl_account_id),jsonb_build_object('gl_account_id',p_gl_account_id,'approval_revoked',true),false);
 end if;
 return jsonb_build_object('coded',to_jsonb(saved),'approval_revoked',revoked);
end $$;
revoke all on function public.override_gl_coding_with_audit(uuid,uuid,uuid,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.override_gl_coding_with_audit(uuid,uuid,uuid,uuid,uuid,text,text,text) to service_role;
