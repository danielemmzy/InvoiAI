-- INV-F89: `apply_vendor_credit_with_audit` wrote two status values that the deployed
-- `invoice_ap_status` enum does not contain (`credited`, `partially_paid`) and therefore
-- aborted every application with `invalid input value for enum invoice_ap_status`. The
-- feature has never worked against the real schema: the whole transaction rolled back, so
-- the credit balance, the allocation row and the audit row were all lost.
--
-- This file redefines that function and nothing else. The audited shape is preserved
-- exactly — the same locks (`vendor_credits … for update`, `documents … for update`), the
-- same permission recheck, the same balance arithmetic, the same application and event
-- rows, the same audit row — with the bill update restricted to columns whose types exist.
--
-- Deliberately *not* changed here, because it is a product decision and not a defect:
--   * whether a fully credited bill should carry its own status (the enum has no member for
--     it, and the dashboard already derives `partially_paid` from payments);
--   * whether a payment instruction should carry the net (`amount_due`) or the gross
--     (`total_amount`); the payment guard requires the gross today.
-- Both are recorded for the owner in docs/engineering/FINDINGS_REGISTER_20261204.md.
--
-- Safe to re-run: `create or replace function`, idempotent privileges.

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
    -- The status column is an enum. `coalesce(v_document.ap_status, '')` forces the empty
    -- literal to be cast to `invoice_ap_status`, which raises `invalid input value for enum
    -- invoice_ap_status: ""` as soon as the expression is evaluated — before any comparison
    -- happens. That is why every credit application failed at this line, whether or not the
    -- bill had a status at all. Comparing the text form is the only safe shape.
    if lower(coalesce(v_document.ap_status::text, ''))
       in ('paid', 'void', 'cancelled', 'rejected', 'on_hold') then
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
    -- `invoice_ap_status` has no `credited` or `partially_paid` member. Writing either
    -- value raised `invalid input value for enum invoice_ap_status` and aborted the whole
    -- application, so no supplier credit could ever be applied (INV-F89). The bill keeps
    -- the status it has — the outstanding balance lives in `amount_due`, which is what the
    -- dashboard and the ageing report read — and no new status vocabulary is invented here.
    update public.documents
       set amount_due = v_balance,
           updated_at = v_now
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
