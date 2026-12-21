# Batch 5 — Chart of accounts frame attribution & evidence

Screen: `/dashboard/settings/accounting`
(`frontend/src/components/stitch/settings/ChartOfAccountsStitch.tsx`, panels and fields in
`ChartOfAccountsPanels.tsx`, selection rules in `frontend/src/lib/chartOfAccounts.ts`).
Route wrapper: `frontend/src/app/dashboard/settings/accounting/page.tsx` (canonical `StitchShell`).

Composition transcribed from the approved frame `291d30c7ec0d40c1b99ea7fa32ef895a`
("InvoiAI — General Settings: Chart of Accounts"), read from the approved HTML export in
`/home/developer/stitch-recovery/screens/291d30c7…`, not from the screenshot alone.

| Frame registered | Reference | Reference draws | Resolution |
| --- | --- | --- | --- |
| `settings-accounting-desktop` | `291d30c7…` | page header, settings sub-navigation card, summary card with three metric tiles, accounts table card | transcribed; metrics re-derived from the contract, row actions added |

The second accounting frame named in the missing-design register (`2f518a6…`) is **not present**
in the recovered export (`/home/developer/stitch-recovery/screens/` has no such id and the
manifest does not list it). It is recorded as category **B** (export not located); implementation
proceeded on the frame that does exist.

## Measured (production build, 1280×1024 @ DPR 2, deterministic fixtures)

Both sides are rendered at the same CSS viewport and device scale factor and compared at native
dimensions — nothing is resized, cropped or interpolated.

| Frame | Identical % | Mean abs Δ | Dimensions | Unmatched px | Horizontal overflow |
| --- | --- | --- | --- | --- | --- |
| `settings-accounting-desktop` | 68.189 | 8.104 | 2560×2048 vs 2560×2048 | 0 | none at 1280 px or 390 px |

Reference render parity for this frame is 0.942 (rendering the shipped reference HTML reproduces
its PNG at 94.2 %; the residual is antialiasing in the reference's own CDN-rendered icons). The
remaining page difference is concentrated in the shared shell — the reference sidebar shows a
single "Settings" active item, no counted nav badges, an `ERP Synced` pill and a photo avatar,
while the canonical shell renders the workspace identity, counts and the profile menu. That gap is
identical on every already-accepted Batch 5 screen and is a shell decision, not a content defect.

Evidence (application screenshots are real renders, never substituted with reference images):

```
docs/product-audit/visual-evidence/batch-05-settings/settings-accounting-desktop/
  01-stitch-original.png         reference rendered from its own approved HTML
  02-before.png                  application before the migration
  03-implemented.png             application after the migration
  04-overlay.png                 reference + 50 % application overlay
  05-pixel-difference.png        per-pixel difference image
  06-side-by-side.png            side-by-side, half width each
  verification.json              hashes, geometry, metrics for the run above
```

## Data honesty — what the frame draws vs what the contract owns

| Frame element | Customer contract | What is rendered |
| --- | --- | --- |
| `ACTIVE GL ACCOUNTS 142` | `GET /ap/chart-of-accounts` | active account count, with "of N in the chart" |
| `ERP CONNECTION — Last synced from NetSuite ERP / Today, 09:42 AM EST` | `GET /integrations` returns provider + `is_active` only | the connected provider name, or `No provider connected`; no timestamp is invented |
| `AUTO-CODING COVERAGE 96.4 % / +1.2 % this month` | no coverage endpoint | replaced by `POSTABLE FOR CODING` — the count of active, postable accounts, the number AP coding actually depends on |
| `SYNCED` chip | same `/integrations` read | `SYNCED` only when a connection is active, otherwise `NOT CONNECTED` |
| `Sync Now` | `POST /ap/chart-of-accounts/sync` | the real ERP pull, same hook the legacy page used |
| `Manage Chart of Accounts →` | page-local | opens the inline account editor (the management surface of this page) |
| `Top Active GL Accounts` table with `30-DAY VOLUME` | no volume or mapping endpoint | the full chart with `GL Code / Account Name / Category / Status / Actions`; no monetary column is drawn |
| `View all 142 accounts` | page-local | toggles inactive accounts in the list (real behaviour, real count) |
| Sub-nav `Tax & Compliance`, `Notifications` | no customer surface exists | rendered as unavailable (`aria-disabled`, non-interactive) rather than linking to a 404 |
| Sub-nav `Company Profile`, `ERP & Integrations`, `Approval Workflows` | existing routes | links to `?section=general`, `/integrations`, `/dashboard/settings/ap-rules` |

No financial figure, coverage percentage or sync timestamp is fabricated anywhere on this screen.

## Behaviour preserved from the pre-Stitch page

Create, update, deactivate and reactivate an account; load the starter chart; search by code,
name, type or subtype; hide/show inactive accounts; loading, empty, permission-denied (403) and
error states with retry. Every write still goes through
`POST/PATCH/DELETE /ap/chart-of-accounts*`.

## Verification receipts

- `npx tsc --noEmit` — clean.
- `npx eslint .` — 0 errors, 40 warnings (all pre-existing in files this change does not touch).
- `npm test` — 84/84 pass, including the 5 new cases in `src/lib/chartOfAccounts.test.ts`
  (inactive hidden by default, search across code/name/type/subtype, combined filter, counters,
  header-only account never postable).
- `npm run build` — success; served with `next start -p 3167` after `rm -rf .next`.
- `node tests/visual/accounting-check.mjs` — 18/18 assertions pass against the production build:
  one `h1`, accessible table caption, inactive account hidden/shown, status pills, counter line,
  search narrowing, editor open/close with focus in the first field, no horizontal overflow at
  1440 px or 390 px, every field labelled, sub-navigation reachable on mobile.
- `node tests/visual/frame-compare.mjs settings-accounting-desktop` — metrics in the table above.

This is fixture-backed visual and browser verification. It does not claim authenticated backend
execution: no write was performed against a live API in these runs.
