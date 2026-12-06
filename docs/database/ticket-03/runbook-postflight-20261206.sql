-- ============================================================
-- Runbook §7 — POSTFLIGHT (read-only; run after the last payload commits)
--
--   psql "$STAGING_URL" -X -v ON_ERROR_STOP=1 -f runbook-postflight-20261206.sql
--
-- Every assertion below raises on failure. A raised exception means the schema is not the
-- reviewed one: stop, capture the output, and investigate — do not "fix" the ledger and carry
-- on.
--
-- The expected membership is written out literally (31 versions with their names). A date range
-- is not membership: a range accepts an extra row and says nothing about which files applied.
-- ============================================================

begin transaction isolation level repeatable read read only;
set local statement_timeout = '30s';

-- 7.1 Exact package membership, by version AND name.
with expected(version, name) as (values
  ('20261205000001','ticket5_retention_boundaries'),
  ('20261205000002','ticket6_analysis_queue_timestamp'),
  ('20261205000003','ticket25_erp_sync_intent'),
  ('20261205000004','ticket25_z_connection_binding'),
  ('20261205000005','ticket12_document_allowance'),
  ('20261205000006','ticket20_coa_tax_reference'),
  ('20261205000007','ticket23_approval_financial_version'),
  ('20261205000008','ticket23_atomic_approval'),
  ('20261205000009','ticket36_sync_binds_approved_version'),
  ('20261205000010','ticket38_email_attachment_claim_id'),
  ('20261205000011','ticket12_allowance_reservation_identity'),
  ('20261205000012','ticket12_allowance_ownership'),
  ('20261205000013','ticket12_ingestion_commit_fence'),
  ('20261205000014','ticket23_financial_child_fence'),
  ('20261205000015','ticket31_payment_version_binding'),
  ('20261205000016','ticket25_claim_returns_submission_evidence'),
  ('20261205000017','ticket41_vendor_statement_aggregate'),
  ('20261205000018','ticket42_exception_variance_text'),
  ('20261205000019','ticket43_oauth_refresh_lease'),
  ('20261205000020','ticket43_oauth_persistence_fence'),
  ('20261205000021','ticket44_capture_version_fence'),
  ('20261205000022','ticket4z_truncate_guard_reassert'),
  ('20261205000023','ticket4zz_vendor_generated_name'),
  ('20261205000024','ticket4zz_approval_step_updated_at'),
  ('20261205000025','ticket25_invoice_coding_document_fk'),
  ('20261205000026','ticket45_subscription_event_fence'),
  ('20261205000027','ticket46_vendor_credit_status'),
  ('20261205000028','ticket47_document_status_quarantine'),
  ('20261205000029','ticket48_stripe_event_attempts'),
  ('20261205000030','ticket49_subscription_status_members'),
  ('20261205000031','ticket50_payment_requires_balance'),
  ('20261205000032','ticket51_over_receipt'),
  ('20261205000033','ticket52_waiver_evidence'),
  ('20261205000034','ticket53_net_payable'),
  ('20261205000035','ticket54_document_dispatch')
)
select (select count(*) from expected) as expected_rows,
       (select count(*) from supabase_migrations.schema_migrations m
          join expected e using (version) where m.name is not distinct from e.name) as matching_rows,
       (select count(*) from supabase_migrations.schema_migrations
         where version between '20261205000001' and '20261205000035') as window_rows;

do $stop$
declare
  missing text[];
  mismatched text[];
