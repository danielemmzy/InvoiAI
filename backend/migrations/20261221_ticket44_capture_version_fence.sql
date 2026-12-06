-- Ticket 44 — fence the OCR capture write, not just the check before it.
--
-- The OCR pipeline reads a document, checks whether a person has corrected the capture or
-- whether the record has become financially authoritative, and only then writes the
-- extraction. A check followed by a write is not enough: a human correction (or an
-- approval) can commit in the window between them, and the extraction then overwrites
-- reviewed or approved values.
--
-- Two pieces close the window:
--
--   * `documents.capture_version` increments every time a human capture correction is
--     audited. The increment is done by a trigger on the audit trail rather than inside the
--     correction function, so a future redefinition of that function cannot lose the fence
--     (`20261202_ticket4_zzz_document_capture_audit.sql` writes the audit row).
--   * The extraction write is then a single conditional UPDATE: it succeeds only while the
--     version it read still stands, so a correction that landed in between makes the write
--     a no-op instead of a silent overwrite.
--
-- The approved-record check stays in the writer as well; it is the same statement's filter,
-- which is what makes it race-free rather than advisory.

alter table public.documents
  add column if not exists capture_version integer not null default 0;

comment on column public.documents.capture_version is
  'Increments on every audited human capture correction; OCR writes are conditional on it '
  '(ticket 44).';

create or replace function public.ticket44_bump_capture_version()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $body$
begin
    if new.resource_type = 'document'
       and new.action = 'document.capture_edited'
       and new.resource_id is not null then
        -- Only a real row id: the audit trail also carries non-document resources.
        begin
            update public.documents
               set capture_version = capture_version + 1
             where id = new.resource_id::uuid;
        exception when invalid_text_representation then
            null;
        end;
    end if;
    return null;
end;
$body$;

-- Trigger functions are invoked by the trigger machinery, never by a caller: match the
-- grant convention of every other guard function in this schema.
revoke all on function public.ticket44_bump_capture_version() from public, anon, authenticated, service_role;

drop trigger if exists audit_logs_capture_version on public.audit_logs;
create trigger audit_logs_capture_version
  after insert on public.audit_logs
  for each row
  when (new.resource_type = 'document' and new.action = 'document.capture_edited')
  execute function public.ticket44_bump_capture_version();

comment on function public.ticket44_bump_capture_version() is
  'Bumps documents.capture_version when a human capture correction is audited (ticket 44).';

