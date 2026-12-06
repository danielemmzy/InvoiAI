-- Additive, service-only AP-rule persistence. Not deployed by this task.
create or replace function public.mutate_approval_rule_with_audit(
    p_org_id uuid,p_actor_id uuid,p_action text,p_rule_id uuid,p_data jsonb
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public as $$
declare
    actor public.org_members%rowtype;
    saved public.ap_approval_rules%rowtype;
    previous public.ap_approval_rules%rowtype;
    event text;
    before_values jsonb:='{}'::jsonb;
    actor_permissions jsonb;
    delta jsonb;
    candidate jsonb;
    ref_data jsonb;
    columns_sql text;
    allowed text[]:=array['name','description','is_active','priority','scope','min_amount','max_amount',
      'vendor_id','department','cost_center','location','document_type','risk_level','requires_po',
      'step_number','step_name','execution_mode','approver_type','approver_id','approver_role',
      'approver_group_id','conditions','actions'];
begin
    perform 1 from public.organizations where id=p_org_id for update;
    if not found then return null; end if;
    select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active is true for share;
    if not found then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select permissions into actor_permissions from public.organization_roles
      where org_id=p_org_id and id=actor.access_role_id and is_active is true for share;
    if actor.role::text not in('owner','admin','ap_manager')
      and not coalesce(actor_permissions ?| array['ap_rules:manage','*'],false) then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    if p_action='delete' then
        delete from public.ap_approval_rules where org_id=p_org_id and id=p_rule_id returning * into previous;
        if not found then return null; end if;
        insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
        values(p_org_id,p_actor_id,'approval.rule_deleted','approval_rule',previous.id,to_jsonb(previous),'{}'::jsonb,false);
        return to_jsonb(previous);
    end if;
    if p_action is null or p_action not in('create','update') then
        raise exception 'Invalid AP rule action' using errcode='22023';
    end if;
    select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into delta from jsonb_each(p_data) where key=any(allowed);
    if p_action='update' then
        select * into previous from public.ap_approval_rules where org_id=p_org_id and id=p_rule_id for update;
        if not found then return null; end if;
        if delta='{}'::jsonb then return to_jsonb(previous); end if;
        before_values:=to_jsonb(previous);
    end if;
    candidate:=before_values||delta;
    -- A rule may hold a bill for review, never replace the human financial
    -- decision. Reject prohibited legacy actions before any row is written.
    if exists (
        select 1 from jsonb_array_elements(
          case when jsonb_typeof(candidate->'actions')='array' then candidate->'actions' else '[]'::jsonb end) action
        where action->>'type' in('auto_approve','auto_reject')
    ) then
        raise exception 'HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human' using errcode='22023';
    end if;
    -- Check before INSERT/UPDATE so absent and foreign references have the same
    -- safe failure, rather than exposing which single-column FK happened to pass.
    for ref_data in select candidate union all select value from jsonb_array_elements(
      case when jsonb_typeof(candidate->'actions')='array' then candidate->'actions' else '[]'::jsonb end) loop
        if ref_data->>'vendor_id' is not null then
            perform 1 from public.vendors where org_id=p_org_id and id=(ref_data->>'vendor_id')::uuid for share;
            if not found then raise exception 'Invalid AP rule reference' using errcode='22023'; end if;
        end if;
        if ref_data->>'approver_group_id' is not null then
            perform 1 from public.ap_approval_groups where org_id=p_org_id and id=(ref_data->>'approver_group_id')::uuid for share;
            if not found then raise exception 'Invalid AP rule reference' using errcode='22023'; end if;
        end if;
        if ref_data->>'approver_id' is not null then
            perform 1 from public.org_members where org_id=p_org_id and user_id=(ref_data->>'approver_id')::uuid and is_active is true for share;
            if not found then raise exception 'Invalid AP rule reference' using errcode='22023'; end if;
        end if;
    end loop;
    if p_action='create' then
        delta:=delta||jsonb_build_object('org_id',p_org_id,'created_by',p_actor_id);
        select string_agg(format('%I',key),',' order by key) into columns_sql from jsonb_object_keys(delta) key;
        execute format('insert into public.ap_approval_rules(%s) select %s from jsonb_populate_record(null::public.ap_approval_rules,$1) returning *',columns_sql,columns_sql)
          into saved using delta;
        event:='approval.rule_created';
    else
        select string_agg(format('%I',key),',' order by key) into columns_sql from jsonb_object_keys(delta) key;
        execute format('update public.ap_approval_rules set (%s)=(select %s from jsonb_populate_record(null::public.ap_approval_rules,$1)),updated_at=clock_timestamp() where org_id=$2 and id=$3 returning *',columns_sql,columns_sql)
          into saved using before_values||delta,p_org_id,p_rule_id;
        event:='approval.rule_updated';
    end if;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,event,'approval_rule',saved.id,before_values,to_jsonb(saved),false);
    return to_jsonb(saved);
end $$;
revoke all on function public.mutate_approval_rule_with_audit(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mutate_approval_rule_with_audit(uuid,uuid,text,uuid,jsonb) to service_role;
