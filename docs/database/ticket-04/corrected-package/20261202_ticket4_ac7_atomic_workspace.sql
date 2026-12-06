-- AC7: all legacy workspace bootstrap rows and owner audit share one transaction.
-- Server-only; verified actor is supplied by the existing authenticated route.
create or replace function public.create_workspace_with_audit(
    p_actor_id uuid, p_workspace_id uuid, p_organization jsonb, p_settings jsonb, p_month date
) returns uuid language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
    v_organization record;
    v_settings public.organization_settings%rowtype;
    v_created_by uuid;
    v_member_role public.org_role;
    v_member_active boolean;
begin
    if p_actor_id is null or p_workspace_id is null or p_month is null then
        raise exception 'Workspace input is incomplete';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 701));
    if exists(select 1 from public.organizations where id=p_workspace_id) then
        if not exists(select 1 from public.organizations o join public.org_members m
            on m.org_id=o.id where o.id=p_workspace_id and o.created_by=p_actor_id
            and m.user_id=p_actor_id and m.role::text='owner' and m.is_active) then
            raise exception 'Workspace is not available to this user' using errcode='42501';
        end if;
    end if;
    select *
      into v_organization
      from jsonb_to_record(coalesce(p_organization, '{}'::jsonb)) as x(
          name text,
          slug text,
          plan text,
          industry text,
          company_size text,
          country text,
          business_type text,
          monthly_invoice_volume text,
          accounting_software text,
          currency text,
          document_limit integer,
          features jsonb
      );

    if v_organization.name is null
       or length(btrim(v_organization.name)) < 2
       or v_organization.slug is null
       or v_organization.currency is null
       or v_organization.document_limit is null then
        raise exception 'Onboarding organization data is incomplete';
    end if;

    insert into public.organizations (
        id, name, slug, plan, industry, company_size, country,
        business_type, monthly_invoice_volume, accounting_software,
        currency, document_limit, features, created_by
    ) values (
        p_workspace_id,
        v_organization.name,
        v_organization.slug,
        v_organization.plan::public.plan_type,
        v_organization.industry,
        v_organization.company_size,
        v_organization.country,
        v_organization.business_type,
        v_organization.monthly_invoice_volume,
        v_organization.accounting_software,
        v_organization.currency,
        v_organization.document_limit,
        coalesce(v_organization.features, '{}'::jsonb),
        p_actor_id
    ) on conflict (id) do nothing;

    select created_by
      into v_created_by
      from public.organizations
     where id = p_workspace_id
     for update;

    if v_created_by is distinct from p_actor_id then
        raise exception 'Workspace is not available to this user';
    end if;

    insert into public.org_members (org_id, user_id, role, is_active, joined_at)
    values (p_workspace_id, p_actor_id, 'owner'::public.org_role, true, now())
    on conflict (org_id, user_id) do nothing;

    select role, is_active
      into v_member_role, v_member_active
      from public.org_members
     where org_id = p_workspace_id and user_id = p_actor_id
     for update;

    if v_member_role is distinct from 'owner'::public.org_role then
        raise exception 'Existing workspace membership is not an owner membership';
    end if;

    if not coalesce(v_member_active, false) then
        raise exception 'Workspace is not available to this user' using errcode='42501';
    end if;

    select *
      into v_settings
      from jsonb_populate_record(
          null::public.organization_settings,
          coalesce(p_settings, '{}'::jsonb)
      );

    if v_settings.default_currency is null
       or v_settings.timezone is null
       or v_settings.default_industry is null then
        raise exception 'Onboarding settings are incomplete';
    end if;

    insert into public.organization_settings (
        org_id, default_currency, supported_currencies, timezone,
        fiscal_year_start_month, date_format, number_format,
        default_language, auto_analyze, ocr_language, default_industry,
        supported_document_types, approval_policy, duplicate_threshold,
        duplicate_window_days, duplicate_amount_tolerance, fraud_sensitivity,
        auto_reject_fraud_score, fraud_alert_email, auto_create_vendors,
        vendor_match_threshold, require_vendor_verification, ai_enabled,
        ai_model_preference, ai_temperature, enable_embeddings,
        copilot_enabled, copilot_memory_days, copilot_max_context_docs,
        analytics_enabled, analytics_retention_months, email_notifications,
        notification_email, slack_webhook_url, outbound_webhook_url,
        brand_color, custom_domain, sso_provider, sso_config
    ) values (
        p_workspace_id, v_settings.default_currency,
        v_settings.supported_currencies, v_settings.timezone,
        v_settings.fiscal_year_start_month, v_settings.date_format,
        v_settings.number_format, v_settings.default_language,
        v_settings.auto_analyze, v_settings.ocr_language,
        v_settings.default_industry, v_settings.supported_document_types,
        coalesce(v_settings.approval_policy, '{}'::jsonb),
        v_settings.duplicate_threshold, v_settings.duplicate_window_days,
        v_settings.duplicate_amount_tolerance, v_settings.fraud_sensitivity,
        v_settings.auto_reject_fraud_score, v_settings.fraud_alert_email,
        v_settings.auto_create_vendors, v_settings.vendor_match_threshold,
        v_settings.require_vendor_verification, v_settings.ai_enabled,
        v_settings.ai_model_preference, v_settings.ai_temperature,
        v_settings.enable_embeddings, v_settings.copilot_enabled,
        v_settings.copilot_memory_days, v_settings.copilot_max_context_docs,
        v_settings.analytics_enabled, v_settings.analytics_retention_months,
        v_settings.email_notifications, v_settings.notification_email,
        v_settings.slack_webhook_url, v_settings.outbound_webhook_url,
        v_settings.brand_color, v_settings.custom_domain,
        v_settings.sso_provider, coalesce(v_settings.sso_config, '{}'::jsonb)
    ) on conflict (org_id) do nothing;

    insert into public.organization_usage (
        org_id, month, documents_processed, storage_used_bytes,
        ai_tokens_used, api_calls, ai_cost_usd, created_by
    ) values (p_workspace_id, p_month, 0, 0, 0, 0, 0, p_actor_id)
    on conflict (org_id, month) do nothing;

    return p_workspace_id;
end;
$function$;
revoke all on function public.create_workspace_with_audit(uuid,uuid,jsonb,jsonb,date) from public,anon,authenticated;
grant execute on function public.create_workspace_with_audit(uuid,uuid,jsonb,jsonb,date) to service_role;
