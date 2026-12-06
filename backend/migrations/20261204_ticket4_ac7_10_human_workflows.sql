-- Local-only AC7 human workflow transactions. Routing remains in APRoutingEngine.
-- SQL never accepts automatic approvals or runs an interactive mutation as a worker.
create or replace function public.ticket4_assert_ap_human(p_org_id uuid,p_actor_id uuid,p_financial boolean default false)
returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare claims jsonb; valid_mfa boolean;
begin
 if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from p_actor_id then
  raise exception 'Not authorized' using errcode='42501'; end if;
 -- Lock current authority before checking it, including custom profile revocation.
 perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles r join public.org_members m on m.access_role_id=r.id and m.org_id=r.org_id
  where m.org_id=p_org_id and m.user_id=p_actor_id for share of r;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage',p_financial);
 if p_financial then
  claims:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
  select claims->>'aal'='aal2' and exists(select 1 from jsonb_array_elements(coalesce(claims->'amr','[]')) a
   where a->>'method'='totp' and jsonb_typeof(a->'timestamp')='number'
   and (a->>'timestamp')::numeric between extract(epoch from clock_timestamp())-300 and extract(epoch from clock_timestamp())+30)
   into valid_mfa;
  if not coalesce(valid_mfa,false) then
   select exists(select 1 from public.auth_mfa_recovery_step_ups where user_id=p_actor_id
    and session_id::text=claims->>'session_id' and expires_at>clock_timestamp()) into valid_mfa;
  end if;
  if not coalesce(valid_mfa,false) then raise exception 'MFA_STEP_UP_REQUIRED' using errcode='42501'; end if;
 end if;
