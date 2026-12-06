-- Additive invitation RPC. The legacy capacity RPCs remain untouched.
-- All mutations and required audit/initial authority rows commit together.
create or replace function public.mutate_org_invitation_with_audit(
    p_org_id uuid, p_actor_id uuid, p_action text, p_membership_id uuid,
    p_data jsonb, p_seat_limit integer
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
    actor public.org_members%rowtype;
    previous public.org_members%rowtype;
    saved public.org_members%rowtype;
    authority public.approval_authorities%rowtype;
    profile_permissions jsonb;
    v_email text;
    token text;
    expires timestamptz;
    amount numeric;
    currency text;
    active_count integer;
    pending_count integer;
    before_values jsonb := '{}'::jsonb;
    event text;
begin
    -- Keep the exact legacy capacity lock, plus the organization lock shared
    -- by audited role/authority writers, before re-reading actor and target.
    perform pg_advisory_xact_lock(hashtext(p_org_id::text));
    select upper(coalesce(o.currency,'USD')) into currency
      from public.organizations o where id=p_org_id for update;
    if not found then raise exception 'INVITATION_NOT_FOUND' using errcode='P0002'; end if;
    if p_action<>'accept' then
        select * into actor from public.org_members
          where org_id=p_org_id and user_id=p_actor_id and is_active is true for share;
        if not found then raise exception 'Not authorized' using errcode='42501'; end if;
        select permissions into profile_permissions from public.organization_roles
          where org_id=p_org_id and id=actor.access_role_id and is_active is true for share;
        if actor.role not in ('owner','admin') and not coalesce(
          profile_permissions ? 'members:invite' or profile_permissions ? '*',false) then
            raise exception 'Not authorized' using errcode='42501';
        end if;
    end if;
    if p_action='create' then
        if p_data->>'role' not in ('owner','admin','ap_member','approver') or p_data->>'role' is null then
            raise exception 'Invalid invitation role' using errcode='22023';
        end if;
        if p_data->>'role'='owner' and actor.role<>'owner' then
            raise exception 'Only an organization owner can invite an owner' using errcode='42501';
        end if;
        v_email:=lower(btrim(p_data->>'email'));
        token:=p_data->>'token';
        expires:=(p_data->>'expires_at')::timestamptz;
        amount:=(p_data->>'spending_limit')::numeric;
        if v_email is null or v_email='' or token is null or token='' or expires is null or expires<=clock_timestamp() then
            raise exception 'Invalid invitation' using errcode='22023';
        end if;
        if amount is not null and (amount<0 or amount::text in ('NaN','Infinity','-Infinity')) then
            raise exception 'Invalid authority limit' using errcode='22023';
        end if;
        -- The normalized authority column is NUMERIC(18,2); persist the same
        -- rounded value in the compatibility member field, never two limits.
        amount:=amount::numeric(18,2);
        if amount is not null and actor.role not in ('owner','admin') and not coalesce(
          profile_permissions ? 'approval_authority:manage' or profile_permissions ? '*',false) then
            raise exception 'Not authorized to set approval authority' using errcode='42501';
        end if;
        if exists(select 1 from public.org_members m where m.org_id=p_org_id and not m.is_active
          and m.invite_token is not null and (m.invite_expires_at is null or m.invite_expires_at>clock_timestamp())
          and lower(btrim(m.invite_email))=v_email) or exists(
          select 1 from public.org_members m join auth.users u on u.id=m.user_id
          where m.org_id=p_org_id and m.is_active and lower(btrim(u.email))=v_email) then
            raise exception 'INVITATION_ALREADY_EXISTS' using errcode='P0001';
        end if;
        select count(distinct user_id) into active_count from public.org_members
          where org_id=p_org_id and is_active and user_id is not null;
        select count(*) into pending_count from public.org_members where org_id=p_org_id and not is_active
          and invite_token is not null and (invite_expires_at is null or invite_expires_at>clock_timestamp());
        if p_seat_limit is not null and active_count+pending_count>=p_seat_limit then
            raise exception 'SEAT_LIMIT_REACHED' using errcode='P0001';
        end if;
        insert into public.org_members(org_id,role,department,spending_limit,invited_by,
          invite_email,invite_token,invite_expires_at,is_active)
        values(p_org_id,(p_data->>'role')::public.org_role,p_data->>'department',amount,p_actor_id,
          v_email,token,expires,false) returning * into saved;
        if amount is not null then
            insert into public.approval_authorities(org_id,membership_id,approval_type,currency,
              limit_amount,can_self_approve,can_approve_exceptions)
            values(p_org_id,saved.id,'invoice',currency,amount,false,true) returning * into authority;
            insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
            values(p_org_id,p_actor_id,'approval.authority_created','approval_authority',authority.id,
              '{}'::jsonb,to_jsonb(authority),false);
        end if;
        event:='membership.invitation_created';
    elsif p_action='resend' then
        select * into previous from public.org_members where org_id=p_org_id and id=p_membership_id for update;
        if not found or previous.is_active or previous.invite_email is null or previous.invite_token is null then
            raise exception 'PENDING_INVITATION_NOT_FOUND' using errcode='P0002';
        end if;
        if previous.role='owner' and actor.role<>'owner' then
            raise exception 'Only an organization owner can modify an owner invitation' using errcode='42501';
        end if;
        token:=p_data->>'token';
        expires:=(p_data->>'expires_at')::timestamptz;
        if token is null or token='' or expires is null or expires<=clock_timestamp() then
            raise exception 'Invalid invitation' using errcode='22023';
        end if;
        if previous.invite_token=token and previous.invite_expires_at=expires then
            return to_jsonb(previous);
        end if;
        if exists(select 1 from public.org_members m where m.org_id=p_org_id and m.id<>previous.id
          and not m.is_active and m.invite_token is not null
          and (m.invite_expires_at is null or m.invite_expires_at>clock_timestamp())
          and lower(btrim(m.invite_email))=lower(btrim(previous.invite_email))) or exists(
          select 1 from public.org_members m join auth.users u on u.id=m.user_id
          where m.org_id=p_org_id and m.is_active
          and lower(btrim(u.email))=lower(btrim(previous.invite_email))) then
            raise exception 'INVITATION_ALREADY_EXISTS' using errcode='P0001';
        end if;
        select count(distinct user_id) into active_count from public.org_members
          where org_id=p_org_id and is_active and user_id is not null;
        select count(*) into pending_count from public.org_members where org_id=p_org_id and not is_active
          and id<>previous.id and invite_token is not null and (invite_expires_at is null or invite_expires_at>clock_timestamp());
        if p_seat_limit is not null and active_count+pending_count>=p_seat_limit then
            raise exception 'SEAT_LIMIT_REACHED' using errcode='P0001';
        end if;
        update public.org_members set invite_token=token,invite_expires_at=expires,updated_at=clock_timestamp()
          where id=previous.id returning * into saved;
        before_values:=to_jsonb(previous)-'invite_token';
        event:='membership.invitation_resent';
    elsif p_action='cancel' then
        select * into previous from public.org_members where org_id=p_org_id and id=p_membership_id for update;
        if not found or previous.is_active then
            raise exception 'PENDING_INVITATION_NOT_FOUND' using errcode='P0002';
        end if;
        if previous.role='owner' and actor.role<>'owner' then
            raise exception 'Only an organization owner can modify an owner invitation' using errcode='42501';
        end if;
        if previous.invite_token is null and previous.invite_email is null then
            return to_jsonb(previous);
        end if;
        update public.org_members set invite_token=null,invite_email=null,invite_expires_at=null,
          updated_at=clock_timestamp() where id=previous.id returning * into saved;
        before_values:=to_jsonb(previous)-'invite_token';
        event:='membership.invitation_cancelled';
    elsif p_action='accept' then
        select * into previous from public.org_members where org_id=p_org_id and id=p_membership_id
          and invite_token=p_data->>'token' and not is_active for update;
        if not found then raise exception 'INVITATION_NOT_FOUND' using errcode='P0002'; end if;
        -- The authenticated user id is trusted only at the service-role boundary;
        -- the email and its verification state come from auth.users, never JWT input.
        perform 1 from auth.users u where u.id=p_actor_id and u.email_confirmed_at is not null
          and lower(btrim(u.email))=lower(btrim(previous.invite_email)) for share;
        if not found then raise exception 'INVITATION_EMAIL_MISMATCH' using errcode='42501'; end if;
        if exists(select 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and id<>previous.id) then
            raise exception 'MEMBERSHIP_ALREADY_EXISTS' using errcode='P0001';
        end if;
        select count(distinct user_id) into active_count from public.org_members
          where org_id=p_org_id and is_active and user_id is not null;
        if p_seat_limit is not null and active_count>=p_seat_limit then
            raise exception 'SEAT_LIMIT_REACHED' using errcode='P0001';
        end if;
        -- Validate after every potentially blocking lock (including auth.users),
        -- immediately before consumption, not against transaction-start time.
        if previous.invite_expires_at is null or previous.invite_expires_at<=clock_timestamp() then
            raise exception 'INVITATION_EXPIRED' using errcode='P0001';
        end if;
        update public.org_members set user_id=p_actor_id,is_active=true,joined_at=clock_timestamp(),
          invite_token=null,invite_email=null,invite_expires_at=null,updated_at=clock_timestamp()
          where id=previous.id returning * into saved;
        before_values:=to_jsonb(previous)-'invite_token';
        event:='membership.invitation_accepted';
    else
        raise exception 'Invalid invitation action' using errcode='22023';
    end if;
    insert into public.audit_logs(org_id,user_id,action,resource_type,resource_id,old_values,new_values,ai_triggered)
    values(p_org_id,p_actor_id,event,'org_member',saved.id,
      before_values,to_jsonb(saved)-'invite_token',false);
    return to_jsonb(saved);
end $$;
revoke all on function public.mutate_org_invitation_with_audit(uuid,uuid,text,uuid,jsonb,integer)
    from public,anon,authenticated;
grant execute on function public.mutate_org_invitation_with_audit(uuid,uuid,text,uuid,jsonb,integer)
    to service_role;
