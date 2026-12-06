-- Save-as-rule is financial configuration, not invoice approval.
-- No historical invoice/coding/workflow rows are modified by this boundary.
create or replace function public.ticket4_create_coding_rule(
    p_org_id uuid, p_actor_id uuid, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $body$
declare
    actor public.org_members%rowtype;
    account public.chart_of_accounts%rowtype;
    saved public.coding_rules%rowtype;
    vendor uuid;
    key text;
begin
    if auth.role() is distinct from 'authenticated' then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
    select * into actor from public.org_members
        where org_id=p_org_id and user_id=p_actor_id and is_active for share;
    if not found then raise exception 'Not authorized' using errcode='42501'; end if;
    perform 1 from public.organization_roles
        where org_id=p_org_id and id=actor.access_role_id for share;
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');

    if p_payload is null or jsonb_typeof(p_payload)<>'object' then
        raise exception 'Invalid coding rule' using errcode='22023';
    end if;
    for key in select jsonb_object_keys(p_payload) loop
        if key not in ('name','description','vendor_id','description_pattern','sku_pattern',
                       'gl_account_id','department_id','cost_center_id','project_id','tax_code_id','priority') then
            raise exception 'Invalid coding rule' using errcode='22023';
        end if;
        if key in ('department_id','cost_center_id','project_id','tax_code_id') then
            -- No authoritative tenant/type relationship exists in this source
            -- contract. Do not invent target tables or copy unverified IDs.
            if p_payload->key<>'null'::jsonb then
                raise exception 'Unverified coding dimension' using errcode='22023';
            end if;
        elsif key='priority' then
            if jsonb_typeof(p_payload->key) not in ('number','null') then
                raise exception 'Invalid coding rule' using errcode='22023';
            end if;
        elsif jsonb_typeof(p_payload->key)<>'string'
            and not (key not in ('name','gl_account_id') and p_payload->key='null'::jsonb) then
            raise exception 'Invalid coding rule' using errcode='22023';
        end if;
    end loop;
    if nullif(btrim(p_payload->>'name'),'') is null
        or nullif(p_payload->>'gl_account_id','') is null then
        raise exception 'Invalid coding rule' using errcode='22023';
    end if;
    select * into account from public.chart_of_accounts
        where org_id=p_org_id and id=(p_payload->>'gl_account_id')::uuid for share;
    if not found then raise exception 'GL account not found' using errcode='P0002'; end if;
    if account.is_active is not true or account.is_postable is not true then
        raise exception 'GL account is unavailable for posting' using errcode='55000';
    end if;
    vendor:=(p_payload->>'vendor_id')::uuid;
    if vendor is not null then
        perform 1 from public.vendors where org_id=p_org_id and id=vendor for share;
        if not found then raise exception 'Invalid coding reference' using errcode='22023'; end if;
    end if;
    -- Wall-clock MFA and effective permissions must still hold after waits.
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
    saved:=jsonb_populate_record(null::public.coding_rules,p_payload ||
        jsonb_build_object('id',gen_random_uuid(),'org_id',p_org_id,'created_by',p_actor_id,
            'name',btrim(p_payload->>'name'),'is_active',true,'match_count',0,
            'priority',coalesce(nullif((p_payload->>'priority')::integer,0),100)));
    insert into public.coding_rules(id,org_id,name,description,vendor_id,description_pattern,
        sku_pattern,gl_account_id,department_id,cost_center_id,project_id,tax_code_id,
        priority,is_active,match_count,created_by)
    values(saved.id,saved.org_id,saved.name,saved.description,vendor,saved.description_pattern,
        saved.sku_pattern,account.id,null,null,null,null,saved.priority,true,0,p_actor_id)
    returning * into saved;
    if not found or saved.id is null then raise exception 'Coding rule persistence unavailable'; end if;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,
        old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,'ap.coding_rule_created','coding_rule',saved.id,
        '{}'::jsonb,to_jsonb(saved),false);
    if not found then raise exception 'Required coding rule audit unavailable'; end if;
    return to_jsonb(saved);
end;
$body$;
revoke all on function public.ticket4_create_coding_rule(uuid,uuid,jsonb) from public,anon,service_role;
grant execute on function public.ticket4_create_coding_rule(uuid,uuid,jsonb) to authenticated;
