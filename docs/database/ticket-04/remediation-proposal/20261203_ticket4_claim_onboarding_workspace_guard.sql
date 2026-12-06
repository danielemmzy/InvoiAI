-- DRAFT ONLY: separate Ticket 4 remediation; NOT approved for staging execution.
-- Do not add to the approved 31-file package or replay migration 13.
-- Expected predecessor is the exact halted SQL-language function. Preserve its
-- OID, owner and ACL through CREATE OR REPLACE; do not broaden any privilege.
begin;

do $precondition$
begin
    if not exists (
        select 1
        from pg_catalog.pg_proc p
        join pg_catalog.pg_language l on l.oid = p.prolang
        where p.oid = pg_catalog.to_regprocedure('public.claim_onboarding_workspace(uuid)')
          and l.lanname = 'sql'
          and p.prosecdef
          and not p.proisstrict
          and p.provolatile = 'v'
          and p.proparallel = 'u'
          and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
          and pg_catalog.md5(p.prosrc) = 'd9d3585875152e4e4747b3f311b78f4b'
          and p.proconfig = array['search_path=public, pg_temp']::text[]
          and p.proacl::text = '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'
    ) then
        raise exception 'Unexpected claim_onboarding_workspace predecessor'
            using errcode = '55000';
    end if;
end;
$precondition$;

create or replace function public.claim_onboarding_workspace(p_user_id uuid)
returns uuid
language plpgsql
volatile
called on null input
parallel unsafe
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
    v_workspace_id uuid;
begin
    -- Explicitly retain trusted service-role calls without a JWT user subject.
    if auth.role() is distinct from 'service_role' then
        if auth.role() is distinct from 'authenticated'
           or auth.uid() is null
           or p_user_id is null
           or auth.uid() is distinct from p_user_id then
            raise exception 'Not authorized' using errcode = '42501';
        end if;
    end if;

    update public.onboarding_drafts as d
       set workspace_id = coalesce(d.workspace_id, pg_catalog.gen_random_uuid()),
           updated_at = pg_catalog.now()
     where d.user_id = p_user_id
       and d.completed = false
    returning d.workspace_id into v_workspace_id;

    return v_workspace_id;
end;
$function$;

commit;
