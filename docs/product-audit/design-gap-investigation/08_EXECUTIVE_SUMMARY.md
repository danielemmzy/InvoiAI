# Executive summary

## Investigation result

This documentation-only pass enumerated the isolated worktree’s Next.js routes and API client families, reviewed the product roadmap/workflow references, checked FastAPI router declarations, and inspected the Stitch export inventory read-only from the protected original checkout. No application/backend code, API contract, migration, environment file or Stitch export was modified.

## Counts and confidence

- **Frontend routes:** 40 `page.tsx` routes found, including 8 personal-finance routes and a vendor-portal route that are outside AP MVP. (Count includes root, auth, docs, integrations, workspace and onboarding.)
- **Stitch screens:** Existing `API_SCREEN_AUDIT.md` records **86 coded screens + 2 standalone screenshots**. A fresh top-level enumeration found **89 `code.html` files and 3 folders without top-level `code.html`**, due to alternate/duplicate supplier/intake folders and an unclassified architecture folder. Canonical count needs reconciliation.
- **Approved desktop references:** Desktop Stitch references exist for the 86-screen audited set. No desktop replacement is requested.
- **Missing mobile references:** No dedicated smartphone Stitch export was verified. Existing responsive adaptations are provisional developer-created adaptations, not approved designs. Portrait exports were not counted as mobile solely by aspect ratio.
- **Backlog:** 11 mobile design tasks grouped across three batches, plus 7 desktop follow-up items; several desktop items are blocked by API gaps or product decisions and are not ready for Stitch yet.
- **Workflow gaps:** Highest impact: incomplete persistent intake/recovery, incomplete match evidence/tolerance behavior, missing exception/approval context and audit limits, and absent provider sync recovery contracts.
- **UI state gaps:** state needs are mapped by surface in `03_UI_STATE_INVENTORY.md`; actual visual states were not browser-tested.

## Most important workflow gaps

1. Upload/batch response is not a durable batch monitor; intake quarantine, allowlist and DLQ operations are not supported by current API contracts.
2. Matching must not show PO-line comparisons or variances that the API does not return; tolerance settings and coding-rule simulation are missing.
3. Approval group claim/history exist, but direct step reassignment does not; general invoice audit history is absent.
4. Supplier statement is read-only; reconciliation/import is unresolved and conditional.
5. Payment instruction preparation/status is not money movement; persistent batch lifecycle is blocked by D12.
6. Aging snapshots, vendor disputes and operator worker controls are conditional/missing, not design-ready capabilities.

## First Stitch batch

**M1: smartphone AP review and decisions** — mobile Work Queue, invoice/document review and AP processing, exceptions, and approvals. Use existing desktop exports as references; design only dedicated 390–430px phone layouts. The desktop Work Queue Exceptions design remains untouched.

## Questions/blockers before later implementation

- Reconcile which of the 89 current coded folders are canonical among the audit’s 86 screens, and inspect the three unclassified non-coded folders.
- Confirm the provider decision for launch (historical roadmap conflict; no Sage router found).
- Resolve D1/D2/D3/D5/D6/D7/D8/D9/D10/D11/D12 before depicting their gated actions as supported.
- Confirm whether mobile PO/receipt viewing is in scope; mobile receipt capture remains explicitly out of scope.

## Documents created

- `01_SCREEN_INVENTORY.md`
- `02_WORKFLOW_GAP_ANALYSIS.md`
- `03_UI_STATE_INVENTORY.md`
- `04_STITCH_REFERENCE_MATRIX.md`
- `05_API_AND_CAPABILITY_GAPS.md`
- `06_PRIORITISED_DESIGN_BACKLOG.md`
- `07_IMPLEMENTATION_HANDOFF.md`
- `08_EXECUTIVE_SUMMARY.md`

Static inspection only: no live API/provider checks, browser comparison, or frontend tests were run because this task changed documentation only.
