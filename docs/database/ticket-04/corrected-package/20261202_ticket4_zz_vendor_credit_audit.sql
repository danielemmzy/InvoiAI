-- AC7: vendor credit creation, application and cancellation are financial
-- authority mutations. Each RPC commits the credit/application/event and the
-- audit row in one transaction, row-locks the affected credit and document,
-- and rechecks caller identity plus current permission. Writer-only ACL:
-- authenticated (caller, identity enforced below) and service_role.
--
-- File ordering is intentional: this migration sorts after
-- 20261202_ticket4_z_caller_permissions.sql, whose blanket function EXECUTE
-- revoke would otherwise remove the authenticated grants below. Each RPC
-- carries its own identity/permission guard, so it is not added to the z
-- guard-injection list and does not depend on that migration being re-edited.
create or replace function public.create_vendor_credit_with_audit(
    p_org_id uuid,
    p_vendor_id uuid,
    p_actor_id uuid,
    p_amount numeric,
    p_currency text,
    p_credit_number text,
    p_reason text,
    p_issued_at date,
    p_expires_at date,
    p_notes text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_vendor public.vendors%rowtype;
    v_row public.vendor_credits%rowtype;
    v_currency text;
    v_issued date;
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

    select * into v_vendor
      from public.vendors
     where org_id = p_org_id and id = p_vendor_id;
    if not found then
        return null;
    end if;

    if p_amount is null or p_amount <> p_amount or p_amount <= 0 then
        raise exception 'Credit amount must be greater than zero'
            using errcode = '22023';
    end if;
    v_currency := upper(btrim(coalesce(p_currency, 'USD')));
    if v_currency !~ '^[A-Z]{3}$' then
        raise exception 'Currency must be a three-letter ISO code'
            using errcode = '22023';
    end if;
    v_issued := coalesce(p_issued_at, current_date);
    if p_expires_at is not null
       and p_expires_at < greatest(current_date, v_issued) then
        raise exception 'Expiry date cannot be in the past or before the issue date'
            using errcode = '22023';
    end if;

    insert into public.vendor_credits (
        org_id, vendor_id, credit_number, reason, amount, remaining_amount,
        currency, issued_at, expires_at, status, notes, created_by
    ) values (
        p_org_id,
        p_vendor_id,
        nullif(btrim(coalesce(p_credit_number, '')), ''),
        nullif(btrim(coalesce(p_reason, '')), ''),
        p_amount,
        p_amount,
        v_currency,
        v_issued,
        p_expires_at,
        'open',
        nullif(btrim(coalesce(p_notes, '')), ''),
        p_actor_id
    ) returning * into v_row;

    insert into public.vendor_credit_events (
        org_id, vendor_credit_id, actor_id, event_type, details
    ) values (
        p_org_id, v_row.id, p_actor_id, 'created',
        jsonb_build_object('amount', v_row.amount, 'currency', v_row.currency)
    );

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'vendor_credit.created', 'vendor_credit', v_row.id,
        '{}'::jsonb, to_jsonb(v_row), false
    );

    return to_jsonb(v_row);
end;
$function$;

revoke all on function public.create_vendor_credit_with_audit(
    uuid,uuid,uuid,numeric,text,text,text,date,date,text
) from public, anon;
grant execute on function public.create_vendor_credit_with_audit(
    uuid,uuid,uuid,numeric,text,text,text,date,date,text
) to authenticated, service_role;


