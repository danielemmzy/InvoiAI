-- Caller-bound, audited management around the existing serialized address helper.
-- Address values are capability secrets: exclude them from durable snapshots.
create or replace function public.ticket4_manage_ap_email_address(
 p_org_id uuid,p_created_by uuid,p_email_address text,p_rotate boolean default false
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
declare actor public.org_members%rowtype; previous public.ap_email_intake_addresses%rowtype;
 saved public.ap_email_intake_addresses%rowtype; before_rows jsonb; after_rows jsonb;
begin
 if auth.role() is distinct from 'authenticated' then raise exception 'Not authorized' using errcode='42501'; end if;
 perform public.ticket4_assert_caller(p_created_by,p_org_id,'finance:manage');
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_created_by and is_active for share;
 if not found or actor.role::text not in ('owner','admin') then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=actor.access_role_id for share;
 -- Share the original helper's transaction lock; legacy retries cannot race.
 perform pg_advisory_xact_lock(hashtextextended('ap_email_intake_addresses:'||p_org_id::text,0));
 select * into previous from public.ap_email_intake_addresses where org_id=p_org_id and is_active for update;
 perform public.ticket4_assert_caller(p_created_by,p_org_id,'finance:manage');
 if not coalesce(p_rotate,false) and previous.id is not null then return to_jsonb(previous); end if;
 select coalesce(jsonb_agg(to_jsonb(a)-'email_address' order by id),'[]') into before_rows
  from public.ap_email_intake_addresses a where org_id=p_org_id;
 select * into saved from public.manage_ap_email_intake_address(p_org_id,p_created_by,p_email_address,p_rotate);
 if not found or saved.id is null or saved.org_id is distinct from p_org_id or saved.is_active is not true
  or saved.created_by is distinct from p_created_by then raise exception 'Forwarding address persistence unavailable'; end if;
 perform public.ticket4_assert_caller(p_created_by,p_org_id,'finance:manage');
 select coalesce(jsonb_agg(to_jsonb(a)-'email_address' order by id),'[]') into after_rows
  from public.ap_email_intake_addresses a where org_id=p_org_id;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered,metadata)
 values(p_org_id,p_created_by,case when coalesce(p_rotate,false) then 'ap.email_address_rotated' else 'ap.email_address_created' end,
  'ap_email_intake_address',saved.id,jsonb_build_object('addresses',before_rows),jsonb_build_object('addresses',after_rows),false,
  jsonb_build_object('redacted_fields',jsonb_build_array('email_address')));
 if not found then raise exception 'Required forwarding address audit unavailable'; end if;
 return to_jsonb(saved);
end;
$body$;
-- The original function is now an owner-only persistence helper. No routed/job
-- call site retains a publicly executable unaudited management alternative.
revoke all on function public.manage_ap_email_intake_address(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
revoke all on function public.ticket4_manage_ap_email_address(uuid,uuid,text,boolean) from public,anon,service_role;
grant execute on function public.ticket4_manage_ap_email_address(uuid,uuid,text,boolean) to authenticated;
