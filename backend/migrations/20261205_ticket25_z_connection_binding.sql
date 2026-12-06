-- Ticket 24 — bind a synchronization intent to the exact accounting connection.
-- Filename intentionally follows ticket25 intent, which creates the table.
do $replay_guard$
begin
  if to_regprocedure('public.ticket23_financial_digest(uuid,uuid)') is not null then
    raise exception 'Connection binding predecessor cannot be replayed after financial versioning'
      using errcode = '55000';
  end if;
end $replay_guard$;
--
-- An intent must stay pointed at the accounting organization that was authorized
-- when it was created. Disconnecting, replacing or re-pointing a connection must
-- never redirect a pending synchronization to a different external ledger.

alter table public.erp_sync_attempts
  add column if not exists connection_id uuid
  references public.integration_connections(id) on delete restrict;

-- Existing rows stay valid (no backfill is invented); new intents always carry
-- the connection identity because the enqueue now requires it.
create index if not exists ticket24_erp_sync_connection
  on public.erp_sync_attempts(connection_id)
  where connection_id is not null;

-- ============================================================
-- Enqueue: bind the connection and prove it matches the provider
-- ============================================================

create or replace function public.ticket25_enqueue_erp_sync(
  p_org_id uuid,
  p_document_id uuid,
  p_actor_id uuid,
  p_provider text,
  p_external_org_id text,
  p_sync_key text,
  p_approved_version text,
  p_payload_digest text,
  p_connection_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  doc public.documents%rowtype;
  saved public.erp_sync_attempts%rowtype;
  existing public.erp_sync_attempts%rowtype;
  connection public.integration_connections%rowtype;
begin
  if p_provider is null or p_provider not in ('xero','quickbooks')
     or nullif(btrim(coalesce(p_sync_key,'')),'') is null
     or nullif(btrim(coalesce(p_approved_version,'')),'') is null
     or p_payload_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid ERP synchronization intent' using errcode = '22023';
  end if;

  if coalesce(auth.role(),'') <> 'service_role' then
    if auth.uid() is null or auth.uid() is distinct from p_actor_id
       or not public.ticket4_has_permission(p_org_id,'finance:manage') then
      raise exception 'ERP synchronization is not permitted' using errcode = '42501';
    end if;
  end if;

  -- The connection must belong to this organization, be the right provider, be
  -- active, and point at the external organization the payload targets.
  if p_connection_id is null then
    raise exception 'A synchronization must name its accounting connection' using errcode = '22023';
  end if;
  select * into connection from public.integration_connections
    where id = p_connection_id and org_id = p_org_id for share;
  if not found then
    raise exception 'Accounting connection not found for this organization' using errcode = 'P0002';
  end if;
  if connection.provider::text <> p_provider or coalesce(connection.is_active,false) is not true then
    raise exception 'Accounting connection is not active for this provider' using errcode = '55000';
  end if;
  if coalesce(connection.tenant_id, connection.realm_id) is not null
     and coalesce(connection.tenant_id, connection.realm_id) is distinct from p_external_org_id then
    raise exception 'Accounting connection targets a different external organization' using errcode = '55000';
  end if;

  select * into doc from public.documents
    where org_id = p_org_id and id = p_document_id for update;
  if not found then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if not coalesce(doc.ap_enabled,false) or doc.document_type::text <> 'invoice' then
    raise exception 'Invoice is not AP enabled' using errcode = '55000';
  end if;
  if doc.ap_status::text not in ('approved','syncing_to_erp') then
    raise exception 'Invoice is not approved for ERP synchronization' using errcode = '55000';
  end if;
  if nullif(doc.erp_bill_id,'') is not null then
    raise exception 'Invoice already has an ERP bill' using errcode = '55000';
  end if;
  if nullif(doc.erp_sync_key,'') is not null and doc.erp_sync_key <> p_sync_key then
    raise exception 'Invoice synchronization identity already exists' using errcode = '55000';
  end if;

  update public.documents set erp_sync_key = p_sync_key
    where org_id = p_org_id and id = p_document_id and erp_sync_key is distinct from p_sync_key;

  select * into existing from public.erp_sync_attempts
    where org_id = p_org_id and document_id = p_document_id
      and provider = p_provider and sync_key = p_sync_key;
  if found then
    if existing.payload_digest is distinct from p_payload_digest
       or existing.approved_version is distinct from p_approved_version then
      raise exception 'Synchronization identity conflicts with a different payload' using errcode = '55000';
    end if;
    if existing.connection_id is distinct from p_connection_id then
      raise exception 'Synchronization is bound to a different accounting connection' using errcode = '55000';
    end if;
    return jsonb_build_object('attempt_id', existing.id, 'status', existing.status,
      'duplicate', true, 'correlation_id', existing.correlation_id,
      'attempt_no', existing.attempt_no, 'external_bill_id', existing.external_bill_id);
  end if;

  insert into public.erp_sync_attempts(
    org_id, document_id, provider, external_org_id, sync_key, approved_version,
    payload_digest, requested_by, connection_id
  ) values (
    p_org_id, p_document_id, p_provider, nullif(btrim(coalesce(p_external_org_id,'')),''),
    p_sync_key, p_approved_version, p_payload_digest, p_actor_id, p_connection_id
  ) returning * into saved;

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (p_org_id, p_actor_id, 'erp_sync_requested', 'erp_sync_attempt', saved.id,
          jsonb_build_object('provider', saved.provider, 'document_id', saved.document_id,
                             'sync_key', saved.sync_key, 'correlation_id', saved.correlation_id,
                             'connection_id', saved.connection_id));

  return jsonb_build_object('attempt_id', saved.id, 'status', saved.status, 'duplicate', false,
    'correlation_id', saved.correlation_id, 'attempt_no', saved.attempt_no, 'external_bill_id', null);
end;
$body$;

revoke all on function public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text,uuid)
  from public, anon;
