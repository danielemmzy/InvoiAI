# Batch 4 → next campaign handoff (Admin Console · customer/admin PostHog)

**Status:** handoff only. Nothing in this document is implemented, designed or claimed. The Admin
Console and both PostHog campaigns are **separate campaigns** and must not be started inside the
customer frontend closure assignment. Written by FreePi 1 for the Lead Architect.

Two analytics surfaces are accounted for **separately** and must never share an event store,
a project key, an identity mapping or a retention rule: **Customer PostHog** and **Admin PostHog**.
Customer analytics does *not* belong inside the Admin Console.

---

## 1. What this campaign hands over

| Item | Value |
|---|---|
| Customer frontend candidate | branch `feat/batch4-freepi1-closure`, worktree `/home/developer/invoiai-batch4-freepi1` |
| Combined candidate identity | recorded in `docs/product-audit/visual-evidence/batch-04/BATCH_4_FREEPI1_EVIDENCE.md` §1 (source SHA + production build id) |
| Shared design-system identity | §2 below |
| Reusable component inventory | §3 below |
| Admin Console design-gap register | §5 |
| Admin authentication requirements | §6 |
| Admin dashboard requirements | §7 |
| Customer PostHog requirements | §8 |
| Admin PostHog requirements | §9 |
| Existing analytics contracts | §10 |
| Security and privacy constraints | §11 |
| Remaining Product Owner decisions | §12 |

## 2. Shared design-system identity (identity, not a fork)

| Layer | File | Notes |
|---|---|---|
| Stitch semantic tokens | `frontend/src/app/stitch.css` (`.sk-*` variables inside `.sk-app`) | navy rail `#0e1c36`, canvas `#f7f9ff`, accent `#234edc`; the approved Batch 1 / Batch V canonical shell |
| Cross-surface tokens | `frontend/src/styles/design-tokens.css` | shared palette/spacing/type/motion plus the documented `--auth-*` block |
| Feature utilities | `frontend/src/app/stitch-features.css` | imports Tailwind with `important`; required for utility spacing outside the reset layer |
| Auth surface | `frontend/src/components/auth/auth-stitch.css` | plain CSS with `sfa-*` class names (the legacy design system owns `.auth-field`, `.auth-form`, `.auth-submit`) |

Known open debt (unchanged, `B1-DS-01`): the same Stitch palette is declared twice — `--sk-*` in
`stitch.css` and Tailwind `@theme --color-*` in `stitch-features.css`. Merging them would shift 53
captured frames, so it stays a Product Owner decision. **An Admin Console must adopt these token
names, not define a second palette.**

## 3. Reusable component inventory (reuse, do not copy)

Shell and chrome — `frontend/src/components/stitch/`:
`StitchShell`, `DashboardShell` (the single state-wiring host mounted once per layout), `Sidebar`,
`TopBar`, `MobileChrome` (`MobileHeader`, `MobileNavDrawer`, `MobileBottomNav`), `WorkspaceSwitcher`,
`ShellWorkspacePicker`, `GlobalSearch`, `ProfileMenu`, `PageHeading`, `StitchFooter`,
`ShellErrorFallback`, `nav.ts` (destination table).

Domain families — `components/stitch/{ap,payments,reports,integrations,settings,billing,team}`:
queue tables with pagination, filter sheets, status badges, action menus, confirmation dialogs,
skeletons, empty states and error states; `components/ui/` holds the Radix-backed primitives
(dialog, select, progress, toast through `react-hot-toast`).

State and data: React Query for all server state, Zustand (`useAppStore`) for session/workspace UI
state only, `api/` + `lib/` for access (components never call `axios`).

**Admin Console must reuse the primitive and table/empty/error/skeleton components.** A second
component system is prohibited by the engineering standard.

## 4. Admin Console design authority

There is **no approved Admin Console design in the export set**. The Stitch manifest (280 screens)
contains no staff/admin surface. Per `docs/product-audit/MISSING_DESIGN_REGISTER.md` §"Admin
console", every admin surface is category **A** until the Product Owner supplies frames. Admin
implementation must not start from this handoff alone.

## 5. Admin Console design-gap register (all category A)

| Gap id | Surface | Route (proposed, not approved) | Required variants | Required states |
|---|---|---|---|---|
| `B7-ADM-01` | Staff sign-in | `/admin/login` | desktop, mobile | default, invalid credentials, MFA required, locked/rate-limited, expired session |
| `B7-ADM-02` | Staff MFA challenge / enrollment | `/admin/mfa` | desktop, mobile | code entry, invalid, expired, locked, new-device enrollment |
| `B7-ADM-03` | Admin home / operational summary | `/admin` | desktop, mobile | default, loading, partial, empty, error |
| `B7-ADM-04` | Executive overview | `/admin/overview` | desktop | default, no-data, stale-data banner |
| `B7-ADM-05` | Organizations list | `/admin/organizations` | desktop, mobile | default, search, zero results, pagination, error |
| `B7-ADM-06` | Organization detail | `/admin/organizations/[id]` | desktop | default, suspended, restricted view, plan/usage, error |
| `B7-ADM-07` | Support cases | `/admin/support` | desktop | queue, detail, empty, error |
| `B7-ADM-08` | Incidents | `/admin/incidents` | desktop | active, resolved, empty, error |
| `B7-ADM-09` | Operational queues | `/admin/queues` | desktop | default, filtered, empty, error |

