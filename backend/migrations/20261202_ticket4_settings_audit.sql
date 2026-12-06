-- Merge only supplied policy sections while holding the organization lock.
create or replace function public.ticket4_policy_merge(p_base jsonb,p_patch jsonb)
returns jsonb language plpgsql immutable set search_path=pg_catalog,public as $$
declare result jsonb:=coalesce(p_base,'{}'::jsonb); key text; value jsonb;
begin
    for key,value in select * from jsonb_each(p_patch) loop
        if jsonb_typeof(value)='object' and jsonb_typeof(result->key)='object' then
            result:=jsonb_set(result,array[key],public.ticket4_policy_merge(result->key,value));
        else result:=jsonb_set(result,array[key],value); end if;
    end loop;
    return result;
end $$;
revoke all on function public.ticket4_policy_merge(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ticket4_policy_merge(jsonb,jsonb) to service_role;

-- Required audit cannot be disabled or swallowed by application policy.
create or replace function public.update_organization_settings_with_audit(
    p_org_id uuid,p_actor_id uuid,p_organization jsonb,p_settings jsonb,p_policy jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
    actor public.org_members%rowtype;
    previous public.organization_settings%rowtype;
    saved public.organization_settings%rowtype;
    organization_before jsonb; organization_after jsonb;
    columns_sql text; delta jsonb:=p_settings;
    actor_permissions jsonb;
    allowed_org text[]:=array['name','industry','company_size','country','currency','website','logo_url','tax_id'];
    allowed_settings text[]:=array['default_currency','supported_currencies','timezone','fiscal_year_start_month',
      'date_format','number_format','default_language','auto_analyze','ocr_language','default_industry',
      'supported_document_types','duplicate_threshold','duplicate_window_days','duplicate_amount_tolerance',
      'fraud_sensitivity','auto_reject_fraud_score','fraud_alert_email','auto_create_vendors','vendor_match_threshold',
      'require_vendor_verification','ai_enabled','ai_model_preference','ai_temperature','enable_embeddings',
      'copilot_enabled','copilot_memory_days','copilot_max_context_docs','analytics_enabled','analytics_retention_months',
      'email_notifications','notification_email','slack_webhook_url','outbound_webhook_url','brand_color',
      'custom_domain','sso_provider','sso_config'];
    redacted text[]:=array['sso_config','slack_webhook_url','outbound_webhook_url'];
begin
    select to_jsonb(o) into organization_before from public.organizations o where id=p_org_id for update;
    if not found then return null; end if;
    select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active is true for share;
    if not found then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select permissions into actor_permissions from public.organization_roles
      where org_id=p_org_id and id=actor.access_role_id and is_active is true for share;
    if actor.role not in('owner','admin') and not coalesce(actor_permissions ?| array['settings:update','*'],false) then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select * into previous from public.organization_settings where org_id=p_org_id for update;
    if not found then return null; end if;
    select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into delta
      from jsonb_each(p_settings) where key=any(allowed_settings);
    if p_organization<>'{}'::jsonb then
        select string_agg(format('%I',key),',' order by key) into columns_sql
          from jsonb_object_keys(p_organization) key where key=any(allowed_org);
        if columns_sql is not null then
            execute format('update public.organizations set (%s)=(select %s from jsonb_populate_record(null::public.organizations,$1)) where id=$2',columns_sql,columns_sql)
              using organization_before||p_organization,p_org_id;
        end if;
    end if;
    if p_policy<>'{}'::jsonb then
        delta:=delta||jsonb_build_object('approval_policy',public.ticket4_policy_merge(previous.approval_policy,p_policy));
    end if;
    select string_agg(format('%I',key),',' order by key) into columns_sql
      from jsonb_object_keys(delta) key where key=any(allowed_settings||array['approval_policy']);
    if columns_sql is not null then
        execute format('update public.organization_settings set (%s)=(select %s from jsonb_populate_record(null::public.organization_settings,$1)) where org_id=$2',columns_sql,columns_sql)
          using to_jsonb(previous)||delta,p_org_id;
    end if;
    update public.organization_settings set updated_at=clock_timestamp() where org_id=p_org_id returning * into saved;
    select to_jsonb(o) into organization_after from public.organizations o where id=p_org_id;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,'organization.settings_updated','organization_settings',saved.id,
      jsonb_build_object('organization',organization_before,'settings',to_jsonb(previous)-redacted),
      jsonb_build_object('organization',organization_after,'settings',to_jsonb(saved)-redacted),false);
    return jsonb_build_object('organization',organization_after,'settings',to_jsonb(saved));
end $$;
revoke all on function public.update_organization_settings_with_audit(uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.update_organization_settings_with_audit(uuid,uuid,jsonb,jsonb,jsonb) to service_role;
