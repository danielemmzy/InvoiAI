-- Ticket 4 AC1/AC2: interim forward-only grant correction. TRUNCATE is not
-- constrained by RLS. Keep row privileges and existing policies unchanged so
-- this correction can also be evaluated before the full caller-mode cutover.
begin;

do $$
declare
  target record;
begin
  for target in
    select c.oid, c.relname
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r', 'p')
    order by c.relname
  loop
    execute pg_catalog.format('revoke truncate on table public.%I from public, anon, authenticated', target.relname);
    if pg_catalog.has_table_privilege('anon', target.oid, 'TRUNCATE')
       or pg_catalog.has_table_privilege('authenticated', target.oid, 'TRUNCATE') then
      raise exception 'Untrusted role retains inherited TRUNCATE on public.%', target.relname;
    end if;
  end loop;
end
$$;

commit;
