# Batch V3-3 integration plan — FreePi 1 (sole final frontend integrator)

Status: **prepared, not executed.** No FreePi 2 or FreePi 3 successor has been
merged into `feat/v3-frontend-core`. Recovery references are not merge authority.

## 1. The three candidates as they actually are

| Owner | Branch | Published tip | Common ancestor with FreePi 1 | Notes |
| --- | --- | --- | --- | --- |
| FreePi 1 | `feat/v3-frontend-core` | `ba3d274` (this correction) | — | 401 tests, build at the source in `V3_PROGRESS.md` |
| FreePi 2 | `feat/v3-frontend-workflows` | `5d2dad1bea94169a9c567ba561e4ded124bbf784` | `71c5781e9a53b27f3f75123cd39c18ee07320663` (Batch 4 successor) | descends from the frozen V3 ancestor and the Batch 4 successor |
| FreePi 3 | `feat/v3-frontend-particle1` | `4900955e8fe5f297bdba45bb58b501853160b0fa` | `95b308338cd16d3fb75e4079a9d5204fc20ebc5e` (frozen V3) | descends from the frozen V3 ancestor only |
| Backend | `feat/v3-supplier-reconciliation` | `e94c8022254a964d2445acdb458ce550d00ca288` | — | reconciliation read contract v1 |

Ancestry verified with `git merge-base --is-ancestor`. Both Batch 4 successor
commits (`95b30833…` frozen and `71c5781e…` verified) are preserved by every
candidate; the merge must keep both reachable.

## 2. Integration sequence

1. **Freeze.** All four owners stop pushing to their branch tips. Record every
   tip SHA in `V3_PROGRESS.md` before anything moves.
2. **Merge FreePi 3 first** (`4900955`, or its reviewed successor). It is the
   oldest common base (frozen V3 only), so merging it first means the later
   merges carry no auth churn. Conflicts expected: `globals.css` /
   `auth-stitch.css` (the heading-wrap rule added here) and `app/(auth)/**`
   (FreePi 3 owns those pages — FreePi 1 keeps its hands off the page files).
3. **Merge FreePi 2 second** (`5d2dad1`). It already descends from FreePi 1's own
   base, so this is a fast-forward-shaped merge plus FreePi 2's own files
   (suppliers, procurement, reconciliation cases, statements, close). Conflicts
   expected: `components/stitch/nav.ts` (FreePi 2 adds reconciliation routes),
   `app/dashboard/page.tsx` (overview entry points), `frontend/package.json`
   (`test` script list).
4. **Re-run the union inventory** (below) and resolve every duplicate test file
   by keeping one copy, not two.
5. **Re-check the backend contract binding** against `e94c802` and re-run the
   reconciliation fixture against the merged client.
6. **One source-stable verification** on the merged tree: type-check, lint,
   union tests, one production build, the combined journey matrix, desktop and
   mobile capture. Nothing is accepted on the strength of pre-merge evidence.

Do not merge any tip that has not had an independent review disposition from
Kevin. A recovery reference is not that disposition.

## 3. Ownership conflicts and their resolution

| Surface | Owner | Resolution |
| --- | --- | --- |
| `app/(auth)/**`, onboarding pages | FreePi 3 | FreePi 1 does not edit these files. |
| `components/auth/auth-stitch.css` | FreePi 1 | Heading-wrap correction applied here (7/5 split above 1280px) and shared; FreePi 3 accepts it as-is. |
| Company switcher (`/workspace`, `components/stitch/workspace/**`) | FreePi 1 | **Countersigned: FreePi 1 keeps this lane.** FreePi 3's onboarding continues to hand off to `/dashboard`, where the switcher picks the new company up. No move. |
| `sfa-recovery-*` rules in `globals.css` | FreePi 1 | Left in place; removing them is cosmetic and not part of this correction. |
| Shell, grouped navigation, Work Queue | FreePi 1 | FreePi 2's reconciliation routes are added to `nav.ts` on merge; FreePi 1 owns the merged file. |
| Reconciliation detail screens (register, case, evidence, statements, close) | FreePi 2 | FreePi 1 consumes only the read-only overview; the summary card links into FreePi 2's routes. |
| Backend contracts | Backend custodian | FreePi 1 consumes, never edits. |

## 4. Shared component and contract compatibility

- **Tokens and primitives**: both sides use the same `bg-page-bg` /
  `surface-white` / `primary-container` set; no competing design system was
  introduced in this correction.