Every one needs: approved desktop frame, approved mobile frame (where the surface is mobile-relevant),
the interaction states above, and the backend contract that returns the data. None exists today.

## 6. Admin authentication requirements

- **Separate staff identity.** No reuse of the customer `httpOnly` BFF session cookie, no shared
  cookie domain, no privilege upgrade path from a customer session.
- **MFA mandatory**, not optional, for every staff role; step-up required for impersonation
  affordances if those are ever approved.
- **Server-resolved role.** The console renders what the API's permission list allows and fails
  closed while unknown — the same rule the customer frontend uses (`useAPActionAccess`).
- **No impersonation.** Nothing in the current customer backend contract supports it; adding it
  needs a backend owner, an audit trail and a Product Owner decision.
- **Audit every consequential admin action** server-side with actor, tenant, target and reason.
- Session expiry must be an explicit, designed state (`B5-AUTH-04` is still open for the customer
  shell and the admin console needs its own).

## 7. Admin dashboard requirements

- Aggregates must be **tenant-scoped and server-computed**; no client-side roll-ups across tenants.
- Any financial or usage figure must carry its currency and its source endpoint; unavailable values
  render as unavailable, never zero (the customer rule, unchanged).
- Operational queues must state their refresh contract honestly: no invented real-time behaviour
  without a documented push/poll contract (protocol §4).
- Observability: every admin screen reports its own error boundary and its own load failure; one
  failing aggregate must not blank the console.

## 8. Customer PostHog requirements (separate campaign)

- **Blocked today.** `frontend/src/lib/product-analytics-availability.ts` deliberately ships a
  no-SDK, no-events, no-identity, no-consent-mutation controller: availability starts `false` and
  only becomes `true` if a customer BFF endpoint answers `{ available: true }` for the resolved
  actor/workspace. **The pinned backend has no such endpoint**, so the gate must stay closed.
- When unblocked, an approved design is required for: workspace privacy/consent panel, event
  catalogue, retention, and the data contract that returns availability server-side.
- Never: browser-side identity storage, cross-workspace merging, PII in event properties, events
  on financial mutations before the authoritative response, or a Project API key in the client.
- Customer event naming must be workspace-scoped, and workspace switches must create a new
  distinct session, never continue the previous one.

## 9. Admin PostHog requirements (separate campaign)

- **A separate PostHog project**, separate key, separate retention and separate access list.
- Admin analytics describe **staff operations** (queue depth, time to resolution, support case
  lifecycle), never customer behaviour. Joining the two datasets is prohibited.
- No customer identifiers in admin events; use the tenant id only.
- Staff identity in analytics requires a Product Owner decision plus a privacy review.

## 10. Existing analytics contracts (as implemented, do not weaken)

| Contract | Location | Today |
|---|---|---|
| Customer availability gate | `src/lib/product-analytics-availability.ts` + `.test.mjs` (part of `npm test`) | closed by default, `available` only on an explicit server `true` |
| No SDK in the bundle | dependency list | no `posthog-js`, no analytics SDK anywhere |
| Usage/billing counters | `/billing/subscription`, `/billing/plans` | real values only; unavailable states rendered as unavailable |
| Workspace authority | `useAppStore.activeWorkspace` + BFF headers | every read is workspace-scoped; switching workspaces re-keys queries |

## 11. Security and privacy constraints (non-negotiable for both campaigns)

- Customer auth stays an `httpOnly` BFF cookie; no token in `localStorage`/`sessionStorage`/logs.
- Reset/verification one-shot credentials never reach logs, analytics or storage (Batch 4 hardened
  this — see `BATCH_4_FREEPI1_EVIDENCE.md` §4).
- Tenant isolation, backend permission authority, financial MFA, approval version binding, receipt
  replay protection and supplier-credit safeguards stay exactly as delivered.
- Admin capability must never be reachable from the customer origin by privilege escalation, and
  no admin route may be served from the customer build.
- Vendor/OAuth credential boundaries are unchanged: no provider secret in the browser.

## 12. Remaining Product Owner decisions (open across both campaigns)

| Id | Decision needed | Blocks |
|---|---|---|
| `B5-SHELL-01` / `B1-DS-01` | which shell generation is authoritative for the older Stitch exports, and whether the two token layers merge | exact-pixel acceptance of every authenticated frame; design-system identity for the Admin Console |
| `B5-AUTH-07` | canonical auth composition (split editorial panel vs compact two-card) | auth fidelity pass; the admin sign-in composition |
| `B5-AUTH-04` | session-expiry and restricted-access screens | customer auth closure; admin equivalents |
| `B5-ONB-01` | onboarding frames per step | onboarding screen |
| `B6-PUB-01` / `B6-PUB-02` | landing and pricing frames | public marketing surfaces |
| `B1-NAV-01` | workspace analytics destination, route and contract | customer analytics placement |
| `B5-MOB-01` / `B5-MOB-02` | canonical mobile heading token, `Sample data` pill, canonical mobile generation | mobile fidelity acceptance |
| `B7-ADM-01…09` | the Admin Console frame set (§5) | the entire Admin Console campaign |
| Customer/Admin PostHog | consent model, event catalogue, project separation sign-off | both analytics campaigns |

## 13. Explicitly not started here

No Admin Console route, component, design or token; no PostHog dependency, key, event or consent
panel; no backend change; no staging migration; no production deployment.
