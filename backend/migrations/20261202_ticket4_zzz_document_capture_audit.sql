-- AC7: caller-bound capture correction. Never use a split header/lines/audit
-- sequence. Existing approved/synced/allocated/coded/payment-linked records are
-- deliberately blocked pending a separately verified revocation/reset workflow.
-- Additive migration; no prior migrations are rewritten.

-- All finance children serialize with capture on the parent document row.
-- Without these locks, a child could be inserted after capture's state check.
create or replace function public.ticket4_lock_capture_document()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $body$
begin
    perform 1 from public.documents
     where id=new.document_id and org_id=new.org_id for share;
    if not found then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    return new;
end;
$body$;
revoke all on function public.ticket4_lock_capture_document() from public, anon, authenticated, service_role;

-- Allocation storage is deployment-dependent: the repo's Ticket 21/22 package
-- defines document_match_allocations, while the deployed design exposes
-- document_po_line_allocations / document_receipt_line_allocations /
-- document_purchase_order_allocations instead. Every relation below is
-- therefore optional and only guarded when it actually exists.
do $body$
declare relation text;
begin
    foreach relation in array array['approval_workflows','document_match_allocations',
        'document_po_line_allocations','document_receipt_line_allocations',
        'document_purchase_order_allocations',
        'invoice_codings','payment_instructions','vendor_credit_applications'] loop
        if to_regclass('public.'||relation) is null then continue; end if;
        execute format('drop trigger if exists ticket4_capture_document_lock on public.%I',relation);
        execute format('create trigger ticket4_capture_document_lock before insert or update on public.%I for each row execute function public.ticket4_lock_capture_document()',relation);
    end loop;
end;
$body$;

-- True when the document already carries match allocations under either the
-- repo (Ticket 21/22) or the deployed allocation design. Used by the capture
-- correction and document action guards so a missing optional table never turns
-- a blocked-state check into a runtime error.
create or replace function public.ticket4_document_has_allocations(
    p_org_id uuid, p_document_id uuid
) returns boolean language plpgsql stable security definer
set search_path = pg_catalog, public
as $body$
declare relation text; hit boolean;
begin
    foreach relation in array array['document_match_allocations',
        'document_po_line_allocations','document_receipt_line_allocations',
        'document_purchase_order_allocations'] loop
        if to_regclass('public.'||relation) is null then continue; end if;
        execute format('select exists(select 1 from public.%I where org_id=$1 and document_id=$2)',relation)
            into hit using p_org_id, p_document_id;
        if hit then return true; end if;
    end loop;
    return false;
end;
$body$;
revoke all on function public.ticket4_document_has_allocations(uuid,uuid) from public, anon, authenticated, service_role;

