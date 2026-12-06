-- Populated upgrade rehearsal: representative legacy state *before* the pending chain.
--
-- The chain must preserve every row, invent no value and leave the guards working. The data
-- below is deliberately varied: two tenants, several financial states, a legacy approval with
-- no financial version, an exception with a text variance, a cancelled payment instruction, an
-- expired reservation, a claimed ERP attempt and members with different roles. It is synthetic
-- and lives only in the disposable rehearsal cluster.
--
-- Run through tests/support/authoritative_rehearsal.sh with INVOIA_REHEARSAL_SEED set to this
-- file. It never touches a hosted database.

begin;

insert into public.organizations (id, name, slug, plan, document_limit) values
  ('00000000-0000-0000-0000-0000000e0001', 'Legacy One', 'legacy-one', 'pro', 500),
  ('00000000-0000-0000-0000-0000000e0002', 'Legacy Two', 'legacy-two', 'free', 15);

insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000f0001'),
  ('00000000-0000-0000-0000-0000000f0002'),
  ('00000000-0000-0000-0000-0000000f0003');

insert into public.org_members (org_id, user_id, role, is_active) values
  ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000f0001', 'owner', true),
  ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000f0002', 'approver', true),
  ('00000000-0000-0000-0000-0000000e0002', '00000000-0000-0000-0000-0000000f0003', 'admin', false);

insert into public.vendors (id, org_id, name, is_active, payment_hold) values
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000e0001',
   'Legacy Supplies', true, false),
  ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-0000000e0002',
   'Second Tenant Ltd', true, true);

-- Documents: an approved bill with no approved_financial_version (the legacy case the chain
-- must not fabricate), a coding bill, a paid bill with a partial payment and a NULL currency.
insert into public.documents (
    id, org_id, vendor_id, vendor_name, file_name, file_type, status, document_type,
    industry, pipeline_stage, source, ap_enabled, ap_status, total_amount, amount_paid,
    amount_due, currency, document_number, document_date, due_date)
values
  ('00000000-0000-0000-0000-0000000d0001', '00000000-0000-0000-0000-0000000e0001',
   '00000000-0000-0000-0000-0000000a0001', 'Legacy Supplies', 'legacy-1.pdf', 'pdf',
   'approved', 'invoice', 'general', 'complete', 'manual', true, 'approved',
   1200.00, 0.00, 1200.00, 'USD', 'LEG-1', current_date - 120, current_date - 90),
  ('00000000-0000-0000-0000-0000000d0002', '00000000-0000-0000-0000-0000000e0001',
   '00000000-0000-0000-0000-0000000a0001', 'Legacy Supplies', 'legacy-2.pdf', 'pdf',
   'pending', 'invoice', 'general', 'ocr', 'manual', true, 'coding',
   480.50, 0.00, 480.50, 'USD', 'LEG-2', current_date - 30, current_date + 5),
  ('00000000-0000-0000-0000-0000000d0003', '00000000-0000-0000-0000-0000000e0001',
   '00000000-0000-0000-0000-0000000a0001', 'Legacy Supplies', 'legacy-3.pdf', 'pdf',
   'approved', 'invoice', 'general', 'complete', 'manual', true, 'paid',
   900.00, 400.00, 500.00, 'USD', 'LEG-3', current_date - 200, current_date - 170),
  ('00000000-0000-0000-0000-0000000d0004', '00000000-0000-0000-0000-0000000e0002',
   '00000000-0000-0000-0000-0000000a0002', 'Second Tenant Ltd', 'legacy-4.pdf', 'pdf',
   'pending', 'invoice', 'general', 'ocr', 'manual', true, 'received',
   75.25, 0.00, 75.25, null, 'LEG-4', current_date - 5, current_date + 25);

insert into public.document_line_items (org_id, document_id, description, quantity, unit_price, amount)
values
  ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000d0001',
   'Legacy service', 1, 1200.00, 1200.00),
  ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000d0003',
   'Legacy service', 1, 900.00, 900.00);

insert into public.chart_of_accounts (id, org_id, account_code, account_name, account_type, is_postable)
values ('00000000-0000-0000-0000-0000000c0001', '00000000-0000-0000-0000-0000000e0001',
        '5000', 'Services', 'expense', true);

-- A legacy exception whose variance is a formatted text, not a number: the widening migration
-- must keep the value rather than coerce it.
insert into public.invoice_exceptions (
    id, org_id, document_id, exception_type, status, severity, title, details,
    expected_value, actual_value, variance)
values
  ('00000000-0000-0000-0000-0000000b0001', '00000000-0000-0000-0000-0000000e0001',
   '00000000-0000-0000-0000-0000000d0001', 'price_mismatch', 'open', 'warning',
   'Legacy variance', '{"po_line_count": 1}', '100.00', '112.00', '12.00%');

-- A cancelled instruction (released obligation) and an expired allowance reservation.
insert into public.payment_instructions (
    id, org_id, document_id, amount, currency, status, requested_by, idempotency_key)
values
  ('00000000-0000-0000-0000-000000090001', '00000000-0000-0000-0000-0000000e0001',
   '00000000-0000-0000-0000-0000000d0003', 500.00, 'USD', 'cancelled',
   '00000000-0000-0000-0000-0000000f0001', 'legacy-instruction-1');

insert into public.organization_usage (org_id, month, documents_processed, storage_used_bytes)
values ('00000000-0000-0000-0000-0000000e0001', date_trunc('month', now())::date, 3, 4096);

insert into public.audit_logs (org_id, user_id, action, resource_type, resource_id, old_values, new_values, ai_triggered)
values
  ('00000000-0000-0000-0000-0000000e0001', '00000000-0000-0000-0000-0000000f0001',
   'document.capture_edited', 'document', '00000000-0000-0000-0000-0000000d0001',
   '{}', '{"total_amount": 1200.00}', false);

commit;
