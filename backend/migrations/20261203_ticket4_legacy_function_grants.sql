-- Forward-only hardening for legacy privileged helpers.
--
-- The source baseline left several SECURITY DEFINER helpers executable by the
-- anonymous and authenticated API roles. The caller-permission migration
-- revokes all function execution and re-grants only reviewed RPCs, but this
-- file closes the legacy grants independently so an environment cannot retain
-- them if that broader migration is delayed. It is additive and idempotent.
--
-- - get_org_context(uuid, uuid) returns organisation settings for caller-chosen
--   ids. It is backend-only and must never be callable by anon/authenticated.
-- - handle_new_user() is an auth trigger body, not an RPC.
-- - claim/recover notification delivery helpers are worker-only.
-- - is_active_org_member / is_org_admin stay callable by authenticated because
--   RLS policies evaluate them; anon access is removed and search_path pinned.

do $block$
begin
    if to_regprocedure('public.get_org_context(uuid, uuid)') is not null then
        execute 'alter function public.get_org_context(uuid, uuid) set search_path = pg_catalog, public, auth';
        execute 'revoke all on function public.get_org_context(uuid, uuid) from public, anon, authenticated';
        execute 'grant execute on function public.get_org_context(uuid, uuid) to service_role';
    end if;

    if to_regprocedure('public.handle_new_user()') is not null then
        execute 'alter function public.handle_new_user() set search_path = pg_catalog, public';
        execute 'revoke all on function public.handle_new_user() from public, anon, authenticated';
        execute 'grant execute on function public.handle_new_user() to service_role';
    end if;

    if to_regprocedure('public.claim_notification_deliveries(integer)') is not null then
        execute 'alter function public.claim_notification_deliveries(integer) set search_path = pg_catalog, public';
        execute 'revoke all on function public.claim_notification_deliveries(integer) from public, anon, authenticated';
        execute 'grant execute on function public.claim_notification_deliveries(integer) to service_role';
    end if;

    if to_regprocedure('public.claim_notification_deliveries(text, integer)') is not null then
        execute 'alter function public.claim_notification_deliveries(text, integer) set search_path = pg_catalog, public';
        execute 'revoke all on function public.claim_notification_deliveries(text, integer) from public, anon, authenticated';
        execute 'grant execute on function public.claim_notification_deliveries(text, integer) to service_role';
    end if;

    if to_regprocedure('public.recover_stale_notification_deliveries(integer, integer)') is not null then
        execute 'alter function public.recover_stale_notification_deliveries(integer, integer) set search_path = pg_catalog, public';
        execute 'revoke all on function public.recover_stale_notification_deliveries(integer, integer) from public, anon, authenticated';
        execute 'grant execute on function public.recover_stale_notification_deliveries(integer, integer) to service_role';
    end if;

    if to_regprocedure('public.is_active_org_member(uuid)') is not null then
        execute 'alter function public.is_active_org_member(uuid) set search_path = pg_catalog, public, auth';
        execute 'revoke all on function public.is_active_org_member(uuid) from public, anon';
        execute 'grant execute on function public.is_active_org_member(uuid) to authenticated, service_role';
    end if;

    if to_regprocedure('public.is_org_admin(uuid)') is not null then
        execute 'alter function public.is_org_admin(uuid) set search_path = pg_catalog, public, auth';
        execute 'revoke all on function public.is_org_admin(uuid) from public, anon';
        execute 'grant execute on function public.is_org_admin(uuid) to authenticated, service_role';
    end if;
end;
$block$;
