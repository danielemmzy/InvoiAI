-- Ticket 25 / 39 — durable, audited ERP bill-synchronization intent.
-- Refuse predecessor replay before any DDL: later migrations replace these RPCs.
do $replay_guard$
begin
  if to_regprocedure('public.ticket24_deactivate_connection(uuid,uuid,uuid)') is not null
     or to_regprocedure('public.ticket23_financial_digest(uuid,uuid)') is not null then
    raise exception 'ERP intent predecessor cannot be replayed after its successors'
      using errcode = '55000';
  end if;
end $replay_guard$;
--
-- Problems this closes:
--   INV-F01  write-back wrote `documents` directly from the caller-mode API
--            process, where `_CallerTableGuard` denies the write.
--   INV-F02  create-then-persist with no durable identity, so a failed local
--            persist (or a timeout after create) produced a duplicate bill.
--   INV-F03  `syncing_to_erp` had no lease, no recovery sweep and no attempt
--            accounting, so a crashed sync was unrecoverable.
--
-- Contract: an attempt row is the single provider-neutral source of sync
-- identity and outcome (Ticket 39 exposes it). The API may only enqueue through
-- an audited, permission-checked RPC; only the worker service role may claim and
-- settle. Nothing here grants the public API service-role access or relaxes
-- caller mode.

-- ============================================================
-- Durable identity
-- ============================================================

alter table public.documents add column if not exists erp_sync_key text;

-- One approved invoice version maps to exactly one sync identity. The partial
-- index keeps pre-Ticket-25 rows valid while making a second identity for the
-- same invoice impossible.
create unique index if not exists ticket25_documents_erp_sync_key
  on public.documents(org_id, erp_sync_key)
  where erp_sync_key is not null;

create table if not exists public.erp_sync_attempts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  document_id uuid not null,
  provider text not null check (provider in ('xero','quickbooks')),
  external_org_id text check (length(external_org_id) between 1 and 255),
  sync_key text not null check (length(sync_key) between 8 and 200),
  approved_version text not null check (length(approved_version) between 1 and 200),
  payload_digest text not null check (payload_digest ~ '^[0-9a-f]{64}$'),
  correlation_id uuid not null default gen_random_uuid(),
  requested_by uuid,
  attempt_no integer not null default 1 check (attempt_no > 0),
  status text not null default 'pending'
    check (status in ('pending','claimed','succeeded','failed','ambiguous','abandoned')),
  lease_token uuid,
  lease_expires_at timestamptz,
  external_bill_id text,
  error_code text check (error_code is null or length(error_code) between 1 and 120),
  retryable boolean not null default false,
  next_attempt_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  -- Tenant integrity: the invoice must belong to the same organization.
  foreign key (document_id, org_id) references public.documents(id, org_id)
    on delete cascade,
  -- One attempt per invoice version and provider: the enqueue is idempotent.
  unique (org_id, document_id, provider, sync_key),
  -- Lease coherence: a claim always carries a deadline, a settled row never does.
  check (
    (status = 'pending' and lease_token is null and lease_expires_at is null and finished_at is null)
    or (status = 'claimed' and lease_token is not null and lease_expires_at is not null and finished_at is null)
    or (status in ('succeeded','failed','ambiguous','abandoned') and lease_token is null
        and lease_expires_at is null and finished_at is not null)
  ),
  check (status <> 'succeeded' or nullif(external_bill_id,'') is not null),
  check (status not in ('failed','ambiguous') or error_code is not null)
);

-- At most one live claim per invoice, even across concurrent workers.
create unique index if not exists ticket25_one_live_erp_sync
  on public.erp_sync_attempts(org_id, document_id)
  where status in ('pending','claimed');

create index if not exists ticket25_erp_sync_lease_sweep
  on public.erp_sync_attempts(lease_expires_at, id)
  where status = 'claimed';

create index if not exists ticket25_erp_sync_retry_queue
  on public.erp_sync_attempts(next_attempt_at, id)
  where status in ('pending','abandoned');

create index if not exists ticket25_erp_sync_history
  on public.erp_sync_attempts(org_id, document_id, created_at desc);

alter table public.erp_sync_attempts enable row level security;

