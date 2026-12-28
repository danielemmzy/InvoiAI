# FreePi 1 — V3 Batch 2 checkpoint

**Last updated:** 28 December 2026 (Batch 2 closure pass — 24/24 boards evidenced).

| Item | Value |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi1` |
| Branch | `rehearsal/v3-3-final` |
| Source SHA | `78c2ee258b0abffaca61b4f867e5e415147bdf98` |
| Build | `qG32mAahWSUOrHkRsP_Me` (production, `http://localhost:3141`, backend 8897, tenant A) |
| Gates | tsc 0 · lint 0 errors / 58 warnings · `npm test` **647 / 647** · build 0 |
| Register | 98 total · **50 implemented and evidenced** (26 Batch 1 + 24 FreePi 1 Batch 2) · 48 not started · 0 needs correction · 0 blockers |
| Boards | 24 assigned boards; 72 capture frames (24 × 3 viewports), all HTTP 200, 0 overflow, headings match |
| Evidence | `/home/developer/invoiai-v3-handoff/exports/batch2-freepi1-20261228/` (private, mode-independent) |
| Gallery | `/home/developer/invoiai-v3-handoff/exports/batch2-freepi1-20261228/gallery.html` |

## Boards closed (24)

WS-01, WS-02, WS-03, AP-16, AP-17, AP-18, REP-01, REP-02, AN-01,
SET-01, SET-02, SET-03, SET-05A, SET-05B, SET-06, SET-07, SET-07A, SET-07B,
SET-08, SET-09, SET-10, PER-01, PER-02, PER-03.

## Integration state

- FreePi 2 Batch 2 successor `002fed2` is merged (`a3700ca`); canonical shell,
  tokens and Batch 2 BoardKit remain FreePi 1's.
- FreePi 2's 31 Batch 2 boards remain marked separate/not re-evidenced here.
- FreePi 3 Batch 2 onboarding is not integrated and is not claimed.
- No shell/token/API-client/permission change in this pass.

## Exact next commands

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build
# restart :3141 with the runtime env, then recapture:
cd /home/developer/invoiai-v3-freepi1 && node /home/developer/invoiai-v3-handoff/exports/batch2-freepi1-20261228/capture.mjs http://localhost:3141 /home/developer/invoiai-v3-handoff/exports/batch2-freepi1-20261228/screens final
node scripts/v3/merge-batch2-freepi1-evidence.mjs
```

## Traps paid for

- Login step-up is slow (5–8 s) and lands on `/mfa?step_up=1` before the
  dashboard; a capture must wait for the real POST plus MFA before sampling.
- Use `http://localhost:3141`, never `127.0.0.1` (BFF CSRF origin check).
- The 3141 server needs `BACKEND_API_URL` and `BFF_SESSION_SECRET` loaded from
  the runtime env file, otherwise the BFF returns 503.
- Reuse the same authenticated page inside a capture loop can pick up a delayed
  step-up redirect; use a fresh context per frame with the session cookies.

Batches: 7/9 prior tasks were already in source; this pass finished the
register status merge and private gallery as tasks 8 and 9.
