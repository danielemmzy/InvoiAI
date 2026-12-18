# Hermes core customer frontend — closure register

Status: IN PROGRESS, not complete. The manifest selection resolves exactly 75 design objects and 74 distinct titles. No screen is accepted merely because its route exists.

Base: `3ee14366a4905aaffa0634b9532ea26c59951dbd`, the published Phase II tip, a fast-forward descendant of integration `b4b513c`. This is the selected common published baseline, not an assertion that the other owners have agreed to a new integration commit. Dedicated worktree: `/home/developer/invoiai-stitch-core-hermes`; branch `feat/stitch-core-frontend-hermes`.

`register.json` lists every assigned ID, asset hash, original dimensions, route, duplicate/canonical classification, capability gates and verification state. The original source/backend checkout and other agents' worktrees remain untouched. No production deployment, paid service, backend campaign or subagent is authorized.

## Ownership and reference decisions

- Shared layout, global styles, auth, onboarding, settings and billing remain FreePi 1's. The existing published DashboardLayout is retained pending its verified replacement; shared-shell visual differences are OPEN, never masked.
- Work Queue uses a 256px rail; Family 03 uses a 240px rail and different navigation generation. Do not silently combine these generations. Coordinate the route-level shell variant with FreePi 1.
- Family 03 populated extraction (Acme), manual correction (Apex/Northstar), and mobile review (Northstar) use different illustrative data and structures. They are separate state references, not permission to redesign them into a hybrid.
- Two Manual Key-From-Image objects have the same title. Both remain registered; canonical choice remains open until their exact assets have been compared.
- Per-field numeric confidence is not supplied by the published intelligence API. Overall OCR confidence is available. The UI must not invent field percentages to imitate the screenshot.
- Source previews use authorized signed URLs; missing/expired/error states do not replace the source with a screenshot or generated invoice.
- Intake acceptance is separate from AP financial approval. AP navigation cannot auto-run matching, approve a bill or start ERP synchronization.
- No dedicated personal-finance reference was identified in the assigned recovered set. Retain the disabled business/personal boundary until a specific approved design and scope amendment exists.

## Evidence conventions

`desktop/<screen-id>/application.png` or `mobile/<screen-id>/application.png`: unmodified application capture, at the exact stated viewport/DPR.
`references/<screen-id>.<ext>`: original unmodified reference bytes.
`comparisons/<screen-id>/{side-by-side,overlay,pixel-difference}.png`: no cropping, resizing, stretching or masking.
`records/<screen-id>.json`: reference hash, source commit, viewport, fixture boundary, metrics, discrepancies and acceptance status.

Evidence is fixture-backed unless explicitly stated otherwise. Browser routing of synthetic BFF responses exercises the real frontend, not live tenant isolation, financial MFA, persistence or provider synchronization. Those acceptance gates stay open.
