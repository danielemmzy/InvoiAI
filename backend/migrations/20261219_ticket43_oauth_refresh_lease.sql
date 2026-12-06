-- Ticket 43 — cross-process OAuth refresh ownership.
--
-- Two workers can hydrate the same connection at the same time. The conditional update
-- on `refresh_token` already stops a loser from persisting a dead credential, but it does
-- not stop a **refresh storm**: non-rotating providers let every caller succeed and burn
-- rate limit, and rotating providers revoke the token family when the same credential is
-- presented twice, which turns a harmless race into "reconnect this integration".
--
-- This adds a connection-scoped, time-bounded ownership lease acquired inside PostgreSQL,
-- so exactly one process refreshes a connection at a time. The lease is:
--
--   * connection-scoped — never global, so unrelated connections refresh in parallel;
--   * bounded — an owner that dies (crash, deploy, SIGKILL) loses the lease on expiry and
--     another worker can take over;
--   * fenced — release and re-acquire only succeed for the current owner token, so a
--     superseded worker cannot release or extend a lease it no longer holds.

create table if not exists public.integration_refresh_leases(
  connection_id uuid primary key,
  org_id uuid not null,
  owner_token text not null,
  acquired_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  renewed_at timestamptz
);

alter table public.integration_refresh_leases enable row level security;

-- Only the worker role may see leases; application roles never need them.
drop policy if exists integration_refresh_leases_service_only on public.integration_refresh_leases;
create policy integration_refresh_leases_service_only
  on public.integration_refresh_leases
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.integration_refresh_leases from public, anon, authenticated;

create or replace function public.ticket43_acquire_refresh_lease(
  p_connection_id uuid,
  p_owner_token text,
  p_ttl_seconds integer default 30
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  lease public.integration_refresh_leases%rowtype;
  org uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the worker may coordinate a token refresh' using errcode = '42501';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 5 or p_ttl_seconds > 300 then
    raise exception 'A refresh lease lasts between 5 and 300 seconds' using errcode = '22023';
  end if;

  select c.org_id into org from public.integration_connections c
   where c.id = p_connection_id;
  if org is null then
    raise exception 'Accounting connection not found' using errcode = 'P0002';
  end if;

  insert into public.integration_refresh_leases(
      connection_id, org_id, owner_token, acquired_at, expires_at)
  values (p_connection_id, org, p_owner_token, clock_timestamp(),
          clock_timestamp() + make_interval(secs => p_ttl_seconds))
  on conflict (connection_id) do update
     set owner_token = excluded.owner_token,
         acquired_at = excluded.acquired_at,
         expires_at = excluded.expires_at,
         renewed_at = null
   where public.integration_refresh_leases.owner_token = excluded.owner_token
      or public.integration_refresh_leases.expires_at <= clock_timestamp()
  returning * into lease;

  if lease.connection_id is null then
    -- Somebody else holds a live lease: report who and until when, never block.
    select * into lease from public.integration_refresh_leases
     where connection_id = p_connection_id;
    return jsonb_build_object(
      'acquired', false,
      'expires_at', lease.expires_at,
      'owner_token', lease.owner_token
    );
  end if;

  return jsonb_build_object(
    'acquired', true,
    'expires_at', lease.expires_at,
    'owner_token', lease.owner_token
  );
end;
$body$;

create or replace function public.ticket43_release_refresh_lease(
  p_connection_id uuid,
  p_owner_token text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  removed integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the worker may coordinate a token refresh' using errcode = '42501';
  end if;

  -- Fenced: a superseded owner cannot release the new owner's lease.
  delete from public.integration_refresh_leases
   where connection_id = p_connection_id and owner_token = p_owner_token;
  get diagnostics removed = row_count;
  return jsonb_build_object('released', removed > 0);
end;
$body$;

revoke all on function public.ticket43_acquire_refresh_lease(uuid, text, integer)
  from public, anon, authenticated;
revoke all on function public.ticket43_release_refresh_lease(uuid, text)
  from public, anon, authenticated;
grant execute on function public.ticket43_acquire_refresh_lease(uuid, text, integer)
  to service_role;
grant execute on function public.ticket43_release_refresh_lease(uuid, text)
  to service_role;

comment on table public.integration_refresh_leases is
  'Connection-scoped, time-bounded ownership of an OAuth token refresh (ticket 43).';