- **API contracts**: FreePi 1 changed no backend contract. The payment attempt
  ledger is browser-local only and calls the existing schedule and cancel
  endpoints unchanged. `idempotency_key` remains honoured only on the schedule
  route (backend `payment_instruction_service.py` dedupes on org + key); no
  cancellation idempotency was invented.
- **Reconciliation read v1**: unchanged since `411d3c6`; FreePi 2's five new
  reconciliation test files must be run against the same fixture.

## 5. Union of the regression inventories

Not a sum of agent counts — the three lists overlap heavily:

| Measure | Value |
| --- | --- |
| FreePi 1 test files | 55 |
| FreePi 2 test files | 49 |
| FreePi 3 test files | 44 |
| Files present on all three branches | 44 |
| Files only FreePi 2 adds | 5 (`apSelection`, `purchaseOrderCreate`, `purchaseOrderCreateFlow`, `reconciliationCases`, `reconciliationRead`) |
| Files only FreePi 3 adds | 0 |
| **Union of test files after integration** | **60** |

The merged test count must be measured on the merged tree, not derived by
addition. FreePi 1's own inventory at this correction is 401 passing tests.

## 6. Combined functional browser journey matrix

Each journey is run once, on the merged source, against a synthetic
authenticated identity in the non-production environment.

| # | Journey | Owner of the screen | Pass condition |
| --- | --- | --- | --- |
| 1 | Overview card → work destination | FreePi 1 | destination route matches the card, counts are workspace-scoped |
| 2 | Work Queue → exact invoice or exception | FreePi 1 | the exact record id opens, back-navigation returns to the same row |
| 3 | Company switching → isolated workspace data | FreePi 1 | only the chosen workspace's data renders; stale answers discarded |
| 4 | Payments register → payment detail | FreePi 1 | detail matches the row identity, currencies never combined |
| 5 | Payment submission safeguards | FreePi 1 | one request per press; lost outcome keeps the warning after reload |
| 6 | Settings edit → save → readback | FreePi 1 | the stored record, not the request echo, confirms the save |
| 7 | Team invitation → truthful pending state | FreePi 1 | invitation is not reported as membership or delivery |
| 8 | Supported member management | FreePi 1 | role/removal gates hold, owner protected |
| 9 | Billing → authoritative plan and usage | FreePi 1 | plan/usage come from the service; missing contracts stated |
| 10 | Integrations → supported connections | FreePi 1 | connected / not connected only; no live provider claim |
| 11 | Reports → date filtering and totals | FreePi 1 | range scopes the request, totals per currency, no single-point trend |
| 12 | Reconciliation overview → owned workflow entry | FreePi 1 → FreePi 2 | the entry lands on FreePi 2's route with the right identity |
| 13 | Authentication and company-switching handoff | FreePi 3 → FreePi 1 | onboarding completes into `/dashboard` with the new company active |
| 14 | Mobile navigation and critical interactions | FreePi 1 | 390 and 320 widths, no overflow, keyboard reachable |

## 7. Authenticated acceptance lane — status after the rehearsal

The lane was executed on the rehearsal branch: the contained synthetic staging
on this host (loopback, synthetic tenants A/B) signs in through the real BFF
with a generated TOTP and lands on `/dashboard`. See `V3_REHEARSAL_REPORT.md`.

Remaining operational prerequisite: the preview API process must run a backend
build at or after `e94c802` for the reconciliation read-contract routes; the
current process is the 22 December build.

### Original statement (kept for the record)

The lane exists and is executable; only the session is missing.

```
prerequisite: a non-production staging session (a valid auth cookie for a
synthetic identity with a business workspace) that can be handed to the local
served build at 127.0.0.1:3141.

steps once the session exists:
  1. cd frontend && npm run build           # bind the BUILD_ID to the merged SHA
  2. npx next start -H 127.0.0.1 -p 3141
  3. inject the session cookie into the Playwright context (never weaken MFA)
  4. run the 14 journeys above, capturing 1440 / 768 / 390 / 320
  5. compare against the private approved boards under
     /home/developer/invoiai-v3-handoff/authority/ (never copied into the repo)
  6. record the BUILD_ID and the SHA beside every capture
```

What is **not** accepted as evidence: a 200 on `/login`, a 307 to `/login`, or a
capture of the public auth surface. Those only prove the server serves the build.

Current blocking condition (D5): no staging session is available to this
worktree, so journeys 1–12 and 14 and every authenticated capture remain
unexecuted. No authentication or MFA control was weakened to work around it.
