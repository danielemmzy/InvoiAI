# FreePi 3 → FreePi 1: shared authentication layout request (visual fidelity)

From: FreePi 3 (Particle 1), branch `feat/v3-frontend-particle1`.
Source: `AuthSplitLayout` (`frontend/src/components/auth/AuthStitchLayout.tsx`),
`frontend/src/components/auth/auth-stitch.css`, `frontend/src/styles/design-tokens.css`.
**These files are FreePi 1's and were not modified.**

Measured against the approved premium review (SHA-256 `1feb7a49…6fb7`, p. 7–8):

| # | Discrepancy | Where | Why it matters |
| --- | --- | --- | --- |
| S1 | Desktop split is ~2:1 (brand : form); the board is roughly 38:62. At 1440 the form column is ≈329 px, so every approved heading wraps. | `auth-stitch.css` `.sfa-split` grid | Blocks the approved heading hierarchy on sign in, sign up, ONB-01…07 and ONB-JOIN. |
| S2 | Brand headline uses the serif display face; the board sets it in bold sans. | `.sfa-brand-*` | Typeface reads as a different product family. |
| S3 | Form content is vertically centred, leaving large dead space above and below; the board anchors it to the top of the card. | `.sfa-form-card` `justify-content: center` | Reduces readability and makes the mobile form sit below the fold. |
| S4 | The decorative disc is clipped flat by the panel edges. | `.sfa-orb` | Reads as an accident rather than a designed accent. |
| S5 | Brand badge reads “invoiAI”, the status footer “InvoiAI”. | brand mark + status row | Inconsistent casing on the same screen. |
| S6 | Mobile brand header height and the “Help” affordance differ from the board. | mobile header | The board shows a compact navy bar with logo + Help. |

Everything page-specific (step meter, three labelled dropdowns, Back / Save and
exit links, invitation field, role row, primary action wording) has been
corrected in Particle 1's own files and is captured in
`evidence/visual-fidelity/freepi3/`.
