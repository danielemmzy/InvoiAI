-- INV-F38 — an explicit claim identifier for inbound-email attachments.
--
-- The claim on an `ap_email_intake_attachments` row was identified by rewriting
-- `created_at`, so ownership metadata and the age of the claim were the same
-- mutable column: two claims taken in the same instant were indistinguishable,
-- and any future expiry work would have to rewrite the ownership token to touch
-- the clock. Ownership now lives in `claim_id`; `created_at` only says when the
-- claim was taken. Safe to re-run.

alter table public.ap_email_intake_attachments
    add column if not exists claim_id text;

create index if not exists idx_ap_email_attachment_claim
    on public.ap_email_intake_attachments(idempotency_key)
    where claim_id is not null;

comment on column public.ap_email_intake_attachments.claim_id is
    'Ownership token of the worker currently uploading this attachment (INV-F38). '
    'created_at records when the claim was taken and is used only for staleness.';
