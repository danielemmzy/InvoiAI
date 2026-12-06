-- AC7: one serialized approval aggregate transaction for decision/history/audit.
-- No authenticated grants here; the caller-bound wrapper migration owns those.
-- Standalone denial persistence is a separate successful transaction; a SQL
-- exception in the approval mutation would roll the denial event back too.
create or replace function public.record_approval_sod_denial_with_audit(
 p_org_id uuid,p_step_id uuid,p_actor_id uuid,p_rule text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w public.approval_workflows%rowtype; s public.approval_steps%rowtype; doc public.documents%rowtype; saved public.audit_logs%rowtype; denied boolean:=false;
begin
 perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 select * into s from public.approval_steps where org_id=p_org_id and id=p_step_id;
 if not found then return null; end if;
 if p_actor_id is distinct from s.approver_id and p_actor_id is distinct from s.delegated_to then raise exception 'Not authorized' using errcode='42501'; end if;
 select * into w from public.approval_workflows where org_id=p_org_id and id=s.workflow_id;
 if not found then return null; end if;
 select * into doc from public.documents where org_id=p_org_id and id=w.document_id for share;
 if not found then return null; end if;
 perform 1 from public.sod_rules where org_id=p_org_id and rule_key=p_rule and enabled for share;
 if not found then return null; end if;
 if p_rule='no_self_approval' then denied:=doc.created_by=p_actor_id;
 elsif p_rule='processor_cannot_approve' then denied:=doc.ap_processed_by=p_actor_id;
 elsif p_rule='separate_payment_authorizer' and w.workflow_type='payment' then
 denied:=exists(select 1 from public.approval_workflows b join public.approval_steps bs on bs.workflow_id=b.id and bs.org_id=b.org_id
 where b.org_id=p_org_id and b.document_id=w.document_id and b.workflow_type='bill' and bs.decision::text='approved' and (bs.approver_id=p_actor_id or bs.claimed_by=p_actor_id));
 end if;
 if not coalesce(denied,false) then return null; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'approval.sod_denied','approval_step',s.id,'{}',jsonb_build_object('rule',p_rule,'outcome','denied','document_id',w.document_id),false) returning * into saved;
 return to_jsonb(saved);
