-- Make tenant ownership part of the database-enforced relationship for AP
-- approval membership, delegation, authority, supervisor, and audit rows.

alter table public.org_members
    add constraint org_members_org_id_id_key unique (org_id, id);

alter table public.org_members
    add constraint org_members_org_supervisor_fkey
    foreign key (org_id, supervisor_id)
    references public.org_members (org_id, id);

alter table public.ap_approval_groups
    add constraint ap_approval_groups_org_id_id_key unique (org_id, id);

alter table public.ap_approval_group_members
    add column org_id uuid;

update public.ap_approval_group_members gm
set org_id = g.org_id
from public.ap_approval_groups g
where g.id = gm.group_id;

alter table public.ap_approval_group_members
    alter column org_id set not null;

create or replace function public.set_approval_group_member_org_id()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    group_org_id uuid;
begin
    select g.org_id into group_org_id
    from public.ap_approval_groups g
    where g.id = new.group_id;

    if group_org_id is null then
        raise foreign_key_violation using message = 'approval group does not exist';
    end if;

    if new.org_id is not null and new.org_id <> group_org_id then
        raise foreign_key_violation using message = 'approval group tenant mismatch';
    end if;

    new.org_id := group_org_id;
    return new;
end;
$$;

revoke all on function public.set_approval_group_member_org_id() from public;
create trigger set_approval_group_member_org_id
before insert or update of group_id, org_id on public.ap_approval_group_members
for each row execute function public.set_approval_group_member_org_id();

alter table public.ap_approval_group_members
    add constraint ap_approval_group_members_org_group_user_key
    unique (org_id, group_id, user_id);

alter table public.ap_approval_group_members
    add constraint ap_approval_group_members_org_group_fkey
    foreign key (org_id, group_id)
    references public.ap_approval_groups (org_id, id);

alter table public.ap_approval_group_members
    add constraint ap_approval_group_members_org_user_fkey
    foreign key (org_id, user_id)
    references public.org_members (org_id, user_id);

alter table public.approval_delegations
    add constraint approval_delegations_org_delegator_fkey
    foreign key (org_id, delegator_membership_id)
    references public.org_members (org_id, id);

alter table public.approval_delegations
    add constraint approval_delegations_org_delegatee_fkey
    foreign key (org_id, delegatee_membership_id)
    references public.org_members (org_id, id);

alter table public.approval_authorities
    add constraint approval_authorities_org_membership_fkey
    foreign key (org_id, membership_id)
    references public.org_members (org_id, id);

alter table public.audit_logs
    add constraint audit_logs_org_actor_membership_fkey
    foreign key (org_id, user_id)
    references public.org_members (org_id, user_id)
    on delete set null (user_id);
