# Batch 3 — inventory and exact design mappings (prepared, NOT implemented)

**Status:** prepared only. Nothing in this document is implemented, approved or claimed as
accepted. Batch 3 does not start until the Lead Architect's transition decision on the completed
Batch 2 candidate (`2b5ec85`).

**Scope (Product Owner section 22):** Authentication · Onboarding · Account settings ·
Organization settings · Team management · Permissions · Billing and Usage · ERP Integrations ·
Customer Workspace Analytics *where approved* · Landing and Pricing *where approved*.

**Design authority sources**
- Stitch recovered export `/home/developer/stitch-recovery/` (`manifest.json`, 280 screens;
  each id below is the first 8 characters of `screen_id`; every listed screen carries an image
  and/or `code.html`).
- PDF structural authority: `docs/product-audit/design-authority/batch-1/` (Consistent Customer
  Desktop, Desktop Navigation Side by Side, Missing Screen Coverage).
- Register of gaps and decisions: `docs/product-audit/MISSING_DESIGN_REGISTER.md`,
  `docs/product-audit/design-gap-investigation/` (04 reference matrix, 05 capabilities, 06
  backlog, 07 handoff, 08 summary).
- Batch 2 handoff (integration boundary): `docs/product-audit/visual-evidence/batch-2/BATCH_2_EVIDENCE.md`.

---

## 1. Per-surface inventory and exact mapping

`Implemented` = code exists in the combined Batch 2 candidate and has fixture-backed evidence
from the earlier batch that built it (receipts named in the last column). `Gap` = no approved
reference, missing contract or an open Product Owner decision.