begin
  select array_agg(e.version || ':' || e.name) into missing
    from (values
      ('20261205000001','ticket5_retention_boundaries'),
      ('20261205000002','ticket6_analysis_queue_timestamp'),
      ('20261205000003','ticket25_erp_sync_intent'),
      ('20261205000004','ticket25_z_connection_binding'),
      ('20261205000005','ticket12_document_allowance'),
      ('20261205000006','ticket20_coa_tax_reference'),
      ('20261205000007','ticket23_approval_financial_version'),
      ('20261205000008','ticket23_atomic_approval'),
      ('20261205000009','ticket36_sync_binds_approved_version'),
      ('20261205000010','ticket38_email_attachment_claim_id'),
      ('20261205000011','ticket12_allowance_reservation_identity'),
      ('20261205000012','ticket12_allowance_ownership'),
      ('20261205000013','ticket12_ingestion_commit_fence'),
      ('20261205000014','ticket23_financial_child_fence'),
      ('20261205000015','ticket31_payment_version_binding'),
      ('20261205000016','ticket25_claim_returns_submission_evidence'),
      ('20261205000017','ticket41_vendor_statement_aggregate'),
      ('20261205000018','ticket42_exception_variance_text'),
      ('20261205000019','ticket43_oauth_refresh_lease'),
      ('20261205000020','ticket43_oauth_persistence_fence'),
      ('20261205000021','ticket44_capture_version_fence'),
      ('20261205000022','ticket4z_truncate_guard_reassert'),
      ('20261205000023','ticket4zz_vendor_generated_name'),
      ('20261205000024','ticket4zz_approval_step_updated_at'),
      ('20261205000025','ticket25_invoice_coding_document_fk'),
      ('20261205000026','ticket45_subscription_event_fence'),
      ('20261205000027','ticket46_vendor_credit_status'),
      ('20261205000028','ticket47_document_status_quarantine'),
      ('20261205000029','ticket48_stripe_event_attempts'),
      ('20261205000030','ticket49_subscription_status_members'),
      ('20261205000031','ticket50_payment_requires_balance'),
      ('20261205000032','ticket51_over_receipt'),
      ('20261205000033','ticket52_waiver_evidence'),
      ('20261205000034','ticket53_net_payable'),
      ('20261205000035','ticket54_document_dispatch')
    ) e(version, name)
   where not exists (select 1 from supabase_migrations.schema_migrations m
                      where m.version = e.version and m.name is not distinct from e.name);
  if missing is not null then
    raise exception 'STOP: ledger does not record: %', array_to_string(missing, ', ');
  end if;

  select array_agg(version) into mismatched
    from supabase_migrations.schema_migrations
   where version between '20261205000001' and '20261205000035'
     and version not in (
       '20261205000001',
       '20261205000002',
       '20261205000003',
       '20261205000004',
       '20261205000005',
       '20261205000006',
       '20261205000007',
       '20261205000008',
       '20261205000009',
       '20261205000010',
       '20261205000011',
       '20261205000012',
       '20261205000013',
       '20261205000014',
       '20261205000015',
       '20261205000016',
       '20261205000017',
       '20261205000018',
       '20261205000019',
       '20261205000020',
       '20261205000021',
       '20261205000022',
       '20261205000023',
       '20261205000024',
       '20261205000025',
       '20261205000026',
       '20261205000027',
       '20261205000028',
       '20261205000029',
       '20261205000030',
       '20261205000031',
       '20261205000032',
       '20261205000033',
       '20261205000034','20261205000035');
  if mismatched is not null then
    raise exception 'STOP: ledger records versions outside the package: %',
      array_to_string(mismatched, ', ');
  end if;
end $stop$;

-- 7.2 The four tables the chain creates.
select to_regclass('public.document_allowance_reservations') is not null as allowance_ledger,
       to_regclass('public.document_legal_holds')            is not null as legal_holds,
       to_regclass('public.erp_sync_attempts')               is not null as erp_sync_attempts,
       to_regclass('public.integration_refresh_leases')      is not null as refresh_leases;

do $stop$
declare
  missing text[];
begin
  select array_agg(name) into missing from (values
    ('public.document_allowance_reservations'),('public.document_legal_holds'),
    ('public.erp_sync_attempts'),('public.integration_refresh_leases')) v(name)
   where to_regclass(name) is null;
  if missing is not null then
    raise exception 'STOP: missing table(s): %', array_to_string(missing, ', ');
  end if;
