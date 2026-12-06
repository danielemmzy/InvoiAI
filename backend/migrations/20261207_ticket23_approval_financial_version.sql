-- Ticket 23: approval must name the exact financial version it authorized.
-- A payload digest computed at synchronization time is a sync identity, not
-- approval evidence: without a stored version, an invoice could be edited after
-- approval and still submit the edited amounts under the old approval.
alter table public.documents
    add column if not exists approved_financial_version text;

comment on column public.documents.approved_financial_version is
    'Digest of the material financial fields at the moment approval was granted. '
    'Accounting synchronization and payment readiness must match it exactly.';
