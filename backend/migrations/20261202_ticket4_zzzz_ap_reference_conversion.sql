-- Legacy AP conversion: derive source values in the database, never accept a
-- caller-supplied target payload. Nested audited PO/receipt RPCs and the source
-- conversion event share this transaction. No service-role execution grant.
create or replace function public.ticket4_convert_ap_reference(
 p_org_id uuid,p_actor_id uuid,p_source_document_id uuid,p_purchase_order_id uuid default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
declare
 member public.org_members%rowtype;
 source public.documents%rowtype;
 po public.purchase_orders%rowtype;
 receipt public.goods_receipts%rowtype;
 kind text; number text; currency text; total numeric;
 lines jsonb; receipt_lines jsonb; saved jsonb; result jsonb; previous jsonb;
 fingerprint text; created boolean:=false;
begin
 -- The shared guard deliberately permits trusted workers; this API-only RPC
 -- does not. Enforce caller role independently and then lock current authority.
 if auth.role() is distinct from 'authenticated' then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 select * into member from public.org_members
 where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles
 where org_id=p_org_id and id=member.access_role_id for share;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 select * into source from public.documents
 where id=p_source_document_id and org_id=p_org_id for update;
 if not found then return null; end if;
 if source.is_archived or source.status::text in ('quarantined','archived','deleted','voided') then
  raise exception 'Reference is not convertible' using errcode='55000';
 end if;
 if source.processing_step in ('ocr','extraction','reading','classification')
 or source.status::text in ('pending','ocr_running','processing') then
  return jsonb_build_object('ready',false,'status','processing','source_document_id',source.id);
 end if;
 kind:=case source.document_type::text when 'purchase_order' then 'purchase_order'
 when 'delivery_note' then 'goods_receipt' else null end;
 if kind is null or (source.external_source_data->>'ap_reference_type' is not null
 and source.external_source_data->>'ap_reference_type' is distinct from kind) then
  raise exception 'Invalid reference type' using errcode='22023';
 end if;
 if kind='purchase_order' then
  perform public.ticket4_assert_caller(p_actor_id,p_org_id,'vendors:manage');
 end if;
 if source.vendor_id is not null then
  perform 1 from public.vendors where id=source.vendor_id and org_id=p_org_id for share;
  if not found then raise exception 'Invalid reference vendor' using errcode='22023'; end if;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('description',l.description,'quantity',l.quantity,
 'unit_price',l.unit_price,'amount',l.amount,'sku',l.sku,'product_code',l.product_code,
 'position',l.position) order by l.position,l.id),'[]') into lines
 from public.document_line_items l where l.org_id=p_org_id and l.document_id=source.id;
 total:=coalesce(nullif(source.total_amount,0),source.subtotal,0);
 if total<0 or total::text in ('NaN','Infinity','-Infinity') then
  raise exception 'Invalid reference amount' using errcode='22023';
 end if;
 currency:=upper(coalesce(nullif(btrim(source.currency),''),'USD'));
 number:=coalesce(nullif(btrim(source.document_number),''),nullif(btrim(source.file_name),''),'REF-'||left(source.id::text,8));
 fingerprint:=md5(jsonb_build_object('kind',kind,'vendor_id',source.vendor_id,'total',total,
 'currency',currency,'number',number,'date',source.document_date,'due_date',source.due_date,'lines',lines)::text);
 -- The audit trail, unlike arbitrary external_source_data JSON, is a trusted
 -- conversion receipt. Locking the source serializes retries and racing calls.
 select new_values into previous from public.audit_logs
 where org_id=p_org_id and resource_id=source.id and action='ap.reference_converted'
 order by created_at desc,id desc limit 1;
 if previous is not null then
  if previous->>'fingerprint' is distinct from fingerprint then
   raise exception 'Converted reference changed; review required' using errcode='55000';
  end if;
  result:=previous->'result';
  if kind='purchase_order' then
   perform 1 from public.purchase_orders where org_id=p_org_id and id=(result->>'purchase_order_id')::uuid for share;
  else
   if p_purchase_order_id is distinct from (previous->>'purchase_order_id')::uuid then
    raise exception 'Reference already converted to another purchase order' using errcode='55000';
   end if;
   perform 1 from public.goods_receipts where org_id=p_org_id and id=(result->>'goods_receipt_id')::uuid
   and purchase_order_id=p_purchase_order_id and status not in ('void','voided','cancelled') for share;
  end if;
  if not found then raise exception 'Converted target unavailable' using errcode='55000'; end if;
  perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
  return result;
 end if;
 if kind='purchase_order' then
  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text||':ap-reference:'||number,0));
  select * into po from public.purchase_orders where org_id=p_org_id and po_number=number for update;
  if found then
   if po.vendor_id is distinct from source.vendor_id or po.amount is distinct from total
    or upper(coalesce(po.currency,'USD')) is distinct from currency or not coalesce(po.is_open,true) then
    raise exception 'Existing purchase order requires review' using errcode='55000';
   end if;
  else
   saved:=public.create_purchase_order_with_audit(p_org_id,p_actor_id,jsonb_build_object(
    'vendor_id',source.vendor_id,'po_number',number,'amount',total,'currency',currency,
    'description',source.notes,'issued_date',source.document_date,'expiry_date',source.due_date,
    'is_open',true,'metadata',jsonb_build_object('source_document_id',source.id,
    'source_file_name',source.file_name,'line_items',lines)));
   po.id:=(saved->>'id')::uuid; created:=true;
  end if;
  result:=jsonb_build_object('ready',true,'reference_type',kind,'source_document_id',source.id,'purchase_order_id',po.id);
 else
  if p_purchase_order_id is null then raise exception 'Purchase order required' using errcode='22023'; end if;
  select * into po from public.purchase_orders where org_id=p_org_id and id=p_purchase_order_id for update;
  if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
  if source.vendor_id is not null and po.vendor_id is distinct from source.vendor_id then
   raise exception 'Reference vendor mismatch' using errcode='22023';
  end if;
  select * into receipt from public.goods_receipts where org_id=p_org_id and external_id=source.id::text for update;
  if found then
   if receipt.purchase_order_id is distinct from po.id or receipt.status in ('void','voided','cancelled') then
    raise exception 'Existing receipt requires review' using errcode='55000';
   end if;
  else
   select coalesce(jsonb_agg(jsonb_build_object('description',l->>'description',
    'sku',coalesce(l->>'sku',l->>'product_code'),'quantity_ordered',l->'quantity',
    'quantity_received',l->'quantity','quantity_accepted',l->'quantity','unit_price',l->'unit_price',
    'notes','Source document '||source.id::text)),'[]') into receipt_lines from jsonb_array_elements(lines) l;
   if exists(select 1 from jsonb_array_elements(lines) l where
    (l->>'quantity')::numeric::text in ('NaN','Infinity','-Infinity') or
    (l->>'unit_price')::numeric::text in ('NaN','Infinity','-Infinity')) then
    raise exception 'Invalid receipt values' using errcode='22023';
   end if;
   saved:=public.record_goods_receipt_with_audit(p_org_id,po.id,p_actor_id,
    jsonb_build_object('vendor_id',po.vendor_id,'receipt_number',number,'received_at',source.document_date,
    'received_by',p_actor_id,'status','confirmed','source','uploaded_document','external_id',source.id,'notes',source.file_name),receipt_lines);
   receipt.id:=(saved->>'id')::uuid; created:=true;
  end if;
  result:=jsonb_build_object('ready',true,'reference_type',kind,'source_document_id',source.id,'goods_receipt_id',receipt.id);
 end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'ap.reference_converted','document',source.id,'{}',
 jsonb_build_object('result',result,'fingerprint',fingerprint,'purchase_order_id',p_purchase_order_id,
 'created',created,'source',jsonb_build_object('vendor_id',source.vendor_id,'number',number,'total',total,'currency',currency,'lines',lines)),false);
 return result;
end;
$body$;
revoke all on function public.ticket4_convert_ap_reference(uuid,uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.ticket4_convert_ap_reference(uuid,uuid,uuid,uuid) to authenticated;
