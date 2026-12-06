-- Membership and role-profile writes belong to authenticated backend handlers
-- and their audited RPCs, never direct anon/authenticated table access.
-- RLS does not constrain TRUNCATE; revoke the complete accidental grant set.
-- Preserve service-role/owner grants, RLS policies and caller-bound predicates.
revoke all privileges on table public.org_members, public.organization_roles
    from public, anon, authenticated;
