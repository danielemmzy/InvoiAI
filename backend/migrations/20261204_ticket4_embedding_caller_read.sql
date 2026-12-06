-- Ticket 4 (D6): minimum caller read access to the embedding tables.
--
-- Additive and idempotent. Apply after 20261202_ticket4_z_caller_permissions.sql.
--
-- The document-intelligence endpoint reads document_embeddings and
-- vendor_embeddings as the authenticated caller. The earlier caller-permission
-- grant list omitted these tables, so PostgREST raised 42501 and the API
-- surfaced a 403. Grant only SELECT, scoped by tenant and by the same
-- documents:view permission the route already requires. No INSERT/UPDATE/
-- DELETE/TRUNCATE privilege is granted to anon or authenticated.

do $block$
declare
    target_table text;
    target_permission text := 'documents:view';
    tables text[] := array['document_embeddings', 'vendor_embeddings'];
begin
    if to_regprocedure('public.ticket4_has_permission(uuid,text)') is null then
        raise notice 'ticket4_has_permission is absent; skipping embedding caller grants';
        return;
    end if;

    foreach target_table in array tables loop
        if to_regclass('public.' || target_table) is null then
            continue;
        end if;

        if not exists (
            select 1
            from information_schema.columns
            where table_schema = 'public'
              and table_name = target_table
              and column_name = 'org_id'
        ) then
            raise notice 'Skipping %: no org_id column', target_table;
            continue;
        end if;

        execute format('alter table public.%I enable row level security', target_table);
        execute format(
            'revoke all privileges on public.%I from public,anon,authenticated',
            target_table
        );

        execute format('drop policy if exists ticket4_caller_read on public.%I', target_table);
        execute format(
            'drop policy if exists ticket4_caller_read_ceiling on public.%I',
            target_table
        );

        execute format(
            'create policy ticket4_caller_read on public.%I for select to authenticated '
            'using (public.ticket4_has_permission(org_id,%L))',
            target_table, target_permission
        );
        execute format(
            'create policy ticket4_caller_read_ceiling on public.%I as restrictive '
            'for select to authenticated '
            'using (public.ticket4_has_permission(org_id,%L))',
            target_table, target_permission
        );
        execute format('grant select on public.%I to authenticated', target_table);
    end loop;
end;
$block$;
