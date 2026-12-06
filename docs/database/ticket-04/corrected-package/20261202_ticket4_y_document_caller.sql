-- Caller-safe intake and export writes; never grant direct document UPDATE.
create or replace function public.ticket4_intake_document(p_org_id uuid,p_actor_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $body$
declare data jsonb; saved public.documents%rowtype; columns_sql text; values_sql text; path text;
begin
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'documents:upload',false);
 path:=p_data->>'file_url';
 if path is null or (path not like p_org_id::text||'/'||p_actor_id::text||'/%'
  and path not like 'quarantine/'||p_org_id::text||'/'||p_actor_id::text||'/%')
  or path ~ '(^|/)\.\.?(/|$)' then raise exception 'Invalid document path' using errcode='22023'; end if;
 -- Whitelist intake metadata. Financial/approval/provider fields are never
 -- accepted from an authenticated upload, even if supplied to the RPC directly.
 select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into data from jsonb_each(p_data)
 where key=any(array['id','source','document_type','industry','file_url','file_name','file_type',
 'file_size_bytes','file_hash','currency','validation_warnings','external_source_data']);
 data:=data||jsonb_build_object('org_id',p_org_id,'created_by',p_actor_id,
  'status',case when p_data->>'status'='quarantined' then 'quarantined' else 'pending' end,
  'pipeline_stage',case when p_data->>'status'='quarantined' then 'failed' else 'intake' end,'ap_enabled',false);
 select string_agg(quote_ident(key),',' order by key),string_agg('x.'||quote_ident(key),',' order by key)
 into columns_sql,values_sql from jsonb_object_keys(data) key
 where exists(select 1 from pg_attribute where attrelid='public.documents'::regclass and attname=key and attnum>0 and not attisdropped);
 execute format('insert into public.documents(%s) select %s from jsonb_populate_record(null::public.documents,$1) x returning *',columns_sql,values_sql)
 into saved using data;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'document.uploaded','document',saved.id,'{}',
  jsonb_build_object('status',saved.status,'file_name',saved.file_name),false);
 return to_jsonb(saved);
end;
$body$;
revoke all on function public.ticket4_intake_document(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ticket4_intake_document(uuid,uuid,jsonb) to service_role;

create or replace function public.ticket4_record_document_export(p_document_id uuid,p_actor_id uuid,p_format text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth as $body$
declare previous public.documents%rowtype; saved public.documents%rowtype;
begin
 if auth.role() is distinct from 'service_role' and (auth.role() is distinct from 'authenticated' or auth.uid() is distinct from p_actor_id) then
  raise exception 'Not authorized' using errcode='42501'; end if;
 if p_format not in ('csv','excel','xlsx','google_sheets') then raise exception 'Invalid export format' using errcode='22023'; end if;
 select * into previous from public.documents where id=p_document_id
  and (auth.role()='service_role' or public.ticket4_has_permission(org_id,'documents:view')) for update;
 if not found then return null; end if;
 update public.documents set last_exported_format=p_format,last_exported_by=p_actor_id,last_exported_at=clock_timestamp()
 where id=previous.id returning * into saved;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(saved.org_id,p_actor_id,'document.exported','document',saved.id,
  jsonb_build_object('last_exported_at',previous.last_exported_at,'last_exported_by',previous.last_exported_by,'last_exported_format',previous.last_exported_format),
  jsonb_build_object('last_exported_at',saved.last_exported_at,'last_exported_by',saved.last_exported_by,'last_exported_format',saved.last_exported_format),false);
 return to_jsonb(saved);
end;
$body$;
revoke all on function public.ticket4_record_document_export(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ticket4_record_document_export(uuid,uuid,text) to service_role;
