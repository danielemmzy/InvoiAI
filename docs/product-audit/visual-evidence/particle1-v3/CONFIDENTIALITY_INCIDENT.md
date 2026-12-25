# Confidentiality incident — private design authority published (FreePi 3)

Date: 2026-12-25
Owner: FreePi 3 / Particle 1 (`deepseek-v4.1-flash`)
Repo: `InvoiAI` — branch `feat/v3-frontend-particle1`
Source of exposure: commit `0e2c994` (`fix(v3-visual): ONB-01 and ONB-JOIN rebuilt…`)

## What was exposed

Nine PNG files under `.visual-ref/` were committed and pushed:

| File | Content |
| --- | --- |
| `page7.png`, `page8.png`, `w4.png`, `w7.png`, `w8.png`, `w9.png`, `s3.png` | **Renders of the private approved premium visual review PDF** (SHA-256 `1feb7a49…6fb7`) |
| `after-onb01.png`, `after-onbjoin.png` | Our own captures of `/onboarding` and `/join` (no credentials, but produced from the fixture render) |

## Containment performed (current tree)

* `git rm --cached .visual-ref/*` + deletion from the worktree — commit `c7fe137`.
* Reference renders moved to the **private** library:
  `/home/developer/invoiai-v3-handoff/authority-extracts/premium-visual-review/`
  (outside any git worktree).
* Our own captures moved to
  `/home/developer/invoiai-v3-handoff/evidence/visual-fidelity/freepi3/own-captures/`.
* Narrow ignore rules added to `.gitignore`: `.visual-ref/`,
  `authority-extracts/`, `authority/`, `*.visual-ref.png`, `*.pixel-diff.png`,
  `*.side-by-side.png`.
* Staged file lists are inspected before every publication from now on.

## Not performed, by instruction

No history rewrite, no force push, no repository-visibility change, no merge of
the exposed history into `main`. **The exposure in `0e2c994` remains in the
published branch history** — removing the files from the current tree does not
remove it. Repository visibility/ownership decisions belong to the Product
Owner.

## Corrective practice

Reference renders stay in `authority-extracts/`; app captures and comparisons
stay under `evidence/visual-fidelity/`. Neither path is inside a worktree.
