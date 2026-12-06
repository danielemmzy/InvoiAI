-- Re-assert the schema-wide privilege guard after tables created outside it.
--
-- `20261203_ticket4_public_truncate_guard.sql` (already in the staging ledger) revokes
-- TRUNCATE from public/anon/authenticated on every public table and raises if any remains.
-- It is a point-in-time sweep, not a default-privileges rule: the managed platform grants
-- table privileges on newly created objects to anon/authenticated, and RLS does not
-- constrain TRUNCATE, REFERENCES or TRIGGER at all. The authoritative staging catalog
-- therefore still shows five tables created after that sweep carrying anonymous grants:
--
--   document_embeddings, document_memory, organization_embeddings, organization_memory,
--   vendor_embeddings   — each with TRUNCATE, REFERENCES and TRIGGER for anon, and
--                          TRUNCATE, REFERENCES and TRIGGER (some also SELECT) for
--                          authenticated.
--
-- TRUNCATE on a tenant's embedding table lets an anonymous caller erase every tenant's
-- derived data without passing any row policy; TRIGGER and REFERENCES are never needed by
-- an API caller. The tables this pending chain creates are already locked down by their own
-- migrations, so this file only restores the platform-wide invariant.
--
-- Forward-only and idempotent: it removes privileges, never grants one. Row privileges that
-- RLS is meant to mediate (SELECT/INSERT/UPDATE/DELETE) are deliberately untouched.

begin;

do $$
declare
  target record;
  privilege_name text;
begin
  foreach privilege_name in array array['TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
    for target in
      select c.oid, c.relname
      from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r', 'p')
      order by c.relname
    loop
      execute pg_catalog.format(
        'revoke %s on table public.%I from public, anon, authenticated',
        privilege_name, target.relname);
      if pg_catalog.has_table_privilege('anon', target.oid, privilege_name)
         or pg_catalog.has_table_privilege('authenticated', target.oid, privilege_name) then
        raise exception 'Untrusted role retains inherited % on public.%',
          privilege_name, target.relname;
      end if;
    end loop;
  end loop;
end
$$;

commit;