end $$;
revoke all on function public.ticket4_assert_ap_human(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create or replace function public.ticket4_lock_ap_coding(p_org_id uuid,p_document_id uuid,p_approved boolean)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare expected integer; actual integer;
begin
 perform 1 from public.document_line_items where org_id=p_org_id and document_id=p_document_id order by id for update;
 perform 1 from public.invoice_codings where org_id=p_org_id and document_id=p_document_id order by id for update;
 perform 1 from public.chart_of_accounts a join public.invoice_codings c on c.gl_account_id=a.id
  where c.org_id=p_org_id and c.document_id=p_document_id order by a.id for share of a;
 select count(*) into expected from public.document_line_items where org_id=p_org_id and document_id=p_document_id;
 if expected=0 then raise exception 'Invoice lines are required' using errcode='55000'; end if;
 select count(*) into actual from public.invoice_codings c join public.document_line_items l
  on l.id=c.line_item_id and l.org_id=c.org_id and l.document_id=c.document_id
  join public.chart_of_accounts a on a.id=c.gl_account_id and a.org_id=c.org_id
  where c.org_id=p_org_id and c.document_id=p_document_id and a.is_active and a.is_postable
  and (not p_approved or c.status::text in('approved','auto_coded'));
 if actual<>expected or (select count(*) from public.invoice_codings where org_id=p_org_id and document_id=p_document_id)<>expected then
  raise exception 'Every invoice line requires valid scoped coding' using errcode='55000'; end if;
 return expected;
end $$;
revoke all on function public.ticket4_lock_ap_coding(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create or replace function public.ticket4_approve_ap_coding(p_org_id uuid,p_document_id uuid,p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare doc public.documents%rowtype; expected integer; affected integer; audit_id uuid; before_rows jsonb; result jsonb;
begin
 perform public.ticket4_assert_ap_human(p_org_id,p_actor_id,true);
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
 if not coalesce(doc.ap_enabled,false) or doc.document_type::text not in('invoice','credit_note')
  or doc.status::text in('approved','rejected','archived','deleted','synced','voided')
  or coalesce(doc.ap_status::text,'') not in('coding','coding_exception') or doc.erp_bill_id is not null
  or exists(select 1 from public.approval_workflows where org_id=p_org_id and document_id=doc.id and status::text not in('cancelled','expired'))
  or exists(select 1 from public.ap_processing_requests where org_id=p_org_id and document_id=doc.id and status in('queued','processing')) then
  raise exception 'Invoice is not available for human coding approval' using errcode='55000'; end if;
 expected:=public.ticket4_lock_ap_coding(p_org_id,doc.id,false);
 if exists(select 1 from public.invoice_codings where org_id=p_org_id and document_id=doc.id
  and coalesce(status::text,'') not in('auto_coded','needs_review','approved')) then
  raise exception 'Coding is not ready for a human decision' using errcode='55000'; end if;
 perform 1 from public.invoice_exceptions where org_id=p_org_id and document_id=doc.id order by id for update;
 -- Recheck wall-clock MFA after every potentially blocking lock.
 perform public.ticket4_assert_ap_human(p_org_id,p_actor_id,true);
 result:=jsonb_build_object('org_id',p_org_id,'document_id',doc.id,'actor_id',p_actor_id,'approved',true,
  'gl_coding_status','approved','ap_status','coding','updated',expected);
 if doc.gl_coding_status::text='approved' and not exists(select 1 from public.invoice_codings
  where org_id=p_org_id and document_id=doc.id and (status::text<>'approved' or approved_by is null)) then
  return result||jsonb_build_object('already_approved',true);
 end if;
 before_rows:=jsonb_build_object('document',to_jsonb(doc),'codings',(select jsonb_agg(to_jsonb(c) order by c.id)
  from public.invoice_codings c where c.org_id=p_org_id and c.document_id=doc.id),'exceptions',
  (select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]') from public.invoice_exceptions e where e.org_id=p_org_id and e.document_id=doc.id));
 update public.invoice_codings set status='approved',updated_at=clock_timestamp(),
  approved_by=case when status='approved' then coalesce(approved_by,p_actor_id) else p_actor_id end
  where org_id=p_org_id and document_id=doc.id;
 get diagnostics affected=row_count;
 if affected<>expected then raise exception 'Coding persistence failed' using errcode='55000'; end if;
 select count(*) into expected from public.invoice_exceptions where org_id=p_org_id and document_id=doc.id
  and exception_type::text='gl_coding_required' and status::text in('open','in_review','escalated');
 update public.invoice_exceptions set status='resolved',resolved_by=p_actor_id,resolved_at=clock_timestamp(),resolution_note='Human coding approval'
  where org_id=p_org_id and document_id=doc.id and exception_type::text='gl_coding_required' and status::text in('open','in_review','escalated');
 get diagnostics affected=row_count;
 if affected<>expected then raise exception 'Exception persistence failed' using errcode='55000'; end if;
 update public.documents set gl_coding_status='approved',ap_status='coding',ap_processed_by=p_actor_id,updated_at=clock_timestamp()
  where org_id=p_org_id and id=doc.id;
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'Document persistence failed' using errcode='55000'; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'ap.coding_approved','document',doc.id,before_rows,
  jsonb_build_object('document',(select to_jsonb(d) from public.documents d where d.id=doc.id and d.org_id=p_org_id),
   'codings',(select jsonb_agg(to_jsonb(c) order by c.id) from public.invoice_codings c where c.document_id=doc.id and c.org_id=p_org_id),
   'exceptions',(select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]') from public.invoice_exceptions e where e.document_id=doc.id and e.org_id=p_org_id)),false)
 returning id into audit_id;
 if audit_id is null then raise exception 'Required audit was not persisted' using errcode='55000'; end if;
 return result||jsonb_build_object('already_approved',false);
end $$;
revoke all on function public.ticket4_approve_ap_coding(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.ticket4_approve_ap_coding(uuid,uuid,uuid) to authenticated;

create or replace function public.ticket4_submit_ap_approval(p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_plan jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare doc public.documents%rowtype; w public.approval_workflows%rowtype; a public.document_analyses%rowtype;
 vendor public.vendors%rowtype;
 s public.approval_steps%rowtype; item jsonb; member public.org_members%rowtype;
 workflow_id uuid:=gen_random_uuid(); step_id uuid; first_step uuid; history_id uuid; audit_id uuid;
 mode text; expected integer; affected integer; n integer:=0; authority_ok boolean; v_before jsonb;
 decision_time timestamptz:=clock_timestamp();
begin
 perform public.ticket4_assert_ap_human(p_org_id,p_actor_id,false);
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
 if not coalesce(doc.ap_enabled,false) or doc.document_type::text not in('invoice','credit_note')
  or doc.status::text in('approved','rejected','archived','deleted','synced','voided') or doc.erp_bill_id is not null
  or exists(select 1 from public.ap_processing_requests where org_id=p_org_id and document_id=doc.id and status in('queued','processing')) then
  raise exception 'Invoice is not available for submission' using errcode='55000'; end if;
 perform 1 from public.approval_workflows where org_id=p_org_id and document_id=doc.id order by id for update;
 select * into w from public.approval_workflows where org_id=p_org_id and document_id=doc.id and status::text not in('cancelled','expired') order by initiated_at desc limit 1;
 if found then
  if doc.ap_status::text<>'awaiting_approval' or w.status::text not in('pending','in_review','escalated')
   or w.workflow_type<>'bill' or w.auto_approved or w.auto_rejected
   or (select count(*) from public.approval_steps existing_step where existing_step.org_id=p_org_id and existing_step.workflow_id=w.id)<>w.total_steps
   or w.total_steps<1 or not exists(select 1 from public.audit_logs where org_id=p_org_id and resource_id=w.id and action='approval.workflow_started') then
   raise exception 'Existing approval workflow is not replayable' using errcode='55000'; end if;
  perform public.ticket4_assert_ap_human(p_org_id,p_actor_id,false);
  return jsonb_build_object('org_id',p_org_id,'document_id',doc.id,'actor_id',p_actor_id,'workflow_id',w.id,
   'submitted',true,'already_submitted',true,'ap_status','awaiting_approval');
 end if;
 if doc.ap_status::text is distinct from 'coding' or coalesce(doc.gl_coding_status::text,'') not in('approved','auto_coded')
  or doc.total_amount is null or doc.total_amount<0 or nullif(btrim(doc.currency),'') is null
  or nullif(btrim(doc.document_number),'') is null then
  raise exception 'Invoice is not ready for submission' using errcode='55000'; end if;
 select * into vendor from public.vendors where id=doc.vendor_id and org_id=p_org_id and is_active and not is_blocked for share;
 if not found then raise exception 'Invalid invoice vendor' using errcode='55000'; end if;
 if p_plan->'vendor_snapshot' is distinct from jsonb_build_object('po_required',vendor.po_required,
   'is_verified',vendor.is_verified,'is_blocked',vendor.is_blocked) then
  raise exception 'Vendor changed during routing' using errcode='55000'; end if;
 if doc.match_status::text not in('not_required','matched') and doc.match_status is not null then
  raise exception 'Matching is incomplete' using errcode='55000'; end if;
 if doc.ap_match_mode::text='two_way' and not coalesce(doc.two_way_match_passed,false)
  or doc.ap_match_mode::text='three_way' and not coalesce(doc.three_way_match_passed,false) then
  -- The recheck can clear the workflow while leaving the raw match flag
  -- false if a human accepted the exact current variance.
  if doc.match_status::text is distinct from 'matched' or not exists(
   select 1 from public.invoice_exceptions e where e.org_id=p_org_id and e.document_id=doc.id
   and e.status::text='waived' and e.details->>'input_generation'=doc.ap_processing_generation::text
   and e.exception_type::text in('price_mismatch','quantity_mismatch','amount_exceeds_po')) then
   raise exception 'Matching is incomplete' using errcode='55000'; end if;
 end if;
 if doc.purchase_order_id is not null then
  perform 1 from public.purchase_orders where id=doc.purchase_order_id and org_id=p_org_id and vendor_id=doc.vendor_id for share;
  if not found then raise exception 'Invalid purchase order' using errcode='55000'; end if;
 end if;
 if doc.goods_receipt_id is not null then
  perform 1 from public.goods_receipts where id=doc.goods_receipt_id and org_id=p_org_id and purchase_order_id=doc.purchase_order_id for share;
  if not found then raise exception 'Invalid goods receipt' using errcode='55000'; end if;
 end if;
 perform public.ticket4_lock_ap_coding(p_org_id,doc.id,true);
 perform 1 from public.invoice_exceptions where org_id=p_org_id and document_id=doc.id order by id for update;
 if exists(select 1 from public.invoice_exceptions where org_id=p_org_id and document_id=doc.id and status::text in('open','in_review','escalated')) then
  raise exception 'Resolve invoice exceptions before submission' using errcode='55000'; end if;
 select * into a from public.document_analyses where org_id=p_org_id and document_id=doc.id order by created_at desc,id desc limit 1 for share;
 if not found or a.id is distinct from (p_plan->>'analysis_id')::uuid or a.risk_level::text is distinct from p_plan->>'risk_level' then
  raise exception 'Current analysis is required' using errcode='55000'; end if;
 if doc.updated_at is distinct from (p_plan->>'document_updated_at')::timestamptz then
  raise exception 'Document changed after routing' using errcode='55000'; end if;
 mode:=p_plan->>'execution_mode';
 if mode is null or mode not in('sequential','parallel','any_one','group') or p_plan ? 'auto_decision'
  or jsonb_typeof(p_plan->'steps') is distinct from 'array' or jsonb_array_length(p_plan->'steps') not between 1 and 100 then
  raise exception 'Human approval plan is required' using errcode='22023'; end if;
 expected:=jsonb_array_length(p_plan->'steps');
 -- Keep concurrent rule inserts, updates and deletes from invalidating the plan.
 lock table public.ap_approval_rules in share mode;
 if p_plan->'rule_snapshot' is distinct from
  (select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') from public.ap_approval_rules r where r.org_id=p_org_id) then
  raise exception 'Approval rules changed after routing' using errcode='55000'; end if;
 for item in select value from jsonb_array_elements(p_plan->'steps') loop
  n:=n+1;
  if (item->>'step_number')::integer is distinct from n or nullif(item->>'step_name','') is null
   or ((item->>'approver_id') is null)=((item->>'approver_group_id') is null) then
   raise exception 'Invalid approval target or sequence' using errcode='22023'; end if;
  if item->>'approver_id' is not null then
   select * into member from public.org_members where org_id=p_org_id and user_id=(item->>'approver_id')::uuid and is_active for share;
   if not found then raise exception 'Invalid approval target' using errcode='22023'; end if;
   perform 1 from public.organization_roles r where r.org_id=p_org_id and r.id=member.access_role_id for share;
   if not (member.role::text in('owner','admin','approver','finance_manager','ap_manager') or exists(
    select 1 from public.organization_roles r where r.org_id=p_org_id and r.id=member.access_role_id and r.is_active
     and (r.permissions ? 'approvals:approve' or r.permissions ? '*'))) then
    raise exception 'Approver lacks current permission' using errcode='42501'; end if;
   perform 1 from public.approval_authorities where org_id=p_org_id and membership_id=member.id order by id for share;
   select exists(select 1 from public.approval_authorities au where au.org_id=p_org_id and au.membership_id=member.id
    and au.approval_type::text='invoice' and upper(au.currency)=upper(doc.currency) and au.is_active and au.limit_amount>=doc.total_amount
    and (au.effective_from is null or au.effective_from<=clock_timestamp()) and (au.effective_until is null or au.effective_until>=clock_timestamp())) into authority_ok;
   if not authority_ok then raise exception 'Approver lacks current authority' using errcode='42501'; end if;
  else
   perform 1 from public.ap_approval_groups where org_id=p_org_id and id=(item->>'approver_group_id')::uuid for share;
   if not found then raise exception 'Invalid approval group' using errcode='22023'; end if;
   perform 1 from public.ap_approval_group_members gm join public.org_members m on m.user_id=gm.user_id and m.org_id=p_org_id
    where gm.group_id=(item->>'approver_group_id')::uuid order by m.id for share of gm,m;
   perform 1 from public.approval_authorities au join public.org_members m on m.id=au.membership_id and m.org_id=au.org_id
    join public.ap_approval_group_members gm on gm.user_id=m.user_id where gm.group_id=(item->>'approver_group_id')::uuid and au.org_id=p_org_id for share of au;
   if not exists(select 1 from public.org_members m join public.ap_approval_group_members gm on gm.user_id=m.user_id
    join public.approval_authorities au on au.membership_id=m.id and au.org_id=m.org_id
    where m.org_id=p_org_id and m.is_active and gm.group_id=(item->>'approver_group_id')::uuid
     and m.role::text in('owner','admin','approver','finance_manager','ap_manager')
     and au.is_active and au.approval_type::text='invoice' and upper(au.currency)=upper(doc.currency) and au.limit_amount>=doc.total_amount
     and (au.effective_from is null or au.effective_from<=clock_timestamp()) and (au.effective_until is null or au.effective_until>=clock_timestamp())) then
    raise exception 'Approval group lacks current authority' using errcode='42501'; end if;
  end if;
 end loop;
 perform public.ticket4_assert_ap_human(p_org_id,p_actor_id,false);
 v_before:=to_jsonb(doc);
 -- Populate typed records for enum/domain compatibility; never cast user text into a parallel schema.
 w:=jsonb_populate_record(null::public.approval_workflows,jsonb_build_object(
  'id',workflow_id,'org_id',p_org_id,'document_id',doc.id,'analysis_id',a.id,'status','in_review','current_step',1,'current_stage',1,
  'total_steps',expected,'execution_mode',mode,'workflow_type','bill','document_amount',doc.total_amount,'document_type',doc.document_type,
  'vendor_name',coalesce(doc.vendor_name,'Unknown vendor'),'risk_level',coalesce(a.risk_level::text,'medium'),
  'initiated_by',p_actor_id,'initiated_at',decision_time,'due_date',decision_time+interval '2 days',
  'escalation_due',decision_time+interval '3 days',
  'auto_approved',false,'auto_rejected',false,'is_urgent',false,'metadata',jsonb_build_object('ap_automation',true,
   'currency',doc.currency,'routed_by_rules',coalesce((p_plan->>'routed_by_rules')::boolean,false))));
 insert into public.approval_workflows(id,org_id,document_id,analysis_id,status,current_step,current_stage,total_steps,execution_mode,workflow_type,
  document_amount,document_type,vendor_name,risk_level,initiated_by,initiated_at,due_date,escalation_due,auto_approved,auto_rejected,is_urgent,metadata)
 values(w.id,w.org_id,w.document_id,w.analysis_id,w.status,w.current_step,w.current_stage,w.total_steps,w.execution_mode,w.workflow_type,
  w.document_amount,w.document_type,w.vendor_name,w.risk_level,w.initiated_by,w.initiated_at,w.due_date,w.escalation_due,w.auto_approved,w.auto_rejected,w.is_urgent,w.metadata)
 returning * into w;
 if w.id is null then raise exception 'Workflow persistence failed' using errcode='55000'; end if;
 for item in select value from jsonb_array_elements(p_plan->'steps') loop
  s:=jsonb_populate_record(null::public.approval_steps,jsonb_build_object('id',gen_random_uuid(),'org_id',p_org_id,'workflow_id',w.id,
   'step_number',(item->>'step_number')::integer,'stage_number',case when mode in('parallel','any_one') then 1 else (item->>'step_number')::integer end,
   'step_name',item->>'step_name','approver_id',item->>'approver_id','approver_group_id',item->>'approver_group_id',
   'approver_role',coalesce(item->>'approver_role','approver'),'decision',case when mode in('parallel','any_one') or item->>'step_number'='1' then 'pending' else 'skipped' end,
   'auto_escalated',coalesce((item->>'auto_escalated')::boolean,false),'spending_limit',item->>'spending_limit',
   'due_date',case when mode in('parallel','any_one') or item->>'step_number'='1' then w.due_date else null end));
  insert into public.approval_steps(id,org_id,workflow_id,step_number,stage_number,step_name,approver_id,approver_group_id,approver_role,decision,auto_escalated,spending_limit,due_date)
   values(s.id,s.org_id,s.workflow_id,s.step_number,s.stage_number,s.step_name,s.approver_id,s.approver_group_id,s.approver_role,s.decision,s.auto_escalated,s.spending_limit,s.due_date) returning id into step_id;
  if step_id is null then raise exception 'Step persistence failed' using errcode='55000'; end if;
  first_step:=coalesce(first_step,step_id);
 end loop;
 insert into public.approval_history(org_id,workflow_id,step_id,actor_id,action,old_status,new_status,metadata)
 values(p_org_id,w.id,first_step,p_actor_id,'workflow_started','pending','in_review',jsonb_build_object('total_steps',expected)) returning id into history_id;
 if history_id is null then raise exception 'History persistence failed' using errcode='55000'; end if;
 -- Submission records its initiator on the workflow, not as the AP processor.
 update public.documents set status='in_approval',pipeline_stage='approval',ap_status='awaiting_approval',
  processing_step='ap_awaiting_approval',processing_message='Invoice submitted to the approval workflow.',processing_progress=100,updated_at=clock_timestamp()
  where org_id=p_org_id and id=doc.id;
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'Document persistence failed' using errcode='55000'; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'approval.workflow_started','approval_workflow',w.id,jsonb_build_object('document',v_before),
  jsonb_build_object('workflow',to_jsonb(w),'steps',(select jsonb_agg(to_jsonb(x) order by x.step_number) from public.approval_steps x where x.workflow_id=w.id and x.org_id=p_org_id),
   'document',(select to_jsonb(d) from public.documents d where d.org_id=p_org_id and d.id=doc.id)),false) returning id into audit_id;
 if audit_id is null then raise exception 'Required audit was not persisted' using errcode='55000'; end if;
 return jsonb_build_object('org_id',p_org_id,'document_id',doc.id,'actor_id',p_actor_id,'workflow_id',w.id,
  'submitted',true,'already_submitted',false,'ap_status','awaiting_approval');
end $$;
-- A caller may not supply their own routing plan through PostgREST.
revoke all on function public.ticket4_submit_ap_approval(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- The private planner prepares, but cannot commit, an approval workflow.
-- Only the caller JWT can consume a short-lived, scope-bound plan.
create table public.ap_approval_plan_attestations (
 id uuid primary key default gen_random_uuid(),org_id uuid not null,document_id uuid not null,
 actor_id uuid not null,plan jsonb not null,expires_at timestamptz not null,
 unique(org_id,document_id,actor_id),
 foreign key(document_id,org_id) references public.documents(id,org_id) on delete cascade
);
alter table public.ap_approval_plan_attestations enable row level security;
revoke all on public.ap_approval_plan_attestations from public,anon,authenticated,service_role;

create function public.ticket4_prepare_ap_approval_plan(p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_plan jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare saved_id uuid;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Not authorized' using errcode='42501'; end if;
 if jsonb_typeof(p_plan) is distinct from 'object' or octet_length(p_plan::text)>262144 then
  raise exception 'Invalid approval plan' using errcode='22023'; end if;
 if not exists(select 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active) then
  raise exception 'Not authorized' using errcode='42501'; end if;
 insert into public.ap_approval_plan_attestations(org_id,document_id,actor_id,plan,expires_at)
 values(p_org_id,p_document_id,p_actor_id,p_plan,clock_timestamp()+interval '60 seconds')
 on conflict(org_id,document_id,actor_id) do update set id=excluded.id,plan=excluded.plan,expires_at=excluded.expires_at
 returning id into saved_id;
 return jsonb_build_object('plan_id',saved_id);
end $$;
revoke all on function public.ticket4_prepare_ap_approval_plan(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_prepare_ap_approval_plan(uuid,uuid,uuid,jsonb) to service_role;

create function public.ticket4_commit_ap_approval(p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_plan_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare approved_plan jsonb;
begin
 perform public.ticket4_assert_ap_human(p_org_id,p_actor_id,false);
 if p_plan_id is null then
  -- The underlying transaction accepts a null plan only for a valid replay.
  return public.ticket4_submit_ap_approval(p_org_id,p_document_id,p_actor_id,null);
 end if;
 delete from public.ap_approval_plan_attestations
 where id=p_plan_id and org_id=p_org_id and document_id=p_document_id and actor_id=p_actor_id
  and expires_at>clock_timestamp() returning plan into approved_plan;
 if not found then raise exception 'Approval plan unavailable' using errcode='55000'; end if;
 return public.ticket4_submit_ap_approval(p_org_id,p_document_id,p_actor_id,approved_plan);
end $$;
revoke all on function public.ticket4_commit_ap_approval(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_commit_ap_approval(uuid,uuid,uuid,uuid) to authenticated;
