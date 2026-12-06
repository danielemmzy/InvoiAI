-- INV-F44-d/e: document insertion and allowance accounting share one row lock.
-- Additive successor to 20261212; legacy rows without an identity are unchanged.
alter table public.documents add column if not exists ingestion_attempt_id uuid;

create or replace function public.ticket12_guard_document_ingestion()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.document_allowance_reservations%rowtype;
begin
  if TG_WHEN='AFTER' then
    if NEW.ingestion_identity is not null then
      update public.document_allowance_reservations set status='consumed',document_id=NEW.id,
        updated_at=clock_timestamp()
        where org_id=NEW.org_id and identity=NEW.ingestion_identity and status='reserved';
      if not found then raise exception 'Ingestion reservation commit failed' using errcode='55000'; end if;
    end if;
    return NEW;
  end if;
  if TG_OP='UPDATE' then
    if (OLD.ingestion_identity is not null or NEW.ingestion_identity is not null) and
       (NEW.id is distinct from OLD.id or NEW.org_id is distinct from OLD.org_id
        or NEW.ingestion_identity is distinct from OLD.ingestion_identity) then
      raise exception 'Ingestion identity is immutable' using errcode='55000';
    end if;
    if NEW.ingestion_attempt_id is not null then
      raise exception 'Ingestion attempt is insert-only' using errcode='55000';
    end if;
    return NEW;
  end if;
  if NEW.ingestion_identity is null then
    if NEW.ingestion_attempt_id is not null then
      raise exception 'Ingestion identity is required for an attempt' using errcode='22023';
    end if;
    return NEW;
  end if;
  select * into r from public.document_allowance_reservations
    where org_id=NEW.org_id and identity=NEW.ingestion_identity for update;
  if not found then
    raise exception 'Ingestion reservation is required' using errcode='55000';
  end if;
  if r.status='consumed' then
    raise exception 'duplicate key violates unique constraint "uq_documents_org_ingestion_identity"'
      using errcode='23505',constraint='uq_documents_org_ingestion_identity';
  end if;
  if r.status<>'reserved' or NEW.ingestion_attempt_id is null
     or NEW.ingestion_attempt_id is distinct from r.attempt_id
     or r.lease_expires_at<=clock_timestamp() then
    raise exception 'Ingestion reservation attempt or lease is no longer valid' using errcode='55000';
  end if;
  if r.user_id is not null and
     r.user_id is distinct from (to_jsonb(NEW)->>'created_by')::uuid then
    raise exception 'Ingestion reservation owner mismatch' using errcode='42501';
  end if;
  -- AFTER INSERT consumes the locked row only when an actual insert occurred.
  -- A waiting refund must recheck that changed row, not an older EXISTS snapshot.
  NEW.ingestion_attempt_id:=null; -- transport-only ownership proof; never expose it.
  return NEW;
end $$;
revoke all on function public.ticket12_guard_document_ingestion() from public,anon,authenticated,service_role;
drop trigger if exists ticket12_guard_document_ingestion on public.documents;
create trigger ticket12_guard_document_ingestion before insert or update on public.documents
for each row execute function public.ticket12_guard_document_ingestion();
drop trigger if exists ticket12_commit_document_ingestion on public.documents;
create trigger ticket12_commit_document_ingestion after insert on public.documents
for each row execute function public.ticket12_guard_document_ingestion();

