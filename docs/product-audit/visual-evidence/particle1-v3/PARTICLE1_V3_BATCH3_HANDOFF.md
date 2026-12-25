# FreePi 3 / Particle 1 — Batch V3-3 successor

Date: 2026-12-25
Model: `deepseek-v4.1-flash` (actual `PI_MODEL` of the session; no controlled
model-comparison claim).
Worktree: `/home/developer/invoiai-v3-freepi3`
Branch: `feat/v3-frontend-particle1` — **published**
Head: `5787c1a`
Consumed checkpoint: `0e6cb1313683c6976d325db0a9ecafc309a3dc5f`

## 1. Confidentiality containment (priority zero)

Nine `.visual-ref/*.png` files — renders of the private approved premium review
plus two of our own captures — were committed in `0e2c994` and published.

* Removed from the current tree in `c7fe137`; reference renders moved to the
  private `authority-extracts/premium-visual-review/` library (outside any
  worktree); narrow `.gitignore` rules added.
* **History was not rewritten**; the exposure in `0e2c994` remains in the
  published branch. Record:
  `evidence/visual-fidelity/freepi3/CONFIDENTIALITY_INCIDENT.md`.
* Shared PDF-viewer method for FreePi 1 and 2:
  `contracts/particle1-pdf-viewer-method.md` + `authority-extracts/README.md`
  (`channel: "chromium"`, wheel inside the document, `#page=N` is ignored, crop
  and pixel-compare on a canvas).

## 2. Authoritative invitation receipt (contract v1)

`POST /members/accept-invite` typed as
`{ membership_id, org_id, user_id, role, status }`. The receipt's `user_id` is
bound to the attempt's principal; `org_id` is the only automatic workspace
destination. A lost answer that never returned `org_id` stays unresolved — the
token is never replayed and no company is guessed from a list difference.

## 3. Invitation error + principal fencing

Only the documented refusals settle an attempt (400 expired, 404 not found,
409 seat limit — matched on status **and** detail). 425, any undocumented 4xx,
timeouts, rate limits and transport failures stay unresolved. The error path now
carries the same principal fence as the dispatch path, so a rejected answer for
principal A cannot clear or alter principal B's attempt.

## 4. Onboarding completion recovery

Backend contract confirms `POST /onboarding/complete` is replay-safe (draft row
lock + completed check). The unresolved screen now offers **Send my setup
again**, which re-dispatches the *identical* stored payload of the same attempt
for its own principal only. An incomplete draft still never proves
non-creation; a previously existing workspace is still never success.

## 5. Shared layout integrated

FreePi 1's corrected shared successor (`eaa173d`) is consumed verbatim in
`5787c1a` — no fork: bold sans brand headline, cobalt primary action, 600 px
form column, top-anchored form, one brand casing, compact mobile header.
ONB-01 and ONB-JOIN recaptured at 1440 / 768 / 390 / 320.

## 6. Gates at `5787c1a`

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | 0 errors |
| `npm test` | **327 / 327** |
| `npx next build` | exit 0 |
| Owned browser suites | **72 / 72** (onboarding, invitation, completion recovery, auth, b4-auth-recovery) |
| Visual capture | no horizontal overflow at 1440/768/390/320 |

## 7. Still open

* Numeric pixel similarity: no image-diff tool in this environment; the
  comparison is property-by-property in
  `evidence/visual-fidelity/freepi3/README.md`. Canvas-based scoring is
  described in the shared method note and can be run where a browser is free.
* Not completed: board-by-board comparison for ONB-02…07 and the MFA/signup/
  verification boards (ONB-01, ONB-JOIN and the shared auth layout are done).
* Backend holds unchanged: consent persistence, questionnaire fields,
  invitation preview, recovery-code acknowledgement.
* Mounted end-to-end journeys against backend `5fa15d7` were not run from this
  lane; evidence here is fixture-backed.
