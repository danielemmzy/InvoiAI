-- Additive AC2/AC7 follow-up: late RPC grants did not confer the canonical
-- current permission/fresh owner/admin MFA checks. Two older audited RPCs also
-- lost caller EXECUTE in the blanket revoke. Review exactly these signatures;
-- do not grant any unrelated service-only RPC or direct table writes.
-- Preserve signatures, definer/search_path, row locks, mutation/audit bodies and
-- service-role actor membership/authority checks. Authenticated calls use the
-- canonical helper both before privileged work and after locked authority reads.

begin;
do $migration$
declare
    target record;
    function_oid oid;
    source text;
    definition text;
    authority_pattern text := 'if (v_actor\.role::text not in \([^)]*\)\s+and not coalesce\(v_permissions \?\| array\[[^]]*\], false\)) then';
    marker text := '-- ticket4 late caller guard v1';
begin
    for target in select * from (values
        ('create_purchase_order_with_audit(uuid,uuid,jsonb)', 'vendors:manage'),
        ('update_purchase_order_with_audit(uuid,uuid,uuid,jsonb)', 'vendors:manage'),
        ('record_goods_receipt_with_audit(uuid,uuid,uuid,jsonb,jsonb)', 'finance:manage'),
        ('void_goods_receipt_with_audit(uuid,uuid,uuid,text)', 'finance:manage'),
        ('create_vendor_credit_with_audit(uuid,uuid,uuid,numeric,text,text,text,date,date,text)', 'vendors:manage'),
        ('apply_vendor_credit_with_audit(uuid,uuid,uuid,uuid,numeric)', 'vendors:manage'),
        ('cancel_vendor_credit_with_audit(uuid,uuid,uuid,text)', 'vendors:manage'),
        ('mutate_vendor_with_audit(uuid,uuid,uuid,text,text)', 'vendors:manage'),
        ('create_payment_instruction_with_event(uuid,uuid,uuid,text,text,date)', 'payments:authorize')
    ) as reviewed(signature, permission) loop
        function_oid := to_regprocedure('public.' || target.signature);
        if function_oid is null then
            raise exception 'Missing reviewed late RPC: %', target.signature;
        end if;
        select prosrc into source from pg_proc where oid = function_oid;
        if position(marker in source) = 0 then
            -- Fail migration atomically if the reviewed body contract changed.
            if source !~ authority_pattern then
                raise exception 'Unreviewed late authority check: %', target.signature;
            end if;
            definition := pg_get_functiondef(function_oid);
            definition := regexp_replace(definition, authority_pattern,
                'perform public.ticket4_assert_caller(p_actor_id,p_org_id,'
                || quote_literal(target.permission) || ',true);' || chr(10)
                || 'if (case when auth.role() = ''service_role'' then \1 '
                || 'else not public.ticket4_has_permission(p_org_id,'
                || quote_literal(target.permission) || ') end) then');
            definition := regexp_replace(definition, '\mBEGIN\M',
                'BEGIN ' || marker || chr(10)
                || 'perform public.ticket4_assert_caller(p_actor_id,p_org_id,'
                || quote_literal(target.permission) || ',true);', 'i');
            execute definition;
        end if;
        execute format('revoke all on function public.%s from public,anon,authenticated', target.signature);
        execute format('grant execute on function public.%s to authenticated,service_role', target.signature);
    end loop;
end;
$migration$;

-- A receipt may not turn a JSON UUID into a cross-tenant financial reference.
-- There is no authoritative tenant relationship for location_id in this chain:
-- reject new non-null assignments rather than inventing a locations table.
-- Existing idempotent retries remain read-only and preserve stored references.
do $migration$
declare
    function_oid oid := 'public.record_goods_receipt_with_audit(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure;
    definition text;
    anchor text := 'insert into public.goods_receipts (';
    checks text := $checks$
    -- ticket4 receipt references v1
    if nullif(btrim(p_receipt ->> 'location_id'), '') is not null then
        raise exception 'RECEIPT_LOCATION_TENANCY_UNVERIFIED' using errcode = '22023';
    end if;
    if coalesce(nullif(btrim(p_receipt ->> 'vendor_id'), '')::uuid, v_po.vendor_id) is not null then
        perform 1 from public.vendors
        where org_id = p_org_id
          and id = coalesce(nullif(btrim(p_receipt ->> 'vendor_id'), '')::uuid, v_po.vendor_id)
        for share;
        if not found then
            raise exception 'INVALID_RECEIPT_VENDOR' using errcode = '22023';
        end if;
    end if;
    perform 1 from public.org_members
    where org_id = p_org_id and is_active
      and user_id = coalesce(nullif(btrim(p_receipt ->> 'received_by'), '')::uuid, p_actor_id)
    for share;
    if not found then
        raise exception 'INVALID_RECEIPT_RECEIVER' using errcode = '22023';
    end if;
    $checks$;
begin
    definition := pg_get_functiondef(function_oid);
    if position('-- ticket4 receipt references v1' in definition) = 0 then
        if position(anchor in definition) = 0 then
            raise exception 'Unreviewed receipt insert contract';
        end if;
        execute replace(definition, anchor, checks || anchor);
    end if;
end;
$migration$;
commit;