create or replace function public.ticket12_settle_document_allowance(
 p_org_id uuid,p_identity text,p_document_id uuid,p_attempt_id uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.document_allowance_reservations%rowtype;
begin
 if p_org_id is null or nullif(btrim(coalesce(p_identity,'')),'') is null or p_attempt_id is null then
   raise exception 'Document allowance identity and attempt are required' using errcode='22023';
 end if;
 select * into r from public.document_allowance_reservations
   where org_id=p_org_id and identity=p_identity for update;
 if not found then return jsonb_build_object('settled',false,'reason','unknown'); end if;
 if r.attempt_id is distinct from p_attempt_id then
   return jsonb_build_object('settled',false,'reason','stale_attempt');
 end if;
 if r.status not in ('reserved','consumed') then
   return jsonb_build_object('settled',false,'reason',r.status);
 end if;
 if r.status='consumed' and r.document_id is distinct from p_document_id then
   return jsonb_build_object('settled',false,'reason','document_mismatch');
 end if;
 perform 1 from public.documents where id=p_document_id and org_id=p_org_id
   and ingestion_identity=p_identity for share;
 if not found then return jsonb_build_object('settled',false,'reason','invalid_document'); end if;
 update public.document_allowance_reservations set status='consumed',document_id=p_document_id,
   updated_at=clock_timestamp() where id=r.id;
 return jsonb_build_object('settled',true,'replayed',r.status='consumed','document_id',p_document_id);
end $$;
revoke all on function public.ticket12_settle_document_allowance(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.ticket12_settle_document_allowance(uuid,text,uuid,uuid) to service_role;

create or replace function public.ticket12_release_document_allowance(
 p_org_id uuid,p_identity text,p_attempt_id uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.document_allowance_reservations%rowtype;
begin
 if p_org_id is null or nullif(btrim(coalesce(p_identity,'')),'') is null or p_attempt_id is null then
   raise exception 'Document allowance identity and attempt are required' using errcode='22023';
 end if;
 select * into r from public.document_allowance_reservations
   where org_id=p_org_id and identity=p_identity for update;
 if not found then return jsonb_build_object('released',false,'reason','unknown'); end if;
 if r.attempt_id is distinct from p_attempt_id then
   return jsonb_build_object('released',false,'reason','stale_attempt');
 end if;
 -- Preserve the AP-reference quarantine refund policy, but never refund a
 -- usable document merely because its uploader failed after committing it.
 if r.status='consumed' then
   perform 1 from public.documents d where d.id=r.document_id and d.org_id=p_org_id
     and d.ingestion_identity=p_identity and to_jsonb(d)->>'status'='quarantined' for share;
   if not found then return jsonb_build_object('released',false,'reason','consumed'); end if;
 elsif r.status<>'reserved' then
   return jsonb_build_object('released',false,'reason',r.status);
 end if;
 update public.document_allowance_reservations set status='released',updated_at=clock_timestamp() where id=r.id;
 perform public.usage_release_document_allowance(p_org_id,r.month,r.storage_bytes);
 return jsonb_build_object('released',true);
end $$;
revoke all on function public.ticket12_release_document_allowance(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.ticket12_release_document_allowance(uuid,text,uuid) to service_role;

-- Caller-safe intake cannot bypass billing by omitting the operation identity.
create or replace function public.ticket4_intake_document(p_org_id uuid,p_actor_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $body$
declare data jsonb; saved public.documents%rowtype; columns_sql text; values_sql text; path text;
begin
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:upload',false);
 path:=p_data->>'file_url';
 if path is null or (path not like p_org_id::text||'/'||p_actor_id::text||'/%'
  and path not like 'quarantine/'||p_org_id::text||'/'||p_actor_id::text||'/%')
  or path ~ '(^|/)\.\.?(/|$)' then raise exception 'Invalid document path' using errcode='22023'; end if;
 if jsonb_typeof(p_data->'ingestion_identity') is distinct from 'string'
   or length(p_data->>'ingestion_identity') not between 1 and 200
   or nullif(p_data->>'ingestion_attempt_id','') is null then
   raise exception 'Ingestion reservation identity and attempt are required' using errcode='22023';
 end if;
 select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into data from jsonb_each(p_data)
 where key=any(array['id','source','document_type','industry','file_url','file_name','file_type',
 'file_size_bytes','file_hash','currency','validation_warnings','external_source_data',
 'ingestion_identity','ingestion_attempt_id']);
 data:=data||jsonb_build_object('org_id',p_org_id,'created_by',p_actor_id,
  'status',case when p_data->>'status'='quarantined' then 'quarantined' else 'pending' end,
  'pipeline_stage',case when p_data->>'status'='quarantined' then 'failed' else 'intake' end,'ap_enabled',false);
 select string_agg(quote_ident(key),',' order by key),string_agg('x.'||quote_ident(key),',' order by key)
 into columns_sql,values_sql from jsonb_object_keys(data) key
 where exists(select 1 from pg_attribute where attrelid='public.documents'::regclass and attname=key and attnum>0 and not attisdropped);
 execute format('insert into public.documents(%s) select %s from jsonb_populate_record(null::public.documents,$1) x returning *',columns_sql,values_sql)
 into saved using data;
 if saved.id is null then raise exception 'Document insert suppressed' using errcode='55000'; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'document.uploaded','document',saved.id,'{}',
  jsonb_build_object('status',saved.status,'file_name',saved.file_name),false);
 if not found then raise exception 'Document audit suppressed' using errcode='55000'; end if;
 return to_jsonb(saved);
end $body$;
revoke all on function public.ticket4_intake_document(uuid,uuid,jsonb) from public,anon;
grant execute on function public.ticket4_intake_document(uuid,uuid,jsonb) to authenticated,service_role;
