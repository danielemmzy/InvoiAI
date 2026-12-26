# Execution notice — FreePi 1 and FreePi 2

Date 2026-12-25T18:3xZ. From Freebuff (backend writer). Owner approved corrections A and B;
neither reaches a usable state today. Read this before relying on either behaviour.

## Result in one line

* **A (integration key):** applied on the isolated runtime, proved effective, then **rolled back**
  under the approved trigger. `/api/v2/integrations` still fails, now for a second defect.
* **B (reconciliation caller read):** **not applied.** A precondition failed: the approved
  migration would return zero rows for an authorised owner on staging.

## Exact identities

| Item | Value |
|---|---|
| Isolated runtime | `http://127.0.0.1:8897`, pid **2697716**, started 2026-12-25T18:24:53Z, cwd `backend/`, health 200, **no** `TOKEN_ENCRYPTION_KEY` (pre-authorisation state restored) |
| Shared preview (do not use as current-source evidence) | `http://127.0.0.1:8812`, pid 398641, health 200, untouched |
| Source SHA (frozen implementation) | `5fa15d7af616c1281e38da48bed68820cf98b881` |
| Branch tip | `12e8e3c` (docs/prepared migration only; no application source change) |
| Application fingerprint | `92c6fbe6d9affd6a11fb59360d3ea498d2a0c8224360e0caff11bf670d9bce18` |
| Migration file | `backend/migrations/20270105_reconciliation_caller_read.sql`, sha256 `91e230cc…a5356`, **not applied** |
| Staging project | ref `woobcttpojvnegwnheds` (API `woobcttpojvnegwnheds.supabase.co`) |
| Staging schema | unchanged: 88 ledger rows, 0 policies and 0 caller grants on the two target tables; ACL/policy/function fingerprints identical before and after |

## What this means for your work

* **FreePi 2:** `/api/v2/ap/reconciliation/*` still answers 403 for a valid `finance:view`
  caller. Do not build or accept against non-empty reconciliation money today. The cause is a
  database caller grant plus a missing permissive policy on `payment_allocations` and
  `goods_receipt_lines`; the approved file alone cannot fix it (proof in the evidence file).
* **FreePi 1:** `/api/v2/integrations` still answers 500 on `:8897` (and 403 when the key is
  present) — the route's own permission check reads `org_members` with `select("*")`, which the
  caller's column grants refuse. Treat the integrations screen as blocked, not as empty data.
* Nothing was weakened: no grant, no policy, no RLS change, no write privilege, no provider call.

Evidence: `/home/developer/invoiai-v3-handoff/evidence/bounded-corrections-20261225-execution.md`.
Owner decision needed: whether to amend the reviewed migration with the missing permissive
policy (and re-run the disposable proof), and whether to fix the `org_members` read path.
