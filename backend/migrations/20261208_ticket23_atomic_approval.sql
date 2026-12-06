-- Ticket 23 / INV-F32 — atomic financial approval.
--
-- The authoritative approval decision, the document AP state, the approved
-- financial version, approval history and audit evidence must commit or roll
-- back together. This migration is additive: it adds a canonical digest
-- function and replaces the decision RPC with a version that
--   1. locks the document and its material child rows for the duration of the
--      decision,
--   2. recomputes the financial digest inside the transaction and refuses a
--      supplied version that does not match,
--   3. writes documents.ap_status and documents.approved_financial_version in a
--      single statement, only when the workflow actually reaches `approved`,
--   4. applies the document AP state for a rejection (the previous version
--      dereferenced an unloaded document row and silently updated nothing).
--
-- Design and limits: docs/database/ticket-23/atomic-approval-transaction-boundary-20261205.md

-- ── Canonical JSON string, byte-identical to Python json.dumps(ensure_ascii) ──
create or replace function public.ticket23_json_string(p_value text)
returns text language plpgsql immutable set search_path=pg_catalog,public as $$
declare out text := '"'; c text; code int; i int;
begin
  if p_value is null then return '""'; end if;
  for i in 1..length(p_value) loop
    c := substr(p_value, i, 1);
    code := ascii(c);
    if c = '"' then out := out || '\"';
    elsif c = '\' then out := out || '\\';
    elsif code = 8 then out := out || '\b';
    elsif code = 9 then out := out || '\t';
    elsif code = 10 then out := out || '\n';
    elsif code = 12 then out := out || '\f';
    elsif code = 13 then out := out || '\r';
    elsif code < 32 or code > 126 then
      if code > 65535 then
        code := code - 65536;
        out := out || '\u' || lpad(to_hex(55296 + (code >> 10)), 4, '0');
        out := out || '\u' || lpad(to_hex(56320 + (code & 1023)), 4, '0');
      else
        out := out || '\u' || lpad(to_hex(code), 4, '0');
      end if;
    else out := out || c;
    end if;
  end loop;
  return out || '"';
end $$;

-- ── Canonical money text, matching financial_record._canonical_money ─────────
-- Decimal("100.00") -> "100"; an unparseable value keeps its trimmed text.
create or replace function public.ticket23_canon_money(p_value text)
returns text language plpgsql immutable set search_path=pg_catalog,public as $$
declare v numeric; t text;
begin
  if p_value is null then return ''; end if;
  t := btrim(p_value);
  if t = '' then return ''; end if;
  begin
    v := t::numeric;
  exception when others then
    return t;
  end;
  if v = 'NaN'::numeric then return t; end if;
  if v = 'Infinity'::numeric or v = '-Infinity'::numeric then return t; end if;
  return trim_scale(v)::text;
end $$;

-- ── Canonical financial record text (mirrors financial_record.financial_version) ─
-- The canonical JSON is exposed separately so conformance can be diagnosed
-- field by field instead of comparing opaque hashes.
create or replace function public.ticket23_financial_canonical(p_org_id uuid, p_document_id uuid)
returns text language plpgsql volatile security definer
set search_path=pg_catalog,public as $$
declare
  d public.documents%rowtype;
  dj jsonb;
  rel text;
  v_part text[];  -- array_agg over the allocation rows; a scalar here fails the concat
  v_rows text[];
  v_lines text;
  v_codings text;
  v_allocations text;
  v_alloc_rows text[] := array[]::text[];