| Area | Route | Current implementation (combined candidate) | Approved frames (manifest id — title) | States covered by the frames | Status | Known gaps / blockers |
|---|---|---|---|---|---|---|
| Authentication — sign in | `/login` | `src/app/(auth)/login/page.tsx` (`AuthStitchLayout`) | `52fe220c` InvoiAI Standard Login (Split Brand View) · `7772ce78` Invalid Credentials Error · `587e212b` Forgot Password Request · `49910786` Enterprise SSO Gateway | default, invalid credentials, forgot-password request, SSO gateway | Implemented (`56c3a0a`) | SSO gateway frame is drawn; no SAML/OIDC endpoint exists (`backend/app` exposes only a static `sso_provider`/`sso_config` pair) → **contract gap**, must say so on screen. Google sign-in exists separately (`GoogleSignInButton`). |
| Authentication — sign up | `/signup` | `src/app/(auth)/signup/page.tsx` | `e48f68a0` InvoiAI Standard Sign Up (Split Brand View) · `44770090` (referenced in code; verify title before use) | default | Implemented (`56c3a0a`) | none beyond the shared auth contract |
| Authentication — MFA | `/mfa` | `src/app/(auth)/mfa/page.tsx` | `392d127b` MFA Verification · `8f631713` MFA Invalid Code Error · `491d9e24` MFA Expired & Retry · `6c4eaa31` MFA Locked & Rate Limited · `bc23fe5c` MFA Hardware Security Key (FIDO2) | code entry, invalid, expired, locked/rate-limited, FIDO2 | Implemented (`56c3a0a`) | FIDO2/WebAuthn unsupported by the backend → **contract gap**; TOTP/step-up is the supported path (`/mfa?step_up=1` is used by the AP waiver gate). |
| Authentication — password reset | `/forgot-password`, `/reset-password` | `src/app/(auth)/forgot-password/page.tsx`, `src/app/(auth)/reset-password/page.tsx` | `5300b47d` Default Form · `9e7c9318` Password Requirements Visible · `a8760b11` Validation Errors · `51997d90` Password Mismatch · `fa28375d` Submitting · `b7beefd5` Successful · `6aebdefe` Request Failed · `a68834fd` Invalid Token · `9f8d1491` Expired Token | nine states listed | Partially referenced (reset page carries the security fix comment but no frame ids) | **Mapping to confirm before restyle**; the token stays in React state (security fix — do not regress). |
| Authentication — email verification | `/verify-email` | `src/app/(auth)/verify-email/page.tsx` | `527742fd` Default Code Entry · `2ce1ebd9` Invalid Code · `2b135151` Resend in Progress · `6b30629e` Resend Successful · `294fbf8f` Resend Rate Limit · `a28548d3` Verification in Progress · `37d274a4` Verification Failed · `083a96a1` Verification Successful · `7605978e` Continue After Successful Verification · `07dc82ce` Expired Verification Code | ten states listed | Partially referenced (no frame ids in file) | **Mapping to confirm before restyle**. |
| Onboarding | `/onboarding` | `src/app/onboarding/page.tsx` (six-step wizard, token-aligned pre-Stitch styling) | `9e2e6a75` Enterprise Authentication & Workspace Onboarding — **reclassified category A**: the frame is an institutional access gate (corporate ID, SSO, TOTP, WebAuthn, tenant tokens), not the six-step business setup | none matching | **BLOCKED (B5-ONB-01)** | Product Owner must supply purpose-built frames per step (business identity, business details, workload, accounting software, invite teammates, review) plus loading, validation-error, save-failure and completion states. Do **not** draw `9e2e6a75` over the wizard. |
| Account settings | `/dashboard/settings/organization?section=account` | `src/components/stitch/settings/SettingsAccountStitch.tsx` | `0026d494`, `99ee6e73` 09_General_Settings — Account Section Selected | default, selected | Implemented (`5f64339`) | none |
| Organization settings | `/dashboard/settings/organization?section=general` | `src/components/stitch/settings/SettingsOrgStitch.tsx` | `95248793`, `ad5b6430` 09_General_Settings — Organization Section Selected | default, selected | Implemented (`5f64339`) | none |
| Settings hub / navigation | `/dashboard/settings`, `?section=…` | `SettingsHubStitch.tsx`, `SettingsSubNav.tsx` | `a7cd9d04`, `4b2346f1` Default Landing · `05212041`, `b2d127cb` Navigation State to Existing Settings Pages · `367c5317`, `b357ed54` Loading · `a113ef42`, `42de9381` Unavailable Section · `880952b2`, `f815aee9` Permission/Access Restricted · `1d39bc8e`, `7366d5f8` Integrations Section Selected | landing, navigation, loading, unavailable, restricted, integrations | Implemented (`e109e81`) | `2f518a6…` (second-generation Chart of Accounts frame) is **category B** — not in the export (`B5-SET-06`); work proceeds on `291d30c7`/`940d4b6a`. |
| Chart of accounts | `/dashboard/settings/accounting` | `ChartOfAccountsStitch.tsx` + `ChartOfAccountsPanels.tsx` + `src/lib/chartOfAccounts.ts` | `291d30c7`, `940d4b6a` Chart of Accounts Section Selected · `b7ffd0b8` Chart of Accounts Catalog & GL Settings · `8d2e114d` ERP Sync & Conflict Resolution Modal | selected, catalog, sync/conflict modal | Implemented (evidence `CHART_OF_ACCOUNTS_ATTRIBUTION.md`) | Provider conflict resolution limited to verified provider capabilities (Ticket 20 rule). |
| AP rules & governance | `/dashboard/settings/ap-rules` | `APRulesStitch.tsx`, `APRulesPanels.tsx` | `58dc1bc1` AP Rules, Limits & Settings · `2ff518a6`, `5368850b` Matching Variance Tolerances · `b663a1fd` Edit Tier Threshold Modal · `5b2c7ed2` Test GL Rule Simulator Drawer | governance page, tolerances, threshold modal, simulator drawer | Implemented (`0afcd88`) | Tolerances, GL coding, dual sign-off, SoD, escalation timeout and audit stream have **no customer write contract** — the page states so (data-honesty mapping in `AP_RULES_ATTRIBUTION.md`). |
| Team management | `/dashboard/settings/organization?section=team`, `/dashboard/settings/organization-access` | `SettingsTeamStitch.tsx`, `src/components/stitch/team/TeamAccessStitch.tsx` | `9cf189f4`, `a640c656` Team and Access Section Selected · `3a22831e` Team & Approval Groups Settings · `9ebbbbb5` Approval Pools & Tier Authority · `80ded284` Invite Member & SoD Guardrails Modal · `f5eb939c` Out-of-Office Delegation Drawer | selected, pools/tier authority, invite + SoD, delegation drawer | Implemented (`0e7fac4`) | Invite/SoD and delegation depend on the existing membership contracts; no new backend work is implied. |
| Permissions | within settings/team + action gates | `src/lib/ap-actions.ts`, `src/hooks/useAP.ts` (`useAPActionAccess`), `usePendingApprovals` gates, shell `nav.ts` | Covered by the settings restricted/unavailable frames (`880952b2`, `f815aee9`, `a113ef42`, `42de9381`) | permission-denied / restricted | Partially: action-level gates implemented and tested (`ap-action-permissions.spec.ts`) | No dedicated permissions matrix frame. Do not invent a permission model: permissions are the API's `permissions` list (fail-closed while unknown). |
| Billing and Usage | `/dashboard/billing` | `src/components/stitch/billing/BillingStitch.tsx` | `3c87f02a`, `ab17a00e` Default Overview · `01b2cf65`, `66aef5e2` Loading · `0c88a168`, `1b7cd814` Loading Failure · `2fd5a951`, `e768256b` No Billing Information Available · `92b4566a`, `da33dfe5` Current Subscription Overview · `2049def5`, `28ffe656`, `5ad4042e`, `421dbbff` Usage Summary / Usage Details · `3ff3c6eb`, `68ec0cda` Approaching Usage Limit · `f7c707df`, `3eaeb4d8` Usage Limit Reached · `3476de74`, `f1ccc2cf` Plan Details (Provisional) · `0b410bbf`, `4996c4ed` Billing History (Provisional) | 13 states listed | Implemented (`ddeeafa`) | No billing-history contract → the cycle table states so. Plan prices/limits must come from `GET /billing/plans`, never hardcoded. |
| ERP Integrations | `/integrations` | `src/components/stitch/integrations/IntegrationsStitch.tsx` | `cc888398` Accounting Integrations & ERP Sync Hub · `7ee2ae4f` Connect Provider Modal · `ed59b842` Sync Error & Bill Recovery · `f751d97c` Sync In Progress & Live Logs · `1d39bc8e`/`7366d5f8` Integrations Section Selected | hub, connect modal, sync error/recovery, sync in progress/logs | Implemented (Batch 3 of the earlier campaign, `c5ca21f`) | Sync history/retry contract is incomplete (`04_STITCH_REFERENCE_MATRIX.md`); pages must keep saying what is not supported. |
| Workspace switcher | `/workspace` | `src/components/stitch/WorkspaceSwitcher.tsx` | `201f4dd5` Workspace & Subsidiary Switcher | default, empty, error | Implemented (`7c10549`) | none |
| Customer Workspace Analytics | — (no route) | — | Drawn in the navigation design (`Desktop Navigation Side by Side` p1) but **not approved as a destination**; `Missing Screen Coverage` p3: approval of product analytics does not authorise collecting new events | — | **BLOCKED (B1-NAV-01)** | Needs an approved design, route and a data contract (new events) before any implementation. |
| Landing | `/` | `src/app/page.tsx` (pre-Stitch) | **No approved frame exists** in the export (no marketing/landing screen in `stitch-manifest.json`) | — | **BLOCKED (B6-PUB-01)** | Do not restyle speculatively. Product Owner must supply desktop + mobile frames. |
| Pricing | `/pricing` (route absent) | — | **No approved frame exists** | — | **BLOCKED (B6-PUB-02)** | Needs desktop + mobile frames; prices/limits must come from `GET /billing/plans`. |

