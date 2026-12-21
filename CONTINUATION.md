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
| Local SHA | `a668992` (pushed, in sync with origin) |
| Remote SHA | `a668992` |
| Foundation | `95c470f` |
| Published candidates | auth (`56c3a0a`), billing (`ddeeafa`), team+access (`0e7fac4`), workspace (`7c10549`), AP rules (`0afcd88`), settings hub (`e109e81`), chart of accounts (`5af15a2`), general settings sections (`5f64339`), Work Queue mobile frames (`15098eb`) |
| In progress | none — every declared frame in `frontend/tests/visual/frames.mjs` now has captured evidence |

### Gate receipts

- `5f64339`: type-check 0, lint 0, test 91/91, build 0. Settings sections captured at 79.42 / 74.44 / 76.52 % identical.
- `a668992`: per-family rail width. 15 desktop frames improved, 1 regressed. type-check 0, lint 0, test 91/91, build 0.
- `5b582b9`: shared rail restored to 256px + Work Queue canvas top padding; all 53 frames recaptured at this
  source. wq desktop 83.44 / 62.68 / 71.33; billing 60.20 / 84.44 / 83.23 / 52.31 / 46.76; settings
  75.57-79.53; team 61.90 / 49.34 / 20.71 / 36.47 (288px reference rail, see B5-SHELL-01).
- `15098eb`: type-check 0, lint 0, test 91/91, build 0. `wq-invoices-mobile` 74.18 → 83.89 % identical
  (mean Δ 10.61 → 7.79); `wq-exceptions-mobile` 61.03; `wq-approvals-mobile` 66.10.
  Logs `/tmp/gate-*.log`; receipts `docs/product-audit/visual-evidence/batch-02/<slug>/verification.json`.
- Capture server for this worktree: `next start -p 3111` (rebuild `.next` first, then restart, or the
  client chunks go stale). `127.0.0.1:3100` is FreePi 2's worktree — never capture against it.

### Open items (all blocked, none unblocked)

- B5-ONB-01 onboarding — needs per-step frames (category A).
- B6-PUB-01/02 landing + pricing — needs frames (category A).
- B5-MOB-01 mobile chrome conflicts: heading 24px (invoices frame) vs 26px (four other frames), the
  `Sample data` header pill, 4-item nav in the approvals frame. Kept the 5-item nav + 60px header.
- B5-MOB-02 duplicate mobile generations (`ada6083d`, `373e3692`, `ffcc77e2`) — PO must name the
  canonical generation.
- B5-SHELL-01 (resolved in `a668992`): `StitchShell` takes `rail={240|256|288}`; each page passes the
  width of its own frame. Settings hub 90.11 %, billing 48-86 %, insights 59-81 %, team 65.95 %. The one
  regression is settings-team-desktop (79.53 -> 75.86) although its heading now aligns at x=264.
- No mobile reference exists for settings, billing, team, auth families.
- Independent acceptance: not claimed; candidates are published for Kevin.

## Remaining ordered tasks

1. Every dependency-ready customer frame in the ownership register is implemented and captured.
2. Blocked on the Product Owner: B5-ONB-01 onboarding frames, B6-PUB-01/02 landing + pricing
   frames, B5-MOB-01 mobile chrome decision, B5-MOB-02 duplicate-generation choice, mobile
   references for the settings / billing / team / auth families.
3. Hand the published candidates (`5f64339`, `15098eb`) to Kevin for independent acceptance.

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
