-- AC7: payment lifecycle transitions already commit the status change and the
-- immutable payment_instruction_events row in one transaction. That append-only
-- event table is the existing payment audit architecture, so no duplicate
-- audit_logs row is required: duplicating it would create two competing trails.
--
-- This migration records that determination and adds the actor/event query
-- dimensions required by AC5/AC7. It does not change transition semantics.
--
-- File ordering is intentional: this migration sorts after
-- 20261202_ticket4_z_caller_permissions.sql so it runs after that migration's
-- blanket function revoke and table ACL reset. No existing migration is edited.

create index if not exists idx_payment_instruction_events_actor_created
    on public.payment_instruction_events (org_id, actor_id, created_at desc);

create index if not exists idx_payment_instruction_events_status_created
    on public.payment_instruction_events (org_id, to_status, created_at desc);

comment on table public.payment_instruction_events is
    'Append-only audit trail for payment instruction lifecycle transitions. '
    'This table is the AC7 durable audit event for payment status changes; '
    'a parallel audit_logs row is intentionally not written.';
