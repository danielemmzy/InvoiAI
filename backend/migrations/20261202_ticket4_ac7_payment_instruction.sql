-- AC7: payment instruction creation, its first lifecycle event and the
-- financial-authority audit row commit in one transaction. Service-only:
-- the caller is the trusted application boundary and supplies the verified
-- actor, never a caller-selected owner/status/amount.
create or replace function public.create_payment_instruction_with_event(
    p_org_id uuid,
    p_document_id uuid,
    p_actor_id uuid,
    p_idempotency_key text,
    p_payment_method text,
    p_scheduled_date date
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_document public.documents%rowtype;
    v_existing public.payment_instructions%rowtype;
    v_saved public.payment_instructions%rowtype;
    v_key text;
begin
    v_key := btrim(coalesce(p_idempotency_key, ''));
    if v_key = '' or length(v_key) > 200 then
        raise exception 'An idempotency key of 1-200 characters is required'
            using errcode = '22023';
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
       and not coalesce(v_permissions ?| array['payments:authorize', '*'], false) then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    if p_scheduled_date is not null and p_scheduled_date < current_date then
        raise exception 'Scheduled date cannot be in the past'
            using errcode = '22023';
    end if;

    if p_document_id is null then
        return null;
    end if;

    -- Serialize create/idempotency decisions for this tenant.
    perform 1 from public.organizations where id = p_org_id for update;
    if not found then
        return null;
    end if;

    select * into v_existing
      from public.payment_instructions
     where org_id = p_org_id and idempotency_key = v_key
     for update;
    if found then
        if v_existing.document_id <> p_document_id then
            raise exception 'This idempotency key is already associated with a different bill'
                using errcode = '22023';
        end if;
        return to_jsonb(v_existing);
    end if;

    select * into v_document
      from public.documents
     where org_id = p_org_id and id = p_document_id
     for update;
    if not found then
        return null;
    end if;

    if v_document.vendor_id is not null then
        perform 1 from public.vendors
         where org_id = p_org_id and id = v_document.vendor_id;
        if not found then
            raise exception 'Vendor does not belong to this organization'
                using errcode = '22023';
        end if;
    end if;

    if v_document.ap_status is distinct from 'payment_ready' then
        raise exception 'Only bills approved and marked ready for payment can enter the payment workflow'
            using errcode = '22023';
    end if;

    if coalesce(v_document.total_amount, 0) <= 0 then
        raise exception 'Payment amount must be greater than zero'
            using errcode = '22023';
    end if;

    insert into public.payment_instructions (
        org_id, document_id, vendor_id, amount, currency,
        payment_method, scheduled_date, requested_by,
        idempotency_key, status
    ) values (
        p_org_id,
        p_document_id,
        v_document.vendor_id,
        v_document.total_amount,
        coalesce(nullif(v_document.currency, ''), 'USD'),
        nullif(btrim(p_payment_method), ''),
        p_scheduled_date,
        p_actor_id,
        v_key,
        'requested'
    ) returning * into v_saved;

    insert into public.payment_instruction_events (
        org_id, payment_instruction_id, from_status, to_status,
        actor_id, reason, metadata
    ) values (
        p_org_id, v_saved.id, null, 'requested',
        p_actor_id, 'created', '{}'::jsonb
    );

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'payment.instruction_requested',
        'payment_instruction', v_saved.id,
        '{}'::jsonb, to_jsonb(v_saved), false
    );

    return to_jsonb(v_saved);
end;
$function$;

revoke all on function public.create_payment_instruction_with_event(uuid,uuid,uuid,text,text,date) from public, anon, authenticated;
grant execute on function public.create_payment_instruction_with_event(uuid,uuid,uuid,text,text,date) to service_role;
