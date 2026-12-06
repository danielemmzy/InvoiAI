-- The application already supports these roles; legacy staging lacked them.
-- Add labels only. Preserve existing labels, assignments and permission policy.
alter type public.org_role add value if not exists 'finance_manager';
alter type public.org_role add value if not exists 'ap_manager';
alter type public.org_role add value if not exists 'ap_member';
alter type public.org_role add value if not exists 'payment_approver';
