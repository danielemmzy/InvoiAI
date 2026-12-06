-- INV-F50: a claimed synchronization must expose its submission evidence.
--
-- `ticket25_mark_submission` records `erp_sync_attempts.submitted_at` before the
-- provider call, and `BillSyncWorker` refuses to create when the claim says the
-- external mutation may already have been dispatched. The claim RPC never
-- returned that column, so `SyncClaim.submitted_at` was always NULL and the
-- protection silently degraded to "maybe never submitted" — a crash after the
-- provider accepted a bill could re-post it. The in-memory test double hid this
-- by inventing the field; a real-PostgreSQL claim did not.
--
-- Also returns `recovered` (true when a previous worker already started this
-- attempt), so a caller can log a takeover without re-deriving it.
create or replace function public.ticket25_claim_erp_sync(
  p_attempt_id uuid,
  p_lease_seconds integer default 120
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  saved public.erp_sync_attempts%rowtype;
  prior_started timestamptz;
  token uuid := gen_random_uuid();
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may claim a synchronization' using errcode = '42501';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 3600 then
    raise exception 'Invalid lease duration' using errcode = '22023';
  end if;

  select a.started_at into prior_started
    from public.erp_sync_attempts a
   where a.id = p_attempt_id
     and (a.status = 'pending'
          or a.status = 'abandoned'
          or (a.status = 'failed' and a.retryable))
     and (a.next_attempt_at is null or a.next_attempt_at <= clock_timestamp())
   for update;

  update public.erp_sync_attempts a set
    status = 'claimed',
    lease_token = token,
    lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
    started_at = coalesce(a.started_at, clock_timestamp()),
    finished_at = null,
    error_code = null,
    next_attempt_at = null,
    attempt_no = a.attempt_no + case when a.started_at is null then 0 else 1 end,
    updated_at = clock_timestamp()
  where a.id = p_attempt_id
    and (a.status = 'pending'
         or (a.status = 'abandoned')
         or (a.status = 'failed' and a.retryable))
    and (a.next_attempt_at is null or a.next_attempt_at <= clock_timestamp())
  returning * into saved;

  if not found then
    return jsonb_build_object('claimed', false);
  end if;

  return jsonb_build_object(
    'claimed', true, 'attempt_id', saved.id, 'org_id', saved.org_id,
    'document_id', saved.document_id, 'provider', saved.provider,
    'external_org_id', saved.external_org_id, 'sync_key', saved.sync_key,
    'approved_version', saved.approved_version, 'payload_digest', saved.payload_digest,
    'correlation_id', saved.correlation_id, 'attempt_no', saved.attempt_no,
    'lease_token', saved.lease_token, 'lease_expires_at', saved.lease_expires_at,
    -- The evidence a caller needs to avoid a duplicate external create.
    'submitted_at', saved.submitted_at,
    'connection_id', saved.connection_id,
    'recovered', prior_started is not null
  );
end;
$body$;

revoke all on function public.ticket25_claim_erp_sync(uuid,integer) from public, anon, authenticated;
grant execute on function public.ticket25_claim_erp_sync(uuid,integer) to service_role;
