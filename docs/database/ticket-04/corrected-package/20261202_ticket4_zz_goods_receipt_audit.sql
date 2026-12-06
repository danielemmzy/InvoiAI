-- AC7: goods receipt creation and voiding are inventory/financial-authority
-- mutations. These caller-executable RPCs commit the header, lines and audit row
-- in one transaction, row-lock the purchase order/receipt, and recheck caller
-- identity plus current permission.
--
-- File ordering is intentional: this migration sorts after
-- 20261202_ticket4_z_caller_permissions.sql so the explicit authenticated grants
-- survive that migration's blanket function revoke. The RPCs carry their own
-- identity/permission guard and are not added to the z guard-injection list.
--
-- The pre-existing service-only record_goods_receipt/void_goods_receipt
-- functions remain in place for workers; the app paths below use the audited
-- caller functions. No existing migration is edited.

create or replace function public.record_goods_receipt_with_audit(
    p_org_id uuid,
    p_purchase_order_id uuid,
    p_actor_id uuid,
    p_receipt jsonb,
    p_lines jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_po public.purchase_orders%rowtype;
    v_receipt public.goods_receipts%rowtype;
    v_existing public.goods_receipts%rowtype;
    v_status text;
    v_line jsonb;
    v_line_id uuid;
    v_received numeric;
    v_accepted numeric;
    v_rejected numeric;
    v_count integer := 0;
    v_lines jsonb;
    v_payload jsonb;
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
    if v_actor.role::text not in ('owner', 'admin', 'ap_manager', 'finance_manager')
       and not coalesce(v_permissions ?| array['finance:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    if p_org_id is null or p_purchase_order_id is null then
        raise exception 'ORG_AND_PURCHASE_ORDER_REQUIRED' using errcode = '22023';
    end if;

    if p_lines is null or jsonb_typeof(p_lines) <> 'array'
       or jsonb_array_length(p_lines) = 0 then
        raise exception 'RECEIPT_LINES_REQUIRED' using errcode = '22023';
    end if;

    select * into v_po
      from public.purchase_orders
     where id = p_purchase_order_id
       and org_id = p_org_id
     for update;

    if not found then
        raise exception 'PURCHASE_ORDER_NOT_FOUND' using errcode = 'P0002';
    end if;

    if coalesce(lower(v_po.status), '') in
       ('cancelled', 'canceled', 'closed', 'void', 'voided') then
        raise exception 'PURCHASE_ORDER_NOT_RECEIVABLE' using errcode = '22023';
    end if;

    v_status := coalesce(nullif(btrim(p_receipt ->> 'status'), ''), 'draft');
    if v_status not in ('draft', 'confirmed', 'complete') then
        raise exception 'INVALID_RECEIPT_STATUS' using errcode = '22023';
    end if;

    -- Idempotent retry: the same external reference returns the stored receipt
    -- without a second header, line set or audit row.
    if nullif(btrim(p_receipt ->> 'external_id'), '') is not null then
        select * into v_existing
          from public.goods_receipts
         where org_id = p_org_id
           and external_id = btrim(p_receipt ->> 'external_id')
         for update;

        if found then
            select coalesce(jsonb_agg(to_jsonb(grl) order by grl.id), '[]'::jsonb)
              into v_lines
              from public.goods_receipt_lines grl
             where grl.goods_receipt_id = v_existing.id;
            return to_jsonb(v_existing)
                   || jsonb_build_object('goods_receipt_lines', v_lines);
        end if;
    end if;

    insert into public.goods_receipts (
        org_id,
        purchase_order_id,
        vendor_id,
        receipt_number,
        received_at,
        received_by,
        location_id,
        status,
        source,
        external_id,
        notes
    ) values (
        p_org_id,
        p_purchase_order_id,
        coalesce(nullif(btrim(p_receipt ->> 'vendor_id'), '')::uuid, v_po.vendor_id),
        nullif(btrim(p_receipt ->> 'receipt_number'), ''),
        coalesce(nullif(btrim(p_receipt ->> 'received_at'), '')::timestamptz, now()),
        coalesce(nullif(btrim(p_receipt ->> 'received_by'), '')::uuid, p_actor_id),
        nullif(btrim(p_receipt ->> 'location_id'), '')::uuid,
        v_status,
        coalesce(nullif(btrim(p_receipt ->> 'source'), ''), 'manual'),
        nullif(btrim(p_receipt ->> 'external_id'), ''),
        nullif(btrim(p_receipt ->> 'notes'), '')
    )
    returning * into v_receipt;

    for v_line in select * from jsonb_array_elements(p_lines)
    loop
        v_line_id := nullif(btrim(v_line ->> 'purchase_order_line_id'), '')::uuid;
        v_received := nullif(btrim(v_line ->> 'quantity_received'), '')::numeric;
        v_accepted := nullif(btrim(v_line ->> 'quantity_accepted'), '')::numeric;
        v_rejected := coalesce(nullif(btrim(v_line ->> 'quantity_rejected'), '')::numeric, 0);

        if v_received is null or v_received <= 0 then
            raise exception 'RECEIPT_LINE_QUANTITY_INVALID' using errcode = '22023';
        end if;

        if v_rejected < 0 then
            raise exception 'RECEIPT_LINE_QUANTITY_INVALID' using errcode = '22023';
        end if;

        if v_accepted is not null and (v_accepted < 0 or v_accepted > v_received) then
            raise exception 'RECEIPT_LINE_ACCEPTED_INVALID' using errcode = '22023';
        end if;

        if v_line_id is not null and not exists (
            select 1
              from public.purchase_order_lines pol
             where pol.id = v_line_id
               and pol.purchase_order_id = p_purchase_order_id
        ) then
            raise exception 'PO_LINE_NOT_IN_PURCHASE_ORDER' using errcode = '22023';
        end if;

        insert into public.goods_receipt_lines (
            goods_receipt_id,
            purchase_order_line_id,
            description,
            sku,
            quantity_ordered,
            quantity_received,
            quantity_accepted,
            quantity_rejected,
            unit_of_measure,
            unit_price,
            warehouse_location,
            notes
        ) values (
            v_receipt.id,
            v_line_id,
            nullif(btrim(v_line ->> 'description'), ''),
            nullif(btrim(v_line ->> 'sku'), ''),
            nullif(btrim(v_line ->> 'quantity_ordered'), '')::numeric,
            v_received,
            coalesce(v_accepted, v_received),
            v_rejected,
            nullif(btrim(v_line ->> 'unit_of_measure'), ''),
            nullif(btrim(v_line ->> 'unit_price'), '')::numeric,
            nullif(btrim(v_line ->> 'warehouse_location'), ''),
            nullif(btrim(v_line ->> 'notes'), '')
        );

        v_count := v_count + 1;
    end loop;

    if v_count = 0 then
        raise exception 'RECEIPT_LINES_REQUIRED' using errcode = '22023';
    end if;

    select coalesce(jsonb_agg(to_jsonb(grl) order by grl.id), '[]'::jsonb)
      into v_lines
      from public.goods_receipt_lines grl
     where grl.goods_receipt_id = v_receipt.id;

    v_payload := to_jsonb(v_receipt)
                 || jsonb_build_object('goods_receipt_lines', v_lines);

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'goods_receipt.created', 'goods_receipt',
        v_receipt.id, '{}'::jsonb, v_payload, false
    );

    return v_payload;
end;
$function$;

revoke all on function public.record_goods_receipt_with_audit(
    uuid, uuid, uuid, jsonb, jsonb
) from public, anon, authenticated;
grant execute on function public.record_goods_receipt_with_audit(
    uuid, uuid, uuid, jsonb, jsonb
) to authenticated, service_role;


create or replace function public.void_goods_receipt_with_audit(
    p_org_id uuid,
    p_receipt_id uuid,
    p_actor_id uuid,
    p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_previous public.goods_receipts%rowtype;
    v_saved public.goods_receipts%rowtype;
    v_reason text := nullif(btrim(p_reason), '');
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
    if v_actor.role::text not in ('owner', 'admin', 'ap_manager', 'finance_manager')
       and not coalesce(v_permissions ?| array['finance:manage', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    if v_reason is null then
        raise exception 'VOID_REASON_REQUIRED' using errcode = '22023';
    end if;

    select * into v_previous
      from public.goods_receipts
     where id = p_receipt_id
       and org_id = p_org_id
     for update;

    if not found then
        return null;
    end if;

    if lower(coalesce(v_previous.status, '')) = 'voided' then
        raise exception 'RECEIPT_ALREADY_VOIDED' using errcode = '22023';
    end if;

    update public.goods_receipts
       set status = 'voided',
           void_reason = v_reason,
           voided_by = p_actor_id,
           voided_at = clock_timestamp(),
           updated_at = clock_timestamp()
     where id = p_receipt_id
       and org_id = p_org_id
     returning * into v_saved;

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'goods_receipt.voided', 'goods_receipt',
        v_saved.id, to_jsonb(v_previous), to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.void_goods_receipt_with_audit(
    uuid, uuid, uuid, text
) from public, anon, authenticated;
grant execute on function public.void_goods_receipt_with_audit(
    uuid, uuid, uuid, text
) to authenticated, service_role;
