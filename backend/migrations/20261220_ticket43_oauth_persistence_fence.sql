-- Ticket 43 — fence the *persistence* of a refreshed credential, not only its lease.
--
-- The lease (20261219) makes one worker at a time attempt a refresh. It does not make the
-- write that follows safe: a worker whose provider call overran the lease can still write
-- afterwards, and a worker that failed at the provider can still overwrite the connection's
-- health with `reconnect_required` on a connection another worker has just repaired.
--
-- Three capabilities close that window, all connection-scoped and service-role only:
--
--   * `ticket43_renew_refresh_lease` — the owner keeps its lease alive while a slow
--     provider call is in flight, so "expired" means "the owner is gone" rather than
--     "the owner is slow". A worker that cannot renew has lost ownership and must not
--     persist.
--   * `ticket43_store_refreshed_tokens` — the store itself is conditional on (a) the
--     caller still holding the lease and (b) the refresh token it used still being the
--     stored one. A rotation is either stored by the owner that made it or not stored at
--     all; a superseded worker cannot resurrect a dead credential, and it cannot clobber
--     a live one. A successful store also clears the reconnect state.
--   * `ticket43_mark_reconnect_required` — the failure state is written only when the
--     stored credential is still the one that was rejected. A stale worker that lost its
--     race to a winner cannot mark a healthy connection for reconnection.
--
-- None of these RPCs let an application role act: only the worker role may coordinate a
-- refresh, matching 20261219.

create or replace function public.ticket43_renew_refresh_lease(
  p_connection_id uuid,
  p_owner_token text,
  p_ttl_seconds integer default 30
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  renewed integer;
  until timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the worker may coordinate a token refresh' using errcode = '42501';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 5 or p_ttl_seconds > 300 then
    raise exception 'A refresh lease lasts between 5 and 300 seconds' using errcode = '22023';
  end if;

  -- Fenced by the owner token *and* by liveness: a superseded owner cannot revive a
  -- lease the cluster has already handed to somebody else.
  update public.integration_refresh_leases
     set expires_at = clock_timestamp() + make_interval(secs => p_ttl_seconds),
         renewed_at = clock_timestamp()
   where connection_id = p_connection_id
     and owner_token = p_owner_token
     and expires_at > clock_timestamp()
  returning expires_at into until;
  get diagnostics renewed = row_count;

  return jsonb_build_object(
    'renewed', renewed > 0,
    'expires_at', until
  );
end;
$body$;

create or replace function public.ticket43_store_refreshed_tokens(
  p_connection_id uuid,
  p_expected_refresh_token text,
  p_access_token text,
  p_refresh_token text,
  p_expires_at timestamptz,
  p_owner_token text default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  stored integer;
  holds_lease boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the worker may coordinate a token refresh' using errcode = '42501';
  end if;

  -- With a lease token the caller must still own the lease; without one the deployment
  -- predates the lease and the conditional update alone is the fence.
  holds_lease := true;
  if p_owner_token is not null then
    select exists (
      select 1 from public.integration_refresh_leases l
       where l.connection_id = p_connection_id
         and l.owner_token = p_owner_token
         and l.expires_at > clock_timestamp()
    ) into holds_lease;
  end if;

  if not holds_lease then
    return jsonb_build_object(
      'stored', false,
      'reason', 'lease_lost'
    );
  end if;

  update public.integration_connections c
     set access_token = p_access_token,
         refresh_token = p_refresh_token,
         expires_at = p_expires_at,
         health_status = case
           when c.health_status = 'reconnect_required' then 'healthy'
           else c.health_status
         end,
         last_error = case
           when c.last_error = 'refresh_credential_rejected' then null
           else c.last_error
         end,
         updated_at = clock_timestamp()
   where c.id = p_connection_id
     and c.refresh_token = p_expected_refresh_token;
  get diagnostics stored = row_count;

  if stored = 0 then
    return jsonb_build_object(
      'stored', false,
      'reason', 'superseded_credential'
    );
  end if;

  return jsonb_build_object('stored', true, 'reason', null);
end;
$body$;

create or replace function public.ticket43_mark_reconnect_required(
  p_connection_id uuid,
  p_expected_refresh_token text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  marked integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the worker may coordinate a token refresh' using errcode = '42501';
  end if;

  -- The state is authoritative only for the credential that was rejected: if another
  -- worker has already stored a newer one, this caller's failure is stale evidence.
  update public.integration_connections c
     set health_status = 'reconnect_required',
         last_error = 'refresh_credential_rejected',
         last_error_at = clock_timestamp(),
         updated_at = clock_timestamp()
   where c.id = p_connection_id
     and c.refresh_token = p_expected_refresh_token;
  get diagnostics marked = row_count;

  return jsonb_build_object('marked', marked > 0);
end;
$body$;

revoke all on function public.ticket43_renew_refresh_lease(uuid, text, integer)
  from public, anon, authenticated;
revoke all on function public.ticket43_store_refreshed_tokens(uuid, text, text, text, timestamptz, text)
  from public, anon, authenticated;
revoke all on function public.ticket43_mark_reconnect_required(uuid, text)
  from public, anon, authenticated;

grant execute on function public.ticket43_renew_refresh_lease(uuid, text, integer)
  to service_role;
grant execute on function public.ticket43_store_refreshed_tokens(uuid, text, text, text, timestamptz, text)
  to service_role;
grant execute on function public.ticket43_mark_reconnect_required(uuid, text)
  to service_role;

comment on function public.ticket43_store_refreshed_tokens(uuid, text, text, text, timestamptz, text) is
  'Stores a rotated OAuth credential only for the lease owner and only over the credential '
  'it replaced; clears a stale reconnect state on success (ticket 43).';
comment on function public.ticket43_mark_reconnect_required(uuid, text) is
  'Marks a connection for reconnection only while the rejected credential is still the '
  'stored one, so a stale worker cannot override a successful refresh (ticket 43).';
