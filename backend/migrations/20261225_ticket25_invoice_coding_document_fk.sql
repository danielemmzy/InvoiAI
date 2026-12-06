-- INV-F78 (Critical) — `invoice_codings` had no foreign key to `documents`, so the ERP
-- payload could not be read at all.
--
-- `BillSyncService` and the Xero provider both read an invoice with
--
--     select("*, document_line_items(*), invoice_codings(*)")
--
-- PostgREST resolves a `child(*)` embed through the foreign key metadata; with no FK from
-- `invoice_codings` to `documents` the request has no relationship to join on and the API
-- returns an embedding error. `document_line_items` has its FK, `invoice_codings` does not —
-- so **every** ERP synchronization of a coded invoice fails, on real PostgREST and in the
-- local bridge alike:
--
--   BridgeError: no foreign key from invoice_codings to documents
--
-- The relation is real and already assumed everywhere (every coding query joins on
-- `document_id`, and codings are meaningless without their document), so the constraint is
-- added rather than the embed removed. `on delete cascade` matches `document_line_items`,
-- and the tenant column gets its own FK for the same reason `document_line_items` has one.
--
-- Existing orphans are refused loudly: this migration never discards a coding row.

begin;

do $guard$
begin
  if exists (
    select 1 from public.invoice_codings c
     where not exists (select 1 from public.documents d where d.id = c.document_id)
  ) then
    raise exception
      'invoice_codings has rows without a document; resolve them before adding the foreign key'
      using errcode = '23503';
  end if;

  if exists (
    select 1 from public.invoice_codings c
     where c.org_id is not null
       and not exists (select 1 from public.organizations o where o.id = c.org_id)
  ) then
    raise exception
      'invoice_codings has rows without an organization; resolve them before adding the foreign key'
      using errcode = '23503';
  end if;
end
$guard$;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'invoice_codings_document_id_fkey'
       and conrelid = 'public.invoice_codings'::regclass
  ) then
    alter table public.invoice_codings
      add constraint invoice_codings_document_id_fkey
      foreign key (document_id) references public.documents(id) on delete cascade;
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'invoice_codings_org_id_fkey'
       and conrelid = 'public.invoice_codings'::regclass
  ) then
    alter table public.invoice_codings
      add constraint invoice_codings_org_id_fkey
      foreign key (org_id) references public.organizations(id) on delete cascade;
  end if;
end
$constraints$;

create index if not exists invoice_codings_document_idx
  on public.invoice_codings (document_id);

create index if not exists invoice_codings_org_document_idx
  on public.invoice_codings (org_id, document_id);

comment on constraint invoice_codings_document_id_fkey on public.invoice_codings is
  'An embedded child of documents (PostgREST `invoice_codings(*)`); added because the ERP '
  'payload read requires the relationship and because a coding without its document is '
  'meaningless (ticket 25 follow-up).';

commit;
