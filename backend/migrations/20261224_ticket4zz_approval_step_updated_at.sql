-- INV-F76 (Critical) — `approval_steps.updated_at` was written but never existed.
--
-- The deployed approval RPC `mutate_approval_workflow_with_audit` sets
-- `updated_at = clock_timestamp()` on every decision, claim, delegation, escalation and
-- reminder, the pending atomic-approval migration does the same, and
-- `StepRepository.update_step`/`update_steps` add `updated_at` to every step write. The
-- deployed table has no such column, so **every approval decision failed**:
--
--   ERROR: column "updated_at" of relation "approval_steps" does not exist
--   CONTEXT: PL/pgSQL function mutate_approval_workflow_with_audit(...) line 55
--
-- Discovered by running the approval journey against the authoritative restored schema;
-- the model-generated harness created the column from `ApprovalStep`, so the divergence was
-- invisible there.
--
-- The column is added rather than the six call sites removed: the whole application already
-- treats it as part of the step record (it is declared on `ApprovalStep` and returned by the
-- approval routes), and an approval step genuinely needs a modification timestamp next to
-- its immovable `created_at`. Existing rows take the best evidence available —
-- `decided_at`, then `created_at`, then the migration instant — so no history is invented.

begin;

alter table public.approval_steps
  add column if not exists updated_at timestamptz;

update public.approval_steps
   set updated_at = coalesce(decided_at, created_at, clock_timestamp())
 where updated_at is null;

alter table public.approval_steps
  alter column updated_at set default clock_timestamp();

alter table public.approval_steps
  alter column updated_at set not null;

comment on column public.approval_steps.updated_at is
  'Last modification of the step (decision, claim, delegation, escalation, reminder). '
  'Added by ticket 23 follow-up: the approval RPC and every step write already set it.';

commit;
