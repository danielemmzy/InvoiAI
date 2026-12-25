# FreePi 3 / Particle 1 — final reviewed successor

Date: 2026-12-25 · Model: `deepseek-v4.1-flash` (no comparison claim)
Branch: `feat/v3-frontend-particle1` — published, head **ed88f21**

## Closed in this pass

* **Acceptance receipt** — `membership_id`, `org_id`, `user_id` (must equal the
  dispatch principal), documented `role`, explicit `status: "active"`. Missing,
  malformed or mismatched → unconfirmed, attempt preserved.
* **Attempt + token settlement** — only after authoritative success *and* exact
  workspace confirmation; the proven-org path now clears only its own attempt
  and token instead of navigating with them pending.
* **Dispatch-epoch fencing** — epoch + principal captured before the request and
  compared after every await (success, refusal, failure). A→B→A never inherits.
* **Error classification** — only 400/404/409 with the documented detail settle;
  425, unknown 4xx, timeouts, rate limits and transport failures stay unresolved.

## Mounted verification (backend 5fa15d7 on 8897, frontend :3143)

| Journey | Result |
| --- | --- |
| Synthetic login (tenant A, real TOTP) | landed `/dashboard` |
| Session persistence across reload | still `/dashboard` |
| MFA factor read | 200, one verified factor |
| `POST /members/accept-invite` unknown token | 404 "Invitation not found." (documented refusal, no side effect) |
| `GET /onboarding/draft` | 200, `completed: true` + `workspace_id` |
| `/join` and `/onboarding` authenticated render | headings correct |

Not run mounted: signup/verification, password recovery, wrong-user invitation
refusal (no live token was created), company creation from scratch (tenant A is
already onboarded).

## Visual comparison (private library `authority-extracts/boards/`)

| Board | Exact-pixel | Mean abs RGB | Normalised similarity |
| --- | --- | --- | --- |
| ONB-01 | 0.1 % | 95.3 | **62.6 %** |
| ONB-JOIN | 0.1 % | 95.0 | **62.7 %** |

Scorer: `frontend/tests/visual/score-boards.mjs` (Chromium canvas, no package).
Caveat: the detected band is the whole page-7 board row, so the number measures
the shared auth composition more than the individual screen.

## Tests

327 unit · 22 invitation browser · 19 onboarding · 17 completion recovery ·
2 auth · 15 b4-auth-recovery = **75 owned browser checks**, all passing at
`534eaa7`/`ed88f21`.

## Still open

* Remaining boards (signup, verification, MFA, forgot/reset, ONB-02…07) are not
  yet individually scored.
* Backend/owner holds: consent persistence, questionnaire fields, invitation
  preview, recovery-code acknowledgement.

## Addendum — final closure (head 776bb69)

* **Canonical role set** — the receipt now accepts exactly the backend
  `OrgRole` enum (owner, admin, member, viewer, approver, finance_manager,
  ap_manager, ap_member, payment_approver) and nothing else. 328 unit tests,
  22 invitation browser regressions.
* **Mounted fixtures** — tenant A is at its seat limit (`409
  SEAT_LIMIT_REACHED` on `POST /members/invite`), so no live invitation token
  can be created without a plan/seat change (not authorized). Wrong-user
  invitation refusal therefore stays fixture- and contract-verified only.
  Sign-up, verification and password recovery need a disposable synthetic
  account / contained mail provider that this lane does not have.
* **Visual scoring** — the per-board crop detection was improved but the
  narrow-band variant proved unstable; the committed scorer and the reported
  62.6 % / 62.7 % numbers stand, with the whole-row caveat unchanged.