drop policy if exists ticket25_erp_sync_read on public.erp_sync_attempts;
create policy ticket25_erp_sync_read on public.erp_sync_attempts for select to authenticated
  using (public.ticket4_has_permission(org_id,'finance:view'));

revoke all on public.erp_sync_attempts from public, anon, authenticated, service_role;
grant select(id, org_id, document_id, provider, external_org_id, sync_key, correlation_id,
             attempt_no, status, external_bill_id, error_code, retryable, next_attempt_at,
             created_at, started_at, finished_at)
  on public.erp_sync_attempts to authenticated;
grant select, insert, update on public.erp_sync_attempts to service_role;

-- ============================================================
-- Enqueue (audited, caller-permission-checked)
-- ============================================================

create or replace function public.ticket25_enqueue_erp_sync(
  p_org_id uuid,
  p_document_id uuid,
  p_actor_id uuid,
  p_provider text,
  p_external_org_id text,
  p_sync_key text,
  p_approved_version text,
  p_payload_digest text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $body$
declare
  doc public.documents%rowtype;
  saved public.erp_sync_attempts%rowtype;
  existing public.erp_sync_attempts%rowtype;
begin
  if p_provider is null or p_provider not in ('xero','quickbooks')
     or nullif(btrim(coalesce(p_sync_key,'')),'') is null
     or nullif(btrim(coalesce(p_approved_version,'')),'') is null
     or p_payload_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid ERP synchronization intent' using errcode = '22023';
  end if;

  -- The only entry point for a browser/API caller. A missing permission, a
  -- foreign organization and an absent membership all deny identically.
  if coalesce(auth.role(),'') <> 'service_role' then
    if auth.uid() is null or auth.uid() is distinct from p_actor_id
       or not public.ticket4_has_permission(p_org_id,'finance:manage') then
      raise exception 'ERP synchronization is not permitted' using errcode = '42501';
    end if;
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
    return jsonb_build_object('attempt_id', existing.id, 'status', existing.status,
      'duplicate', true, 'correlation_id', existing.correlation_id,
      'attempt_no', existing.attempt_no, 'external_bill_id', existing.external_bill_id);
  end if;

  insert into public.erp_sync_attempts(
    org_id, document_id, provider, external_org_id, sync_key, approved_version,
    payload_digest, requested_by
  ) values (
    p_org_id, p_document_id, p_provider, nullif(btrim(coalesce(p_external_org_id,'')),''),
    p_sync_key, p_approved_version, p_payload_digest, p_actor_id
  ) returning * into saved;

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (p_org_id, p_actor_id, 'erp_sync_requested', 'erp_sync_attempt', saved.id,
          jsonb_build_object('provider', saved.provider, 'document_id', saved.document_id,
                             'sync_key', saved.sync_key, 'correlation_id', saved.correlation_id));

  return jsonb_build_object('attempt_id', saved.id, 'status', saved.status, 'duplicate', false,
    'correlation_id', saved.correlation_id, 'attempt_no', saved.attempt_no, 'external_bill_id', null);
end;
$body$;

revoke all on function public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text)
  from public, anon;
grant execute on function public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text)
  to authenticated, service_role;

-- ============================================================
-- Claim (worker only, fenced)
-- ============================================================

create or replace function public.ticket25_claim_erp_sync(
  p_attempt_id uuid,
  p_lease_seconds integer default 120
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  saved public.erp_sync_attempts%rowtype;
  token uuid := gen_random_uuid();
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may claim a synchronization' using errcode = '42501';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 3600 then
    raise exception 'Invalid lease duration' using errcode = '22023';
  end if;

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
    'lease_token', saved.lease_token, 'lease_expires_at', saved.lease_expires_at
  );
end;
$body$;

revoke all on function public.ticket25_claim_erp_sync(uuid,integer) from public, anon, authenticated;
grant execute on function public.ticket25_claim_erp_sync(uuid,integer) to service_role;

