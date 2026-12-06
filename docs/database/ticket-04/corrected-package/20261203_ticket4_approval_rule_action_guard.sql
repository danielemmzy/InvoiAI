-- Forward-only table guard for direct service-role/API writes.
-- The audited RPC already validates rule actions before writing. This trigger
-- closes the remaining direct-table path without changing legitimate review
-- rules: a rule may still hold a document for review (`block`), but it may
-- never store an automatic financial approval or rejection.
create or replace function public.ticket4_approval_rule_actions_are_human_safe()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
    if new.actions is null then
        return new;
    end if;
    if jsonb_typeof(new.actions) <> 'array' then
        raise exception 'Approval rule actions must be a JSON array'
            using errcode = '22023';
    end if;
    if exists (
        select 1
        from jsonb_array_elements(new.actions) action
        where action->>'type' in ('auto_approve', 'auto_reject')
    ) then
        raise exception 'HUMAN_DECISION_REQUIRED: financial approval and rejection require an authorized human'
            using errcode = '23514';
    end if;
    return new;
end;
$$;

revoke all on function public.ticket4_approval_rule_actions_are_human_safe()
    from public, anon, authenticated;

drop trigger if exists ticket4_approval_rule_human_decision
    on public.ap_approval_rules;
create trigger ticket4_approval_rule_human_decision
    before insert or update of actions on public.ap_approval_rules
    for each row execute function public.ticket4_approval_rule_actions_are_human_safe();
