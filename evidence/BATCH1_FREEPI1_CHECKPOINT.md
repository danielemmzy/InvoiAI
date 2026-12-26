# FreePi 1 — V3 Batch 1 checkpoint

**Last updated:** 26 December 2026 (after the combined Batch 1 integration pass).
Update before every expensive command and at the end of every pass.

## Current state

| Item | Value |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi1` |
| Branch | `rehearsal/v3-3-final` |
| Candidate SHA | `21d0b06aedc38bcd58ed4a37138dbb969a7b1b96` |
| Build | `1aGNR0KCbqQ2Mjt9ta5oi` (production, `http://localhost:3141`, backend 8897, tenant A) |
| Gates | tsc 0 · lint 0 errors / 69 warnings · `npm test` **598 / 598** · build 0 |
| Register | `98 total · 88 not started · 4 needs correction · 6 implemented and evidenced · 0 blockers` |
| Evidence | `/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/` |
| Gallery (private) | `/home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-combined-20261226/` · Drive `flowdrive:InvoiAI-V3-Batch1-gallery-freePi1-combined-2026-12-26` |
| Acceptance record | `evidence/V3_BATCH1_ACCEPTANCE.md` §11 |

## Merged on this branch (combined Batch 1)

| Successor | SHA | Result |
| --- | --- | --- |
| FreePi 2 procurement Batch 1 | `e3b526b` | merged, 15 conflicts resolved per hunk |
| FreePi 2 procurement Batch 1 **mobile** closure | `515c484` (`0cd0985`) | merged, canonical shell kept |
| FreePi 3 authentication Batch 1 closure | `7b2dcf4` (`abcf38a`) | merged, canonical icon registry kept |

## Done in this pass

1. **Combined integration** — the three successors above are on the branch; the
   canonical v3 components, styles, icons, shell and navigation are FreePi 1's.
2. **AP-02 / SET-04 / SET-05 composition closed** against the approved boards
   (approved card labels with contract rules; the flat 8-field Company details
   form with its footer actions; the 4-column Team and access table with pager
   and footer actions). Residual contract-authority notes recorded per board.
3. **MFA integration fix** — the six OTP cells spread a pasted/autofilled
   six-digit code, which unblocks the shared runtime login helper.
4. **Evidence re-captured on the integrated build** — 6 desktop + 6 mobile,
   0 rejected, 0 overflow at 320px, SHA and build recorded in the manifest.
5. **Test inventory reconciled** — the stale pre-V3 shell selectors and rail
   labels in `mobile-shell`, `shell-consistency`, `shell-resilience`,
   `cross-route-journey` and `ap-route-views` were updated (see §11.1 of the
   acceptance record).

## Still open

* **Combined browser cohort** — run at `9eef576`: 215 passed / 111 failed; the
  failures are stale expectations in the merged procurement and AP lanes (the
  PR-09 receipt page flow, procurement board text, AP-02/AP-03 composition).
  Recorded in §11.1; not claimed as passing.
* **Register** — 4 boards need correction (PR-01, PR-06, SRI-01, SRI-01Q,
  owned by FreePi 2) and 88 are not started.
* **Not merged**: nothing outstanding from the three Batch 1 lanes as of this
  SHA.
* **Host disk**: ~1 GB free — one build at a time only.

## Reconciliation notes carried forward

* The registration of new procurement unit tests bumped the list to 66 files
  (598 tests).
* `scripts/v3/merge-evidence.mjs` now separates **composition gaps** (which keep
  a board at "Needs correction") from **authority notes** (a control the
  contract cannot back), so a board is never called complete for a design reason
  alone.

## Exact next command

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && npx tsc --noEmit && npm run lint \
  && npm test && npm run build
cd /home/developer/invoiai-v3-freepi1/frontend && node scripts/v3/capture-batch1.mjs
cd /home/developer/invoiai-v3-freepi1 && node scripts/v3/merge-evidence.mjs \
  && node scripts/v3/build-gallery.mjs /home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-combined-20261226 \
  && rclone copy /home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-combined-20261226 \
       flowdrive:InvoiAI-V3-Batch1-gallery-freePi1-combined-2026-12-26 --transfers 8 --update
```

## Traps paid for

* The shared runtime login helper fills all six digits into the first OTP cell;
  without the spread-on-input the Verify button never enables.
* `page.fill()` respects `maxlength`, so the cells must not carry `maxLength={1}`
  when they distribute a pasted code.
* Playwright specs written for the pre-V3 chrome still look for
  `.sk-mobile-bar`, `.sk-bottom-nav`, `header.sk-topbar` and `aside.sk-rail`;
  the canonical classes are `.v3m-header`, `.v3m-bottomnav`, `header.v3-topbar`
  and `aside.v3-rail`.
* `PW_BASE_URL` must be `http://127.0.0.1:3100` for the mocked specs (their
  session cookie is set for that origin); the real-login capture harness must use
  `http://localhost:3141` (the BFF rejects the cross-origin POST otherwise).