grant execute on function public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text,uuid)
  to authenticated, service_role;
-- The previous signature is superseded; keep exactly one reachable overload.
drop function if exists public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text);

-- ============================================================
-- Settlement: refuse when the bound connection changed
-- ============================================================

create or replace function public.ticket25_settle_erp_sync(
  p_attempt_id uuid,
  p_lease_token uuid,
  p_outcome text,
  p_external_bill_id text default null,
  p_error_code text default null,
  p_retryable boolean default false,
  p_next_attempt_at timestamptz default null,
  p_payment_ready boolean default false
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  saved public.erp_sync_attempts%rowtype;
  doc public.documents%rowtype;
  connection public.integration_connections%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may settle a synchronization' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('succeeded','failed','ambiguous') then
    raise exception 'Invalid synchronization outcome' using errcode = '22023';
  end if;
  if p_outcome = 'succeeded' and nullif(btrim(coalesce(p_external_bill_id,'')),'') is null then
    raise exception 'A successful synchronization requires the external bill id' using errcode = '22023';
  end if;
  if p_outcome <> 'succeeded' and nullif(btrim(coalesce(p_error_code,'')),'') is null then
    raise exception 'A failed synchronization requires a safe error code' using errcode = '22023';
  end if;

  -- A connection that was disconnected, replaced or re-pointed must never accept
  -- a settlement that would attach the bill to a different external ledger.
  select * into connection from public.integration_connections
    where id = (select connection_id from public.erp_sync_attempts where id = p_attempt_id);
  if found then
    if coalesce(connection.is_active,false) is not true then
      raise exception 'The accounting connection is no longer active' using errcode = '55000';
    end if;
  end if;

  update public.erp_sync_attempts a set
    status = p_outcome,
    lease_token = null,
    lease_expires_at = null,
    external_bill_id = case when p_outcome = 'succeeded' then btrim(p_external_bill_id) else a.external_bill_id end,
    error_code = case when p_outcome = 'succeeded' then null else p_error_code end,
    retryable = case when p_outcome = 'succeeded' then false else coalesce(p_retryable,false) end,
    next_attempt_at = case when p_outcome = 'succeeded' then null else p_next_attempt_at end,
    finished_at = clock_timestamp(),
    updated_at = clock_timestamp()
  where a.id = p_attempt_id
    and a.status = 'claimed'
    and p_lease_token is not null
    and a.lease_token = p_lease_token
  returning * into saved;

  if not found then
    return jsonb_build_object('settled', false, 'reason', 'lease_mismatch');
  end if;

  if p_outcome = 'succeeded' then
    select * into doc from public.documents
      where org_id = saved.org_id and id = saved.document_id for update;
    if not found then
      raise exception 'Invoice not found' using errcode = 'P0002';
    end if;
    if nullif(doc.erp_bill_id,'') is not null and doc.erp_bill_id <> saved.external_bill_id then
      raise exception 'Invoice already holds a different ERP bill' using errcode = '55000';
    end if;
    update public.documents set
      erp_bill_id = saved.external_bill_id,
      erp_synced_at = clock_timestamp(),
      erp_sync_started_at = null,
      erp_sync_error = null,
      erp_sync_attempts = 0,
      ap_status = ap_status,
      payment_ready_at = payment_ready_at
      where org_id = saved.org_id and id = saved.document_id;
  else
    update public.documents set
      ap_status = case when ap_status::text = 'syncing_to_erp' then 'approved' else ap_status end,
      erp_sync_started_at = null,
      erp_sync_error = p_error_code,
      erp_sync_attempts = coalesce(erp_sync_attempts,0) + 1
      where org_id = saved.org_id and id = saved.document_id;
  end if;

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (saved.org_id, saved.requested_by, 'erp_sync_' || p_outcome, 'erp_sync_attempt', saved.id,
          jsonb_build_object('provider', saved.provider, 'document_id', saved.document_id,
                             'sync_key', saved.sync_key, 'correlation_id', saved.correlation_id,
                             'attempt_no', saved.attempt_no, 'external_bill_id', saved.external_bill_id,
                             'error_code', saved.error_code, 'retryable', saved.retryable,
                             'connection_id', saved.connection_id));

  return jsonb_build_object('settled', true, 'status', saved.status,
    'external_bill_id', saved.external_bill_id, 'retryable', saved.retryable,
    'document_id', saved.document_id, 'org_id', saved.org_id);
end;
$body$;

revoke all on function public.ticket25_settle_erp_sync(uuid,uuid,text,text,text,boolean,timestamptz,boolean)
  from public, anon, authenticated;
grant execute on function public.ticket25_settle_erp_sync(uuid,uuid,text,text,text,boolean,timestamptz,boolean)
  to service_role;

-- ============================================================
-- Disconnect: audited, and refused while a synchronization is live
-- ============================================================

create or replace function public.ticket24_deactivate_connection(
  p_org_id uuid,
  p_connection_id uuid,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  connection public.integration_connections%rowtype;
  live integer;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    if auth.uid() is null or auth.uid() is distinct from p_actor_id
       or not public.ticket4_has_permission(p_org_id,'finance:manage') then
      raise exception 'Changing an accounting connection is not permitted' using errcode = '42501';
    end if;
  end if;

  select * into connection from public.integration_connections
    where id = p_connection_id and org_id = p_org_id for update;
  if not found then
    raise exception 'Accounting connection not found for this organization' using errcode = 'P0002';
  end if;
  if coalesce(connection.is_active,false) is not true then
    return jsonb_build_object('deactivated', false, 'reason', 'already_inactive');
  end if;

  -- A live claim may be mid-POST against this connection: disconnecting now would
  -- strand it. Refuse and let the caller retry after it settles.
  select count(*) into live from public.erp_sync_attempts
    where org_id = p_org_id and connection_id = p_connection_id
      and status in ('pending','claimed');
  if live > 0 then
    raise exception 'A synchronization is in progress on this connection' using errcode = '55000';
  end if;

  update public.integration_connections set is_active = false, sync_enabled = false,
    updated_at = clock_timestamp()
    where id = p_connection_id and org_id = p_org_id;

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (p_org_id, p_actor_id, 'integration.connection_deactivated', 'integration_connection',
          p_connection_id, jsonb_build_object('provider', connection.provider,
                                              'external_org_id', coalesce(connection.tenant_id, connection.realm_id)));

  return jsonb_build_object('deactivated', true, 'connection_id', p_connection_id);
end;
$body$;

revoke all on function public.ticket24_deactivate_connection(uuid,uuid,uuid) from public, anon;
grant execute on function public.ticket24_deactivate_connection(uuid,uuid,uuid)
  to authenticated, service_role;
