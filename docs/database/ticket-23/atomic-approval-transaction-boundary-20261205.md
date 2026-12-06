# Ticket 23 / INV-F32 — atomic financial approval: proposed transaction boundary

Status: **implemented locally, not applied to any hosted database.** Owner
authorization is still required before deployment (see §7).

## 1. What was already atomic

`public.mutate_approval_workflow_with_audit` (migration
`20261202_ticket4_ac7_approval_transactions.sql`) already commits, in one
transaction:

- the authoritative workflow decision (`approval_workflows.status`),
- the step decision and the remaining/skipped steps,
- `documents.status` / `documents.ap_status` when `sync_ap` is true,
- `approval_history` and `audit_logs`,
- current SoD rules and monetary authority, re-read inside the transaction,
- a `for share` document lock plus a total/vendor/currency equality check against
  the routing snapshot.

So "workflow approved, document unapproved" was already impossible **in the
database** for a single-stage approval. The genuine residual gaps were:

1. `documents.approved_financial_version` was written by
   `APApprovalBridge.sync_after_decision` in a *separate* transaction from the
   decision, and was skipped when the bridge failed. An approved workflow could
   therefore exist with no approved financial version.
2. Nothing locked the material **child** rows (line items, `invoice_codings`,
   matching allocations) during the decision, so the record validated by the
   approver and the record committed could differ.
3. `sync_ap` applied the document AP state on every approval stage, including
   intermediate stages of a multi-stage workflow. A two-stage sequential workflow
   marked the document `ap_status='approved'` after step 1.
4. The bridge could recompute a version from current data and store it, which is
   not historical approval evidence.

## 2. New transaction boundary

A single call to `public.mutate_approval_workflow_with_audit(..., 'decision',
..., p_data := {decision: approved, sync_ap: true, financial_version: <digest>})`
now performs, in one transaction:

```
begin
  lock membership row (share)                      -- existing
  lock workflow row (update)                       -- existing
  lock all workflow step rows (update)             -- existing
  lock document row (update)                       -- changed: was share
  verify document total/vendor/currency == routing snapshot   -- existing
  re-check SoD rules + monetary authority          -- existing
  record step decision, resolve next stage/terminal status
  if terminal and sync_ap:
      require financial_version (non-empty)
      ticket23_financial_digest(org, document)     -- locks child rows FOR SHARE
      refuse unless supplied == recomputed digest
      update documents: status/ap_status/version in ONE statement
  insert approval_history
  insert audit_logs
  return workflow row
end
```

`documents.approved_financial_version` and `documents.ap_status` can no longer
diverge: both are written by the same UPDATE, and any failure in the digest,
audit or history write aborts the whole transaction, including the decision.

## 3. Why the digest is recomputed in SQL

`app.services.ap.financial_record.financial_version` remains the application-side
canonicalisation (it is also what the synchronization worker re-derives). The SQL
function `public.ticket23_financial_digest` mirrors it and is the version the
approval transaction *verifies against*. The supplied digest is only stored when
the two agree.

Consequence, chosen deliberately: if the two canonicalisations ever diverge for a
record shape, **approval fails closed** (422/500) instead of silently authorizing
a record the synchronizer will later reject. `tests/test_ticket23_atomic_approval_postgres.py`
contains a conformance test that asserts equality for nulls, trailing-zero
decimals, negative amounts, unicode text, multi-line records and allocations.

## 4. Locking protocol and its limits

| Row | Lock | Effect |
|---|---|---|
| `approval_workflows` | `for update` | serializes concurrent decisions/approvals of the same workflow |
| `approval_steps` | `for update` | existing |
| `documents` | `for update` | serializes concurrent document edits (capture, state changes) |
| `document_line_items`, `invoice_codings`, allocation rows | `for share` | a concurrent UPDATE of an existing material row blocks until the decision commits |

Residual, documented uncertainty: a concurrent **INSERT** of a new child row is
not blocked by `for share` on existing rows. The digest is computed after all
decision writes, so an insert committed before it is included. An insert that
commits after the digest statement but before this transaction commits leaves a
stored version that the synchronizer's re-derivation will reject — the failure
mode is a refused sync requiring re-approval, never a silent submission of
unapproved data. Eliminating this last window requires serializable isolation or
every child-writing RPC taking an advisory lock on the document; that is tracked
as INV-F32 residual (b), not claimed as fixed.

## 5. Repair sweep vs. atomicity

The `approval-ap-state-repair` sweep remains, for historical/interrupted rows
only. It is no longer allowed to invent approval evidence:

- if the document has a stored version that matches the current record, the sweep
  may complete the interrupted AP state (it never rewrites the version);
- if the document has no stored version, the sweep reports `needs_human`
  (`reauthorization_required`) instead of computing one from current data.

`APApprovalBridge.sync_after_decision` therefore refuses to write a version. A
legacy approval whose authorization cannot be established must go through a new
approval (reauthorization) workflow.

## 6. Tests

`tests/test_ticket23_atomic_approval_postgres.py` — real PostgreSQL 17, real RPC,
deterministic two-connection ordering:

- digest conformance (Python vs SQL) across the material shapes above;
- approval binds version + ap_status + history + audit in one commit;
- an audit/history failure rolls the decision back (no approved workflow, no AP
  state);
- a concurrent material edit that commits first is refused / changes the digest;
- a concurrent material edit while the decision is in flight blocks on the row
  lock and cannot be lost;
- two concurrent approvals of the same workflow: exactly one wins;
- authority revoked between routing and decision: refused, nothing committed;
- intermediate stage of a two-stage workflow does not approve the document;
- a missing/forged financial_version is refused.

## 7. Deployment requirements

1. Apply `20261208_ticket23_atomic_approval.sql` **before** the API build that
   sends `financial_version`; the function must exist or every approval fails
   closed.
2. Migration #7 (`approved_financial_version` column) must be applied first.
3. Existing approved documents with a NULL version must be reauthorized (or
   explicitly handled by an owner-approved data decision); the sweep will not
   backfill them. `scripts/backfill_approved_financial_version.py` remains an
   explicitly-run administrative tool, not an automatic repair.

## 8. Two further defects found while implementing this boundary

Both were in the same RPC and are fixed by the same migration:

- **INV-F40** — `sync_ap` applied the document AP state on *every* approval stage,
  so step 1 of a two-stage workflow marked the invoice `ap_status='approved'`
  while the workflow was still `in_review`. Fixed: the document state is only
  written when the workflow reaches `approved`.
- **INV-F41** — the rejection branch used `doc.ap_status` and
  `where id = doc.id` without ever loading `doc`; the update matched zero rows, so
  a rejection left the invoice `awaiting_approval`. Fixed: the branch locks and
  loads the document.

## 9. Digest encoding note (for reviewers)

`financial_record.financial_version` digests child rows as **JSON strings inside
the arrays** (`json.dumps` of a list of pre-serialised row strings). The SQL
canonicalisation reproduces that exactly (`ticket23_json_string(rowtext)`), so both
implementations agree byte-for-byte. This is intentional and pinned by
`test_sql_digest_matches_the_python_canonicalisation`; do not "clean it up" on one
side only.

Non-ASCII escaping (`\uXXXX`) is equivalent only on a UTF8 server. The disposable
cluster is `--no-locale` (SQL_ASCII), where `ascii()` counts bytes, so that case is
skipped there and must be re-run on UTF8 staging.
