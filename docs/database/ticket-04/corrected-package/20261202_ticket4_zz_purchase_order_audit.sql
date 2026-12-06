-- AC7: purchase-order create/update are financial-authority mutations because
-- they control matching and payment eligibility. These caller-executable RPCs
-- commit the PO change and its audit row in one transaction, row-lock the PO on
-- update, verify same-organization vendor references, and recheck caller
-- identity plus current permission. The existing is_open/matched lifecycle is
-- preserved.
--
-- File ordering is intentional: this migration sorts after
-- 20261202_ticket4_z_caller_permissions.sql so the explicit authenticated grants
-- survive that migration's blanket function revoke. The RPCs carry their own
-- identity/permission guard and are not added to the z guard-injection list.
-- No existing migration is edited.

create or replace function public.create_purchase_order_with_audit(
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
    v_vendor_id uuid;
    v_po_number text;
    v_amount numeric;
    v_saved public.purchase_orders%rowtype;
begin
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
    if v_actor.role::text not in ('owner', 'admin', 'ap_manager')
       and not coalesce(v_permissions ?| array['vendors:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    v_po_number := btrim(coalesce(p_payload ->> 'po_number', ''));
    if v_po_number = '' then
        raise exception 'Purchase order number is required' using errcode = '22023';
    end if;

    v_amount := nullif(btrim(coalesce(p_payload ->> 'amount', '')), '')::numeric;
    if v_amount is null or v_amount < 0 then
        raise exception 'Purchase order amount is invalid' using errcode = '22023';
    end if;

    v_vendor_id := nullif(btrim(coalesce(p_payload ->> 'vendor_id', '')), '')::uuid;
    if v_vendor_id is not null then
        perform 1
          from public.vendors
         where org_id = p_org_id and id = v_vendor_id;
        if not found then
            raise exception 'Vendor does not belong to this organization'
                using errcode = '22023';
        end if;
    end if;

    insert into public.purchase_orders (
        org_id,
        vendor_id,
        po_number,
        description,
        amount,
        currency,
        issued_date,
        expiry_date,
        is_open,
        created_by,
        metadata
    ) values (
        p_org_id,
        v_vendor_id,
        v_po_number,
        nullif(btrim(coalesce(p_payload ->> 'description', '')), ''),
        v_amount,
        upper(coalesce(nullif(btrim(p_payload ->> 'currency'), ''), 'USD')),
        nullif(btrim(coalesce(p_payload ->> 'issued_date', '')), '')::date,
        nullif(btrim(coalesce(p_payload ->> 'expiry_date', '')), '')::date,
        coalesce((p_payload ->> 'is_open')::boolean, true),
        p_actor_id,
        coalesce(p_payload -> 'metadata', '{}'::jsonb)
    )
    returning * into v_saved;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'purchase_order.created', 'purchase_order',
        v_saved.id, '{}'::jsonb, to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.create_purchase_order_with_audit(
    uuid, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.create_purchase_order_with_audit(
    uuid, uuid, jsonb
) to authenticated, service_role;


create or replace function public.update_purchase_order_with_audit(
    p_org_id uuid,
    p_purchase_order_id uuid,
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
    v_previous public.purchase_orders%rowtype;
    v_saved public.purchase_orders%rowtype;
    v_changes jsonb := coalesce(p_changes, '{}'::jsonb);
    v_amount numeric;
begin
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
    if v_actor.role::text not in ('owner', 'admin', 'ap_manager')
       and not coalesce(v_permissions ?| array['vendors:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    -- Only the reviewed PATCH fields are mutable through this boundary. Vendor,
    -- number, org, integration and matched-amount fields cannot be rewritten.
    v_changes := v_changes
        - 'id' - 'org_id' - 'po_number' - 'vendor_id' - 'created_by'
        - 'created_at' - 'updated_at' - 'provider' - 'external_id'
        - 'synced_at' - 'last_modified_external' - 'matched_amount'
        - 'org_number' - 'status';

    if v_changes ? 'amount' then
        v_amount := nullif(btrim(coalesce(v_changes ->> 'amount', '')), '')::numeric;
        if v_amount is null or v_amount < 0 then
            raise exception 'Purchase order amount is invalid' using errcode = '22023';
        end if;
    end if;

    select * into v_previous
      from public.purchase_orders
     where org_id = p_org_id and id = p_purchase_order_id
     for update;

    if not found then
        return null;
    end if;

    -- Closing a fully matched PO is already done by the matching service; an
    -- explicit is_open change is allowed, matching the existing PATCH contract.
    update public.purchase_orders
       set description = case
               when v_changes ? 'description'
               then nullif(btrim(v_changes ->> 'description'), '')
               else description end,
           amount = case
               when v_changes ? 'amount' then v_amount
               else amount end,
           expiry_date = case
               when v_changes ? 'expiry_date'
               then nullif(btrim(v_changes ->> 'expiry_date'), '')::date
               else expiry_date end,
           is_open = case
               when v_changes ? 'is_open'
               then coalesce((v_changes ->> 'is_open')::boolean, is_open)
               else is_open end,
           updated_at = clock_timestamp()
     where org_id = p_org_id and id = p_purchase_order_id
     returning * into v_saved;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'purchase_order.updated', 'purchase_order',
        v_saved.id, to_jsonb(v_previous), to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.update_purchase_order_with_audit(
    uuid, uuid, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.update_purchase_order_with_audit(
    uuid, uuid, uuid, jsonb
) to authenticated, service_role;
