-- Avoid recursive RLS evaluation when tenant policies check membership.
-- These predicates take the caller identity only from the signed JWT context;
-- they do not accept a user id that could be used to probe other memberships.
create or replace function public.is_active_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
    select exists (
        select 1
        from public.org_members as membership
        where membership.org_id = p_org_id
          and membership.user_id = auth.uid()
          and membership.is_active is true
    );
$$;

create or replace function public.is_org_admin(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
    select exists (
        select 1
        from public.org_members as membership
        where membership.org_id = p_org_id
          and membership.user_id = auth.uid()
          and membership.is_active is true
          and membership.role in ('owner'::public.org_role, 'admin'::public.org_role)
    );
$$;

revoke all on function public.is_active_org_member(uuid) from public;
revoke all on function public.is_org_admin(uuid) from public;
grant execute on function public.is_active_org_member(uuid) to anon, authenticated, service_role;
grant execute on function public.is_org_admin(uuid) to anon, authenticated, service_role;

drop policy if exists "Members view roster" on public.org_members;
create policy "Members view roster"
on public.org_members
for select
to public
using (public.is_active_org_member(org_id));

drop policy if exists "Admins manage members" on public.org_members;
create policy "Admins manage members"
on public.org_members
for all
to public
using (public.is_org_admin(org_id))
with check (public.is_org_admin(org_id));
