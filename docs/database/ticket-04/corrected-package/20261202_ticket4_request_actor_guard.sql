-- AC2 FOUNDATION ONLY: does not enable HTTP caller mode or grant mutation RPCs.
-- Authenticated entry-point migrations must invoke this guard BEFORE privileged
-- reads/writes, then independently check current membership and permissions.
-- A caller-supplied actor UUID is never identity. Worker-only RPCs remain worker
-- only until each is migrated and tested; do not blanket-grant their execution.
create or replace function public.ticket4_require_request_actor(p_actor uuid)
returns uuid
language plpgsql stable security invoker
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
begin
    if auth.role() is distinct from 'authenticated'
       or v_actor is null or p_actor is distinct from v_actor then
        raise exception 'Authenticated request actor mismatch' using errcode = '42501';
    end if;
    return v_actor;
end;
$$;

revoke all on function public.ticket4_require_request_actor(uuid) from public, anon, service_role;
grant execute on function public.ticket4_require_request_actor(uuid) to authenticated;
