-- Additive starter chart, unchanged catalog; never replace existing accounts.
create or replace function public.ticket4_seed_chart_of_accounts(p_org_id uuid,p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
declare
 actor public.org_members%rowtype;
 catalog jsonb; inserted_rows jsonb; expected integer; created integer; total integer;
begin
 if auth.role() is distinct from 'authenticated' then raise exception 'Not authorized' using errcode='42501'; end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 perform 1 from public.organization_roles where org_id=p_org_id and id=actor.access_role_id for share;
 -- Same serialization as manual account creation/renaming, not a new lock family.
 perform pg_advisory_xact_lock(hashtextextended(p_org_id::text||':manual-chart-of-accounts',0));
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'org_id',p_org_id,
  'account_code',code,'account_name',name,'account_type',kind,'account_subtype',subtype,
  'is_active',true,'is_postable',true,'source','starter') order by code)
 into catalog from (values
 ('1000','Cash','asset','current_asset'),('1100','Accounts Receivable','asset','current_asset'),
 ('1200','Inventory','asset','current_asset'),('1500','Fixed Assets','asset','fixed_asset'),
 ('2000','Accounts Payable','liability','current_liability'),('2100','Sales Tax Payable','liability','current_liability'),
 ('2200','Credit Cards Payable','liability','current_liability'),('3000','Owner''s Equity','equity',null),
 ('4000','Sales Revenue','revenue','operating_revenue'),('4100','Service Revenue','revenue','operating_revenue'),
 ('5000','Cost of Goods Sold','expense','cost_of_goods_sold'),('6000','Advertising & Marketing','expense','operating_expense'),
 ('6100','Software & Subscriptions','expense','operating_expense'),('6200','Office Supplies','expense','operating_expense'),
 ('6300','Rent & Lease','expense','operating_expense'),('6400','Utilities','expense','operating_expense'),
 ('6500','Travel','expense','operating_expense'),('6600','Meals & Entertainment','expense','operating_expense'),
 ('6700','Professional Fees','expense','operating_expense'),('6800','Insurance','expense','operating_expense'),
 ('6900','Bank & Card Fees','expense','operating_expense'),('7000','Payroll & Wages','expense','operating_expense'),
 ('7100','Contractor Services','expense','operating_expense'),('7200','Shipping & Delivery','expense','operating_expense')
 ) as starter(code,name,kind,subtype);
 total:=jsonb_array_length(catalog);
 select coalesce(jsonb_agg(entry),'[]') into catalog from jsonb_array_elements(catalog) entry
 where not exists(select 1 from public.chart_of_accounts a where a.org_id=p_org_id and a.account_code=entry->>'account_code');
 expected:=jsonb_array_length(catalog);
 if expected=0 then return jsonb_build_object('created',0,'skipped',total); end if;
 with inserted as (
  insert into public.chart_of_accounts(id,org_id,account_code,account_name,account_type,account_subtype,is_active,is_postable,source)
  select r.id,r.org_id,r.account_code,r.account_name,r.account_type,r.account_subtype,r.is_active,r.is_postable,r.source
  from jsonb_populate_recordset(null::public.chart_of_accounts,catalog) r returning *
 ) select count(*),coalesce(jsonb_agg(to_jsonb(inserted) order by account_code),'[]') into created,inserted_rows from inserted;
 if created<>expected then raise exception 'Starter account persistence unavailable'; end if;
 perform public.ticket4_assert_caller(p_actor_id,p_org_id,'finance:manage');
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,'ap.chart_of_accounts_seeded','organization',p_org_id,
  jsonb_build_object('accounts','[]'::jsonb),jsonb_build_object('accounts',inserted_rows,'created',created,'skipped',total-created),false);
 if not found then raise exception 'Required starter chart audit unavailable'; end if;
 return jsonb_build_object('created',created,'skipped',total-created);
end;
$body$;
revoke all on function public.ticket4_seed_chart_of_accounts(uuid,uuid) from public,anon,service_role;
grant execute on function public.ticket4_seed_chart_of_accounts(uuid,uuid) to authenticated;
