-- Ticket 20: keep the provider tax reference on imported accounts so line coding
-- can present the right tax treatment without inventing a local tax policy.
alter table public.chart_of_accounts
    add column if not exists tax_type text;

comment on column public.chart_of_accounts.tax_type is
    'Provider tax reference (for example a Xero TaxType) copied from the source '
    'account. Never a locally invented tax policy.';
