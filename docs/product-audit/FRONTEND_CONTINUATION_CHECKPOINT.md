# FreePi 1 — customer frontend continuation checkpoint

Living file. Rewritten at the end of every implementation batch so a fresh session resumes from
measured state instead of re-auditing. Keep it short; the registers remain the long-form record.

## Identity

- Worktree: `/home/developer/invoiai-frontend-launch`
- Branch: `feat/stitch-frontend-phase-ii`
- Published: `e109e81` is the current remote head (pushed in Batch 5 session 2; the remote was
  one commit behind before that push).
- Design authority: Stitch project `2880789520122948086`; reference package
  `/home/developer/stitch-recovery/screens/` (280 screens).
- Screens by family: Billing → `stitch/billing/`, Settings → `stitch/settings/`,
  Payments → `stitch/payments/`, Reports → `stitch/reports/`, Integrations → `stitch/integrations/`.

## Batch 5 — completed families

| Family | Route(s) | Frames captured | Notes |
| --- | --- | --- | --- |
| Authentication (5 screens) | `/(auth)/*` | 5 | rebuilt on approved frames, `56c3a0a` |
| General settings hub | `/dashboard/settings` | 1 | `55c39b9`/`e109e81`; comprehensive form moved to `/settings/organization` |
| Payments family | `/dashboard/ap/payments` | 7 | mixed-currency grouping, shared dialogs |
| Reports (aging + insights) | `/dashboard/ap/aging`, `/dashboard/insights` | 10 | per-state fixtures |
| ERP integrations | `/integrations` | 4 | retry gating preserved |
| Billing & Usage | `/dashboard/billing` | 5 | default (`3c87f02a`), loading (`01b2cf65`), failure (`0c88a168`), enterprise-managed (`2fd5a951`), allowance exhausted (`f7c707df`, state evidence); attribution in `visual-evidence/batch-05/BILLING_ATTRIBUTION.md` |

## Batch 5 — remaining families (dependency-ready)

1. Team management + invitations/membership — `/dashboard/settings/organization-access`
   (refs `3a22831e`, `9ebbbbb5`, invite modal `80ded284`, delegation drawer `f5eb939c`).
2. Workspace switching — `/workspace` (ref `201f4dd5`).
3. Onboarding — `/onboarding` (ref `9e2e6a75`).
4. Settings sub-sections B5-SET-02/03/05 (`/settings/organization?section=…`,
   `/settings/accounting`, `/settings/ap-rules`).

## Billing screen — data honesty decisions (do not regress)

- Plan name, status, renewal date, workspace id and document usage are read from
  `/billing/subscription` + `/billing/plans`. Nothing is authored in the component.
- The approved frame is an illustrative enterprise prototype (`[Provisional Plan]`,
  `3,400 / 5,000`, fabricated invoice rows). Fields the billing service does not report render
  `Pending Confirmation` / `Not reported`, never an estimate.
- No billing-history, invoice-download or payment-method contract exists in the client API
  surface, so the cycle table states that instead of drawing past cycles.
- Plan comparison keeps the real catalog + Stripe checkout contract (upgrade/downgrade) and the
  cancel-at-period-end action; both are gated by what the API returns.
- Enterprise-managed is derived from plan identity + the missing Stripe subscription row. The
  deployed endpoint always returns a `usage` object, so usage counters are never treated as proof
  of a billing record (this was corrected after reading `backend/app/routers/billing_v2.py`).
- Self-serve upgrade/cancel are gated on `billing:manage`, held by `owner` only in
  `backend/app/core/permissions.py`; other roles get a read-only plan view.
- Known contract gap: `PlanCatalogEntry` carries no currency field, and the spec records
  GBP/USD pricing as unapproved, so the price is rendered with the catalog's historical `$`.
  Raise with backend before checkout is enabled publicly.

## Verification receipts

- At `e109e81`: type-check clean, eslint 0 errors, 79/79 unit tests, production build OK.
- Billing batch: see `docs/product-audit/visual-evidence/batch-05/billing-*/verification.json`.

## Boundaries

- No backend, migration, environment, Stitch-export or platform-console file is modified.
- Fixture-backed visual evidence only; no authenticated backend, provider or MFA acceptance is
  claimed by any screenshot in this worktree.
- Frozen Campaign III/IV acceptance candidates are untouched (ownership register, rule 4).

## Next executable action

Team + invitations on `/dashboard/settings/organization-access` against refs `3a22831e` /
`9ebbbbb5` (invite modal `80ded284`, delegation drawer `f5eb939c`), then workspace switching
(`201f4dd5`) and onboarding (`9e2e6a75`).
