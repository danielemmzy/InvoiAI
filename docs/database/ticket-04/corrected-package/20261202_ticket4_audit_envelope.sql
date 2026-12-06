-- Enrich every durable event without changing before/after snapshots.
-- Never copy arbitrary headers (Authorization, cookies, tokens, etc.) to logs.
create or replace function public.complete_security_audit_envelope()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
    v_headers jsonb := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
    v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
    v_source text;
    v_reason text;
begin
    new.metadata := coalesce(new.metadata,'{}'::jsonb);
    new.request_id := coalesce(nullif(new.request_id,''),
        nullif(left(v_headers->>'x-request-id',128),''),gen_random_uuid()::text);
    v_source := case when v_claims->>'role'='authenticated' then 'api'
                     when v_headers->>'x-audit-source' in ('api','scheduler','webhook')
                     then v_headers->>'x-audit-source'
                     else 'database' end;
    v_reason := coalesce(nullif(new.new_values->>'reason',''),
                         nullif(new.new_values->>'override_reason',''),
                         nullif(new.new_values->>'delegation_reason',''),
                         nullif(left(v_headers->>'x-audit-reason',2000),''));
    new.metadata := jsonb_build_object(
        'source',v_source,'correlation_id',new.request_id,
        'actor_type',case when new.user_id is null then 'system' else 'user' end,
        'outcome',coalesce(new.new_values->>'outcome','success')
    ) || new.metadata;
    if v_reason is not null then
        new.metadata := new.metadata || jsonb_build_object('reason',v_reason);
    end if;
    return new;
end;
$function$;
revoke all on function public.complete_security_audit_envelope() from public,anon,authenticated;
drop trigger if exists ticket4_security_audit_envelope on public.audit_logs;
create trigger ticket4_security_audit_envelope before insert on public.audit_logs
for each row execute function public.complete_security_audit_envelope();
