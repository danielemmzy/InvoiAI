# Desktop design completion plan

This plan closes design gaps only. It does not authorize application implementation, API changes, mobile design, or changes to approved Stitch exports.

## Priority sequence

1. **Resolve the route role decisions** for `/dashboard/ap`, `/dashboard`, `/dashboard/settings`, and `/integrations`. This prevents designing duplicate overview/settings surfaces.
2. **Create supported P0 state variants** in Stitch for Document Intelligence and Exceptions: upload/processing, source preview expired, correction validation/save outcomes, stale exception, distinct resolve/waive confirmation, permission and API failure. Reuse existing parent references.
3. **Create Invoice History desktop design** if its route remains the all-status register. Confirm actual filters/search/pagination contract first.
4. **Create supplier profile and PO detail desktop variants** using only existing API fields; explicitly omit external verification and PO-line variance absent evidence.
5. **Create auth variants** for password reset and email verification, keeping email OTP separate from MFA.
6. **Create billing design only after** approved price/allowance/seat/add-on decisions and matching API availability.
7. **Do not create blocked concepts** (batch lifecycle, worker controls, statement reconciliation, dispute, COA conflict, rule simulator, snapshots, reassignment) until decisions and backend contracts are resolved.
8. Re-run route-to-design, workflow, and state matrices against exports after Stitch authoring. Preserve every original export and record each new design path, parent screen, actions, states, and assumptions.
9. Verify desktop only. Dedicated mobile design remains deferred until the owner supplies mobile Stitch references.

## Stitch access status

No Stitch-specific authoring tool was available in the connected tools. The visible browser access path was also unavailable for controlled editing in this session. Therefore no Stitch design was created or modified. The design briefs in [missing designs](06_GENUINELY_MISSING_DESKTOP_DESIGNS.md) are the handoff; the audit does not claim closure of desktop design coverage.

## Completion gate

Desktop design coverage is complete only when every supported desktop route/workflow and applicable state maps to an approved existing or newly authored Stitch reference, while each remaining item is explicitly blocked or out of scope. A local frontend implementation or prototype HTML is not approval evidence.
