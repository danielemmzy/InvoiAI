-- INV-F99: `sub_status` cannot hold two states the application models.
--
-- The application's `SubscriptionStatus` declares `incomplete` and `incomplete_expired` — the
-- two states Stripe uses for a subscription whose first payment never completed, which is
-- exactly the case a webhook must record rather than raise on. The deployed enum has
-- `{trialing, active, past_due, cancelled, unpaid, paused}` and no members for either, so
-- storing them raised `invalid input value for enum sub_status` and the event was lost.
--
-- Also added: `canceled` (Stripe's spelling, one `l`). The processor now normalises it to the
-- stored `cancelled` before any write (INV-F97), but a member for it means a future caller
-- cannot reintroduce the same class of failure by writing the provider's value directly.
--
-- Additive only: no row is rewritten, no default moves, every existing status keeps its
-- meaning.
--
-- Safe to re-run: `add value if not exists`, and the file never uses the new values.

alter type public.sub_status add value if not exists 'incomplete';
alter type public.sub_status add value if not exists 'incomplete_expired';
alter type public.sub_status add value if not exists 'canceled';

comment on type public.sub_status is
  'Subscription lifecycle. `cancelled` is the stored spelling; `canceled` exists so a provider '
  'value can be stored rather than raising. `incomplete`/`incomplete_expired` record a '
  'subscription whose first payment never completed.';
