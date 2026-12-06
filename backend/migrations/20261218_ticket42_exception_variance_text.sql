-- Ticket 42 / INV-F58 — `invoice_exceptions.variance` is a presentation value, not money.
--
-- The matcher records a variance as a formatted, self-describing string: `"40.00%"`
-- for a percentage, the absolute difference for a currency amount. `InvoiceException`
-- types the field as `str | None` and the API returns it verbatim, so the intended
-- contract is text.
--
-- A schema whose column is `numeric` therefore rejects every exception the matcher
-- raises (SQLSTATE 22P02 on `'40.00%'`), which means matching exceptions cannot be
-- recorded at all — the failure appears only when an invoice actually mismatches.
--
-- This migration is forward-only and idempotent: if such a schema is met, the column is
-- widened to text with a lossless cast (`40.00` → `'40.00'`), and `details` — which the
-- application already writes — is added when it is missing. On an already-correct schema
-- it does nothing.

do $$
declare
  current_type text;
begin
  if to_regclass('public.invoice_exceptions') is null then
    return; -- an environment without the AP exception table has nothing to correct
  end if;

  select c.data_type
    into current_type
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name = 'invoice_exceptions'
     and c.column_name = 'variance';

  if current_type is not null and current_type <> 'text' then
    if current_type in ('numeric', 'integer', 'bigint', 'smallint', 'real',
                        'double precision') then
      alter table public.invoice_exceptions
        alter column variance type text using variance::text;
    else
      raise exception
        'invoice_exceptions.variance is % — the matcher writes text such as 40.00%%; '
        'inspect the captured schema before applying this package', current_type
        using errcode = '22023';
    end if;
  end if;

  if not exists (
    select 1 from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = 'invoice_exceptions'
       and c.column_name = 'details'
  ) then
    alter table public.invoice_exceptions
      add column details jsonb not null default '{}'::jsonb;
  end if;
end
$$;

comment on column public.invoice_exceptions.variance is
  'Presentation-formatted variance (for example 40.00%) as produced by the matcher; '
  'never arithmetic. Monetary variance belongs in details/expected/actual.';