end $stop$;

-- 7.3 The columns the application writes. A missing one is an immediate runtime failure in the
--     path that writes it, so this list is the deployment contract, not a nicety.
with expected(tbl, col) as (values
  ('documents','analysis_queued_at'),
  ('documents','approved_financial_version'),
  ('documents','capture_version'),
  ('documents','erp_sync_key'),
  ('documents','ingestion_identity'),
  ('documents','ingestion_attempt_id'),
  ('approval_steps','updated_at'),
  ('chart_of_accounts','tax_type'),
  ('ap_email_intake_attachments','claim_id'),
  ('payment_authorizations','financial_version'),
  ('payment_instructions','financial_version'),
  ('stripe_events','attempts'),
  ('stripe_events','processing_started_at'),
  ('stripe_events','last_error'),
  ('stripe_events','failed_at'),
  ('erp_sync_attempts','approved_version'),
  ('erp_sync_attempts','lease_token'),
  ('erp_sync_attempts','payload_digest'),
  ('document_allowance_reservations','identity'),
  ('document_allowance_reservations','lease_expires_at'),
  ('integration_refresh_leases','owner_token'),
  ('goods_receipt_lines','over_receipt_quantity'),
  ('invoice_exceptions','waiver_financial_version'),
  ('invoice_exceptions','waiver_processing_generation'),
  ('invoice_exceptions','waiver_stamped_at'),
  ('invoice_exceptions','over_receipt_scope')
)
select count(*) as expected_columns,
       count(c.column_name) as present_columns
  from expected e
  left join information_schema.columns c
    on c.table_schema='public' and c.table_name=e.tbl and c.column_name=e.col;

do $stop$
declare
  missing text[];
begin
  select array_agg(e.tbl || '.' || e.col) into missing
    from (values
      ('documents','analysis_queued_at'),('documents','approved_financial_version'),
      ('documents','capture_version'),('documents','erp_sync_key'),
      ('documents','ingestion_identity'),('documents','ingestion_attempt_id'),
      ('approval_steps','updated_at'),('chart_of_accounts','tax_type'),
      ('ap_email_intake_attachments','claim_id'),('payment_authorizations','financial_version'),
      ('payment_instructions','financial_version'),('stripe_events','attempts'),
      ('stripe_events','processing_started_at'),('stripe_events','last_error'),
      ('stripe_events','failed_at'),('erp_sync_attempts','approved_version'),
      ('erp_sync_attempts','lease_token'),('erp_sync_attempts','payload_digest'),
      ('document_allowance_reservations','identity'),
      ('document_allowance_reservations','lease_expires_at'),
      ('integration_refresh_leases','owner_token'),
      ('goods_receipt_lines','over_receipt_quantity'),
      ('invoice_exceptions','waiver_financial_version'),
      ('invoice_exceptions','waiver_processing_generation'),
      ('invoice_exceptions','waiver_stamped_at'),
      ('invoice_exceptions','over_receipt_scope')
    ) e(tbl, col)
   where not exists (select 1 from information_schema.columns c
                      where c.table_schema='public' and c.table_name=e.tbl
                        and c.column_name=e.col);
  if missing is not null then
    raise exception 'STOP: missing column(s): %', array_to_string(missing, ', ');
  end if;
end $stop$;

-- 7.4 Triggers the chain installs, all enabled.
select e.tgname,
       (select count(*) from pg_trigger t
         where t.tgname = e.tgname and not t.tgisinternal and t.tgenabled <> 'D') as enabled_instances
  from (values
    ('ticket6_stamp_analysis_queue'),('ticket5_deny_document_delete'),
    ('ticket5_deny_document_truncate'),('ticket5_deny_document_reference_change'),
    ('ticket5_deny_unverified_document_recovery'),('ticket5_guard_retained_object_change'),
    ('ticket5_guard_retained_object_truncate'),('ticket12_guard_document_ingestion'),
    ('ticket12_commit_document_ingestion'),('ticket23_guard_financial_child'),
    ('ticket31_guard_payment_readiness'),('ticket31_guard_payment_authorization'),
    ('ticket31_guard_payment_instruction'),('ticket50_guard_payment_balance'),
    ('audit_logs_capture_version'),('ticket52_stamp_waiver_evidence')
  ) e(tgname)
 order by 1;