-- The header write is fenced by `capture_version` (above). The extracted *line items* are
-- replaced afterwards and were not: a correction committing between the two writes kept its
-- header but lost its lines. This function performs the replacement under the same fence,
-- with the document row locked, so the material write — header and children — is protected by
-- one atomic decision.
create or replace function public.ticket44_replace_capture_lines(
  p_org_id uuid,
  p_document_id uuid,
  p_expected_version integer,
  p_lines jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  doc public.documents%rowtype;
  saved integer := 0;
  line jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the capture pipeline may replace extracted lines' using errcode = '42501';
  end if;

  select * into doc from public.documents
   where id = p_document_id and org_id = p_org_id for update;
  if not found then
    return jsonb_build_object('stored', false, 'reason', 'document_missing');
  end if;

  if doc.capture_version <> p_expected_version then
    return jsonb_build_object('stored', false, 'reason', 'superseded_capture');
  end if;

  if coalesce(doc.ap_enabled, false)
     and doc.ap_status::text in ('approved', 'syncing_to_erp', 'payment_ready', 'paid', 'reconciled') then
    return jsonb_build_object('stored', false, 'reason', 'settled_record');
  end if;

  if p_lines is not null and jsonb_typeof(p_lines) = 'array' then
    delete from public.document_line_items
     where document_id = p_document_id and org_id = p_org_id;
    for line in select * from jsonb_array_elements(p_lines) loop
      insert into public.document_line_items(
        document_id, org_id, description, quantity, unit_price, amount)
      values (
        p_document_id,
        p_org_id,
        nullif(line->>'description', ''),
        nullif(line->>'quantity', '')::numeric,
        nullif(line->>'unit_price', '')::numeric,
        nullif(line->>'amount', '')::numeric);
      saved := saved + 1;
    end loop;
  end if;

  return jsonb_build_object('stored', true, 'lines', saved);
end;
$body$;

revoke all on function public.ticket44_replace_capture_lines(uuid, uuid, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.ticket44_replace_capture_lines(uuid, uuid, integer, jsonb)
  to service_role;

comment on function public.ticket44_replace_capture_lines(uuid, uuid, integer, jsonb) is
  'Replaces extracted line items only while the capture version a run read still stands, so '
  'a human correction or an approval cannot lose its children (ticket 44).';

-- Header and children as one write.
--
-- `ticket44_replace_capture_lines` closes the *staleness* window on the line items, but the
-- header UPDATE and the line replacement are still two statements: a failure between them
-- leaves a document whose amounts are the new extraction and whose lines are the previous
-- one. Nothing about a background process should be able to produce that record.
--
-- This function performs both under one row lock and one version check, so the material
-- capture — the financially relevant header fields plus the lines they summarise — is either
-- wholly the new extraction or wholly the previous one.
create or replace function public.ticket44_persist_capture(
  p_org_id uuid,
  p_document_id uuid,
  p_expected_version integer,
  p_header jsonb,
  p_lines jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $body$
declare
  doc public.documents%rowtype;
  saved integer := 0;
  line jsonb;
  target_columns text;
  source_columns text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the capture pipeline may persist an extraction'
      using errcode = '42501';
  end if;

  select * into doc from public.documents
   where id = p_document_id and org_id = p_org_id for update;
  if not found then
    return jsonb_build_object('stored', false, 'reason', 'document_missing');
  end if;

  if doc.capture_version <> p_expected_version then
    return jsonb_build_object('stored', false, 'reason', 'superseded_capture');
  end if;

  if coalesce(doc.ap_enabled, false)
     and doc.ap_status::text in ('approved', 'syncing_to_erp', 'payment_ready', 'paid', 'reconciled') then
    return jsonb_build_object('stored', false, 'reason', 'settled_record');
  end if;

  if p_header is not null and jsonb_typeof(p_header) = 'object' then
    -- Only columns that exist are touched, so a payload key the schema does not carry can
    -- never turn a background write into an error, and the tenant/identity columns are
    -- excluded from a pipeline write by construction.
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into p_header
      from jsonb_each(p_header)
     where key in (
       select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'documents'
          and column_name not in ('id', 'org_id', 'created_at', 'created_by'));

    select string_agg(format('%I', key), ', ' order by key),
           string_agg(format('r.%I', key), ', ' order by key)
      into target_columns, source_columns
      from jsonb_each(p_header);

    if target_columns is not null then
      execute format(
        'update public.documents set (%s) = '
        '(select %s from jsonb_populate_record(null::public.documents, $1) r) '
        'where id = $2 and org_id = $3',
        target_columns, source_columns)
        using p_header, p_document_id, p_org_id;
    end if;
  end if;

  if p_lines is not null and jsonb_typeof(p_lines) = 'array' then
    delete from public.document_line_items
     where document_id = p_document_id and org_id = p_org_id;
    for line in select * from jsonb_array_elements(p_lines) loop
      insert into public.document_line_items(
        document_id, org_id, description, quantity, unit_price, amount)
      values (
        p_document_id, p_org_id,
        nullif(line->>'description', ''),
        nullif(line->>'quantity', '')::numeric,
        nullif(line->>'unit_price', '')::numeric,
        nullif(line->>'amount', '')::numeric);
      saved := saved + 1;
    end loop;
  end if;

  -- A successful capture is itself a new version. Without this, two extraction workers that
  -- both read version N are both "current", and the later write silently replaces the earlier
  -- one even when it started from staler input (INV-F101). Bumping here makes the fence
  -- first-writer-wins per version: a run that read the old version is refused once another
  -- run has written.
  update public.documents
     set capture_version = capture_version + 1
   where id = p_document_id and org_id = p_org_id;

  return jsonb_build_object('stored', true, 'lines', saved);
end;
$body$;

revoke all on function public.ticket44_persist_capture(uuid, uuid, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.ticket44_persist_capture(uuid, uuid, integer, jsonb, jsonb)
  to service_role;

comment on function public.ticket44_persist_capture(uuid, uuid, integer, jsonb, jsonb) is
  'Persists an extraction header and its line items in one fenced statement, so a capture '
  'cannot be half new and half previous (ticket 44).';
