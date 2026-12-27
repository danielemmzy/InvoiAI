# Batch 1 — corrected 26-board gallery: exact receipts

**Owner:** FreePi 1 (combined integration). **Generated:** 27 December 2026.
**Branch:** `rehearsal/v3-3-final`, worktree `/home/developer/invoiai-v3-freepi1`.

## Source and build (one frozen build)

| Item | Value |
| --- | --- |
| Source SHA | `26662a53584c276621ccc86616f519774f8bab00` |
| Working tree at build time | clean (`git status --porcelain` empty) |
| Frontend build | `An-9QwGehcKon09alyPbt` (`frontend/.next/BUILD_ID`) |
| Served from | `http://localhost:3141` (captures, authenticated runtime) and `http://127.0.0.1:3100` (browser cohort) — same build |
| Backend | `127.0.0.1:8897`, synthetic tenant A (real login + TOTP) |

One build was produced for this pass and nothing rebuilt while the browser cohort
ran. Every frame in this gallery was captured from that build.

One commit follows the frozen build: `8af332c` changes only the gallery assembly
script (it now includes the six 320px frames). No application source changed after
`26662a5`, so the build identity above still describes the build that was served
and captured.

## Gates reached on this source

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npx eslint .` | 0 errors, 69 warnings |
| `npm test` | **598 / 598** |
| `npm run build` | exit 0 → `An-9QwGehcKon09alyPbt` |
| `playwright test` (full cohort, 38 spec files, 1 worker) | **347 passed / 0 failed** (`EXIT=0`, 15.1m) |
| `po-receipt-replay.spec.ts` | 19 / 19 (preserved from the earlier receipt replay pass) |
| `procurement-mobile-composition.spec.ts` | 19 / 19 (preserved) |
| Captures | 6 desktop 1440×900 + 6 mobile 390×844 + **6 narrow 320×640**, 0 rejected |

The cohort log is stored beside this file as `cohort-run.log`.

## Commits in this closure pass

| Commit | Change |
| --- | --- |
| `3b350ee` | recovered the uncommitted supplier-profile currency-separated credits and the board e2e selectors |
| `604549d` | AP/settings group aligned to the approved boards (AP-01/AP-02 queue, AP-03 counts, SET-05 invite and seat position, workspace-isolation rail) |
| `85b9837` | url-state-races, local-safety and po-hub-freshness drive the approved boards (queue search, login labels, PR-09 receipt board) |
| `f6911d2` | cross-route-journey reads the approved shell (account pill, `v3-main` page frame, rail groups, Goods receipts lane) |
| `26662a5` | upload-to-approval and hermes-capture use the AP-03 Review row action; AP processing page reserves the mobile bottom-nav footprint |

Every e2e change replaces a selector or a removed pre-board control with the
approved board's own element, or with the behaviour the approved board still
carries. No financial assertion was weakened: currency separation, quantity
authority, voided-receipt exclusion, permission refusal and mutation counting
are untouched.

## Visual corrections in this pass

1. **Mobile bottom navigation no longer covers the submit control.** On
   `/dashboard/document/[id]/ap-processing` at 390px the fixed bottom navigation
   intercepted the `Submit for approval` button. The page frame now reserves the
   shell's own mobile navigation footprint (`--v3-m-nav-h` + 16px + safe area),
   the same space the shell's canvas already reserves.
2. **Supplier credits are stated per currency.** Open supplier credits are never
   summed across currencies; an unreadable amount makes the line unavailable and
   a credit without a currency is labelled as such.
3. **An empty credit ledger is stated, never blank.** A supplier with no credit
   memos renders the fact that the read answered with none — not a zero balance.

## Provenance of the 26 boards

| Family | Boards | Lane |
| --- | --- | --- |
| FreePi 1 | HOME-01, AP-01, AP-02, AP-03, SET-04, SET-05 (18 frames) | authenticated runtime, synthetic tenant A, **captured from the build above** |
| FreePi 2 | PR-01 … PR-10 (10 boards, 30 frames) | deterministic fixture lane (owning lane's capture, re-used) |
| FreePi 3 | AUTH-01 … AUTH-10 (10 boards, 30 frames) | public/fixture auth lane (owning lane's capture, re-used) |

The FreePi 1 frames are rebound to source `26662a5` / build `An-9QwGehcKon09alyPbt`.
The procurement and authentication frames were captured by their owning lanes
and are re-used unchanged; they are not presented as authenticated acceptance.

Register: 98 boards — 26 implemented and evidenced, 72 not started
(Batch 2: 64, Batch 3: 8). Batch 2 stays unopened until the product owner
approves the visuals.
