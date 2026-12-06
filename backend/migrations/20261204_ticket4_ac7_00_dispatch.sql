-- AC7 additive LOCAL migration. Not part of the approved 31-file package.
-- A committed AP request is the dispatch boundary; only the private worker claims it.
-- Processing claims deliberately never expire: elapsed time is not proof a worker died.
alter table public.documents add column if not exists ap_processing_generation bigint not null default 0;
create unique index if not exists ticket4_documents_dispatch_scope on public.documents(id,org_id);
create table public.ap_processing_requests (
 id uuid primary key default gen_random_uuid(),org_id uuid not null references public.organizations(id),
 document_id uuid not null,actor_id uuid not null,kind text not null check(kind in('run','prepare','recheck','coding')),
 payload jsonb not null,idempotency_key text not null check(length(idempotency_key) between 1 and 128),
 generation bigint not null,status text not null default 'queued' check(status in('queued','processing','completed','failed')),
 lease_token uuid,created_at timestamptz not null default clock_timestamp(),started_at timestamptz,finished_at timestamptz,
 foreign key(document_id,org_id) references public.documents(id,org_id),
 unique(org_id,document_id,idempotency_key),
 check((status='queued' and lease_token is null and started_at is null and finished_at is null)
   or (status='processing' and lease_token is not null and started_at is not null and finished_at is null)
   or (status in('completed','failed') and lease_token is null and finished_at is not null))
);
create unique index ticket4_one_active_ap_request on public.ap_processing_requests(org_id,document_id)
 where status in('queued','processing');
create index ticket4_ap_request_queue on public.ap_processing_requests(created_at,id) where status='queued';
alter table public.ap_processing_requests enable row level security;
create policy ticket4_ap_request_read on public.ap_processing_requests for select to authenticated
 using(public.ticket4_has_permission(org_id,'finance:view'));
revoke all on public.ap_processing_requests from public,anon,authenticated,service_role;
grant select(id,org_id,document_id,actor_id,kind,payload,idempotency_key,generation,status,created_at,started_at,finished_at)
 on public.ap_processing_requests to authenticated;
grant select on public.ap_processing_requests to service_role;

-- Capture and manual coding share the document lock with dispatch. A caller
-- cannot change inputs beneath a committed job via another audited RPC.
create function public.ticket4_ap_queued_input_guard()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare scope_doc uuid; scope_org uuid;
begin
 if auth.role() is not distinct from 'authenticated' then
  if tg_table_name='documents' then
   scope_doc:=old.id; scope_org:=old.org_id;
  elsif tg_op='INSERT' then
   scope_doc:=new.document_id; scope_org:=new.org_id;
  else
   scope_doc:=old.document_id; scope_org:=old.org_id;
  end if;
  perform 1 from public.documents where id=scope_doc and org_id=scope_org for update;
  if exists(select 1 from public.ap_processing_requests where document_id=scope_doc and org_id=scope_org
     and status in('queued','processing')) then
   raise exception 'AP inputs cannot change while processing is active' using errcode='55000'; end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function public.ticket4_ap_queued_input_guard() from public,anon,authenticated,service_role;
create trigger ticket4_ap_queued_document_guard before update or delete on public.documents
 for each row execute function public.ticket4_ap_queued_input_guard();
create trigger ticket4_ap_queued_line_guard before insert or update or delete on public.document_line_items
 for each row execute function public.ticket4_ap_queued_input_guard();
create trigger ticket4_ap_queued_coding_guard before insert or update or delete on public.invoice_codings
 for each row execute function public.ticket4_ap_queued_input_guard();