do $stop$
declare
  missing text[];
begin
  select array_agg(e.tgname) into missing
    from (values
      ('ticket6_stamp_analysis_queue'),('ticket5_deny_document_delete'),
      ('ticket5_deny_document_truncate'),('ticket5_deny_document_reference_change'),
      ('ticket5_deny_unverified_document_recovery'),('ticket5_guard_retained_object_change'),
      ('ticket5_guard_retained_object_truncate'),('ticket12_guard_document_ingestion'),
      ('ticket12_commit_document_ingestion'),('ticket23_guard_financial_child'),
      ('ticket31_guard_payment_readiness'),('ticket31_guard_payment_authorization'),
      ('ticket31_guard_payment_instruction'),('ticket50_guard_payment_balance'),
      ('audit_logs_capture_version'),('ticket52_stamp_waiver_evidence')
    ) e(tgname)
   where not exists (select 1 from pg_trigger t
                      where t.tgname = e.tgname and not t.tgisinternal and t.tgenabled <> 'D');
  if missing is not null then
    raise exception 'STOP: missing or disabled trigger(s): %', array_to_string(missing, ', ');
  end if;
end $stop$;

-- 7.5 The repaired enum members.
select enum_range(null::public.document_status)  as document_status,
       enum_range(null::public.sub_status)        as sub_status,
       enum_range(null::public.ap_exception_type) as ap_exception_type;

do $stop$
begin
  if not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
                  where t.typname = 'document_status' and e.enumlabel = 'quarantined') then
    raise exception 'STOP: document_status has no quarantined member';
  end if;
  if (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid
       where t.typname = 'sub_status'
         and e.enumlabel in ('incomplete','incomplete_expired','canceled')) <> 3 then
    raise exception 'STOP: sub_status is missing incomplete/incomplete_expired/canceled';
  end if;
  if exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
              where t.typname = 'invoice_ap_status'
                and e.enumlabel in ('credited','partially_paid','cancelled')) then
    raise exception 'STOP: invoice_ap_status gained a member the application does not define';
  end if;
  if not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
                  where t.typname = 'ap_exception_type' and e.enumlabel = 'over_receipt') then
    raise exception 'STOP: ap_exception_type has no over_receipt member';
  end if;
end $stop$;

-- 7.6 Function bodies that carry the behaviour the release depends on. The markers are the
--     distinguishing statements of each definition, so a stale body fails here instead of at
--     the first approval that needs it.
select e.signature,
       (to_regprocedure(e.signature) is not null) as present,
       coalesce((
         select bool_and(position(m.marker in pg_get_functiondef(to_regprocedure(e.signature))) > 0)
           from unnest(e.markers) as m(marker)
       ), false) as markers_present
  from (values
    ('public.ticket23_financial_canonical(uuid,uuid)',
     array['v_part','invoice_codings']),
    ('public.ticket23_financial_digest(uuid,uuid)',
     array['ticket23_financial_canonical']),
    ('public.ticket44_persist_capture(uuid,uuid,integer,jsonb,jsonb)',
     array['superseded_capture','capture_version']),
    ('public.ticket45_apply_subscription_state(uuid,uuid,jsonb,timestamp with time zone)',
     array['stale_event']),
    ('public.apply_vendor_credit_with_audit(uuid,uuid,uuid,uuid,numeric)',
     array['amount_due = v_balance','ap_status::text']),
    ('public.ticket50_guard_payment_balance()',
     array['no outstanding balance']),
    ('public.ticket4_document_action(uuid,uuid,uuid,text,text)',
     array['Durable dispatch','document.processing_dispatched']),
    ('public.ticket25_claim_erp_sync(uuid,integer)',
     array['lease_token']),
    ('public.ticket12_reconcile_document_allowances(uuid,integer,interval)',
     array['document_allowance_reservations']),
    ('public.ticket51_over_receipt_open(uuid,uuid)',
     array['excess_lines','resolved','stale_resolutions']),
    ('public.ticket51_stamp_over_receipt_scope()',
     array['over_receipt_scope']),
    ('public.ticket52_waiver_evidence_digest(uuid,uuid)',
     array['digest','purchase_order_lines','goods_receipt_lines']),
    ('public.ticket52_stale_waivers(uuid,uuid)',
     array['waiver_financial_version']),
    ('public.ticket53_remaining_payable(uuid,uuid)',
     array['amount_due']),
    ('public.ticket54_requeue_stalled_processing(interval,integer)',
     array['requeued','capture_version']),
    ('public.create_payment_instruction_with_event(uuid,uuid,uuid,text,text,date)',
     array['ticket53_remaining_payable'])
  ) e(signature, markers)
 order by 1;

