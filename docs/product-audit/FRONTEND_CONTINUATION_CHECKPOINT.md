# FreePi 1 — customer frontend continuation checkpoint

Living file. Rewritten at the end of every implementation batch so a fresh session resumes from
measured state instead of re-auditing. Keep it short; the registers remain the long-form record.

## Identity

- Worktree: `/home/developer/invoiai-frontend-launch`
- Branch: `feat/stitch-frontend-phase-ii`
- Design authority: Stitch project `2880789520122948086`; reference package
  `/home/developer/stitch-recovery/screens/` (280 screens).
- Screens by family: Billing → `stitch/billing/`, Settings → `stitch/settings/`,
  Payments → `stitch/payments/`, Reports → `stitch/reports/`, Integrations → `stitch/integrations/`,
  Team → `stitch/settings/` (`3a22831e`, `9ebbbbb5`, `80ded284`, `f5eb939c`).

## Capture base — read this before capturing

- Use `--base=http://localhost:3131` (dev server for this worktree).
  `http://127.0.0.1:3131` is blocked as a cross-origin dev host, so the page hydrates without
  data and every KPI renders `Not reported` — that produced one invalid frame in session 2.
- `:3141` is a stale `next start` build of an older revision. Never capture from it.
- Every batch-05 frame was re-captured at `localhost:3131` on the current source.

## Batch 5 — completed families

| Family | Route(s) | Frames | Notes |
| --- | --- | --- | --- |
| Authentication (5) | `/(auth)/*` | 5 | `56c3a0a` |
| General settings hub | `/dashboard/settings` | 1 | `55c39b9`/`e109e81`; full form lives at `/settings/organization` |
| Payments | `/dashboard/ap/payments` | 7 | mixed-currency grouping, shared dialogs |
| Reports (aging + insights) | `/dashboard/ap/aging`, `/dashboard/insights` | 10 | per-state fixtures |
| ERP integrations | `/integrations` | 4 | retry gating preserved |
| Billing & Usage | `/dashboard/billing` | 5 | data-honesty rules below; attribution in `visual-evidence/batch-05/BILLING_ATTRIBUTION.md` |
| Team, access & approval groups | `/dashboard/settings/organization-access` | 4 | members/RBAC, approval authority, invite modal, delegation drawer |
| Workspace switching | `/workspace` | 3 | default, no-workspace, read-failed (`workspace-switcher*`) |
| AP rules & governance | `/dashboard/settings/ap-rules` | 4 | `0afcd88`; approval tiers, limits, governance |
| Chart of accounts | `/dashboard/settings/accounting` | 1 | `5af15a2`; GL codes + ERP sync |
| General settings sections | `/dashboard/settings/organization?section=account\|general\|team` | 3 | `5f64339`; account overview, organization profile, team & access summary |

### Team family — measured mean absolute channel difference (2560×2048)

| Frame | mean_abs |
| --- | --- |
| `team-members-rbac` | 13.99 |
| `team-approval-authority` | 14.50 |
| `team-invite-modal` | 48.69 |
| `team-delegation-drawer` | 19.94 |

Known, accepted deviations (reference draws an illustrative enterprise prototype):

1. `team-members-rbac`: the reference's meta badge names a 32-seat enterprise org; ours reports the
   live workspace and real membership. `Create Approval Group` is disabled because the customer API
   exposes no approval-group contract — the position and styling are the frame's.
2. `team-invite-modal`: the reference prefills an email and validates the org domain client-side;
   ours starts empty and states the server-side domain policy. The modal body (eyebrow, vertical
   role list with descriptions and capability tags, SoD guardrail, policy footer) matches.
3. Most residual difference in the invite frame is the reference's background page (pending
   invitation cards) which this screen does not draw.

## Billing screen — data honesty decisions (do not regress)

- Plan name, status, renewal date, workspace id and document usage are read from
  `/billing/subscription` + `/billing/plans`. Nothing is authored in the component.
- The approved frame is an illustrative enterprise prototype (`[Provisional Plan]`,
  `3,400 / 5,000`, fabricated invoice rows). Fields the billing service does not report render
  `Pending Confirmation` / `Not reported`, never an estimate.
- No billing-history, invoice-download or payment-method contract exists, so the cycle table says
  so instead of drawing past cycles.
- Enterprise-managed is derived from plan identity + the missing Stripe subscription row; the
  deployed endpoint always returns a `usage` object, so usage counters are never treated as proof
  of a billing record.
- Self-serve upgrade/cancel are gated on `billing:manage` (owner only in
  `backend/app/core/permissions.py`); other roles get a read-only plan view.
- Known contract gap: `PlanCatalogEntry` carries no currency field, so the price renders with the
  catalog's historical `$`. Raise with backend before checkout is enabled publicly.

## Verification receipts (current source, before the Team commit)

- `npm run type-check` exit 0, `npm run lint` exit 0 (0 errors, 40 pre-existing warnings),
  `npm test` 79/79, `npm run build` exit 0.
- Per-frame receipts: `docs/product-audit/visual-evidence/batch-05/<frame>/verification.json`.

## Boundaries

- No backend, migration, environment, Stitch-export or platform-console file is modified.
- Fixture-backed visual evidence only; no authenticated backend, provider or MFA acceptance is
  claimed by any screenshot in this worktree.
- Frozen Campaign III/IV acceptance candidates are untouched (ownership register, rule 4).

### Workspace family — measured mean absolute channel difference (2560×2048)

| Frame | mean_abs |
| --- | --- |
| `workspace-switcher` | 9.38 |
| `workspace-switcher-empty` | 8.59 |
| `workspace-switcher-error` | 8.17 |

Route behaviour: `/workspace` renders the switcher frame; `/workspace?create=business|personal`
renders the existing create-workspace flow (moved to `WorkspaceOnboardingFlow.tsx`). The shell's
workspace menu gained a "Manage workspaces" entry. The old "redirect to /dashboard when the user
already has a workspace" effect was removed — it made switching impossible.

Deviation from the frame: the reference card carries a jurisdiction, VAT number, ERP connector and
per-workspace invoice counts. The workspace contract has none of them, so the card shows name, kind,
workspace id, slug, currency, role, plan and join date and invents nothing.

### General settings sections (`5f64339`) — measured mean absolute channel difference (2560×2048)

| Frame | identical % | mean_abs |
| --- | --- | --- |
| `settings-account-desktop` | 79.42 | 6.17 |
| `settings-organization-desktop` | 74.44 | 8.19 |
| `settings-team-desktop` | 76.52 | 7.88 |

Route behaviour: `/dashboard/settings/organization` serves the three frame-backed sections through
`resolveSettingsSection` (tested in `src/lib/settingsSections.test.ts`); the comprehensive editor
moved unchanged to `/dashboard/settings/organization/advanced` and stays the destination for every
section without an approved frame.

## Remaining ordered tasks

1. Settings family is complete for every frame that exists. Onboarding — **blocked** on design
   (B5-ONB-01 / B6-PUB-01/02, `MISSING_DESIGN_REGISTER.md`).
2. Public landing and pricing — **blocked**, needs approved frames.
3. Mobile frames for the Batch 5 families (no mobile reference exported yet — missing-design
   register).
4. Hand the published candidates to Kevin for independent acceptance.

## Next executable action

Review `MISSING_DESIGN_REGISTER.md` for any remaining unblocked customer frame; otherwise the
assigned scope is dependency-blocked and the settings family candidate `5f64339` is ready for
Kevin's independent review.