---

## 2. Open Product Owner / design decisions carried into Batch 3

| Decision / gap | Affects | What is needed |
|---|---|---|
| `B5-ONB-01` onboarding frames | Onboarding | Purpose-built per-step frames + states |
| `B6-PUB-01`, `B6-PUB-02` landing/pricing frames | Landing, Pricing | Desktop + mobile frames (content list in `MISSING_DESIGN_REGISTER.md`) |
| `B1-NAV-01` Workspace analytics | Analytics | Approved design, route, contract (new event collection) |
| `B5-SET-06` (`2f518a6…`) | Chart of Accounts | Locate the export or confirm `291d30c7…` is canonical |
| `B5-MOB-01` mobile heading token + "Sample data" pill | all mobile frames | One Product Owner ruling |
| `B5-MOB-02` duplicate mobile generations | mobile chrome | Name the canonical generation per screen |
| `D4` (FreePi 2 MD-07) narrow credit-creation composition | supplier credit (Batch 2 boundary) | Approve a narrow composition or rule it desktop-only |
| `B1-DS-01` duplicated token definitions | design system | Approved merge of `--sk-*` and Tailwind `@theme` values (would shift 53 captured frames) |
| `B1-PERF-01` font swap CLS | Work Queue | Approved typography decision |
| Missing mobile references (all workflow families) | mobile | `04_STITCH_REFERENCE_MATRIX.md`: no dedicated phone frames exist | 