do $stop$
declare
  broken text[];
  exposed text[];
begin
  select array_agg(signature) into broken
    from (values
      ('public.ticket23_financial_canonical(uuid,uuid)', 'v_lines'),
      ('public.ticket44_persist_capture(uuid,uuid,integer,jsonb,jsonb)', 'superseded_capture'),
      ('public.ticket25_claim_erp_sync(uuid,integer)', 'lease_token'),
      ('public.ticket51_over_receipt_open(uuid,uuid)', 'excess_lines'),
      ('public.ticket51_over_receipt_open(uuid,uuid)', 'stale_resolutions'),
      ('public.ticket51_stamp_over_receipt_scope()', 'over_receipt_scope'),
      ('public.ticket52_waiver_evidence_digest(uuid,uuid)', 'digest'),
      ('public.ticket52_waiver_evidence_digest(uuid,uuid)', 'purchase_order_lines'),
      ('public.ticket52_stale_waivers(uuid,uuid)', 'waiver_financial_version'),
      ('public.ticket53_remaining_payable(uuid,uuid)', 'amount_due'),
      ('public.ticket54_requeue_stalled_processing(interval,integer)', 'requeued'),
      ('public.ticket54_requeue_stalled_processing(interval,integer)', 'capture_version'),
      ('public.create_payment_instruction_with_event(uuid,uuid,uuid,text,text,date)',
       'ticket53_remaining_payable'),
      ('public.ticket45_apply_subscription_state(uuid,uuid,jsonb,timestamp with time zone)','stale_event'),
      ('public.apply_vendor_credit_with_audit(uuid,uuid,uuid,uuid,numeric)','amount_due = v_balance'),
      ('public.ticket50_guard_payment_balance()','no outstanding balance'),
      ('public.ticket4_document_action(uuid,uuid,uuid,text,text)',
       'document.processing_dispatched'),
      ('public.ticket4_document_action(uuid,uuid,uuid,text,text)', 'Durable dispatch'),
      ('public.ticket25_grant_payment_ready(uuid)','waiver_evidence_stale'),
      ('public.ticket25_grant_payment_ready(uuid)','over_receipt_unresolved'),
      ('public.ticket31_guard_payment_instruction()','cancel and replace it'),
      ('public.ticket50_guard_payment_balance()','ticket53_remaining_payable')
    ) e(signature, marker)
   where to_regprocedure(signature) is null
      or position(marker in pg_get_functiondef(to_regprocedure(signature))) = 0;
  if broken is not null then
    raise exception 'STOP: missing function or stale body: %', array_to_string(broken, ', ');
  end if;

  -- The functions that move money or decide eligibility must not be callable by anon or by
  -- anyone holding only PUBLIC execute.
  select array_agg(e.signature) into exposed
    from (values
      ('public.ticket44_persist_capture(uuid,uuid,integer,jsonb,jsonb)'),
      ('public.ticket45_apply_subscription_state(uuid,uuid,jsonb,timestamp with time zone)'),
      ('public.apply_vendor_credit_with_audit(uuid,uuid,uuid,uuid,numeric)'),
      ('public.ticket50_guard_payment_balance()')
    ) e(signature)
   where to_regprocedure(e.signature) is not null
     and (has_function_privilege('anon', to_regprocedure(e.signature), 'EXECUTE')
          or exists (select 1 from aclexplode(coalesce(
                       (select proacl from pg_proc where oid = to_regprocedure(e.signature)),
                       acldefault('f', (select proowner from pg_proc
                                         where oid = to_regprocedure(e.signature))))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE'));
  if exposed is not null then
    raise exception 'STOP: publicly executable sensitive function(s): %', array_to_string(exposed, ', ');
  end if;
end $stop$;

-- 7.7 Structure: generated column, validated constraints, no invalid index.
select a.attrelid::regclass as tbl, a.attname, a.attgenerated
  from pg_attribute a
 where a.attname in ('normalized_name','over_receipt_quantity')
   and a.attrelid in ('public.vendors'::regclass, 'public.goods_receipt_lines'::regclass);

select count(*) as invalid_indexes
  from pg_index i join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and (not i.indisvalid or not i.indisready);

select count(*) as unvalidated_constraints
  from pg_constraint k join pg_class c on c.oid = k.conrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and k.contype in ('c','f','u','p') and not k.convalidated;

do $stop$
declare
  generated "char";
  invalid integer;
  unvalidated integer;
begin
  select attgenerated into generated from pg_attribute
   where attrelid = 'public.vendors'::regclass and attname = 'normalized_name';
  if generated is distinct from 's' then
    raise exception 'STOP: vendors.normalized_name is not a generated column (attgenerated=%)', generated;
  end if;
  select attgenerated into generated from pg_attribute
   where attrelid = 'public.goods_receipt_lines'::regclass and attname = 'over_receipt_quantity';
  if generated is distinct from 's' then
    raise exception 'STOP: goods_receipt_lines.over_receipt_quantity is not a generated column (attgenerated=%)', generated;
  end if;

  select count(*) into invalid from pg_index i join pg_class c on c.oid = i.indexrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and (not i.indisvalid or not i.indisready);
  if invalid > 0 then
    raise exception 'STOP: % invalid index(es) in public', invalid;
  end if;

  select count(*) into unvalidated from pg_constraint k join pg_class c on c.oid = k.conrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and k.contype in ('c','f','u','p') and not k.convalidated;
  if unvalidated > 0 then
    raise exception 'STOP: % unvalidated constraint(s) in public', unvalidated;
  end if;
end $stop$;

-- 7.8 The new ledger table must not be writable by the client roles.
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name = 'document_allowance_reservations'
   and grantee in ('anon','authenticated')
   and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE');

do $stop$
declare
  exposed integer;
begin
  select count(*) into exposed
    from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name = 'document_allowance_reservations'
     and grantee in ('anon','authenticated')
     and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE');
  if exposed > 0 then
    raise exception 'STOP: document_allowance_reservations is writable by a client role';
  end if;
end $stop$;

-- 7.9 Data invariants as they stand after the chain (all must be zero).
select (select count(*) from public.documents
         where ap_status::text = 'payment_ready' and coalesce(amount_due, 1) <= 0)
         as payment_ready_without_balance,
       (select count(*) from public.payment_instructions i
         where i.status::text not in ('cancelled','failed','returned')
           and not exists (select 1 from public.documents d
                            where d.id = i.document_id and d.org_id = i.org_id))
         as orphan_live_instructions,
       (select count(*) from public.erp_sync_attempts a
         where a.status::text in ('pending','claimed')) as live_erp_claims;

commit;