create or replace function public.apply_vendor_credit_with_audit(
    p_org_id uuid,
    p_credit_id uuid,
    p_actor_id uuid,
    p_document_id uuid,
    p_amount numeric
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
    v_actor public.org_members%rowtype;
    v_permissions jsonb;
    v_credit public.vendor_credits%rowtype;
    v_credit_before jsonb;
    v_document public.documents%rowtype;
    v_document_before jsonb;
    v_application public.vendor_credit_applications%rowtype;
    v_applied numeric;
    v_balance numeric;
    v_remaining numeric;
    v_status text;
    v_now timestamptz := clock_timestamp();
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

    select * into v_credit
      from public.vendor_credits
     where org_id = p_org_id and id = p_credit_id
     for update;
    if not found then
        return null;
    end if;
    if v_credit.status not in ('open', 'partially_applied') then
        raise exception 'This credit is not available for application'
            using errcode = '22023';
    end if;
    if v_credit.expires_at is not null and v_credit.expires_at < current_date then
        raise exception 'This credit has expired' using errcode = '22023';
    end if;
    if p_amount is null or p_amount <> p_amount or p_amount <= 0 then
        raise exception 'Application amount must be greater than zero'
            using errcode = '22023';
    end if;
    if p_amount > v_credit.remaining_amount then
        raise exception 'Application exceeds the available credit balance'
            using errcode = '22023';
    end if;

    select * into v_document
      from public.documents
     where org_id = p_org_id and id = p_document_id
     for update;
    if not found then
        return null;
    end if;
    if v_document.vendor_id is distinct from v_credit.vendor_id then
        raise exception 'Credit can only be applied to a bill from the same vendor'
            using errcode = '22023';
    end if;
    if upper(coalesce(v_document.currency, 'USD'))
       is distinct from upper(v_credit.currency) then
        raise exception 'Bill and credit currencies must match'
            using errcode = '22023';
    end if;
    if lower(coalesce(v_document.ap_status, ''))
       in ('paid', 'void', 'cancelled', 'rejected') then
        raise exception 'Credit cannot be applied to a paid or inactive bill'
            using errcode = '22023';
    end if;

    select coalesce(sum(amount), 0) into v_applied
      from public.vendor_credit_applications
     where org_id = p_org_id and document_id = p_document_id;
    v_balance := coalesce(
        v_document.amount_due,
        greatest(coalesce(v_document.total_amount, 0) - v_applied, 0)
    );
    if p_amount > greatest(v_balance, 0) then
        raise exception 'Application exceeds the bill''s remaining balance'
            using errcode = '22023';
    end if;

    v_credit_before := to_jsonb(v_credit);
    v_document_before := to_jsonb(v_document);
    v_remaining := v_credit.remaining_amount - p_amount;
    v_status := case when v_remaining = 0 then 'applied' else 'partially_applied' end;

    update public.vendor_credits
       set remaining_amount = v_remaining,
           status = v_status,
           updated_at = v_now
     where org_id = p_org_id and id = v_credit.id
     returning * into v_credit;

    insert into public.vendor_credit_applications (
        org_id, vendor_credit_id, vendor_id, document_id, amount, currency, applied_by
    ) values (
        p_org_id, v_credit.id, v_credit.vendor_id, p_document_id, p_amount,
        v_credit.currency, p_actor_id
    ) returning * into v_application;

    v_balance := greatest(v_balance - p_amount, 0);
    update public.documents
       set amount_due = v_balance,
           updated_at = v_now,
           ap_status = case
               when v_balance = 0 then 'credited'
               when v_balance < coalesce(v_document.total_amount, 0) then 'partially_paid'
               else v_document.ap_status
           end
     where org_id = p_org_id and id = v_document.id
     returning * into v_document;

    insert into public.vendor_credit_events (
        org_id, vendor_credit_id, actor_id, event_type, details
    ) values (
        p_org_id, v_credit.id, p_actor_id, 'applied_to_bill',
        jsonb_build_object(
            'document_id', p_document_id,
            'amount', p_amount,
            'currency', v_credit.currency
        )
    );

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'vendor_credit.applied', 'vendor_credit', v_credit.id,
        jsonb_build_object('credit', v_credit_before, 'document', v_document_before),
        jsonb_build_object(
            'credit', to_jsonb(v_credit),
            'application', to_jsonb(v_application),
            'document', to_jsonb(v_document)
        ),
        false
    );

    return to_jsonb(v_application);
end;
$function$;

revoke all on function public.apply_vendor_credit_with_audit(
    uuid,uuid,uuid,uuid,numeric
) from public, anon;
grant execute on function public.apply_vendor_credit_with_audit(
    uuid,uuid,uuid,uuid,numeric
) to authenticated, service_role;


create or replace function public.cancel_vendor_credit_with_audit(
    p_org_id uuid,
    p_credit_id uuid,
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
    v_credit public.vendor_credits%rowtype;
    v_credit_before jsonb;
    v_now timestamptz := clock_timestamp();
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

    select * into v_credit
      from public.vendor_credits
     where org_id = p_org_id and id = p_credit_id
     for update;
    if not found then
        return null;
    end if;
    if v_credit.status not in ('open', 'partially_applied') then
        raise exception 'Only open or partially applied credits can be cancelled'
            using errcode = '22023';
    end if;
    if v_credit.remaining_amount < v_credit.amount then
        raise exception 'A credit with applied value cannot be cancelled; reverse its bill applications first'
            using errcode = '22023';
    end if;
    if p_reason is null or btrim(p_reason) = '' then
        raise exception 'A cancellation reason is required' using errcode = '22023';
    end if;

    v_credit_before := to_jsonb(v_credit);
    update public.vendor_credits
       set status = 'cancelled',
           cancelled_at = v_now,
           cancellation_reason = btrim(p_reason),
           updated_at = v_now
     where org_id = p_org_id and id = v_credit.id
     returning * into v_credit;

    insert into public.vendor_credit_events (
        org_id, vendor_credit_id, actor_id, event_type, details
    ) values (
        p_org_id, v_credit.id, p_actor_id, 'cancelled',
        jsonb_build_object('reason', btrim(p_reason))
    );

    insert into public.audit_logs (
        org_id, user_id, action, resource_type, resource_id,
        old_values, new_values, ai_triggered
    ) values (
        p_org_id, p_actor_id, 'vendor_credit.cancelled', 'vendor_credit', v_credit.id,
        v_credit_before, to_jsonb(v_credit), false
    );

    return to_jsonb(v_credit);
end;
$function$;

revoke all on function public.cancel_vendor_credit_with_audit(
    uuid,uuid,uuid,text
) from public, anon;
grant execute on function public.cancel_vendor_credit_with_audit(
    uuid,uuid,uuid,text
) to authenticated, service_role;