begin
  select * into d from public.documents where org_id=p_org_id and id=p_document_id;
  if not found then raise exception 'Document not found' using errcode='P0002'; end if;
  dj := to_jsonb(d);

  -- Hold every material child row stable until this transaction ends. A
  -- concurrent UPDATE of an existing row blocks; see the design note for the
  -- residual INSERT window.
  perform 1 from public.document_line_items
   where org_id=p_org_id and document_id=p_document_id for share;

  if to_regclass('public.invoice_codings') is not null then
    perform 1 from public.invoice_codings
     where org_id=p_org_id and document_id=p_document_id for share;
  end if;

  for rel in
    select unnest(array['document_match_allocations','document_po_line_allocations',
                        'document_receipt_line_allocations','document_purchase_order_allocations'])
  loop
    if to_regclass('public.'||rel) is not null then
      execute format('select 1 from public.%I where org_id=$1 and document_id=$2 for share', rel)
        using p_org_id, p_document_id;
    end if;
  end loop;

  -- Line identity: quantity, unit price, amount, tax, discount, coding, dimensions.
  -- `financial_version` stores each child row as a JSON *string* inside the
  -- arrays, so the rows are string-encoded again here to keep both digests
  -- byte-identical.
  select coalesce('['||string_agg(public.ticket23_json_string(rowtext), ',' order by rowtext)||']','[]') into v_lines
  from (
    select
      '{' ||
      '"amount":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'amount')) ||
      ',"cost_center_id":' || public.ticket23_json_string(t->>'cost_center_id') ||
      ',"department_id":' || public.ticket23_json_string(t->>'department_id') ||
      ',"discount":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'discount')) ||
      ',"gl_account_code":' || public.ticket23_json_string(t->>'gl_account_code') ||
      ',"gl_account_id":' || public.ticket23_json_string(t->>'gl_account_id') ||
      ',"gl_account_name":' || public.ticket23_json_string(t->>'gl_account_name') ||
      ',"project_id":' || public.ticket23_json_string(t->>'project_id') ||
      ',"quantity":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'quantity')) ||
      ',"tax_amount":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'tax_amount')) ||
      ',"tax_code_id":' || public.ticket23_json_string(t->>'tax_code_id') ||
      ',"tax_rate":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'tax_rate')) ||
      ',"unit_price":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'unit_price')) ||
      '}' as rowtext
    from (select to_jsonb(x) as t from public.document_line_items x
           where org_id=p_org_id and document_id=p_document_id) s
  ) q;

  -- The coding rows are what the outbound provider payload actually posts.
  if to_regclass('public.invoice_codings') is not null then
    select coalesce('['||string_agg(public.ticket23_json_string(rowtext), ',' order by rowtext)||']','[]') into v_codings
    from (
      select
        '{' ||
        '"amount":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'amount')) ||
        ',"gl_account_id":' || public.ticket23_json_string(t->>'gl_account_id') ||
        ',"line_item_id":' || public.ticket23_json_string(t->>'line_item_id') ||
        ',"tax_code_id":' || public.ticket23_json_string(t->>'tax_code_id') ||
        '}' as rowtext
      from (select to_jsonb(x) as t from public.invoice_codings x
             where org_id=p_org_id and document_id=p_document_id) s
    ) q;
  else
    v_codings := '[]';
  end if;

  -- Matching allocations the match decision actually reserved.
  for rel in
    select unnest(array['document_match_allocations','document_po_line_allocations',
                        'document_receipt_line_allocations','document_purchase_order_allocations'])
  loop
    if to_regclass('public.'||rel) is null then continue; end if;
    execute format($f$
      select coalesce(array_agg(rowtext), array[]::text[]) from (
        select
          '{' ||
          '"allocated_amount":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'allocated_amount')) ||
          ',"allocated_quantity":' || public.ticket23_json_string(public.ticket23_canon_money(t->>'allocated_quantity')) ||
          ',"currency":' || public.ticket23_json_string(t->>'currency') ||
          ',"goods_receipt_line_id":' || public.ticket23_json_string(t->>'goods_receipt_line_id') ||
          ',"line_item_id":' || public.ticket23_json_string(t->>'line_item_id') ||
          ',"purchase_order_line_id":' || public.ticket23_json_string(t->>'purchase_order_line_id') ||
          ',"status":' || public.ticket23_json_string(t->>'status') ||
          '}' as rowtext
        from (select to_jsonb(x) as t from public.%I x
               where org_id=$1 and document_id=$2) s
      ) q
    $f$, rel) into v_part using p_org_id, p_document_id;
    v_alloc_rows := v_alloc_rows || coalesce(v_part, array[]::text[]);
  end loop;

  select coalesce('['||string_agg(public.ticket23_json_string(x), ',' order by x)||']','[]')
    into v_allocations
  from unnest(v_alloc_rows) as x;

  return
    '{"allocations":' || v_allocations ||
    ',"codings":' || v_codings ||
    ',"currency":' || public.ticket23_json_string(coalesce(dj->>'currency','')) ||
    ',"discount_amount":' || public.ticket23_json_string(public.ticket23_canon_money(dj->>'discount_amount')) ||
    ',"document_date":' || public.ticket23_json_string(coalesce(dj->>'document_date','')) ||
    ',"document_number":' || public.ticket23_json_string(coalesce(dj->>'document_number','')) ||
    ',"due_date":' || public.ticket23_json_string(coalesce(dj->>'due_date','')) ||
    ',"lines":' || v_lines ||
    ',"subtotal":' || public.ticket23_json_string(public.ticket23_canon_money(dj->>'subtotal')) ||
    ',"tax_amount":' || public.ticket23_json_string(public.ticket23_canon_money(dj->>'tax_amount')) ||
    ',"tax_rate":' || public.ticket23_json_string(public.ticket23_canon_money(dj->>'tax_rate')) ||
    ',"total_amount":' || public.ticket23_json_string(public.ticket23_canon_money(dj->>'total_amount')) ||
    ',"vendor_id":' || public.ticket23_json_string(coalesce(dj->>'vendor_id','')) ||
    '}';
