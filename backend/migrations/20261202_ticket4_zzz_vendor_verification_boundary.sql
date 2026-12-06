-- AC7: ordinary vendor edits must not act as W-9 verification, banking
-- verification or payment-hold overrides. Those workflows are deferred or lack
-- a verified tenant-bound evidence contract. Deny these fields explicitly,
-- including NULLs; never silently clear a financial control.
-- Keep the completed CRUD migration intact and preserve its ACL/transaction.
do $migration$
declare
    signature regprocedure:='public.update_vendor_with_audit(uuid,uuid,uuid,jsonb)'::regprocedure;
    definition text;
    anchor text:='perform public.ticket4_assert_caller(p_actor_id, p_org_id, ''vendors:manage'');';
    boundary text:=$guard$
    -- ticket4_vendor_verification_boundary
    if coalesce(p_changes,'{}'::jsonb) ?| array[
        'is_verified','verified_at','verified_by','requires_w9','w9_on_file',
        'w9_document_url','payment_hold','payment_hold_reason'
    ] then
        raise exception 'Verification and payment-hold changes are not available through vendor edits'
            using errcode='22023';
    end if;
$guard$;
begin
    select pg_get_functiondef(signature) into definition;
    if position('ticket4_vendor_verification_boundary' in definition)>0 then return; end if;
    if position(anchor in definition)=0 then
        raise exception 'Vendor CRUD caller guard prerequisite is missing';
    end if;
    execute replace(definition,anchor,anchor||boundary);
end;
$migration$;
