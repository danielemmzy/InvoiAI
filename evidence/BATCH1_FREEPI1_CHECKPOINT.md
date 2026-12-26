# FreePi 1 — V3 Batch 1 checkpoint

**Last updated:** 26 December 2026 (after the continuation pass). Update before
every expensive command and at the end of every pass.

## Current state

| Item | Value |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi1` |
| Branch | `rehearsal/v3-3-final` |
| Candidate SHA | **`4836bbfde3edc88d8244c1a36640620e7d84256e`** |
| Build | `cSpdjghh5mqPrX7VsjzGM` (production, `http://localhost:3141`, backend 8897, tenant A, `NEXT_PUBLIC_BACKEND_COMMIT=5fa15d7…`) |
| Gates | tsc 0 · lint 0 errors / 50 warnings · `npm test` **572 / 572** · build 0 |
| Register | `98 total · 88 not started · 7 needs correction · 3 implemented and evidenced · 0 blockers` |
| Evidence | `/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/` |
| Gallery (Drive) | `InvoiAI-V3-Batch1-gallery-freePi1-2026-12-26` (private, re-exported) |
| Acceptance record | `evidence/V3_BATCH1_ACCEPTANCE.md` |

## Done in Batch 1 (cumulative)

1. **98-board register reconciled** (49 content pages × 2 distinct board codes = 98
   unique desktop boards; 89 customer / 9 admin).
2. **Executable component reference** at `/dashboard/design`.
3. **Bundle + verification** delivered to FreePi 2 / FreePi 3.
4. **Canonical icon registry** — `components/v3/icons.tsx` + plain-TS
   `components/v3/iconNames.ts` (Node-test-resolvable), wired through
   `SummaryCard`, `Sidebar`, `MobileChrome`, `nav.ts` and the new compositions.
5. **Home-01 Finance overview composition** (this pass): navy hero band + CTA,
   labelled Date range / Currency filters, six canonical `SummaryCard`s, two
   illustrative status charts, the approved footer action bar placed **above**
   the below-fold honest sections; below-fold keeps aging snapshot, needs
   attention, reconciliation summary, plan usage, recent documents.
6. **AP-01 Work Queue · Invoices** (earlier pass): heading, 3 tabs, 4-field
   filter row, 3 summary cards, 4-column table, pager, Export view bar.
7. **AP-02 Work Queue · Exceptions composition** (this pass): 4 labelled
   filters (Search · Severity · Type · Status), 3 contract-backed summary cards
   (Open exceptions / High severity / In review), 4-column exception table
   (Invoice · Exception · Supplier · Severity) with Review action, cursor pager
   and Clear filters. Honest deviations recorded in the register.
8. **AP-03 Work Queue · Approvals composition** (this pass): tab strip,
   Scope · Status · Search filters, two summary cards, approvals table.
9. **SET-04 Company details** / **SET-05 Team and access**: approved headings +
   subtitles; composition gaps recorded honestly (contract fields only).
10. **Shell proof** across the captured boards: rail 248, header 68, gutters
    32 / 36, overflow 0; 6 desktop (1440×900) + 6 mobile (390×844) captures,
    **6 × 320px overflow checks = 0**, 0 page errors, 0 rejects, 1 expected note
    (AP-02 has no approved mobile proof panel).

## Board evidence (this pass — 4836bbf / build cSpdjghh5mqPrX7VsjzGM)

| Board | Route | Status | exact | content exact | rgb |
| --- | --- | --- | --- | --- | --- |
| HOME-01 | `/dashboard` | Implemented and evidenced | 0.4999 | 0.4575 | 0.8146 |
| AP-01 | `/dashboard/work-queue` | Implemented and evidenced | 0.3407 | 0.3733 | 0.9028 |
| AP-02 | `/dashboard/work-queue?view=exceptions` | Needs correction (honest labels/filter deviations recorded) | 0.3391 | 0.3854 | 0.9071 |
| AP-03 | `/dashboard/approvals` | Implemented and evidenced | 0.3854 | 0.4392 | 0.9173 |
| SET-04 | `/dashboard/settings/organization` | Needs correction (form composition) | 0.3022 | 0.5163 | 0.8750 |
| SET-05 | `/dashboard/settings/organization-access` | Needs correction (team table composition) | 0.2196 | 0.4345 | 0.8958 |

Similarity is **not** acceptance. Owner acceptance: not reviewed (Kevin is the
independent authority).

## Still open (recorded in the register, none claimed)

* **SET-04**: approved board shows eight fields directly on the page; the live
  form is one card with the contract-backed fields (Legal Entity Name, Workspace
  ID, Reporting Currency, Fiscal Year Start, Country). Fields the contract does
  not carry (Company type, Tax ID, Registration number, Locale, Time zone) are
  not drawn.
* **SET-05**: approved 2-field / 4-column team table vs the live member list,
  role controls and invitation modal.
* **AP-02**: board summary labels are illustrative (Blocking / Needs evidence /
  Unresolved mutation) — live cards state contract counts; Assignee filter has
  no contract field → Status; queue has no free-text search → Search filters the
  page in hand.
* **Other owners (FreePi 2)**: PR-01, PR-06, SRI-01, SRI-01Q, plus WS-01 / WS-03
  / SRI-02R / SET-06 screens not built.
* **Not run this pass**: the 326-test Playwright browser cohort.
* **Successors**: FreePi 2 `feat/v3-frontend-workflows` `e3b526b` and FreePi 3
  `feat/v3-frontend-particle1` `99c4a1e` are **not merged** into this branch
  (their WorkQueue/approvals hunks overlap this pass's files).
* **Host disk**: ~1.8 GB free (99 % used); one build at a time only.

## Exact next command

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && npx tsc --noEmit && npm run lint \
  && npm test && npm run build
cd /home/developer/invoiai-v3-freepi1/frontend && node scripts/v3/capture-batch1.mjs
cd /home/developer/invoiai-v3-freepi1 && node scripts/v3/merge-evidence.mjs \
  && node scripts/v3/build-gallery.mjs \
  && rclone copy /home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-20261226 \
       flowdrive:InvoiAI-V3-Batch1-gallery-freePi1-2026-12-26 --transfers 8 --update
```

## Trap paid for this pass

* The capture must **wait for settled state** (`waitForSettled`: no `.sk-skeleton`,
  no `[aria-busy]`, no `[role=status]` containing "loading") — the backend now
  answers in 2–6 s, so a fixed 1.8 s sleep photographs loading screens.
* Re-login in a retry must `context.clearCookies()` first; otherwise `/login`
  bounces the authenticated context and the route lands on `/mfa?step_up=1`.
* `nav.ts` importing `components/v3/icons` (`@/` alias, JSX) breaks `node --test`
  resolution — the canonical names live in the plain-TS `iconNames.ts`.
* `.sk-canvas > .sk-desktop-only` forces column layout, so the footer bar must
  not carry `sk-desktop-only` (its own CSS already hides it <1024px).

## Ownership note

FreePi 1 owns the six Batch 1 foundation boards: HOME-01, AP-01, AP-02, AP-03,
SET-04, SET-05 (register owner field updated). No production change, no public
publication, no spend.
