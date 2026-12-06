-- Ticket 7: serialize issuance and resends, allow a single confirmation claim,
-- and expose only a caller's own verification status (never the digest).
begin;

alter table public.auth_email_verifications
    drop constraint if exists auth_email_verifications_status_check;
alter table public.auth_email_verifications
    add constraint auth_email_verifications_status_check
    check (status in ('pending', 'confirming', 'verified', 'expired', 'locked'));
revoke all on public.auth_email_verifications from public, anon, authenticated;

create or replace view public.api_auth_email_verifications with (security_barrier = true) as
    select user_id, status, created_at from public.auth_email_verifications where user_id = auth.uid();
revoke all on public.api_auth_email_verifications from public, anon, authenticated;
grant select on public.api_auth_email_verifications to authenticated;

create or replace function public.reserve_auth_email_otp(
    p_user_id uuid, p_email text, p_code_hash text, p_expiry_seconds integer,
    p_max_attempts integer, p_cooldown integer, p_hourly_limit integer, p_confirmation_lease integer
) returns table (user_id uuid)
language plpgsql security definer set search_path = pg_catalog
as $$
declare
    v_email text := lower(btrim(p_email));
    v_user uuid;
    v_requires_otp boolean;
    v_latest public.auth_email_verifications%rowtype;
    v_now timestamptz;
begin
    if nullif(v_email, '') is null or p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
       or p_expiry_seconds is null or p_expiry_seconds <= 0 or p_max_attempts is null or p_max_attempts <= 0
       or p_cooldown is null or p_cooldown <= 0 or p_hourly_limit is null or p_hourly_limit <= 0
       or p_confirmation_lease is null or p_confirmation_lease <= 0 then
        return;
    end if;

    perform pg_advisory_xact_lock(hashtextextended('invoiai:auth-email-otp:' || v_email, 0));
    select u.id, coalesce(u.raw_app_meta_data -> 'invoiai_otp_required' = 'true'::jsonb, false)
    into v_user, v_requires_otp
    from auth.users u where u.email = v_email;
    if v_user is null or (p_user_id is not null and p_user_id <> v_user) then
        return;
    end if;

    select v.* into v_latest from public.auth_email_verifications v
    where v.user_id = v_user and v.email = v_email and v.purpose = 'email_verification'
    order by v.created_at desc, v.id desc limit 1 for update;
    v_now := clock_timestamp();
    if (v_latest.id is null and not v_requires_otp)
       or v_latest.status = 'verified'
       or (v_latest.status = 'confirming' and v_latest.updated_at > v_now - make_interval(secs => p_confirmation_lease))
       or v_latest.last_sent_at > v_now - make_interval(secs => p_cooldown)
       or v_latest.code_hash = p_code_hash then
        return;
    end if;
    if (select count(*) from public.auth_email_verifications v
        where lower(v.email) = v_email and v.purpose = 'email_verification'
          and v.created_at > v_now - interval '1 hour') >= p_hourly_limit then
        return;
    end if;

    update public.auth_email_verifications v set status = 'expired', updated_at = v_now
    where v.user_id = v_user and v.email = v_email and v.purpose = 'email_verification'
      and v.status in ('pending', 'confirming');
    return query
    insert into public.auth_email_verifications as v
        (user_id, email, purpose, code_hash, max_attempts, resend_count, last_sent_at, expires_at, created_at, updated_at)
    values (v_user, v_email, 'email_verification', p_code_hash, p_max_attempts,
            coalesce(v_latest.resend_count + 1, 0), v_now, v_now + make_interval(secs => p_expiry_seconds), v_now, v_now)
    returning v.user_id;
end
$$;

revoke all on function public.reserve_auth_email_otp(uuid, text, text, integer, integer, integer, integer, integer)
    from public, anon, authenticated;
grant execute on function public.reserve_auth_email_otp(uuid, text, text, integer, integer, integer, integer, integer)
    to service_role;

-- Registration through GoTrue's ordinary email signup must not create
-- unmarked users who would be indistinguishable from existing accounts.
-- Configure this as the Before User Created hook after deploying the OTP API.
create or replace function public.hook_invoiai_gate_signup(event jsonb)
returns jsonb language sql stable set search_path = pg_catalog as $$
    select case
        when event #>> '{user,app_metadata,provider}' = 'google'
          or (event #>> '{user,app_metadata,provider}' = 'email'
              and event #> '{user,app_metadata,invoiai_otp_required}' = 'true'::jsonb)
        then '{}'::jsonb
        else '{"error":{"http_code":403,"message":"Register through InvoiAI."}}'::jsonb
    end
$$;
grant usage on schema public to supabase_auth_admin;
revoke all on function public.hook_invoiai_gate_signup(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hook_invoiai_gate_signup(jsonb) to supabase_auth_admin;
notify pgrst, 'reload schema';
commit;
