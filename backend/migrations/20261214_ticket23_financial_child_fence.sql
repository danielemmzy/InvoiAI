-- INV-F32: every material child writer locks the approving parent first.
-- Existing rows are not rewritten; optional allocation relations are discovered.
create or replace function public.ticket23_guard_financial_child()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare parent_id uuid; tenant_id uuid; parent_status text; approved_version text;
begin
 if TG_OP='UPDATE' and (NEW.document_id is distinct from OLD.document_id or NEW.org_id is distinct from OLD.org_id) then
   raise exception 'Financial child parent identity is immutable' using errcode='55000';
 end if;
 if TG_OP='DELETE' then parent_id:=OLD.document_id; tenant_id:=OLD.org_id;
 else parent_id:=NEW.document_id; tenant_id:=NEW.org_id; end if;
 select d.ap_status::text,d.approved_financial_version into parent_status,approved_version
   from public.documents d where d.id=parent_id and d.org_id=tenant_id for update;
 if not found then raise exception 'Financial child parent not found' using errcode='22023'; end if;
 -- Recheck after the lock wait. No privileged worker bypasses this invariant.
 if approved_version is not null or parent_status in ('approved','syncing_to_erp','payment_ready','paid') then
   raise exception 'Approved financial children cannot be changed; reapproval is required' using errcode='55000';
 end if;
 if TG_OP='DELETE' then return OLD; end if;
 return NEW;
end $$;
revoke all on function public.ticket23_guard_financial_child() from public,anon,authenticated,service_role;

do $install$
declare rel text;
begin
 foreach rel in array array['document_line_items','invoice_codings','document_match_allocations',
   'document_po_line_allocations','document_receipt_line_allocations','document_purchase_order_allocations'] loop
   if to_regclass('public.'||rel) is null then continue; end if;
   if (select count(*) from pg_attribute where attrelid=to_regclass('public.'||rel)
       and attname in ('org_id','document_id') and attnum>0 and not attisdropped)<>2 then
     raise exception 'Unsupported financial child relation: %',rel using errcode='55000';
   end if;
   execute format('drop trigger if exists ticket23_guard_financial_child on public.%I',rel);
   execute format('create trigger ticket23_guard_financial_child before insert or update or delete on public.%I '
                  'for each row execute function public.ticket23_guard_financial_child()',rel);
 end loop;
end $install$;