create or replace function public.ticket4_update_document_capture(
    p_org_id uuid, p_document_id uuid, p_actor_id uuid, p_payload jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $body$
declare
    previous public.documents%rowtype;
    saved public.documents%rowtype;
    actor public.org_members%rowtype;
    changes jsonb; overrides jsonb; item jsonb; metadata jsonb;
    old_lines jsonb; new_lines jsonb; old_header jsonb; new_header jsonb;
    account public.chart_of_accounts%rowtype;
    key text; value numeric; account_id uuid; position integer:=0;
    assignments text; exception_active boolean;
    header_fields text[]:=array['document_type','vendor_id','purchase_order_id',
        'vendor_name','document_number','document_date','due_date','currency',
        'payment_terms','payment_method','subtotal','tax_rate','tax_amount',
        'discount_amount','total_amount','amount_paid','amount_due'];
    audit_fields text[];
begin
    -- Interactive corrections require a real caller, never a service identity
    -- supplied by a worker or a caller-provided actor claim.
    if auth.role() is distinct from 'authenticated' or auth.uid() is null
       or auth.uid() is distinct from p_actor_id then
        raise exception 'Not authorized' using errcode='42501';
    end if;
    select * into actor from public.org_members
     where org_id=p_org_id and user_id=p_actor_id and is_active for share;
    if not found then raise exception 'Not authorized' using errcode='42501'; end if;
    perform 1 from public.organization_roles
     where org_id=p_org_id and id=actor.access_role_id for share;
    perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:edit');

    select * into previous from public.documents
     where id=p_document_id and org_id=p_org_id for update;
    if not found then return null; end if;
    if jsonb_typeof(p_payload) is distinct from 'object' then
        raise exception 'Invalid capture payload' using errcode='22023';
    end if;
    if coalesce((to_jsonb(previous)->>'is_archived')::boolean,false)
       or previous.status::text in ('approved','in_approval','quarantined','ocr_running','analysis_running')
       or coalesce(previous.ap_status::text,'received') not in
          ('received','match_exception','coding_exception','on_hold')
       or nullif(to_jsonb(previous)->>'erp_bill_id','') is not null
       or exists(select 1 from public.approval_workflows where org_id=p_org_id
          and document_id=p_document_id and status::text not in ('cancelled','rejected','expired'))
       or public.ticket4_document_has_allocations(p_org_id,p_document_id)
       or exists(select 1 from public.invoice_codings where org_id=p_org_id and document_id=p_document_id)
       or exists(select 1 from public.payment_instructions where org_id=p_org_id and document_id=p_document_id)
       or exists(select 1 from public.vendor_credit_applications where org_id=p_org_id and document_id=p_document_id) then
        raise exception 'Capture state conflict' using errcode='55000';
    end if;

    -- Do not accept tenant, source, approval, provider or payment-state fields.
    select coalesce(jsonb_object_agg(k,v),'{}') into changes
      from jsonb_each(p_payload) as fields(k,v)
     where k=any(header_fields) and v<>'null'::jsonb;
    overrides:=coalesce(nullif(p_payload->'overrides','null'),
                        nullif(p_payload->'capture_overrides','null'),'{}');
    if jsonb_typeof(overrides)<>'object' or exists(select 1 from jsonb_object_keys(overrides) k
        where k<>all(array['gl_account_id','gl_account_code','gl_account_name'])) then
        raise exception 'Unverified capture override' using errcode='22023';
    end if;
    select overrides||coalesce(jsonb_object_agg(k,v),'{}') into overrides
      from jsonb_each(p_payload) as fields(k,v)
     where k=any(array['gl_account_id','gl_account_code','gl_account_name']) and v<>'null'::jsonb;

    if changes->>'vendor_id' is not null then
        perform 1 from public.vendors where id=(changes->>'vendor_id')::uuid
          and org_id=p_org_id for share;
        if not found then raise exception 'Invalid capture reference' using errcode='22023'; end if;
    end if;
    if changes->>'purchase_order_id' is not null then
        perform 1 from public.purchase_orders where id=(changes->>'purchase_order_id')::uuid
          and org_id=p_org_id for share;
        if not found then raise exception 'Invalid capture reference' using errcode='22023'; end if;
    end if;
    if overrides->>'gl_account_id' is not null then
        select * into account from public.chart_of_accounts
         where id=(overrides->>'gl_account_id')::uuid and org_id=p_org_id and is_active for share;
        if not found then raise exception 'Invalid capture reference' using errcode='22023'; end if;
        overrides:=overrides||jsonb_build_object('gl_account_code',account.account_code,'gl_account_name',account.account_name);
    end if;
    if overrides<>'{}'::jsonb then
        changes:=changes||jsonb_build_object('capture_overrides',
            case when jsonb_typeof(previous.capture_overrides)='object' then previous.capture_overrides else '{}' end||overrides);
    end if;
    foreach key in array array['subtotal','tax_rate','tax_amount','discount_amount','total_amount','amount_paid','amount_due'] loop
        if changes->>key is not null then
            value:=(changes->>key)::numeric;
            if value<0 or value::text in ('NaN','Infinity','-Infinity') then
                raise exception 'Invalid capture amount' using errcode='22023';
            end if;
        end if;
    end loop;
    if changes->>'document_type' is not null then
        changes:=changes||jsonb_build_object('classification_confidence',1,
            'classification_reason','Human correction saved during document review.',
            'classified_at',clock_timestamp(),'workflow_route',case changes->>'document_type'
             when 'invoice' then 'accounts_payable' when 'receipt' then 'business_expense'
             when 'purchase_order' then 'procurement' when 'bank_statement' then 'personal_finance'
             when 'quotation' then 'procurement_quote' when 'contract' then 'contract_review'
             when 'credit_note' then 'ap_credit_note' when 'debit_note' then 'ap_debit_note'
             when 'delivery_note' then 'goods_receipt' when 'expense_report' then 'business_expense'
             when 'payslip' then 'personal_income' when 'tax_document' then 'tax_review'
             when 'financial_statement' then 'financial_review' when 'csv_export' then 'data_import'
             when 'spreadsheet' then 'data_import' else 'general_review' end);
    end if;
    if p_payload ? 'lines' and p_payload->'lines'<>'null'::jsonb then
        if jsonb_typeof(p_payload->'lines')<>'array' then
            raise exception 'Invalid capture lines' using errcode='22023';
        end if;
    end if;
    if changes='{}'::jsonb and coalesce(p_payload->'lines','null')='null'::jsonb then
        return to_jsonb(previous);
    end if;

    select coalesce(jsonb_agg(to_jsonb(l) order by l.position,l.id),'[]') into old_lines
      from public.document_line_items l where org_id=p_org_id and document_id=p_document_id;
    exception_active:=coalesce(previous.ap_enabled,false) and previous.ap_status::text in ('match_exception','coding_exception','on_hold');
    changes:=changes||jsonb_build_object('updated_at',clock_timestamp(),'error_message',null);
    if exception_active then
        changes:=changes||jsonb_build_object('processing_step',coalesce(previous.processing_step,'ap_exception_review'),
            'processing_message','Invoice corrections saved. Resolve the AP exception to re-run the affected checks.',
            'processing_progress',coalesce(nullif(previous.processing_progress,0),case when previous.ap_status::text='match_exception' then 55 else 85 end));
    else
        changes:=changes||jsonb_build_object('intelligence_status','not_requested','processing_step','capture_complete',
            'processing_message','Document corrections saved; AI analysis can be run again.',
            'processing_progress',100,'ap_status','received','ap_enabled',false);
    end if;
    select string_agg(format('%I=x.%I',k,k),',') into assignments from jsonb_object_keys(changes) k;
    execute format('update public.documents d set %s from jsonb_populate_record($1,$2) x where d.id=$3 and d.org_id=$4 returning d.*',assignments)
      into saved using previous,changes,p_document_id,p_org_id;

    if p_payload ? 'lines' and p_payload->'lines'<>'null'::jsonb then
        delete from public.document_line_items where org_id=p_org_id and document_id=p_document_id;
        for item in select * from jsonb_array_elements(p_payload->'lines') loop
            if jsonb_typeof(item)<>'object' then raise exception 'Invalid capture line' using errcode='22023'; end if;
            foreach key in array array['quantity','unit_price','amount','tax_rate','tax_amount','discount'] loop
                value:=coalesce(nullif(item->>key,''),'0')::numeric;
                if value<0 or value::text in ('NaN','Infinity','-Infinity') then
                    raise exception 'Invalid capture line amount' using errcode='22023';
                end if;
            end loop;
            metadata:=jsonb_build_object('human_edited',true,'actor_id',p_actor_id,'changed_at',clock_timestamp());
            account_id:=nullif(item->>'gl_account_id','')::uuid;
            if account_id is not null then
                select * into account from public.chart_of_accounts
                 where id=account_id and org_id=p_org_id and is_active for share;
                if not found then raise exception 'Invalid capture reference' using errcode='22023'; end if;
                metadata:=metadata||jsonb_build_object('gl_account_id',account.id,
                    'gl_account_code',account.account_code,'gl_account_name',account.account_name);
            else
                metadata:=metadata||jsonb_strip_nulls(jsonb_build_object('gl_account_code',item->>'gl_account_code',
                    'gl_account_name',item->>'gl_account_name'));
            end if;
            position:=position+1;
            insert into public.document_line_items(org_id,document_id,position,description,quantity,unit_price,
                amount,tax_rate,tax_amount,discount,metadata)
            values(p_org_id,p_document_id,position,coalesce(item->>'description',''),
                coalesce(nullif(item->>'quantity',''),'0')::numeric,coalesce(nullif(item->>'unit_price',''),'0')::numeric,
                coalesce(nullif(item->>'amount',''),'0')::numeric,nullif(item->>'tax_rate','')::numeric,
                nullif(item->>'tax_amount','')::numeric,nullif(item->>'discount','')::numeric,metadata);
        end loop;
    end if;
    select coalesce(jsonb_agg(to_jsonb(l) order by l.position,l.id),'[]') into new_lines
      from public.document_line_items l where org_id=p_org_id and document_id=p_document_id;
    audit_fields:=header_fields||array['capture_overrides','ap_status','ap_enabled','intelligence_status',
        'processing_step','processing_message','processing_progress','updated_at'];
    select jsonb_object_agg(k,v) into old_header from jsonb_each(to_jsonb(previous)) f(k,v) where k=any(audit_fields);
    select jsonb_object_agg(k,v) into new_header from jsonb_each(to_jsonb(saved)) f(k,v) where k=any(audit_fields);
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,'document.capture_edited','document',p_document_id,
        jsonb_build_object('document',old_header,'lines',old_lines),
        jsonb_build_object('document',new_header,'lines',new_lines),false);
    return to_jsonb(saved);
end;
$body$;
revoke all on function public.ticket4_update_document_capture(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_update_document_capture(uuid,uuid,uuid,jsonb) to authenticated;