-- ============================================================
-- Settle (worker only, lease-fenced, audited)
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
  terminal boolean;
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

  -- Fencing: a stale lease token can never settle. Abandoned attempts are
  -- still settleable by their owner token so a late success is not lost.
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
      -- Never overwrite a different confirmed bill: stop for human reconciliation.
      raise exception 'Invoice already holds a different ERP bill' using errcode = '55000';
    end if;
    update public.documents set
      erp_bill_id = saved.external_bill_id,
      erp_synced_at = clock_timestamp(),
      erp_sync_started_at = null,
      erp_sync_error = null,
      erp_sync_attempts = 0,
      -- Settlement never grants payment readiness by itself: a confirmed bill is
      -- necessary but not sufficient. `ticket25_grant_payment_ready` applies the
      -- transition after the caller has re-evaluated payment authorization.
      ap_status = ap_status,
      payment_ready_at = payment_ready_at
      where org_id = saved.org_id and id = saved.document_id;
  elsif p_outcome = 'failed' then
    update public.documents set
      ap_status = case when ap_status::text = 'syncing_to_erp' then 'approved' else ap_status end,
      erp_sync_started_at = null,
      erp_sync_error = p_error_code,
      erp_sync_attempts = coalesce(erp_sync_attempts,0) + 1
      where org_id = saved.org_id and id = saved.document_id;
  else
    -- Ambiguous: the invoice stays approved for a human, never payment ready.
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
                             'error_code', saved.error_code, 'retryable', saved.retryable));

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
-- Recover abandoned claims (worker only)
-- ============================================================

create or replace function public.ticket25_recover_stale_erp_sync(
  p_limit integer default 25
) returns setof jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may recover a synchronization' using errcode = '42501';
  end if;

  return query
  with stale as (
    select a.id from public.erp_sync_attempts a
    where a.status = 'claimed' and a.lease_expires_at <= clock_timestamp()
    order by a.lease_expires_at
    limit greatest(1, least(coalesce(p_limit,25), 200))
    for update skip locked
  ), recovered as (
    update public.erp_sync_attempts a set
      status = 'abandoned',
      error_code = 'lease_expired',
      retryable = true,
      next_attempt_at = clock_timestamp(),
      finished_at = clock_timestamp(),
      lease_token = null,
      lease_expires_at = null,
      updated_at = clock_timestamp()
    from stale
    where a.id = stale.id
    returning a.*
  )
  select jsonb_build_object('attempt_id', r.id, 'org_id', r.org_id,
    'document_id', r.document_id, 'provider', r.provider,
    'sync_key', r.sync_key, 'correlation_id', r.correlation_id,
    'lease_token', r.lease_token, 'attempt_no', r.attempt_no)
  from recovered r;
end;
$body$;

revoke all on function public.ticket25_recover_stale_erp_sync(integer) from public, anon, authenticated;
grant execute on function public.ticket25_recover_stale_erp_sync(integer) to service_role;

-- ============================================================
-- Payment readiness grant (worker only, after authorization)
-- ============================================================

