-- Ticket 10: complete the first business-workspace bootstrap atomically.
-- The function is server-only: FastAPI passes verified user identity and
-- validated onboarding values; clients cannot invoke it with their own IDs.
create or replace function public.complete_onboarding_workspace(
    p_user_id uuid,
    p_workspace_candidate uuid,
    p_data jsonb,
    p_organization jsonb,
    p_settings jsonb,
    p_month date
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $function$
declare
    v_draft public.onboarding_drafts%rowtype;
    v_workspace_id uuid;
    v_created_by uuid;
    v_member_role public.org_role;
    v_member_active boolean;
    v_organization record;
    v_settings public.organization_settings%rowtype;
begin
    if p_user_id is null or p_workspace_candidate is null or p_month is null then
        raise exception 'Onboarding workspace input is incomplete';
    end if;

    insert into public.onboarding_drafts (user_id, step, data)
    values (p_user_id, 6, coalesce(p_data, '{}'::jsonb))
    on conflict (user_id) do nothing;

    select *
      into v_draft
      from public.onboarding_drafts
     where user_id = p_user_id
     for update;

    if not found then
        raise exception 'Onboarding draft is unavailable';
    end if;

    if v_draft.completed then
        if v_draft.workspace_id is null then
            raise exception 'Completed onboarding has no workspace';
        end if;
        return v_draft.workspace_id;
    end if;

    v_workspace_id := coalesce(v_draft.workspace_id, p_workspace_candidate);
    update public.onboarding_drafts
       set step = 6,
           data = coalesce(p_data, '{}'::jsonb),
           workspace_id = v_workspace_id,
           updated_at = now()
     where user_id = p_user_id;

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
        v_workspace_id,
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
        p_user_id
    ) on conflict (id) do nothing;

    select created_by
      into v_created_by
      from public.organizations
     where id = v_workspace_id
     for update;

    if v_created_by is distinct from p_user_id then
        raise exception 'Workspace is not available to this user';
    end if;

    insert into public.org_members (org_id, user_id, role, is_active, joined_at)
    values (v_workspace_id, p_user_id, 'owner'::public.org_role, true, now())
    on conflict (org_id, user_id) do nothing;

    select role, is_active
      into v_member_role, v_member_active
      from public.org_members
     where org_id = v_workspace_id and user_id = p_user_id
     for update;

    if v_member_role is distinct from 'owner'::public.org_role then
        raise exception 'Existing workspace membership is not an owner membership';
    end if;

    if not coalesce(v_member_active, false) then
        update public.org_members
           set is_active = true,
               joined_at = coalesce(joined_at, now()),
               updated_at = now()
         where org_id = v_workspace_id and user_id = p_user_id;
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
        v_workspace_id, v_settings.default_currency,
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
    ) values (v_workspace_id, p_month, 0, 0, 0, 0, 0, p_user_id)
    on conflict (org_id, month) do nothing;

    update public.onboarding_drafts
       set completed = true,
           workspace_id = v_workspace_id,
           step = 6,
           data = coalesce(p_data, '{}'::jsonb),
           updated_at = now()
     where user_id = p_user_id;

    return v_workspace_id;
end;
$function$;

revoke all on function public.complete_onboarding_workspace(uuid, uuid, jsonb, jsonb, jsonb, date)
    from public, anon, authenticated;
grant execute on function public.complete_onboarding_workspace(uuid, uuid, jsonb, jsonb, jsonb, date)
    to service_role;
