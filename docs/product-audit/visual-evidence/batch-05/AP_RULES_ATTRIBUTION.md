# Batch 5 — AP rules & governance frame attribution

Screens: `/dashboard/settings/ap-rules` (`frontend/src/components/stitch/settings/APRulesStitch.tsx`,
panels in `APRulesPanels.tsx`).
Composition transcribed from the approved frames `58dc1bc1…` (page) and `b663a1fd…` (edit dialog).

| Frame registered | Reference | Reference draws | Resolution |
| --- | --- | --- | --- |
| `ap-rules-governance` | `58dc1bc1…` | header, three section tabs, approval tiers with authority, routing rules, approval groups, governance/audit card | transcribed |
| `ap-rules-edit-threshold` | `b663a1fd…` | "Edit Approval Tier Thresholds" dialog over the page | transcribed as `EditThresholdDialog` |

Measured (production build, 1280×1024 @ DPR 2, deterministic fixtures, both sides on the same
native pixel grid, nothing resized):

| Frame | Identical % | Mean abs Δ | Unmatched px |
| --- | --- | --- | --- |
| `ap-rules-governance` | 44.342 | 15.189 | 0 |
| `ap-rules-edit-threshold` | 30.249 | 51.305 | 0 |

The page frame's remaining difference is concentrated in the shared shell (sidebar identity,
topbar period control) and in the reference's own render parity: rendering the shipped reference
HTML reproduces its PNG at only 10.128 % because `58dc1bc1….png` is the 2560×5678 full-page export
while the HTML renders 2560×2048, so the two sides are compared at the frame viewport. The dialog
frame's ceiling is set similarly — its reference render parity is 52.525 %.

## Data honesty

What the customer API actually owns on this surface:

- **Authority tiers** are *derived* from what each member record reports (`spending_limit`,
  `payment_approval_limit`, `supervisor_id`). A null limit is shown as unlimited, which is exactly
  how the routing engine treats it. Saving a tier writes `PATCH /members/{id}/approval-limits` once
  per member the tier holds; a partial failure stops the loop and surfaces the error.
- **Routing rules** and **approval groups** are read and written through the AP contracts the
  legacy page already used (`/ap/rules`, `/ap/groups`).
- **Locked fields** in the dialog (tier name, signer roster) are derived, not stored: the frame's
  `IAM Role RBAC_FIN_DIR_L3` roster mapping has no customer endpoint, so the field shows the members
  that actually hold the limit and says where roles are assigned.
- **Matching variance / tolerances** and **automated GL coding rules** have no customer contract;
  those two tabs state that instead of drawing the prototype's thresholds and mappings.
- **Governance controls** — dual sign-off above a threshold, strict SoD enforcement, the
  auto-escalation timeout, and the SOX audit-log stream — are enforced server-side with no write
  contract exposed to the client. They are rendered read-only with their real state ("Not
  reported" where nothing is reported, a link to the SoD rules that do exist), never as toggles
  that would save nothing.
- The dialog's currency is the summary's reported currency, never assumed; the frames' workspace
  runs in EUR, so the `ap-rules` fixture answers the summary in EUR.

## Verification

- `npx tsc --noEmit` clean; `npx eslint .` no new findings; `npm run build` success; captured
  against `next start -p 3167` of that build.
- Both frames: reference and application at 2560×2048, 0 unmatched pixels, no horizontal overflow
  at 1280 CSS px, one `h1`, dialog is a real `role="dialog"` with focus trap, Escape and focus
  restore (shared `ModalShell`).
- Note for the next session: a server started over a half-replaced `.next` serves stale chunk
  names and every client fetch silently stops, which looks like broken fixtures. Always `rm -rf
  .next && npm run build` and start one `next start` afterwards.
