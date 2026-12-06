-- INV-F83 — billing state changes need a fenced write, not only a lock and a timestamp.
--
-- INV-F63 made the newest Stripe event win by comparing `event["created"]` with the stored
-- watermark, and INV-F72 serialized concurrent handlers behind a per-organization
-- distributed lock. Both are necessary and neither is sufficient:
--
--   * the lock is a Redis lease with a TTL, so it can expire while a handler is still
--     working (a slow database, a paused process) and a second handler can enter;
--   * `scheduler_lock_fail_open` deliberately admits work when Redis is unavailable in
--     non-production, and a fail-closed lock simply refuses rather than orders;
--   * a read followed by a write is not atomic even while the lock is held, because the
--     write is not conditioned on the value the read saw.
--
-- This function makes the write itself conditional, inside the row: it locks the
-- subscription, compares the stored watermark with the incoming event time, and applies the
-- new state only when the incoming event is not older. A writer that lost the race (or whose
-- lease expired) matches nothing and is told so, whatever happened to the lock.
--
-- The whitelisted columns are the subscription fields a webhook may change. Tenant, identity
-- and the watermark are handled here, so a payload cannot retarget the row.
create or replace function public.ticket45_apply_subscription_state(
  p_org_id uuid,
  p_subscription_id uuid,
  p_state jsonb,
  p_event_created timestamptz
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  row_before public.subscriptions%rowtype;
  stored_watermark timestamptz;
  applied public.subscriptions%rowtype;
  state jsonb := coalesce(p_state, '{}'::jsonb);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the billing worker may apply a subscription event'
      using errcode = '42501';
  end if;

  select * into row_before from public.subscriptions
   where id = p_subscription_id and org_id = p_org_id
   for update;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'subscription_missing');
  end if;

  stored_watermark := nullif(row_before.metadata ->> 'last_event_created', '')::timestamptz;
  if stored_watermark is not null and p_event_created is not null
     and p_event_created < stored_watermark then
    return jsonb_build_object(
      'applied', false,
      'reason', 'stale_event',
      'stored_watermark', stored_watermark
    );
  end if;

  update public.subscriptions s set
    plan = coalesce((state ->> 'plan')::plan_type, s.plan),
    status = coalesce((state ->> 'status')::sub_status, s.status),
    stripe_price_id = coalesce(state ->> 'stripe_price_id', s.stripe_price_id),
    stripe_product_id = coalesce(state ->> 'stripe_product_id', s.stripe_product_id),
    cancel_at_period_end = coalesce((state ->> 'cancel_at_period_end')::boolean,
                                    s.cancel_at_period_end),
    trial_start = coalesce((state ->> 'trial_start')::timestamptz, s.trial_start),
    trial_end = coalesce((state ->> 'trial_end')::timestamptz, s.trial_end),
    current_period_start = coalesce((state ->> 'current_period_start')::timestamptz,
                                    s.current_period_start),
    current_period_end = coalesce((state ->> 'current_period_end')::timestamptz,
                                  s.current_period_end),
    cancelled_at = coalesce((state ->> 'cancelled_at')::timestamptz, s.cancelled_at),
    document_limit = coalesce((state ->> 'document_limit')::integer, s.document_limit),
    metadata = coalesce(s.metadata, '{}'::jsonb)
               || coalesce(state -> 'metadata', '{}'::jsonb)
               || jsonb_build_object(
                    'last_event_created',
                    coalesce(p_event_created, clock_timestamp())),
    updated_at = clock_timestamp()
  where s.id = p_subscription_id and s.org_id = p_org_id
  returning * into applied;

  return jsonb_build_object(
    'applied', true,
    'subscription_id', applied.id,
    'plan', applied.plan,
    'status', applied.status,
    'last_event_created', applied.metadata ->> 'last_event_created'
  );
end;
$body$;

revoke all on function public.ticket45_apply_subscription_state(uuid, uuid, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.ticket45_apply_subscription_state(uuid, uuid, jsonb, timestamptz)
  to service_role;

comment on function public.ticket45_apply_subscription_state(uuid, uuid, jsonb, timestamptz) is
  'Applies a Stripe subscription state only when it is not older than the stored watermark, '
  'so a writer that lost the lock still cannot overwrite newer state (ticket 45).';
