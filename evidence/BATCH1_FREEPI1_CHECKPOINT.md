# FreePi 1 — V3 Batch 1 checkpoint

**Last updated:** 26 December 2026. Update before every expensive command and at
the end of every pass.

## Current state

| Item | Value |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi1` |
| Branch | `rehearsal/v3-3-final` |
| Candidate SHA | **`b718960211d4415920ef54d16ed670075b8b7edd`** |
| Build | `-pJhk9ShORlV85jI2tv5c` (production, `http://localhost:3141`, backend 8897, tenant A) |
| Gates | tsc 0 · lint 0 errors / 48 warnings · `node --test` 43/43 · build 0 |
| Register | `98 total · 89 not started · 8 needs correction · 1 implemented and evidenced · 0 blockers` |
| Evidence | `/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/` |
| Gallery (Drive) | `InvoiAI-V3-Batch1-gallery-freePi1-2026-12-26` |
| Acceptance record | `evidence/V3_BATCH1_ACCEPTANCE.md` |

## Done in Batch 1

1. **98-board register reconciled.** 49 content pages × 2 **distinct** board
   codes = 98 unique approved desktop boards (not 49 codes × 2 states). 97 is
   the crop detector's count; 20 mobile panels are proofs, not boards. 89
   customer / 9 admin (STAFF ADMIN). Old register preserved as
   `…pre-reconciliation.*`.
2. **Executable component reference** at `/dashboard/design` — every approved
   primitive and state through `@/components/v3` only, inside the canonical shell.
3. **Bundle + verification** delivered to FreePi 2 / FreePi 3
   (`contracts/batch1-canonical-bundle/`). Primitives byte-identical in all three
   worktrees; 5 files import them in FreePi 2, 9 in FreePi 3; FreePi 2's
   `BoardSummaryCard` wraps the canonical `SummaryCard`.
4. **AP-01 finished** — three SummaryCards, four-field filter row, four-column
   invoice table, pager, Export view bar. Register status: implemented and evidenced.
5. **SET-04 → `Company details`**, **SET-05 → `Team and access`** (board titles).
   Also corrected the mapping: the route's board is SET-05, not SET-05A.
6. **HOME-01 → `Finance overview`** heading + subtitle.
7. **Shell proof** across Overview / AP / Procurement / Reconciliation / Settings:
   rail 248, header 68, gutter 32/36, zero overflow; 8 mobile captures at 390 and
   320, zero overflow.
8. **Exact-pixel evidence** for 9 boards + diff images; 18 screenshots; gallery
   uploaded to the private Drive with working links.

## Pending (all recorded in the register, none claimed)

* **FreePi 2 (requested, not edited by FreePi 1):** PR-01, PR-06, SRI-01, SRI-01Q
  headings; AP-03 heading; the four board compositions; the `?workflow=` case
  filter; WS-01 / WS-03 / SRI-02R / SET-06 screens not built.
* **FreePi 1:** HOME-01 overview composition (hero band + 6 cards + 2 charts);
  SET-04 settings form composition; SET-05 two-field / four-column team table;
  AP-02 work-queue exceptions composition.
* **Not run this pass:** the full 326-test browser cohort.

## Exact next command

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && npx tsc --noEmit && npm run lint \
  && node --test src/lib/workQueueNavigation.test.ts src/lib/screenIntegration.test.ts src/lib/v3Navigation.test.ts \
  && npm run build
```

Then re-capture:

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && node scripts/v3/capture-batch1.mjs
cd /home/developer/invoiai-v3-freepi1 && node scripts/v3/merge-evidence.mjs \
  && node scripts/v3/build-gallery.mjs \
  && rclone copy /home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-20261226 \
       flowdrive:InvoiAI-V3-Batch1-gallery-freePi1-2026-12-26 --transfers 8 --update
```

## Traps paid for

* The crop manifest records **one** board code per page (the left column). Any
  accounting built on it alone under-counts the library by 49 boards.
* `node` scripts that import `playwright` must live under `frontend/` — Playwright
  resolves from the script's own directory.
* A canvas comparison of two `file://` images throws; pass them as `data:` URLs.
* `setsid nohup next start` dies with the parent shell. Use a background job.
* `next start` takes ~4 s to bind; `ss -ltn` before the first request.
* The server must be rebuilt **and restarted** after a source edit, or the capture
  photographs the previous build.

## Ownership note

FreePi 1 edited only its own files. No FreePi 2 or FreePi 3 route, component or
token was modified. No production change, no public publication, no spend.