---

## 3. Execution order proposed for after transition clearance

Dependency-ready first (no external dependency):
1. Authentication: confirm the reset-password and verify-email frame mappings, then bring those
   two pages onto the frames already listed in §1 (contracts unchanged; token handling stays in
   React state).
2. Permissions presentation: keep the existing action gates; add the restricted/unavailable
   presentation where a page still lacks it.
3. Billing / Integrations / Settings / Team: already implemented — re-capture and re-verify at
   the Batch 3 candidate instead of restyling.

Blocked until an external decision lands: onboarding (`B5-ONB-01`), analytics (`B1-NAV-01`),
landing/pricing (`B6-PUB-01/02`), `B5-SET-06`, `B5-MOB-01/02`, `B1-DS-01`, `B1-PERF-01`.

---

## 4. External release blockers (tracked separately from Batch 3 work)

These are not implementation tasks and must not be closed by frontend work. They are carried
verbatim from the Batch 2 handoffs (FreePi 1 `2b5ec85`, FreePi 2 `449b2b1`) so release decisions
can see them in one place.

| Id | Blocker | Owner | Effect if unresolved |
|---|---|---|---|
| `D1` | `backend/app/routers/goods_receipts.py` writes header and lines outside the atomic `record_goods_receipt`; per-attempt status read absent (`D7`) | Backend owner (Lead Architect coordinates) | Goods-receipt **financial HOLD** stays; an unresolved attempt stays held |
| `D2` / `B1-NATIVE-01` | No owner-approved native PNGs (1440×900 @2×, 390×844 @2×) | Product Owner | Exact pixel acceptance stays BLOCKED (0/38 in Batch 2) |
| `D3` | Approved Batch 2/3 structural reference set beyond the four rendered pages | Product Owner | Structural conformance limited to the pages that exist |
| `D5` / `B1-TEST-01` | No authorised non-production staging | Product Owner / ops | Authenticated integration stays BLOCKED; evidence is fixture-backed |
| `D8` | No server-side document raster endpoint | Backend owner | PDF pixel proof only byte-level in headless environments |
| `B2-INST-01` | No global payment-instruction list/detail route or contract | Backend owner / Product Owner | Payment instruction screens (p20/p21) stay NOT IMPLEMENTED |
| `B2-APPR-01` | No invoice version/ETag/conflict contract | Backend owner | Approval-already-changed state (p24) stays BLOCKED |
| `B2-CONTRACT-01` | No workspace monthly document-intake aggregate | Backend owner | Monthly intake chart stays honestly unavailable |
| Backend contracts for Batch 3 | SSO/SAML/OIDC endpoints, FIDO2/WebAuthn, provider sync history/retry, billing history | Backend owner | Those frames stay presented as unsupported where the contract is missing |
| DEP-01..08 | Remaining dependency gaps listed in FreePi 2's pass 5 handoff (§5) | Backend owner | Affected supplier/receipt/handoff behaviour stays gated |