end $$;

create or replace function public.ticket23_financial_digest(p_org_id uuid, p_document_id uuid)
returns text language sql volatile security definer set search_path=pg_catalog,public as $$
  select encode(sha256(convert_to(
    public.ticket23_financial_canonical(p_org_id, p_document_id), 'UTF8')), 'hex');
$$;

revoke all on function public.ticket23_json_string(text) from public,anon,authenticated;
revoke all on function public.ticket23_canon_money(text) from public,anon,authenticated;
revoke all on function public.ticket23_financial_canonical(uuid,uuid) from public,anon,authenticated;
revoke all on function public.ticket23_financial_digest(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ticket23_financial_digest(uuid,uuid) to service_role;

-- ── Atomic decision RPC ──────────────────────────────────────────────────────
create or replace function public.mutate_approval_workflow_with_audit(
 p_org_id uuid,p_workflow_id uuid,p_actor_id uuid,p_action text,p_step_id uuid,p_data jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w public.approval_workflows%rowtype; s public.approval_steps%rowtype;
 actor public.org_members%rowtype; doc public.documents%rowtype;
 old_status public.approval_history.old_status%type; before_values jsonb; after_values jsonb; event text; v_decision text;
 next_stage integer; first_step integer;
 v_supplied text; v_computed text;
begin
 select * into actor from public.org_members where org_id=p_org_id and user_id=p_actor_id and is_active for share;
 if not found then raise exception 'Not authorized' using errcode='42501'; end if;
 -- Workflow lock serializes parallel decisions and protects terminal resolution.
 select * into w from public.approval_workflows where org_id=p_org_id and id=p_workflow_id for update;
 if not found then return null; end if;
 if w.status::text in('approved','rejected','cancelled','expired') then
 raise exception 'Workflow has already reached a terminal state' using errcode='22023'; end if;
 perform 1 from public.approval_steps where org_id=p_org_id and workflow_id=w.id order by id for update;
 if p_step_id is null then
 select * into s from public.approval_steps where org_id=p_org_id and workflow_id=w.id order by step_number limit 1;
 else
 select * into s from public.approval_steps where org_id=p_org_id and workflow_id=w.id and id=p_step_id;
 end if;
 if not found then return null; end if;
 old_status:=w.status::text;
 before_values:=jsonb_build_object('workflow',to_jsonb(w),'steps',
 (select coalesce(jsonb_agg(to_jsonb(x) order by x.step_number),'[]') from public.approval_steps x where x.org_id=p_org_id and x.workflow_id=w.id));
 if p_action in('decision','delegate','escalate','reminder') then
   if s.decision::text<>'pending' or s.stage_number<>w.current_stage then
   raise exception 'Step is not pending in the current stage' using errcode='22023'; end if;
   if p_actor_id is distinct from s.approver_id and p_actor_id is distinct from s.delegated_to then
   raise exception 'Actor is not authorized for this step' using errcode='42501'; end if;
 end if;
 if p_action='decision' then
 v_decision:=p_data->>'decision';
 if v_decision='approved' then
   -- Exclusive document lock: a concurrent edit either committed before this
   -- statement (and is therefore part of the digest below) or waits.
   select * into doc from public.documents where org_id=p_org_id and id=w.document_id for update;
   if not found or doc.total_amount is distinct from w.document_amount or doc.vendor_name is distinct from w.vendor_name
      or (w.metadata->>'currency' is not null and upper(doc.currency) is distinct from upper(w.metadata->>'currency')) then
      raise exception 'Document changed after routing' using errcode='22023'; end if;
   -- Recheck current policy and authority inside the same transaction, not only
   -- the service preflight. Denial events are committed by the service before
   -- returning denial; this RPC never commits an approval on a stale preflight.
   perform 1 from public.sod_rules where org_id=p_org_id and enabled for share;
   for event in select rule_key from public.sod_rules where org_id=p_org_id and enabled order by rule_key loop
     after_values:=public.record_approval_sod_denial_with_audit(p_org_id,s.id,p_actor_id,event);
     if after_values is not null then
       return jsonb_build_object('denied',true,'rule',event);
     end if;
   end loop;
   perform 1 from public.approval_authorities a where a.org_id=p_org_id and a.membership_id=actor.id and a.is_active
     and a.approval_type::text=case when w.workflow_type='payment' then 'payment' else 'invoice' end
     and upper(a.currency)=upper(doc.currency) and a.limit_amount>=doc.total_amount
     and (a.effective_from is null or a.effective_from<=now()) and (a.effective_until is null or a.effective_until>=now()) for share;
   if not found then raise exception 'Insufficient current approval authority' using errcode='42501'; end if;
   update public.approval_steps set decision='approved',comment=p_data->>'comment',decided_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   if w.execution_mode='any_one' then
    update public.approval_steps set decision='skipped',updated_at=clock_timestamp() where org_id=p_org_id and workflow_id=w.id and stage_number=s.stage_number and id<>s.id and decision::text='pending';
   end if;
   if w.execution_mode<>'parallel' or not exists(select 1 from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number=s.stage_number and decision::text='pending') then
    select min(stage_number) into next_stage from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number>s.stage_number;
    if next_stage is null then
      update public.approval_workflows set status='approved',completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
    else
      if next_stage<>s.stage_number+1 or exists(select 1 from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number=next_stage and decision::text<>'skipped') then
       raise exception 'Next approval stage is not activatable' using errcode='22023'; end if;
      update public.approval_steps set decision='pending',updated_at=clock_timestamp() where org_id=p_org_id and workflow_id=w.id and stage_number=next_stage;
      select min(step_number) into first_step from public.approval_steps where org_id=p_org_id and workflow_id=w.id and stage_number=next_stage;
      update public.approval_workflows set current_stage=next_stage,current_step=first_step,status='in_review',updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
    end if;
   end if;
   event:='document.approved';
   -- Only a terminal approval authorizes the document. An intermediate stage of
   -- a multi-stage workflow must leave the invoice awaiting approval.
   if coalesce((p_data->>'sync_ap')::boolean,false) and w.status::text='approved' then
    if doc.ap_status::text<>'awaiting_approval' then raise exception 'Document is not awaiting approval' using errcode='22023'; end if;
    if w.workflow_type::text <> 'payment' then
      -- Approval names the exact financial version it authorized. The digest is
      -- recomputed here, under the document and child-row locks, so a change
      -- between the approver's validation and this transaction is refused.
      v_supplied:=nullif(btrim(p_data->>'financial_version'),'');
      if v_supplied is null then
        raise exception 'An approved financial version is required' using errcode='22023'; end if;
      v_computed:=public.ticket23_financial_digest(p_org_id,doc.id);
      if v_supplied <> v_computed then
        raise exception 'The invoice changed while it was being approved' using errcode='22023'; end if;
      update public.documents set status='approved',pipeline_stage='complete',ap_status='approved',
        approved_financial_version=v_computed
       where id=doc.id and org_id=p_org_id;
    else
      -- Preserve ap_processed_by (the original processor for SoD); the decision
      -- actor belongs to approval history/audit, not a nonexistent legacy field.
      update public.documents set status='approved',pipeline_stage='complete',ap_status='approved'
       where id=doc.id and org_id=p_org_id;
    end if;
   end if;
 elsif v_decision='rejected' then
   -- The previous definition dereferenced an unloaded ``doc`` here and so
   -- silently updated no document for a rejection.
   select * into doc from public.documents where org_id=p_org_id and id=w.document_id for update;
   if not found then raise exception 'Document not found' using errcode='P0002'; end if;
   update public.approval_steps set decision='rejected',comment=p_data->>'comment',decided_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   update public.approval_workflows set status='rejected',completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
   if coalesce((p_data->>'sync_ap')::boolean,false) then
    if doc.ap_status::text<>'awaiting_approval' then raise exception 'Document is not awaiting approval' using errcode='22023'; end if;
    update public.documents set status='rejected',ap_status='rejected' where id=doc.id and org_id=p_org_id;
   end if;
   event:='document.rejected';
 else raise exception 'Unsupported decision' using errcode='22023'; end if;
 elsif p_action='claim' then
   if s.approver_group_id is null or s.claimed_by is not null or s.decision::text<>'pending' or s.stage_number<>w.current_stage then
   raise exception 'Step is not claimable' using errcode='22023'; end if;
   perform 1 from public.ap_approval_groups g join public.ap_approval_group_members gm on gm.group_id=g.id
     where g.id=s.approver_group_id and g.org_id=p_org_id and gm.user_id=p_actor_id for share of g,gm;
   if not found then raise exception 'Not authorized for this approval group' using errcode='42501'; end if;
   update public.approval_steps set approver_id=p_actor_id,claimed_by=p_actor_id,claimed_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   event:='approval.step_claimed';
 elsif p_action='delegate' then
   if nullif(btrim(p_data->>'reason'),'') is null or (p_data->>'delegated_to')::uuid=p_actor_id then
    raise exception 'Invalid delegation' using errcode='22023'; end if;
   perform 1 from public.org_members where org_id=p_org_id and user_id=(p_data->>'delegated_to')::uuid and is_active for share;
   if not found then raise exception 'Invalid delegation target' using errcode='22023'; end if;
   update public.approval_steps set decision='pending',delegated_to=(p_data->>'delegated_to')::uuid,delegated_at=clock_timestamp(),delegation_reason=p_data->>'reason',updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   event:='approval.step_delegated';
 elsif p_action in('escalate','auto_escalate') then
   if p_action='auto_escalate' then
    if actor.role::text not in('owner','admin','ap_manager') then raise exception 'Not authorized' using errcode='42501'; end if;
    if s.decision::text<>'pending' or s.due_date is null or s.due_date>=now() then raise exception 'Step is not overdue' using errcode='22023'; end if;
   end if;
   if nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Escalation reason is required' using errcode='22023'; end if;
   update public.approval_steps set escalated_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   update public.approval_workflows set status='escalated',updated_at=clock_timestamp() where id=w.id and org_id=p_org_id returning * into w;
   event:='approval.workflow_escalated';
 elsif p_action='reminder' then
   update public.approval_steps set reminder_sent_at=clock_timestamp(),updated_at=clock_timestamp() where id=s.id and org_id=p_org_id;
   event:='approval.reminder_sent';
 elsif p_action in('auto_approve','auto_reject') then
   -- Financial approval and rejection are human decisions. Refuse before any
   -- workflow/step/document mutation or history/audit write can occur.
   raise exception 'HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human' using errcode='42501';
 else raise exception 'Unsupported approval action' using errcode='22023'; end if;
 insert into public.approval_history(org_id,workflow_id,step_id,actor_id,action,comment,old_status,new_status,metadata)
 values(p_org_id,w.id,s.id,p_actor_id,event,coalesce(p_data->>'comment',p_data->>'reason'),old_status,w.status,p_data);
 after_values:=jsonb_build_object('workflow',to_jsonb(w),'steps',
 (select coalesce(jsonb_agg(to_jsonb(x) order by x.step_number),'[]') from public.approval_steps x where x.org_id=p_org_id and x.workflow_id=w.id));
 insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
 values(p_org_id,p_actor_id,event,'approval_workflow',w.id,before_values,after_values,false);
 return to_jsonb(w);
end $$;
revoke all on function public.mutate_approval_workflow_with_audit(uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mutate_approval_workflow_with_audit(uuid,uuid,uuid,text,uuid,jsonb) to service_role;
