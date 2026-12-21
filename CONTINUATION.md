# CONTINUATION — FreePi 1 (customer frontend)

Permanent checkpoint. Read this first, then continue. Keep it under ~150 lines and update it
continuously, not only at the end.

## Identity and ownership

- Agent: FreePi 1. Worktree `/home/developer/invoiai-frontend-launch`.
- Branch `feat/stitch-frontend-phase-ii`, remote `origin` = `danielemmzy/InvoiAI`.
- Owns: shared shell + tokens, Work Queue, Payments, Reports, ERP Integrations, Auth family,
  Settings family (hub, account, organization, team, AP rules, chart of accounts), Billing,
  Workspace switcher, onboarding (blocked on design).
- Does not own: procurement/document families (FreePi 2), Campaign III backend, Campaign IV
  admin console. Design authority: approved Stitch project `2880789520122948086`.

## Current state

| | |
|---|---|
| Local SHA | `5af15a2` (settings sections work uncommitted in tree — gate green, see below) |
| Remote SHA | same as local after each push (branch is in sync) |
| Foundation | `95c470f` |
| Accepted/candidate families | auth (`56c3a0a`), billing (`ddeeafa`), team+access (`0e7fac4`), workspace (`7c10549`), AP rules (`0afcd88`), settings hub (`e109e81`), chart of accounts (`5af15a2`) |
| In progress | Settings Account / Organization / Team sections — implemented + captured, gate green, awaiting commit |

### Gate receipt (uncommitted settings-sections work, base `5af15a2`)

- `npm run type-check` → 0, `npm run lint` → 0, `npm test` → 91/91 pass, logs `/tmp/gate-*.log`.
- Visual evidence: `docs/product-audit/visual-evidence/batch-05-settings/settings-{account,organization,team}-desktop/`
  (identical% 79.423 / 74.444 / 76.517; mean Δ 6.17 / 8.19 / 7.88; no dimension mismatch).
- New unit test `src/lib/settingsSections.test.ts` covers `?section=` → frame resolution and
  the `/organization/advanced` fallback for frame-less sections.

## Remaining ordered tasks

1. Settings sections on `/dashboard/settings/organization` (`?section=account|general|team`)
   against the approved frames — this is the current task.
2. Batch 6 (public landing/pricing) — blocked, category A, needs Product Owner frames
   (B6-PUB-01/02 in `docs/product-audit/MISSING_DESIGN_REGISTER.md`).
3. Onboarding `/onboarding` — blocked, reference is not an onboarding design (B5-ONB-01).
4. Hand candidates to Kevin for independent acceptance. Publication is not acceptance.

## Known traps

- `next.config.ts` uses `output: standalone`. Never start a server over a half-replaced
  `.next`: chunk names go stale, every client fetch silently stops. Always
  `rm -rf .next && npm run build`, then one `next start -p 3167`.
- `globals.css` has an unlayered `* { margin: 0; padding: 0 }` reset. Tailwind spacing only
  wins where `stitch-features.css` (imports Tailwind with `important`) is loaded — every
  Stitch component must import `@/app/stitch-features.css`.
- Design tokens are Tailwind theme colours in `src/app/stitch-features.css`
  (`--color-*`), not raw CSS vars in `design-tokens.css`.

## Verification

Gates for a candidate: `npm run type-check`, `npm run lint`, `npm test`, `npm run build` in
`frontend/`, plus `node tests/visual/frame-compare.mjs` for captured frames.
Receipts below are appended per checkpoint.
