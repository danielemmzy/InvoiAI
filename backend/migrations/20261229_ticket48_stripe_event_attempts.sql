-- INV-F94: the Stripe webhook idempotency record cannot be written.
--
-- `StripeEventRepository` records every webhook with `attempts`,
-- `processing_started_at`, `last_error` and `failed_at` — the model declares all four and the
-- retry accounting reads them. The deployed `stripe_events` table has none of them: it carries
-- only `error_message` and `processed_at`. The first write of any webhook therefore raised
-- `column "attempts" of relation "stripe_events" does not exist` (42703) and the whole delivery
-- failed, so **no billing webhook could be processed at all** — no upgrade, downgrade,
-- cancellation, reactivation or payment failure would ever have reached the organization.
--
-- Additive and defaulted: historical rows keep working, `attempts` starts at 0 (which is what
-- "this event has not been attempted yet" means), and the new timestamp columns are nullable.
--
-- `error_message` and `processed_at` are left exactly as they are; the repository continues to
-- use them where it already did.
--
-- Safe to re-run: `add column if not exists`.

alter table public.stripe_events
  add column if not exists attempts integer not null default 0;
alter table public.stripe_events
  add column if not exists processing_started_at timestamptz;
alter table public.stripe_events
  add column if not exists last_error text;
alter table public.stripe_events
  add column if not exists failed_at timestamptz;

comment on column public.stripe_events.attempts is
  'How many times this delivery has been attempted (webhook retry accounting).';
comment on column public.stripe_events.processing_started_at is
  'When the current attempt started; NULL for an event that was never attempted.';
comment on column public.stripe_events.last_error is
  'The last processing error, truncated. Application-authored, never provider payload text.';
comment on column public.stripe_events.failed_at is
  'When the last attempt failed; NULL while processing or after success.';

-- A retry sweep looks for events that were left mid-flight, so it needs an index that does not
-- scan the whole history.
create index if not exists stripe_events_unfinished_idx
  on public.stripe_events (status, processing_started_at)
  where status in ('received', 'processing', 'failed');