create function public.ticket4_ap_dispatch_audit(p_org uuid,p_doc uuid,p_actor uuid,p_action text,p_old jsonb,p_new jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare affected integer;
begin
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org,p_actor,p_action,'document',p_doc,p_old,p_new,false);
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'Required AP audit unavailable' using errcode='55000'; end if;
end $$;
revoke all on function public.ticket4_ap_dispatch_audit(uuid,uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.ticket4_enqueue_ap_request(
 p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_request jsonb,p_kind text default 'run',p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 doc public.documents%rowtype; previous public.ap_processing_requests%rowtype; saved public.ap_processing_requests%rowtype;
 po public.purchase_orders%rowtype; receipt public.goods_receipts%rowtype;
 mode text; po_id uuid; receipt_id uuid; payload jsonb; key text; preparing boolean; changed boolean;
 old_values jsonb; previous_status public.invoice_status_log.from_status%type;
 target public.documents.ap_status%type; next_status public.invoice_status_log.to_status%type;
 match_mode_value public.documents.ap_match_mode%type;
 pending_match public.documents.match_status%type := 'pending';
 pending_coding public.documents.gl_coding_status%type := 'pending'; affected integer;
begin
 if p_actor_id is null or p_kind is null or p_kind not in('run','recheck','coding') or jsonb_typeof(p_request) is distinct from 'object' then
  raise exception 'Invalid AP request' using errcode='22023'; end if;
 select * into doc from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then raise exception 'AP record not found' using errcode='P0002'; end if;
 if doc.document_type::text not in('invoice','unknown') and doc.document_type is not null
    or coalesce(doc.is_archived,false) or doc.human_review_status::text='declined'
    or doc.status::text in('approved','rejected','synced','archived','deleted','quarantined','voided','processing','ocr_running')
    or nullif(doc.erp_bill_id,'') is not null
    or coalesce(doc.ap_status::text,'received') not in('received','validating','matching','coding','match_exception','coding_exception')
    or exists(select 1 from public.approval_workflows where org_id=p_org_id and document_id=p_document_id
       and status::text in('pending','in_review','approved','escalated')) then
  raise exception 'AP processing cannot change in its current state' using errcode='55000'; end if;
 mode:=coalesce(p_request->>'match_mode',doc.ap_match_mode::text,'auto');
 po_id:=case when p_request ? 'purchase_order_id' then nullif(p_request->>'purchase_order_id','')::uuid else doc.purchase_order_id end;
 receipt_id:=case when p_request ? 'goods_receipt_id' then nullif(p_request->>'goods_receipt_id','')::uuid else doc.goods_receipt_id end;
 if mode not in('auto','non_po','two_way','three_way') or (mode='non_po' and (po_id is not null or receipt_id is not null))
    or (mode in('two_way','three_way') and po_id is null) or (mode='three_way' and receipt_id is null)
    or (mode='two_way' and receipt_id is not null) or (receipt_id is not null and po_id is null) then
  raise exception 'Invalid AP matching context' using errcode='22023'; end if;
 if po_id is not null then
  select * into po from public.purchase_orders where id=po_id and org_id=p_org_id for share;
  if not found or not coalesce(po.is_open,false)
     or (doc.vendor_id is not null and po.vendor_id is distinct from doc.vendor_id)
     or (doc.currency is not null and po.currency is distinct from doc.currency) then
   raise exception 'Invalid AP matching context' using errcode='22023'; end if;
 end if;
 if receipt_id is not null then
  select * into receipt from public.goods_receipts where id=receipt_id and org_id=p_org_id for share;
  if not found or receipt.purchase_order_id is distinct from po_id or receipt.status::text not in('confirmed','complete') then
   raise exception 'Invalid AP matching context' using errcode='22023'; end if;
 end if;
 payload:=jsonb_build_object('match_mode',mode,'purchase_order_id',po_id,'goods_receipt_id',receipt_id,'operation',p_kind);
 key:=coalesce(nullif(btrim(p_idempotency_key),''),gen_random_uuid()::text);
 if length(key)>128 then raise exception 'Invalid idempotency key' using errcode='22023'; end if;
 select * into previous from public.ap_processing_requests
 where org_id=p_org_id and document_id=p_document_id and idempotency_key=key for update;
 if found then
  if previous.payload is distinct from payload then raise exception 'Idempotency key conflicts' using errcode='55000'; end if;
  return jsonb_build_object('queued',previous.status='queued','in_progress',previous.status='processing','duplicate',true,
   'request_id',previous.id,'request_status',previous.status,'document_id',doc.id,'org_id',doc.org_id,
   'ap_enabled',doc.ap_enabled,'ap_status',doc.ap_status,'match_mode',mode,'generation',previous.generation);
 end if;
 select * into previous from public.ap_processing_requests where org_id=p_org_id and document_id=p_document_id
 and status in('queued','processing') for update;
 if found then
  if previous.payload is distinct from payload or p_idempotency_key is not null then
   raise exception 'AP processing already pending' using errcode='55000'; end if;
  return jsonb_build_object('queued',previous.status='queued','in_progress',previous.status='processing','duplicate',true,
   'request_id',previous.id,'request_status',previous.status,'document_id',doc.id,'org_id',doc.org_id,
   'ap_enabled',doc.ap_enabled,'ap_status',doc.ap_status,'match_mode',mode,'generation',previous.generation);
 end if;
 changed:=doc.ap_match_mode::text is distinct from mode or doc.purchase_order_id is distinct from po_id
   or doc.goods_receipt_id is distinct from receipt_id;
 if p_kind='run' and not changed and doc.ap_enabled and exists(select 1 from public.invoice_exceptions
      where org_id=p_org_id and document_id=p_document_id and status::text in('open','in_review','escalated')) then
  raise exception 'AP exceptions require human resolution' using errcode='55000'; end if;
 if p_kind='run' and not changed and doc.ap_enabled and doc.ap_status::text='coding'
    and doc.gl_coding_status::text in('auto_coded','needs_review','approved') then
  return jsonb_build_object('queued',false,'requires_review',true,'document_id',doc.id,'org_id',doc.org_id,
    'ap_enabled',true,'ap_status',doc.ap_status,'match_mode',mode);
 end if;
 -- A pre-existing untracked worker is not made safe merely because its timestamp aged.
 if p_kind='run' and doc.ap_enabled and doc.ap_status::text in('validating','matching','coding')
    and not exists(select 1 from public.ap_processing_requests where org_id=p_org_id and document_id=p_document_id) then
  raise exception 'Untracked AP processing must finish before reset' using errcode='55000'; end if;
 preparing:=doc.document_type::text is distinct from 'invoice' or nullif(btrim(doc.document_number),'') is null
  or doc.total_amount is null or nullif(btrim(doc.currency),'') is null
  or not exists(select 1 from public.document_line_items where org_id=p_org_id and document_id=p_document_id);
 if p_kind='coding' then target:='coding'; else target:='validating'; end if;
 previous_status:=doc.ap_status::text;
 next_status:=target::text;
 match_mode_value:=mode;
 old_values:=jsonb_build_object('ap_status',doc.ap_status,'match_status',doc.match_status,
  'gl_coding_status',doc.gl_coding_status,'match_mode',doc.ap_match_mode,
  'purchase_order_id',doc.purchase_order_id,'goods_receipt_id',doc.goods_receipt_id,'generation',doc.ap_processing_generation);
 update public.documents set ap_enabled=true,ap_status=target,
  ap_processing_generation=ap_processing_generation+case when p_kind='run' then 1 else 0 end,
  ap_match_mode=match_mode_value,purchase_order_id=po_id,goods_receipt_id=receipt_id,
  match_status=case when p_kind='coding' then match_status else pending_match end,
  two_way_match_passed=case when p_kind='coding' then two_way_match_passed else null end,
  three_way_match_passed=case when p_kind='coding' then three_way_match_passed else null end,
  match_exception_count=case when p_kind='coding' then match_exception_count else 0 end,
  gl_coding_status=case when p_kind='coding' or changed or not coalesce(doc.ap_enabled,false) then pending_coding else gl_coding_status end,
  processing_step=case when preparing and p_kind<>'coding' then 'ap_preparing' when p_kind='coding' then 'ap_coding' else 'ap_validating' end,
  processing_message='Accounts Payable processing queued',processing_progress=case when p_kind='coding' then 70 else 10 end,
  error_message=null,updated_at=clock_timestamp()
 where org_id=p_org_id and id=p_document_id returning * into doc;
 if not found then raise exception 'AP reset unavailable' using errcode='55000'; end if;
 insert into public.ap_processing_requests(org_id,document_id,actor_id,kind,payload,idempotency_key,generation)
 values(p_org_id,p_document_id,p_actor_id,case when preparing and p_kind<>'coding' then 'prepare' else p_kind end,payload,key,doc.ap_processing_generation)
 returning * into saved;
 if not found then raise exception 'AP dispatch unavailable' using errcode='55000'; end if;
 insert into public.invoice_status_log(document_id,org_id,from_status,to_status,actor_id,triggered_by,reason)
 values(p_document_id,p_org_id,previous_status,next_status,p_actor_id,'user','AP processing requested');
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'AP status history unavailable' using errcode='55000'; end if;
 perform public.ticket4_ap_dispatch_audit(p_org_id,p_document_id,p_actor_id,'ap.processing_requested',old_values,
  jsonb_build_object('request_id',saved.id,'kind',saved.kind,'generation',saved.generation,'ap_status',doc.ap_status,'context',payload));
 return jsonb_build_object('queued',true,'request_id',saved.id,'request_status','queued','document_id',doc.id,'org_id',doc.org_id,
  'ap_enabled',true,'ap_status',doc.ap_status,'match_mode',mode,'purchase_order_id',po_id,'goods_receipt_id',receipt_id,
  'preparing',saved.kind='prepare','generation',saved.generation);
end $$;
revoke all on function public.ticket4_enqueue_ap_request(uuid,uuid,uuid,jsonb,text,text) from public,anon,authenticated,service_role;

create function public.ticket4_request_ap_run(p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_request jsonb,p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare member public.org_members%rowtype;
begin
 if auth.role() is distinct from 'authenticated' then raise exception 'Not authorized' using errcode='42501'; end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage',false);
 select * into member from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=member.access_role_id for share;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage',false);
 return public.ticket4_enqueue_ap_request(p_org_id,p_document_id,p_actor_id,p_request,'run',p_idempotency_key);
end $$;
revoke all on function public.ticket4_request_ap_run(uuid,uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_request_ap_run(uuid,uuid,uuid,jsonb,text) to authenticated;

create function public.ticket4_claim_ap_processing_request()
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare doc public.documents%rowtype; job public.ap_processing_requests%rowtype;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Not authorized' using errcode='42501'; end if;
 -- All AP mutations lock document before request, including claims and completions.
 select d.* into doc from public.documents d where exists(select 1 from public.ap_processing_requests q
  where q.document_id=d.id and q.org_id=d.org_id and q.status='queued') order by d.id
  for update of d skip locked limit 1;
 if not found then return null; end if;
 select * into job from public.ap_processing_requests where org_id=doc.org_id and document_id=doc.id and status='queued' for update;
 if not found then return null; end if;
 if not doc.ap_enabled or doc.ap_processing_generation<>job.generation or doc.ap_status::text not in('validating','coding')
    or coalesce(doc.is_archived,false) or nullif(doc.erp_bill_id,'') is not null then
  raise exception 'Queued AP request no longer matches document' using errcode='55000'; end if;
 update public.ap_processing_requests set status='processing',started_at=clock_timestamp(),lease_token=gen_random_uuid()
 where id=job.id and status='queued' returning * into job;
 if not found then raise exception 'AP claim unavailable' using errcode='55000'; end if;
 perform public.ticket4_ap_dispatch_audit(doc.org_id,doc.id,job.actor_id,'ap.processing_started','{}',
  jsonb_build_object('request_id',job.id,'generation',job.generation));
 return to_jsonb(job);
end $$;
revoke all on function public.ticket4_claim_ap_processing_request() from public,anon,authenticated,service_role;
grant execute on function public.ticket4_claim_ap_processing_request() to service_role;

create function public.ticket4_finish_ap_processing_request(p_request_id uuid,p_lease_token uuid,p_succeeded boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare doc public.documents%rowtype; job public.ap_processing_requests%rowtype;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Not authorized' using errcode='42501'; end if;
 select d.* into doc from public.documents d join public.ap_processing_requests q on q.document_id=d.id and q.org_id=d.org_id
 where q.id=p_request_id for update of d;
 if not found then raise exception 'AP request unavailable' using errcode='P0002'; end if;
 select * into job from public.ap_processing_requests where id=p_request_id for update;
 if job.status<>'processing' or job.lease_token is distinct from p_lease_token or p_lease_token is null
    or doc.ap_processing_generation<>job.generation or p_succeeded is null then
  raise exception 'Invalid AP processing claim' using errcode='55000'; end if;
 if not p_succeeded then
  if doc.ap_status::text='coding' then
   update public.documents set ap_status='coding_exception',processing_step='ap_coding_error',
    processing_message='AP processing failed. Review the invoice before retrying.',error_message='AP processing failed',
    status='needs_review',updated_at=clock_timestamp() where id=doc.id and org_id=doc.org_id;
  elsif doc.ap_status::text in('validating','matching') then
   update public.documents set ap_status='match_exception',processing_step='ap_recovery_failed',
    processing_message='AP processing failed. Review the invoice before retrying.',error_message='AP processing failed',
    status='needs_review',updated_at=clock_timestamp() where id=doc.id and org_id=doc.org_id;
  end if;
 end if;
 update public.ap_processing_requests set status=case when p_succeeded then 'completed' else 'failed' end,
  lease_token=null,finished_at=clock_timestamp() where id=job.id returning * into job;
 if not found then raise exception 'AP completion unavailable' using errcode='55000'; end if;
 perform public.ticket4_ap_dispatch_audit(doc.org_id,doc.id,job.actor_id,
  case when p_succeeded then 'ap.processing_completed' else 'ap.processing_failed' end,'{}',
  jsonb_build_object('request_id',job.id,'generation',job.generation,'status',job.status));
 return jsonb_build_object('request_id',job.id,'status',job.status,'document_id',doc.id,'org_id',doc.org_id);
end $$;
revoke all on function public.ticket4_finish_ap_processing_request(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ticket4_finish_ap_processing_request(uuid,uuid,boolean) to service_role;
comment on table public.ap_processing_requests is
 'AC7 transactional AP dispatch outbox. Worker-only non-expiring claims prevent duplicate execution; crashed active claims require operator investigation, never timestamp-based replay.';
