-- No approved disposal policy exists. Archive remains a metadata operation;
-- neither archival, age, nor the absence of known dependencies permits purge.
create or replace function public.ticket5_deny_document_purge()
returns trigger language plpgsql set search_path = pg_catalog as $body$
begin
    raise exception 'Document purge requires an approved disposal workflow' using errcode = '55000';
end;
$body$;
revoke all on function public.ticket5_deny_document_purge() from public, anon, authenticated, service_role;

drop trigger if exists ticket5_deny_document_delete on public.documents;
create trigger ticket5_deny_document_delete
before delete on public.documents for each row execute function public.ticket5_deny_document_purge();
drop trigger if exists ticket5_deny_document_truncate on public.documents;
create trigger ticket5_deny_document_truncate
before truncate on public.documents for each statement execute function public.ticket5_deny_document_purge();

-- Keep committed storage, approval and audit references intact. No known
-- application path replaces the document identity or file key after intake.
drop trigger if exists ticket5_deny_document_reference_change on public.documents;
create trigger ticket5_deny_document_reference_change
before update on public.documents for each row
when (old.id is distinct from new.id or old.org_id is distinct from new.org_id or old.file_url is distinct from new.file_url)
execute function public.ticket5_deny_document_purge();

create index if not exists ticket5_documents_file_url_idx on public.documents using hash (file_url);

-- Do not reactivate an archived document through the old metadata-only
-- write. A future recovery flow must establish object integrity and state.
create or replace function public.ticket5_require_verified_document_recovery()
returns trigger language plpgsql set search_path = pg_catalog as $body$
begin
    raise exception 'Document recovery requires a verified restore workflow' using errcode = '55000';
end;
$body$;
revoke all on function public.ticket5_require_verified_document_recovery() from public, anon, authenticated, service_role;

drop trigger if exists ticket5_deny_unverified_document_recovery on public.documents;
create trigger ticket5_deny_unverified_document_recovery
before update on public.documents for each row
when (old.is_archived is true and new.is_archived is distinct from true)
execute function public.ticket5_require_verified_document_recovery();

-- The SDK may use a privileged role. Inspect committed references from the
-- database trigger, not a caller's RLS-filtered SELECT or a queue message.
create or replace function public.ticket5_guard_retained_object()
returns trigger language plpgsql security definer set search_path = pg_catalog as $body$
begin
    if tg_op = 'TRUNCATE' then
        if exists (select 1 from storage.objects o join public.documents d on d.file_url = o.name
                   where o.bucket_id = 'documents') then
            raise exception 'Retained document object cannot be changed' using errcode = '55000';
        end if;
        return null;
    end if;
    if old.bucket_id = 'documents' and exists (
        select 1 from public.documents d where d.file_url = old.name
    ) then
        raise exception 'Retained document object cannot be changed' using errcode = '55000';
    end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$body$;
revoke all on function public.ticket5_guard_retained_object() from public, anon, authenticated, service_role;

drop trigger if exists ticket5_guard_retained_object_change on storage.objects;
create trigger ticket5_guard_retained_object_change
before delete or update on storage.objects for each row execute function public.ticket5_guard_retained_object();
drop trigger if exists ticket5_guard_retained_object_truncate on storage.objects;
create trigger ticket5_guard_retained_object_truncate
before truncate on storage.objects for each statement execute function public.ticket5_guard_retained_object();

-- Multiple independent matters can protect the same record. Hold IDs are
-- document-scoped retry keys; released holds remain as tombstones and cannot
-- be reopened or mistaken for a newer hold by a delayed request.
create table if not exists public.document_legal_holds (
    document_id uuid not null,
    org_id uuid not null,
    hold_id uuid not null,
    placed_at timestamptz not null,
    placed_by uuid not null,
    placed_reason text not null,
    released_at timestamptz,
    released_by uuid,
    released_reason text,
    primary key (document_id, hold_id),
    foreign key (document_id, org_id) references public.documents(id, org_id) on delete restrict,
    check ((released_at is null and released_by is null and released_reason is null) or
           (released_at is not null and released_by is not null and released_reason is not null))
);
alter table public.document_legal_holds enable row level security;
revoke all on public.document_legal_holds from public, anon, authenticated, service_role;

create or replace function public.ticket5_set_document_legal_hold(
    p_org_id uuid, p_document_id uuid, p_actor_id uuid, p_hold_id uuid, p_held boolean, p_reason text
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $body$
declare
    actor public.org_members%rowtype;
    existing public.document_legal_holds%rowtype;
    result jsonb;
    event text;
    reason text := btrim(p_reason);
begin
    -- Deliberately narrower than delegated document editing. Legal holds
    -- need a current owner/admin with document deletion authority and MFA.
    if auth.role() is distinct from 'authenticated' or auth.uid() is null or auth.uid() is distinct from p_actor_id then
        raise exception 'Not authorized' using errcode = '42501';
    end if;
    select * into actor from public.org_members
    where org_id = p_org_id and user_id = p_actor_id and is_active for share;
    if not found or actor.role::text not in ('owner', 'admin') then
        raise exception 'Not authorized' using errcode = '42501';
    end if;
    perform 1 from public.organization_roles where org_id = p_org_id and id = actor.access_role_id for share;
    perform public.ticket4_assert_caller(p_actor_id, p_org_id, 'documents:delete', true);

    if p_hold_id is null or p_held is null or reason is null or reason !~ '[^[:space:]]' or length(reason) > 1000 then
        raise exception 'Legal hold ID, state, and reason required' using errcode = '22023';
    end if;
    -- Serialize hold changes on the parent and recheck MFA after waiting.
    perform 1 from public.documents where org_id = p_org_id and id = p_document_id for update;
    if not found then return null; end if;
    perform public.ticket4_assert_caller(p_actor_id, p_org_id, 'documents:delete', true);

    select * into existing from public.document_legal_holds
    where org_id = p_org_id and document_id = p_document_id and hold_id = p_hold_id;
    result := jsonb_build_object('org_id', p_org_id, 'document_id', p_document_id, 'hold_id', p_hold_id, 'held', p_held);
    if p_held then
        if found then
            if existing.released_at is null and existing.placed_reason = reason then return result; end if;
            raise exception 'Legal hold state conflict' using errcode = '55000';
        end if;
        insert into public.document_legal_holds(document_id,org_id,hold_id,placed_at,placed_by,placed_reason)
        values (p_document_id,p_org_id,p_hold_id,clock_timestamp(),p_actor_id,reason);
        event := 'document.legal_hold_placed';
    else
        if not found then return null; end if;
        if existing.released_at is not null then
            if existing.released_reason = reason then return result; end if;
            raise exception 'Legal hold state conflict' using errcode = '55000';
        end if;
        update public.document_legal_holds set released_at = clock_timestamp(), released_by = p_actor_id, released_reason = reason
        where org_id = p_org_id and document_id = p_document_id and hold_id = p_hold_id;
        event := 'document.legal_hold_released';
    end if;
    if not found then raise exception 'Legal hold state was not saved'; end if;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values (p_org_id,p_actor_id,event,'document',p_document_id,
        jsonb_build_object('hold_id',p_hold_id,'held',not p_held),
        jsonb_build_object('hold_id',p_hold_id,'held',p_held,'reason',reason),false);
    if not found then raise exception 'Legal hold audit was not saved'; end if;
    return result;
end;
$body$;
revoke all on function public.ticket5_set_document_legal_hold(uuid,uuid,uuid,uuid,boolean,text)
from public, anon, authenticated, service_role;
grant execute on function public.ticket5_set_document_legal_hold(uuid,uuid,uuid,uuid,boolean,text) to authenticated;
