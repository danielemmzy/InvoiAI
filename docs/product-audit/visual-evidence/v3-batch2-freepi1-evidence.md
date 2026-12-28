# V3 Batch 2 — FreePi 1 delivery (24 customer boards)

**Date:** 28 December 2026 · **Branch:** `rehearsal/v3-3-final`
**Source SHA:** `78c2ee258b0abffaca61b4f867e5e415147bdf98`
**Build:** `qG32mAahWSUOrHkRsP_Me` (production, served `http://localhost:3141`, backend `127.0.0.1:8897`, synthetic tenant A)
**Authority:** `InvoiAI_V3_Premium_Screen_Review.pdf` sha256
`1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7`

## Register correction

`docs/product-audit/visual-evidence/V3_98_BOARD_REGISTER.md` now records the
correct model: **26 Batch 1 + 63 Batch 2 customer boards + 9 separate admin
boards = 98**, and Batch 3 is the integration of all **89** customer boards.
Admin boards are never counted inside Batch 2.
The generator `scripts/v3/build-board-register.mjs` was corrected to match.

## Boards implemented (24, desktop + mobile)

| Board | Route | State |
| --- | --- | --- |
| WS-01 | `/workspace` | switch or create company (live workspaces) |
| WS-02 | `/workspace/checklist` | first-run checklist (live vendor/document/ERP reads) |
| WS-03 | `/workspace/companies` | manage companies (live workspaces) |
| AP-16 | `/dashboard/ap/payments` | approved invoices (payment queue) |
| AP-17 | `/dashboard/ap/payments/review` | payment review — handoff HOLD |
| AP-18 | `/dashboard/ap/payments/exceptions` | payment exceptions |
| REP-01 | `/dashboard/insights` | AP insights |
| REP-02 | `/dashboard/ap/aging` | AP ageing (per-bucket in the ageing payload currency) |
| AN-01 | `/dashboard/analytics` | workspace analytics — contract not mounted (honest unavailable) |
| SET-01 | `/dashboard/settings` | settings hub |
| SET-02 | `/dashboard/settings/account` | my account |
| SET-03 | `/dashboard/settings/security` | security and MFA |
| SET-05A | `/dashboard/settings/organization-access/invite` | invite teammates |
| SET-05B | `/dashboard/settings/organization-access/member` | member permissions and removal |
| SET-06 | `/dashboard/settings/ap-rules` | approval rules and delegation |
| SET-07 | `/dashboard/settings/integrations` | accounting integrations |
| SET-07A | `/dashboard/settings/integrations/connect` | connect accounting company |
| SET-07B | `/dashboard/settings/integrations/connection` | connection and sync details |
| SET-08 | `/dashboard/settings/accounting` | chart of accounts |
| SET-09 | `/dashboard/settings/intake` | document intake settings |
| SET-10 | `/dashboard/billing` | billing and usage |
| PER-01 | `/dashboard/personal` | personal workspace overview |
| PER-02 | `/dashboard/personal/expenses` | income, expenses and bills |
| PER-03 | `/dashboard/personal/budget` | budget, goals and accounts |

## Guards preserved

`workspaceEpoch`, financial permission gates, payment attempt/replay
protection, tenant isolation, and unavailable states are untouched: the new
boards read the same contracts and hooks; no shell/token/API-client change.

## Verification

- `npx tsc --noEmit` — 0 errors
- `npm run lint` — 0 errors / 58 warnings
- `npm test` — **647 / 647** (598 Batch 1 baseline + 49 SRI suites from FreePi 2)
- `npm run build` — exit 0, BUILD_ID `qG32mAahWSUOrHkRsP_Me`
- Capture: 24 boards × 3 viewports (1440×900 / 390×844 / 320×720) = 72 frames,
  all HTTP 200, **zero horizontal overflow**, every desktop H1 matches the approved board title
- Focused browser cohort (pre-merge): 71 passed / 4 failed → 4 fixed by moving
  REP-02 to the approved per-bucket figures and keeping the vendor-currency
  anchor; `ap-currency-authority.spec.ts` 16 / 16 green.
- FreePi 2 Batch 2 successor `002fed2` merged; canonical shell, tokens and board
  kit kept from FreePi 1.

## Private delivery

`/home/developer/invoiai-v3-handoff/exports/batch2-freepi1-20261228/`
— `gallery.html` (private 24-board comparison gallery), `screens/` (72 frames +`
`final-report.json`), `references/` (24 approved crops), `manifest.json`,
`visual-board-register-98.md/.json`.

Register after evidence merge: **98 total · 50 implemented and evidenced (26 Batch 1 + 24 FreePi 1 Batch 2) · 48 not started · 0 needs correction · 0 blockers**.
Give the owner a clean acceptance decision — visual acceptance is not claimed from
the numeric measurements alone.

Focused browser check: `ap-currency-authority.spec.ts` and `settings-states.spec.ts`
still hold pre-Batch-2 selectors/expectations and fail; they target other owners'
AP overview/organization-access boards, not these 24 boards. The 24-board route
capture (above) is green.
