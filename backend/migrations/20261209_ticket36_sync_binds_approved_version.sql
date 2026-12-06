-- Ticket 23/25 / INV-F36 — the synchronization intent is bound to the exact
-- financial version that was approved.
--
-- `BillSyncWorker` re-derived the digest after building the payload and refused a
-- changed version, but that check ran in a separate transaction from the enqueue.
-- A material edit committed in that interval was synchronized under an approval
-- that never covered it.
--
-- `ticket25_enqueue_erp_sync` now, inside its own transaction and under the
-- document row lock:
--   1. requires a recorded approval version (legacy NULL fails closed),
--   2. recomputes the canonical digest of the record and requires it to still
--      equal the approved version, so an edit committed after the worker's read
--      is refused rather than submitted.
--
-- `p_approved_version` remains the payload/sync identity recorded on the
-- attempt; it is not the authorization. The authorization is the document's
-- stored version, which a caller cannot substitute.
--
-- This replaces the connection-bound signature (20261205_ticket24_connection_binding.sql)
-- and keeps exactly one reachable overload. Depends on
-- 20261208_ticket23_atomic_approval.sql (ticket23_financial_digest).

drop function if exists public.ticket25_enqueue_erp_sync(uuid,uuid,uuid,text,text,text,text,text);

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
  current_version text;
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

  -- Approval evidence must name this exact record. A NULL version is a legacy
  -- approval whose authorization was never recorded: it fails closed and must be
  -- reauthorized rather than being annotated with a derived digest.
  if nullif(btrim(coalesce(doc.approved_financial_version,'')),'') is null then
    raise exception 'Invoice approval has no recorded financial version; reauthorize it'
      using errcode = '55000';
  end if;
  current_version := public.ticket23_financial_digest(p_org_id, p_document_id);
  if current_version is distinct from doc.approved_financial_version then
    raise exception 'Invoice changed after approval; reapproval is required'
      using errcode = '55000';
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