end $$;
revoke all on function public.record_approval_sod_denial_with_audit(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_approval_sod_denial_with_audit(uuid,uuid,uuid,text) to service_role;

create or replace function public.mutate_approval_workflow_with_audit(
 p_org_id uuid,p_workflow_id uuid,p_actor_id uuid,p_action text,p_step_id uuid,p_data jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w public.approval_workflows%rowtype; s public.approval_steps%rowtype;
 actor public.org_members%rowtype; doc public.documents%rowtype;
 old_status public.approval_history.old_status%type; before_values jsonb; after_values jsonb; event text; v_decision text;
 next_stage integer; first_step integer;
begin
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 -- Workflow lock serializes parallel decisions and protects terminal resolution.
 select * into w from public.approval_workflows where org_id=p_org_id and id=p_workflow_id for update;
 if not found then return null; end if;
 if w.status::text in('approved','rejected','cancelled','expired') then
 raise exception 'Workflow has already reached a terminal state' using errcode='22023'; end if;
 perform 1 from public.approval_steps where org_id=p_org_id and workflow_id=w.id order by id for update;
 if p_step_id is null then
 select * into s from public.approval_steps where org_id=p_org_id and workflow_id=w.id order by step_number limit 1;
 else
 select * into s from public.approval_steps where org_id=p_org_id and workflow_id=w.id and id=p_step_id;
 end if;
 if not found then return null; end if;
 old_status:=w.status::text;
 before_values:=jsonb_build_object('workflow',to_jsonb(w),'steps',
 (select coalesce(jsonb_agg(to_jsonb(x) order by x.step_number),'[]') from public.approval_steps x where x.org_id=p_org_id and x.workflow_id=w.id));
 if p_action in('decision','delegate','escalate','reminder') then
   if s.decision::text<>'pending' or s.stage_number<>w.current_stage then
   raise exception 'Step is not pending in the current stage' using errcode='22023'; end if;
   if p_actor_id is distinct from s.approver_id and p_actor_id is distinct from s.delegated_to then
   raise exception 'Actor is not authorized for this step' using errcode='42501'; end if;
 end if;
 if p_action='decision' then
 v_decision:=p_data->>'decision';
 if v_decision='approved' then
   select * into doc from public.documents where org_id=p_org_id and id=w.document_id for share;
   if not found or doc.total_amount is distinct from w.document_amount or doc.vendor_name is distinct from w.vendor_name
      or (w.metadata->>'currency' is not null and upper(doc.currency) is distinct from upper(w.metadata->>'currency')) then
      raise exception 'Document changed after routing' using errcode='22023'; end if;
   -- Recheck current policy and authority inside the same transaction, not only
   -- the service preflight. Denial events are committed by the service before
   -- returning denial; this RPC never commits an approval on a stale preflight.
   perform 1 from public.sod_rules where org_id=p_org_id and enabled for share;
   for event in select rule_key from public.sod_rules where org_id=p_org_id and enabled order by rule_key loop
     after_values:=public.record_approval_sod_denial_with_audit(p_org_id,s.id,p_actor_id,event);
     if after_values is not null then
       return jsonb_build_object('denied',true,'rule',event);
     end if;
   end loop;
   perform 1 from public.approval_authorities a where a.org_id=p_org_id and a.membership_id=actor.id and a.is_active
     and a.approval_type::text=case when w.workflow_type='payment' then 'payment' else 'invoice' end
     and upper(a.currency)=upper(doc.currency) and a.limit_amount>=doc.total_amount
     and (a.effective_from is null or a.effective_from<=now()) and (a.effective_until is null or a.effective_until>=now()) for share;
   if not found then raise exception 'Insufficient current approval authority' using errcode='42501'; end if;
   update public.approval_steps set decision='approved',comment=p_data->>'comment',decided_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   if w.execution_mode='any_one' then
    update public.approval_steps set decision='skipped',updated_at=clock_timestamp() where org_id=p_org_id and workflow_id=w.id and stage_number=s.stage_number and id<>s.id and decision::text='pending';
   end if;
   if w.execution_mode<>'parallel' or not exists(select 1 from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number=s.stage_number and decision::text='pending') then
    select min(stage_number) into next_stage from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number>s.stage_number;
    if next_stage is null then
      update public.approval_workflows set status='approved',completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
    else
      if next_stage<>s.stage_number+1 or exists(select 1 from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number=next_stage and decision::text<>'skipped') then
       raise exception 'Next approval stage is not activatable' using errcode='22023'; end if;
      update public.approval_steps set decision='pending',updated_at=clock_timestamp() where org_id=p_org_id and workflow_id=w.id and stage_number=next_stage;
      select min(step_number) into first_step from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number=next_stage;
      update public.approval_workflows set current_stage=next_stage,current_step=first_step,status='in_review',updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
    end if;
   end if;
   event:='document.approved';
   -- AP sync is an explicit part of the approval decision; do not leave the
   -- workflow approved while the invoice state stays awaiting_approval.
   if coalesce((p_data->>'sync_ap')::boolean,false) then
    if doc.ap_status::text<>'awaiting_approval' then raise exception 'Document is not awaiting approval' using errcode='22023'; end if;
    update public.documents set status='approved',pipeline_stage='complete',ap_status='approved',processed_by=p_actor_id where id=doc.id and org_id=p_org_id;
   end if;
 elsif v_decision='rejected' then
   update public.approval_steps set decision='rejected',comment=p_data->>'comment',decided_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   update public.approval_workflows set status='rejected',completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
   if coalesce((p_data->>'sync_ap')::boolean,false) then
    if doc.ap_status::text<>'awaiting_approval' then raise exception 'Document is not awaiting approval' using errcode='22023'; end if;
    update public.documents set status='rejected',ap_status='rejected',processed_by=p_actor_id where id=doc.id and org_id=p_org_id;
   end if;
   event:='document.rejected';
 else raise exception 'Unsupported decision' using errcode='22023'; end if;
 elsif p_action='claim' then
   if s.approver_group_id is null or s.claimed_by is not null or s.decision::text<>'pending' or s.stage_number<>w.current_stage then
   raise exception 'Step is not claimable' using errcode='22023'; end if;
   perform 1 from public.ap_approval_groups g join public.ap_approval_group_members gm on gm.group_id=g.id
     where g.id=s.approver_group_id and g.org_id=p_org_id and gm.user_id=p_actor_id for share of g,gm;
   if not found then raise exception 'Not authorized for this approval group' using errcode='42501'; end if;
   update public.approval_steps set approver_id=p_actor_id,claimed_by=p_actor_id,claimed_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   event:='approval.step_claimed';
 elsif p_action='delegate' then
   if nullif(btrim(p_data->>'reason'),'') is null or (p_data->>'delegated_to')::uuid=p_actor_id then
    raise exception 'Invalid delegation' using errcode='22023'; end if;
   perform 1 from public.org_members where org_id=p_org_id and user_id=(p_data->>'delegated_to')::uuid and is_active for share;
   if not found then raise exception 'Invalid delegation target' using errcode='22023'; end if;
   update public.approval_steps set decision='pending',delegated_to=(p_data->>'delegated_to')::uuid,delegated_at=clock_timestamp(),delegation_reason=p_data->>'reason',updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   event:='approval.step_delegated';
 elsif p_action in('escalate','auto_escalate') then
   if p_action='auto_escalate' then
    if actor.role::text not in('owner','admin','ap_manager') then raise exception 'Not authorized' using errcode='42501'; end if;
    if s.decision::text<>'pending' or s.due_date is null or s.due_date>=now() then raise exception 'Step is not overdue' using errcode='22023'; end if;
   end if;
   if nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Escalation reason is required' using errcode='22023'; end if;
   update public.approval_steps set escalated_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   update public.approval_workflows set status='escalated',updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
   event:='approval.workflow_escalated';
 elsif p_action='reminder' then
   update public.approval_steps set reminder_sent_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   event:='approval.reminder_sent';
 elsif p_action in('auto_approve','auto_reject') then
   -- Financial approval and rejection are human decisions. Refuse before any
   -- workflow/step/document mutation or history/audit write can occur.
   raise exception 'HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human' using errcode='42501';
 else raise exception 'Unsupported approval action' using errcode='22023'; end if;
 insert into public.approval_history(org_id,workflow_id,step_id,actor_id,action,comment,old_status,new_status,metadata)
 values(p_org_id,w.id,s.id,p_actor_id,event,coalesce(p_data->>'comment',p_data->>'reason'),old_status,w.status,p_data);
 after_values:=jsonb_build_object('workflow',to_jsonb(w),'steps',
 (select coalesce(jsonb_agg(to_jsonb(x) order by x.step_number),'[]') from public.approval_steps x where x.org_id=p_org_id and x.workflow_id=w.id));
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,event,'approval_workflow',w.id,before_values,after_values,false);
 return to_jsonb(w);
end $$;
revoke all on function public.mutate_approval_workflow_with_audit(uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mutate_approval_workflow_with_audit(uuid,uuid,uuid,text,uuid,jsonb) to service_role;
create or replace function public.start_approval_workflow_with_audit(
 p_org_id uuid,p_actor_id uuid,p_workflow jsonb,p_steps jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w public.approval_workflows%rowtype; item jsonb; delta jsonb; cols text; first_id uuid;
begin
 perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.documents where org_id=p_org_id and id=(p_workflow->>'document_id')::uuid for share;
 if not found then return null; end if;
 if jsonb_typeof(p_steps) is distinct from 'array' or jsonb_array_length(p_steps)=0 then
 raise exception 'Approval steps are required' using errcode='22023'; end if;
 if (select count(distinct (value->>'step_number')::int)<>jsonb_array_length(p_steps)
   or min((value->>'step_number')::int)<>1 or max((value->>'step_number')::int)<>jsonb_array_length(p_steps)
   or min((value->>'stage_number')::int)<>1 from jsonb_array_elements(p_steps)) then
 raise exception 'Invalid approval step sequence' using errcode='22023'; end if;
 select coalesce(jsonb_object_agg(key,value),'{}') into delta from jsonb_each(p_workflow) where key=any(array[
 'id','document_id','analysis_id','execution_mode','workflow_type','document_amount','document_type','vendor_name','risk_level','due_date','escalation_due','is_urgent','metadata']);
 delta:=delta||jsonb_build_object('org_id',p_org_id,'initiated_by',p_actor_id,'initiated_at',now(),'status','in_review','current_step',1,'current_stage',1,'total_steps',jsonb_array_length(p_steps),'auto_approved',false,'auto_rejected',false);
 select string_agg(format('%I',key),',' order by key) into cols from jsonb_object_keys(delta) key;
 execute format('insert into public.approval_workflows(%s) select %s from jsonb_populate_record(null::public.approval_workflows,$1) returning *',cols,cols) into w using delta;
 for item in select value from jsonb_array_elements(p_steps) loop
  if item->>'approver_id' is not null then
   perform 1 from public.org_members where org_id=p_org_id and user_id=(item->>'approver_id')::uuid and is_active for share;
   if not found then raise exception 'Invalid approval target' using errcode='22023'; end if;
  elsif item->>'approver_group_id' is null then raise exception 'Approval target is required' using errcode='22023';
  end if;
  if item->>'approver_group_id' is not null then
   perform 1 from public.ap_approval_groups where org_id=p_org_id and id=(item->>'approver_group_id')::uuid for share;
   if not found then raise exception 'Invalid approval target' using errcode='22023'; end if;
  end if;
  select coalesce(jsonb_object_agg(key,value),'{}') into delta from jsonb_each(item) where key=any(array[
  'id','step_number','stage_number','step_name','approver_id','approver_role','approver_group_id','spending_limit','due_date']);
  delta:=delta||jsonb_build_object('org_id',p_org_id,'workflow_id',w.id,'decision',case when (item->>'stage_number')::int=1 then 'pending' else 'skipped' end);
  select string_agg(format('%I',key),',' order by key) into cols from jsonb_object_keys(delta) key;
  execute format('insert into public.approval_steps(%s) select %s from jsonb_populate_record(null::public.approval_steps,$1)',cols,cols) using delta;
 end loop;
 select id into first_id from public.approval_steps where org_id=p_org_id and workflow_id=w.id order by step_number limit 1;
 insert into public.approval_history(org_id,workflow_id,step_id,actor_id,action,old_status,new_status,metadata)
 values(p_org_id,w.id,first_id,p_actor_id,'workflow_started','pending','in_review',jsonb_build_object('total_steps',w.total_steps));
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'approval.workflow_started','approval_workflow',w.id,'{}',jsonb_build_object('workflow',to_jsonb(w),'steps',(select jsonb_agg(to_jsonb(s) order by s.step_number) from public.approval_steps s where s.org_id=p_org_id and s.workflow_id=w.id)),false);
 return to_jsonb(w);
end $$;
revoke all on function public.start_approval_workflow_with_audit(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.start_approval_workflow_with_audit(uuid,uuid,jsonb,jsonb) to service_role;

-- Rule-driven holds are not a human approval. Only a nonterminal review hold
-- ("block") may be applied automatically; approve/reject always require an
-- authorised human and are refused before any document state changes.
create or replace function public.apply_approval_auto_decision_with_audit(
 p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_decision text,p_reason text,p_rule_id uuid,p_metadata jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor public.org_members%rowtype; doc public.documents%rowtype; saved public.audit_logs%rowtype;
begin
 if p_decision in('approve','reject') then
  raise exception 'HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human' using errcode='42501'; end if;
 if p_decision is distinct from 'block' then raise exception 'Invalid automatic decision' using errcode='22023'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'Automatic decision reason is required' using errcode='22023'; end if;
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 if p_rule_id is not null then
  perform 1 from public.ap_approval_rules where org_id=p_org_id and id=p_rule_id for share;
  if not found then raise exception 'Invalid approval rule' using errcode='22023'; end if;
 end if;
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 if doc.ap_status::text in('approved','rejected','paid','reconciled') then
 raise exception 'Document has already reached a terminal AP state' using errcode='22023'; end if;
 update public.documents set ap_status='on_hold' where id=doc.id and org_id=p_org_id returning * into doc;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'document.auto_block','document',doc.id,to_jsonb(doc)||jsonb_build_object('rule_id',p_rule_id),
 coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('decision','block','rule_id',p_rule_id,'automatic',true),true)
 returning * into saved;
 return to_jsonb(saved);
end $$;
revoke all on function public.apply_approval_auto_decision_with_audit(uuid,uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.apply_approval_auto_decision_with_audit(uuid,uuid,uuid,text,text,uuid,jsonb) to service_role;