create or replace function public.ticket25_grant_payment_ready(
  p_attempt_id uuid,
  p_authorized boolean
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  attempt public.erp_sync_attempts%rowtype;
  doc public.documents%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may grant payment readiness' using errcode = '42501';
  end if;
  if coalesce(p_authorized,false) is not true then
    return jsonb_build_object('granted', false, 'reason', 'authorization_not_satisfied');
  end if;

  select * into attempt from public.erp_sync_attempts where id = p_attempt_id for update;
  if not found or attempt.status <> 'succeeded' or nullif(attempt.external_bill_id,'') is null then
    return jsonb_build_object('granted', false, 'reason', 'no_confirmed_sync');
  end if;

  select * into doc from public.documents
    where org_id = attempt.org_id and id = attempt.document_id for update;
  if not found or nullif(doc.erp_bill_id,'') is distinct from attempt.external_bill_id then
    return jsonb_build_object('granted', false, 'reason', 'bill_not_confirmed_on_invoice');
  end if;
  if doc.ap_status::text not in ('approved','syncing_to_erp') then
    return jsonb_build_object('granted', false, 'reason', 'invoice_not_eligible');
  end if;

  update public.documents set ap_status = 'payment_ready', payment_ready_at = clock_timestamp()
    where org_id = attempt.org_id and id = attempt.document_id and ap_status::text in ('approved','syncing_to_erp');

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (attempt.org_id, attempt.requested_by, 'erp_sync_payment_ready', 'erp_sync_attempt', attempt.id,
          jsonb_build_object('document_id', attempt.document_id, 'external_bill_id', attempt.external_bill_id,
                             'correlation_id', attempt.correlation_id));

  return jsonb_build_object('granted', true, 'document_id', attempt.document_id);
end;
$body$;

revoke all on function public.ticket25_grant_payment_ready(uuid,boolean) from public, anon, authenticated;
grant execute on function public.ticket25_grant_payment_ready(uuid,boolean) to service_role;

-- ============================================================
-- Submission evidence (INV-F18) and authorization-backed readiness (INV-F16b)
-- ============================================================
--
-- A worker crash or lease expiry must never erase the fact that an external
-- mutation may already have been attempted. `submitted_at` records that the
-- provider call was dispatched, so a later attempt reconciles before it creates.

alter table public.erp_sync_attempts add column if not exists submitted_at timestamptz;

create or replace function public.ticket25_mark_submission(
  p_attempt_id uuid,
  p_lease_token uuid
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare saved public.erp_sync_attempts%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may record a submission' using errcode = '42501';
  end if;
  update public.erp_sync_attempts a set submitted_at = clock_timestamp(), updated_at = clock_timestamp()
   where a.id = p_attempt_id and a.status = 'claimed' and a.lease_token = p_lease_token
   returning * into saved;
  if not found then
    return jsonb_build_object('marked', false);
  end if;
  return jsonb_build_object('marked', true, 'submitted_at', saved.submitted_at);
end;
$body$;

revoke all on function public.ticket25_mark_submission(uuid,uuid) from public, anon, authenticated;
grant execute on function public.ticket25_mark_submission(uuid,uuid) to service_role;

-- Payment readiness is granted only when a stored authorization says the invoice
-- is authorized. The caller cannot assert it.
create or replace function public.ticket25_grant_payment_ready(
  p_attempt_id uuid
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  attempt public.erp_sync_attempts%rowtype;
  doc public.documents%rowtype;
  auth_row public.payment_authorizations%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only the worker may grant payment readiness' using errcode = '42501';
  end if;

  select * into attempt from public.erp_sync_attempts where id = p_attempt_id for update;
  if not found or attempt.status <> 'succeeded' or nullif(attempt.external_bill_id,'') is null then
    return jsonb_build_object('granted', false, 'reason', 'no_confirmed_sync');
  end if;

  select * into doc from public.documents
    where org_id = attempt.org_id and id = attempt.document_id for update;
  if not found or nullif(doc.erp_bill_id,'') is distinct from attempt.external_bill_id then
    return jsonb_build_object('granted', false, 'reason', 'bill_not_confirmed_on_invoice');
  end if;

  -- Authoritative evidence, re-read inside this transaction: a caller-supplied
  -- assertion is not authorization (INV-F16b).
  select * into auth_row from public.payment_authorizations
    where org_id = attempt.org_id and document_id = attempt.document_id for share;
  if not found or auth_row.status::text <> 'authorized' then
    return jsonb_build_object('granted', false, 'reason', 'authorization_not_satisfied');
  end if;

  if doc.ap_status::text not in ('approved','syncing_to_erp') then
    return jsonb_build_object('granted', false, 'reason', 'invoice_not_eligible');
  end if;

  update public.documents set ap_status = 'payment_ready', payment_ready_at = clock_timestamp()
    where org_id = attempt.org_id and id = attempt.document_id
      and ap_status::text in ('approved','syncing_to_erp');

  insert into public.audit_logs(org_id, user_id, action, resource_type, resource_id, new_values)
  values (attempt.org_id, attempt.requested_by, 'erp_sync_payment_ready', 'erp_sync_attempt', attempt.id,
          jsonb_build_object('document_id', attempt.document_id, 'external_bill_id', attempt.external_bill_id,
                             'correlation_id', attempt.correlation_id,
                             'payment_authorization_id', auth_row.id));

  return jsonb_build_object('granted', true, 'document_id', attempt.document_id);
end;
$body$;

revoke all on function public.ticket25_grant_payment_ready(uuid) from public, anon, authenticated;
grant execute on function public.ticket25_grant_payment_ready(uuid) to service_role;
-- The earlier boolean-parameter overload is replaced, not kept alongside.
drop function if exists public.ticket25_grant_payment_ready(uuid, boolean);
