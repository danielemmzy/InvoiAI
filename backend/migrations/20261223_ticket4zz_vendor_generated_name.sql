-- INV-F75 (Critical) — the vendor write RPCs wrote a GENERATED ALWAYS column.
--
-- `vendors.normalized_name` is `GENERATED ALWAYS AS (normalize_vendor_name(name))` in the
-- deployed (staging) schema. PostgreSQL refuses to INSERT a value into it (428C9) and refuses
-- to SET it at all (22023 style: "column can only be updated to DEFAULT"), so
--
--   * every `create_vendor_with_audit` call failed, and
--   * every `update_vendor_with_audit` call failed,
--
-- which is the whole vendor management surface plus the ERP supplier import that reuses it.
-- Verified against the restored staging schema before the fix:
--   ERROR: cannot insert a non-DEFAULT value into column "normalized_name"
--   ERROR: column "normalized_name" can only be updated to DEFAULT
--
-- This migration redefines both RPCs so they write the name only, letting the database derive
-- the normalised value, and supply the column themselves only on a schema where it is an
-- ordinary column (so the same definition still works there). Nothing else changes:
-- authorization, duplicate detection, the audit rows and the JSON return value are identical.
begin;

create or replace function public.create_vendor_with_audit(
    p_org_id uuid,
    p_actor_id uuid,
    p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_name text;
    v_email text;
    v_tax_id text;
    v_saved public.vendors%rowtype;
begin
    perform public.ticket4_assert_caller(p_actor_id, p_org_id, 'vendors:manage');
    if auth.role() = 'service_role' then
        null;
    elsif auth.role() is distinct from 'authenticated' or auth.uid() is null
          or auth.uid() is distinct from p_actor_id then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select * into v_actor
      from public.org_members
     where org_id = p_org_id and user_id = p_actor_id and is_active
     for share;
    if not found then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select r.permissions into v_permissions
      from public.organization_roles r
     where r.org_id = p_org_id and r.id = v_actor.access_role_id and r.is_active
     for share;
    if v_actor.role::text not in ('owner', 'admin', 'finance_manager')
       and not coalesce(v_permissions ?| array['vendors:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    v_name := btrim(coalesce(p_payload ->> 'name', ''));
    if v_name = '' then
        raise exception 'Vendor name is required' using errcode = '22023';
    end if;

    v_email := nullif(btrim(coalesce(p_payload ->> 'email', '')), '');
    v_tax_id := nullif(btrim(coalesce(p_payload ->> 'tax_id', '')), '');

    -- Serialize duplicate decisions for this tenant; the service-level check is
    -- not transactional on its own.
    perform pg_advisory_xact_lock(hashtext('ticket4-vendor-create:' || p_org_id::text));

    if exists (
        select 1 from public.vendors
         where org_id = p_org_id and lower(name) = lower(v_name)
    ) then
        raise exception 'Vendor already exists.' using errcode = '23505';
    end if;

    if v_email is not null and exists (
        select 1 from public.vendors
         where org_id = p_org_id and email = v_email
    ) then
        raise exception 'Vendor email already exists.' using errcode = '23505';
    end if;

    if v_tax_id is not null and exists (
        select 1 from public.vendors
         where org_id = p_org_id and tax_id = v_tax_id
    ) then
        raise exception 'Vendor tax ID already exists.' using errcode = '23505';
    end if;

    -- `vendors.normalized_name` is GENERATED ALWAYS AS (normalize_vendor_name(name)) in the
    -- deployed schema and PostgreSQL refuses an explicit value (SQLSTATE 428C9), which made
    -- every vendor creation fail. The column is supplied only where the database keeps it as
    -- an ordinary column, so one definition serves both shapes and the derived value is
    -- still exactly the name, lower-cased and normalised, on either one.
    if exists (
        select 1 from pg_attribute
         where attrelid = 'public.vendors'::regclass
           and attname = 'normalized_name'
           and attgenerated <> ''
    ) then
      insert into public.vendors (
        org_id,
        name,
        email,
        phone,
        website,
        address_line1,
        address_line2,
        city,
        state,
        postal_code,
        country,
        tax_id,
        registration_number,
        industry,
        category,
        is_active
      ) values (
        p_org_id,
        v_name,
        v_email,
        nullif(btrim(coalesce(p_payload ->> 'phone', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'website', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'address_line1', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'address_line2', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'city', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'state', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'postal_code', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'country', '')), ''),
        v_tax_id,
        nullif(btrim(coalesce(p_payload ->> 'registration_number', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'industry', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'category', '')), ''),
        coalesce((p_payload ->> 'is_active')::boolean, true)
      )
      returning * into v_saved;
    else
      insert into public.vendors (
        org_id,
        name,
        normalized_name,
        email,
        phone,
        website,
        address_line1,
        address_line2,
        city,
        state,
        postal_code,
        country,
        tax_id,
        registration_number,
        industry,
        category,
        is_active
      ) values (
        p_org_id,
        v_name,
        lower(v_name),
        v_email,
        nullif(btrim(coalesce(p_payload ->> 'phone', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'website', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'address_line1', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'address_line2', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'city', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'state', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'postal_code', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'country', '')), ''),
        v_tax_id,
        nullif(btrim(coalesce(p_payload ->> 'registration_number', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'industry', '')), ''),
        nullif(btrim(coalesce(p_payload ->> 'category', '')), ''),
        coalesce((p_payload ->> 'is_active')::boolean, true)
      )
      returning * into v_saved;
    end if;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'vendor.created', 'vendor',
        v_saved.id, '{}'::jsonb, to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.create_vendor_with_audit(
    uuid, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.create_vendor_with_audit(
    uuid, uuid, jsonb
) to authenticated, service_role;


create or replace function public.update_vendor_with_audit(
    p_org_id uuid,
    p_vendor_id uuid,
    p_actor_id uuid,
    p_changes jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_previous public.vendors%rowtype;
    v_saved public.vendors%rowtype;
    v_changes jsonb := coalesce(p_changes, '{}'::jsonb);
begin
    perform public.ticket4_assert_caller(p_actor_id, p_org_id, 'vendors:manage');
    if auth.role() = 'service_role' then
        null;
    elsif auth.role() is distinct from 'authenticated' or auth.uid() is null
          or auth.uid() is distinct from p_actor_id then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select * into v_actor
      from public.org_members
     where org_id = p_org_id and user_id = p_actor_id and is_active
     for share;
    if not found then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    select r.permissions into v_permissions
      from public.organization_roles r
     where r.org_id = p_org_id and r.id = v_actor.access_role_id and r.is_active
     for share;
    if v_actor.role::text not in ('owner', 'admin', 'finance_manager')
       and not coalesce(v_permissions ?| array['vendors:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    -- Tenancy, identity, integration, block lifecycle and banking-verification
    -- state are not writable through this ordinary vendor edit boundary. Block
    -- and unblock stay on mutate_vendor_with_audit so blocked_at/blocked_by stay
    -- consistent and the dedicated audit action is recorded.
    v_changes := v_changes
        - 'id' - 'org_id' - 'created_at' - 'updated_at'
        - 'provider' - 'external_id' - 'synced_at' - 'last_modified_external'
        - 'is_blocked' - 'blocked_reason' - 'blocked_at' - 'blocked_by'
        - 'bank_account_hash' - 'bank_name' - 'bank_country'
        - 'bank_account_changed_at' - 'bank_change_count' - 'bank_change_pending'
        - 'bank_change_requested_at' - 'bank_change_verified_at';

    select * into v_previous
      from public.vendors
     where org_id = p_org_id and id = p_vendor_id
     for update;

    if not found then
        return null;
    end if;

    -- The canonical chain does not define the target relations for these IDs.
    -- Do not persist unchecked tenant references through a SECURITY DEFINER RPC.
    -- Explicit NULL remains available to clear a legacy default safely.
    if v_changes ->> 'default_gl_account_id' is not null
       or v_changes ->> 'default_department_id' is not null
       or v_changes ->> 'default_cost_center_id' is not null then
        raise exception 'Financial default references are not available'
            using errcode = '22023';
    end if;

    v_saved := jsonb_populate_record(v_previous, v_changes);
    if v_saved.name is null or btrim(v_saved.name) = '' then
        raise exception 'Vendor name is required' using errcode = '22023';
    end if;
    v_saved.name := btrim(v_saved.name);

    -- A generated column cannot be SET at all, not even to its own current value
    -- ("can only be updated to DEFAULT"), so the statement omits it where the database
    -- derives it and supplies it where it does not.
    if exists (
        select 1 from pg_attribute
         where attrelid = 'public.vendors'::regclass
           and attname = 'normalized_name'
           and attgenerated <> ''
    ) then
      update public.vendors
         set name = v_saved.name,
      aliases = v_saved.aliases,
      email = v_saved.email,
      phone = v_saved.phone,
      website = v_saved.website,
      address_line1 = v_saved.address_line1,
      address_line2 = v_saved.address_line2,
      city = v_saved.city,
      state = v_saved.state,
      postal_code = v_saved.postal_code,
      country = v_saved.country,
      tax_id = v_saved.tax_id,
      registration_number = v_saved.registration_number,
      industry = v_saved.industry,
      category = v_saved.category,
      is_verified = v_saved.is_verified,
      is_preferred = v_saved.is_preferred,
      is_blocked = v_saved.is_blocked,
      is_active = v_saved.is_active,
      blocked_reason = v_saved.blocked_reason,
      notes = v_saved.notes,
      tags = v_saved.tags,
      po_required = v_saved.po_required,
      receipt_required = v_saved.receipt_required,
      approval_threshold = v_saved.approval_threshold,
      default_gl_account_id = v_saved.default_gl_account_id,
      default_department_id = v_saved.default_department_id,
      default_cost_center_id = v_saved.default_cost_center_id,
      requires_w9 = v_saved.requires_w9,
      w9_on_file = v_saved.w9_on_file,
      w9_document_url = v_saved.w9_document_url,
      payment_hold = v_saved.payment_hold,
      payment_hold_reason = v_saved.payment_hold_reason,
      updated_at = clock_timestamp()
       where org_id = p_org_id and id = p_vendor_id
       returning * into v_saved;
    else
      v_saved.normalized_name := lower(v_saved.name);
      update public.vendors
         set name = v_saved.name,
      normalized_name = v_saved.normalized_name,
      aliases = v_saved.aliases,
      email = v_saved.email,
      phone = v_saved.phone,
      website = v_saved.website,
      address_line1 = v_saved.address_line1,
      address_line2 = v_saved.address_line2,
      city = v_saved.city,
      state = v_saved.state,
      postal_code = v_saved.postal_code,
      country = v_saved.country,
      tax_id = v_saved.tax_id,
      registration_number = v_saved.registration_number,
      industry = v_saved.industry,
      category = v_saved.category,
      is_verified = v_saved.is_verified,
      is_preferred = v_saved.is_preferred,
      is_blocked = v_saved.is_blocked,
      is_active = v_saved.is_active,
      blocked_reason = v_saved.blocked_reason,
      notes = v_saved.notes,
      tags = v_saved.tags,
      po_required = v_saved.po_required,
      receipt_required = v_saved.receipt_required,
      approval_threshold = v_saved.approval_threshold,
      default_gl_account_id = v_saved.default_gl_account_id,
      default_department_id = v_saved.default_department_id,
      default_cost_center_id = v_saved.default_cost_center_id,
      requires_w9 = v_saved.requires_w9,
      w9_on_file = v_saved.w9_on_file,
      w9_document_url = v_saved.w9_document_url,
      payment_hold = v_saved.payment_hold,
      payment_hold_reason = v_saved.payment_hold_reason,
      updated_at = clock_timestamp()
       where org_id = p_org_id and id = p_vendor_id
       returning * into v_saved;
    end if;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'vendor.updated', 'vendor',
        v_saved.id, to_jsonb(v_previous), to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.update_vendor_with_audit(
    uuid, uuid, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.update_vendor_with_audit(
    uuid, uuid, uuid, jsonb
) to authenticated, service_role;


commit;
