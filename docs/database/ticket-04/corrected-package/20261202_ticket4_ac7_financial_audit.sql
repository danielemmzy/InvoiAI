-- AC7: payment overrides and tax posting policy changes cannot outlive audit failure.
create or replace function public.override_payment_authorization_with_audit(
 p_org_id uuid,p_document_id uuid,p_actor_id uuid,p_reason text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare previous public.payment_authorizations%rowtype; saved public.payment_authorizations%rowtype;
 actor public.org_members%rowtype; permissions jsonb;
begin
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 select r.permissions into permissions from public.organization_roles r where r.org_id=p_org_id and r.id=actor.access_role_id and r.is_active for share;
 if actor.role::text not in('owner','admin') and not coalesce(permissions ?| array['payments:override','*'],false) then
 raise exception 'Not authorized' using errcode='42501'; end if;
 if nullif(btrim(p_reason),'') is null then raise exception 'An override reason is required' using errcode='22023'; end if;
 perform 1 from public.documents where org_id=p_org_id and id=p_document_id for update;
 if not found then return null; end if;
 select * into previous from public.payment_authorizations where org_id=p_org_id and document_id=p_document_id for update;
 if not found then raise exception 'Payment authorization must be evaluated first' using errcode='22023'; end if;
 if previous.status::text='authorized' then
   if previous.override_by=p_actor_id and previous.override_reason=btrim(p_reason) then return to_jsonb(previous); end if;
   raise exception 'This payment is already authorized' using errcode='22023';
 end if;
 update public.payment_authorizations set status='authorized', override_by=p_actor_id,override_at=clock_timestamp(),
 override_reason=btrim(p_reason),authorized_by=p_actor_id,authorized_at=clock_timestamp(),updated_at=clock_timestamp()
 where id=previous.id and org_id=p_org_id returning * into saved;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'payment.authorization_overridden','payment_authorization',saved.id,to_jsonb(previous),to_jsonb(saved),false);
 return to_jsonb(saved);
end $$;
revoke all on function public.override_payment_authorization_with_audit(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.override_payment_authorization_with_audit(uuid,uuid,uuid,text) to service_role;

create or replace function public.mutate_accounting_tax_mapping_with_audit(
 p_org_id uuid,p_actor_id uuid,p_action text,p_mapping_id uuid,p_data jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare previous public.accounting_tax_code_mappings%rowtype; saved public.accounting_tax_code_mappings%rowtype;
 actor public.org_members%rowtype; permissions jsonb; before_values jsonb:='{}';
begin
 -- Serialize nullable-code upserts as well as deactivation against the same tenant.
 perform 1 from public.organizations where id=p_org_id for update;
 if not found then return null; end if;
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 select r.permissions into permissions from public.organization_roles r where r.org_id=p_org_id and r.id=actor.access_role_id and r.is_active for share;
 if actor.role::text not in('owner','admin','ap_manager') and not coalesce(permissions ?| array['ap_rules:manage','*'],false) then
 raise exception 'Not authorized' using errcode='42501'; end if;
 if p_action='save' then
   if p_data->>'provider' not in('xero','quickbooks') or p_data->>'provider' is null
      or (p_data->>'source_tax_rate')::numeric not between 0 and 100 or p_data->>'source_tax_rate' is null
      or nullif(btrim(p_data->>'external_tax_code_id'),'') is null then
      raise exception 'Invalid tax mapping' using errcode='22023'; end if;
   select * into previous from public.accounting_tax_code_mappings
   where org_id=p_org_id and provider=p_data->>'provider' and source_tax_rate=(p_data->>'source_tax_rate')::numeric
   and source_tax_code is not distinct from p_data->>'source_tax_code' for update;
   if found then
      before_values:=to_jsonb(previous);
      if previous.external_tax_code_id=btrim(p_data->>'external_tax_code_id')
       and previous.external_tax_code_name is not distinct from p_data->>'external_tax_code_name' and previous.is_active then return before_values; end if;
      update public.accounting_tax_code_mappings set external_tax_code_id=btrim(p_data->>'external_tax_code_id'),
       external_tax_code_name=p_data->>'external_tax_code_name',is_active=true,updated_at=clock_timestamp()
       where id=previous.id and org_id=p_org_id returning * into saved;
   else
      insert into public.accounting_tax_code_mappings(org_id,provider,source_tax_rate,source_tax_code,external_tax_code_id,external_tax_code_name,created_by,is_active)
      values(p_org_id,p_data->>'provider',(p_data->>'source_tax_rate')::numeric,p_data->>'source_tax_code',btrim(p_data->>'external_tax_code_id'),p_data->>'external_tax_code_name',p_actor_id,true)
      returning * into saved;
   end if;
 elsif p_action='deactivate' then
   select * into previous from public.accounting_tax_code_mappings where org_id=p_org_id and id=p_mapping_id for update;
   if not found then return null; end if;
   if not previous.is_active then return to_jsonb(previous); end if;
   before_values:=to_jsonb(previous);
   update public.accounting_tax_code_mappings set is_active=false,updated_at=clock_timestamp() where org_id=p_org_id and id=p_mapping_id returning * into saved;
 else raise exception 'Invalid tax mapping action' using errcode='22023'; end if;
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'accounting.tax_mapping_'||case when p_action='save' then 'saved' else 'deactivated' end,'accounting_tax_mapping',saved.id,before_values,to_jsonb(saved),false);
 return to_jsonb(saved);
end $$;
revoke all on function public.mutate_accounting_tax_mapping_with_audit(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mutate_accounting_tax_mapping_with_audit(uuid,uuid,text,uuid,jsonb) to service_role;
