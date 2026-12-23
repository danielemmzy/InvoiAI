# Missing design register (customer frontend)

Design gaps recorded so the Product Owner can generate the right Stitch frames. Owner of this
register: FreePi 1. Nothing in this file authorises a fabricated screen: a gap means the affected
surface is **not** implemented against a reference until a frame is supplied.

Categories follow the mandatory missing-screen protocol:

- **A** approved design genuinely does not exist
- **B** approved design exists but its export has not been located
- **C** approved design exists, not yet implemented
- **D** implemented, not yet captured
- **E** implemented, not yet tested
- **F** conflicting reference generations
- **G** missing or unsupported backend contract

## Batch 5 — no approved-frame gap remains (category C closed)

Every Batch 5 frame that has an approved Stitch reference is implemented and captured. The only
open Batch 5 item is B5-ONB-01 (category A) and the missing mobile references. B5-SET-06 is
category B (the export could not be located).

| Gap id | Area | Screen | Route | Desktop ref | Mobile ref | States required |
|---|---|---|---|---|---|---|
| ~~B5-SET-01~~ | Settings | General settings — default landing | `/dashboard/settings` | `a7cd9d04…`, `4b2346f1…` | — | **Implemented** (`e109e81`) — `settings-hub-desktop` |
| ~~B5-SET-02~~ | Settings | Account section | `/dashboard/settings/organization?section=account` | `0026d494…`, `99ee6e73…` | — | **Implemented** (`5f64339`) — `settings-account-desktop` |
| ~~B5-SET-03~~ | Settings | Organization section | `/dashboard/settings/organization?section=general` | `952487937…`, `ad5b6430…` | — | **Implemented** (`5f64339`) — `settings-organization-desktop` |
| ~~B5-SET-04~~ | Settings | Team & access section | `/dashboard/settings/organization?section=team` | `9cf189f4…`, `a640c656…` | — | **Implemented** (`5f64339`) — `settings-team-desktop` |
| ~~B5-SET-05~~ | Settings | Chart of accounts / AP rules sections | `/dashboard/settings/accounting`, `/dashboard/settings/ap-rules` | `291d30c7…`, `58dc1bc1…` | — | **Implemented** — `settings-accounting-desktop`, `ap-rules-governance`, `ap-rules-edit-threshold` |
| B5-SET-06 | Settings | Chart of accounts — second generation frame | `/dashboard/settings/accounting` | `2f518a6…` (**category B — export not located**) | — | unknown; the id is recorded in the earlier register but exists neither in `/home/developer/stitch-recovery/screens/` nor in the manifest. Implementation proceeded on `291d30c7…`. |
| ~~B5-BIL-01~~ | Billing | Default overview | `/dashboard/billing` | `3c87f02a…`, `ab17a00e…` | — | **Implemented** (`ddeeafa`) — `billing-default`, `billing-loading`, `billing-error`, `billing-limit-reached` |
| ~~B5-BIL-02~~ | Billing | Subscription + plan details | `/dashboard/billing` | `92b4566a…`, `3476de74…` | — | **Implemented** (`ddeeafa`) — `billing-enterprise-managed`; upgrade/cancel gated on `billing:manage` |
| ~~B5-BIL-03~~ | Billing | Usage + entitlement limits | `/dashboard/billing` | `2049def5…`, `5ad4042e…`, `3f3fc6eb…`, `f7c707df…` | — | **Implemented** (`ddeeafa`) — `billing-limit-reached`; counters read from `/billing/subscription` |
| ~~B5-BIL-04~~ | Billing | Billing history (provisional) | `/dashboard/billing` | `0b410bbf…` | — | **Implemented** (`ddeeafa`) — no billing-history contract exists, so the cycle table states so instead of drawing past cycles (G) |
| ~~B5-TEAM-01~~ | Membership | Team & approval groups | `/dashboard/settings/organization-access` | `3a22831e…`, `9ebbbbb5…` | — | **Implemented** (`0e7fac4`) — `team-members-rbac`, `team-approval-authority`, `team-invite-modal`, `team-delegation-drawer` |
| ~~B5-WS-01~~ | Workspace | Workspace & subsidiary switcher | `/workspace` | `201f4dd5…` | — | **Implemented** — `workspace-switcher`, `workspace-switcher-empty`, `workspace-switcher-error` |
| B5-ONB-01 | Onboarding | Enterprise authentication & workspace onboarding | `/onboarding` | `9e2e6a75…` | — | **Reclassified A — reference is not an onboarding design (see note)** |

### B5-ONB-01 — why the reference cannot be implemented as an onboarding screen

`9e2e6a75…` is watermarked **ILLUSTRATIVE PROTOTYPE** and is an *institutional access gate*: a
corporate ID + encrypted password form, third-party SSO buttons (Okta / Azure AD SAML, Google
Workspace OIDC), TOTP step-up, WebAuthn / FIDO2 / YubiKey enforcement, tenant access tokens
(`ADM-9428-TX`), a manual audit stream to Datadog / Splunk, and a multi-tenant router. None of that
is the six-step business setup our `/onboarding` wizard performs, and none of it has a customer
contract — `backend/app` exposes no SAML, OIDC or WebAuthn endpoint, and only a static
`sso_provider` / `sso_config` pair on the organization settings record. Sign-in and MFA are already
delivered on the approved authentication frames (`56c3a0a`), and an approved design is locked, so
drawing this prototype over them would fabricate capability and override accepted work.

Needed from the Product Owner: a purpose-built onboarding frame per step (business identity,
business details, workload, accounting software, invite teammates, review) plus its loading,
validation-error, save-failure and completion states. The working six-step wizard stays on the
pre-Stitch, token-aligned styling until that frame exists; it is functional and is not restyled
speculatively.

## Category F — conflicting reference generations

| Gap id | Area | Conflict | Measured evidence | Status |
|---|---|---|---|---|
| B5-MOB-01 | Mobile chrome | The five approved mobile frames disagree on the shared shell: heading scale is `24/32 600` in `Mobile Work Queue — Invoices` (`b82bcae9…`) and `26/34 600` in the exceptions, approvals and both reports frames; the exceptions frame carries a `Sample data` header pill; the approvals frame draws a 4-item bottom nav (Queue · Capture · Approvals · Settings) and a 74px/58px nav height against 64px elsewhere. | `docs/product-audit/visual-evidence/batch-02/MOBILE_CHROME_ATTRIBUTION.md` | Implementation keeps the 5-destination navigation and 60px header that four of five frames share. The `Sample data` pill is not rendered because the screen shows live API data. Needs one Product Owner decision on the canonical mobile heading token and the pill. |
| B5-MOB-02 | Mobile chrome | Duplicate approved generations exist for three mobile screens with different chrome and heights: `Mobile Work Queue — Invoices` (`b82bcae9…`, 780×2082, 5-item nav, no sample pill) vs (`ada6083d…`, 780×2062, `Sample data` pill); `Mobile Work Queue — Approvals` (`57fdf63e…`, 2316) vs (`373e3692…`, 2364, 4-item nav); `Mobile AP Aging` (`8656b081…`, 2772) vs (`ffcc77e2…`, 2550, nav shows `Reports` instead of `Invoices`). | `stitch-manifest.json` (all four are `DESIGN`) | Implementation measures against the first generation (`b82bcae9`, `57fdf63e`, `8656b081`), which matches the 5-item nav used across the app. The Product Owner needs to name the canonical generation per screen. |
| ~~B5-AUTH-01~~ | Password reset generations | The nine approved `07_Password_Reset` frames are nine different compositions, not nine states of one screen. `5300b47d` (brand above a 440px card, lede "Enter a new password…", footer link below the card), `9e7c9318` (brand inside the card, rounded-2xl, requirements checklist, confirm field offset by `pt-1`), `a8760b11` (centred brand, `lock_reset` badge inside the card, inline field errors, SSO line below the card), `51997d90` ("Reset your password" heading, per-field `Valid` chip, 12-character hint), `fa28375d` (headline-sm title, separate requirement panel, `Resetting password...`), `6aebdefe` (email field plus a full-width error strip), `a68834fd` (max-w-md terminal card), `9f8d1491` (440px terminal card with a `warning` badge), `b7beefd5` (max-w-md success card, CTA "Sign in"). | `docs/product-audit/visual-evidence/batch-03-auth/` — per-frame metrics; the canonical-form frame `5300b47d` measures 99.354 % identical, the alternate-generation frames measure 90.0–98.4 %. | **RESOLVED — Product Owner ruling (2026-12-22): `5300b47d` is the canonical geometry for the family.** Implementation is one maintainable card (`5300b47d` geometry) carrying every state, plus the three terminal cards that are genuinely different screens (`b7beefd5`, `a68834fd`, `9f8d1491`, each reproduced on its own composition). Elements that belong to the semantics of a state (checklist, inline field errors, full-width failure strip, locked fields, pending button) are implemented on the canonical card. Nothing was restyled to match a competing generation. |
| ~~B5-AUTH-02~~ | Email verification generations | The ten approved `08_Email_Verification` frames mix at least five compositions: `527742fd` (448px card, `mail` badge, "Enter it below to continue"), `2ce1ebd9` (440px card, `mark_email_unread` badge, heading "Check your email", digit error block), `2b135151` (centred brand, sending pill), `6b30629e` (460px card, success strip, expiry countdown), `294fbf8f` (warning strip, disabled resend with countdown, "Use a different email"), `a28548d3` ("Checking code" chip, locked fieldset), `37d274a4` / `083a96a1` / `7605978e` (three different terminal cards), `07dc82ce` (brand inside the card, `Expired` chip, disabled digits). | `docs/product-audit/visual-evidence/batch-03-auth/` — canonical entry frame `527742fd` measures 94.052 %; terminal cards 91.9–97.9 %. | **RESOLVED — Product Owner ruling (2026-12-22): `527742fd` is the canonical geometry for the family.** Implementation keeps `527742fd` as the entry composition (448px, compact brand) and reproduces every state's semantics on it, including the countdown line drawn by `6b30629e` (which is why the entry card is 24px taller than `527742fd` alone). The three terminal cards (`37d274a4`, `083a96a1`, `7605978e`) are reproduced on their own compositions because they are distinct screens, not restyles. |
| B5-SHELL-01 | Shared shell rail | The approved desktop frames do not agree on the sidebar rail width: `w-64` = 256px in the Work Queue, Payments, ERP Integrations, AP Aging and AP Rules frames (19 of 37 desktop frames); `w-60` = 240px in the Settings, Billing and AP Insights frames (14); `w-72` = 288px in the four team frames (4). Commit `0e7fac4` moved the shared rail to 288px for the team frames, which shifted every other desktop frame 32px and invalidated their published evidence; commit `15098eb`-era captures then measured 56–60 % instead of the published 62–83 %. | Re-captured at rail 256px: Work Queue 83.44 / 62.68 / 71.33, Billing 60.20 / 84.44 / 83.23 / 52.31 / 46.76, Settings 75.57–79.53, Team 61.90 / 49.34 / 20.71 / 36.47. | **Resolved in `a668992`**: `StitchShell` takes a `rail` prop (240 / 256 / 288) and each page passes the width of the frame it implements; the Work Queue canvas keeps its 24px top padding. Re-captured: 15 desktop frames improved, 1 regressed (settings-team-desktop 79.53 -> 75.86). |

## Batch 1 — canonical shell and Work Queue redesign (Kevin's latest PDFs)

The redesign batch (`feat/design-batch-1-canonical-shell`, based on `d1d9b45`) could not
read its design authority. Full detail and the exact exports required:
`docs/product-audit/BATCH_1_DESIGN_AUTHORITY_REGISTER.md`.

| Gap id | Area | Screen | Route | Reference | Status |
|---|---|---|---|---|---|
| ~~B1-AUTH-01~~ | Design authority | Canonical shell + Work Queue redesign | — | `InvoiAI - Consistent Customer Desktop.pdf` (`e403466e…`), `InvoiAI - Desktop Navigation Side by Side.pdf` (`954ec4fd…`), `InvoiAI - Missing Screen Coverage.pdf` (`c4bec556…`) | **Resolved** — the Product Owner supplied the three PDFs; they are in `docs/product-audit/design-authority/batch-1/` with hashes and applicable pages recorded in `BATCH_1_DESIGN_AUTHORITY_REGISTER.md`. |
| B1-NATIVE-01 | Native pixel target | Desktop + mobile Work Queue frames | `/dashboard/work-queue?view=…` | owner-approved **native PNG** per frame at 1140 × 720 @ 2× (desktop) and 390 × 844 @ 2× (mobile) | **BLOCKED — PIXEL REFERENCE AUTHORITY.** The PDFs establish direction; §15 forbids a rasterised PDF page as the pixel target. No owner-approved native PNG exists yet for this design generation. Application screenshots are published in `docs/product-audit/visual-evidence/batch-1/` and labelled design-conformance review. |
| B1-NAV-01 | Navigation | `Workspace analytics` destination drawn in the design | — | Side by Side p1; Missing Screen Coverage p3 | **BLOCKED** — not implemented. The assignment forbids introducing the destination until its design, route and contract are approved, and p3 states approval of product analytics does not authorise collecting new events. |
| B1-NAV-02 | Mobile dock count | Consistent Customer Desktop p2–p4 draw a five-item dock and label the mobile column **MOBILE / UNCHANGED**; Missing Screen Coverage p1 states the redesign "uses one stable four-item dock" | — | conflicting pages of the supplied authority | **BLOCKED — Product Owner decision.** Implementation keeps the five-item dock, matching the per-screen instruction and the pinned mobile frames. Name the canonical dock before mobile acceptance. |
| B1-PERF-01 | Work Queue performance | First-load CLS | `/dashboard/work-queue` | — | Open. Measured before the redesign at 0.187 / 0.098 / 0.287; see `BATCH_1_EVIDENCE.md` for the post-change measurement. The DM Sans/Manrope swap is the dominant cause and needs an approved typography decision. |
| B1-DS-01 | Design system | Two Stitch token definitions | — | — | Open. `stitch.css` (`--sk-*`) and `stitch-features.css` (Tailwind `@theme --color-*`) carry the same Stitch palette twice. Every value the pilot introduces is declared once in `.sk-app`; the global merge would shift 53 captured frames outside this pilot's scope. |

| B5-AUTH-07 | Split-layout auth fidelity | `auth-login-desktop` (`52fe220c…`), `auth-signup-desktop` (`e48f68a0…`), `auth-forgot-password` (`587e212b…`) and `auth-mfa-verification` (`392d127b…`) are implemented from the approved split/editorial generations, but each still diverges from its own native export: measured **60.48 %**, **66.65 %**, **40.68 %** and **66.17 %** identical respectively (native 2560×2048, candidate `b43cbf6`). The differences are structural — brand-panel proportion, display type scale, workflow-card geometry, status footer — not state or data errors. `b3-login-invalid-credentials` (`7772ce78…`) measures 15.22 % because that export belongs to a **different, more compact two-card generation** of the same screen. | `docs/product-audit/visual-evidence/batch-03*/` receipts; `06-side-by-side.png` per frame | **Needs one Product Owner ruling** on the canonical composition per screen (the split editorial panel implemented here, or the compact two-card generation in `7772ce78`), then one fidelity pass. State semantics (invalid credentials, validation, pending, recovery) are implemented on the current composition. |

## Category G — Batch 3 authentication contract gaps

| Gap id | Area | Gap | Authority | Effect on the implementation |
|---|---|---|---|---|
| ~~B5-AUTH-03~~ | Password policy | The approved reset frames draw a three-rule strength checklist ("At least 8 characters", "One uppercase letter", "One number or symbol") and a 12-character minimum (`51997d90`). The backend enforces one rule only: `backend/app/routers/auth_v2.py::reset_password` rejects `len(password) < 8`. | `9e7c9318`, `a8760b11`, `51997d90`, `fa28375d` vs `backend/app/routers/auth_v2.py` | The checklist is rendered live and truthfully, but only the length rule blocks submission; the two advisory rules are shown met/unmet as guidance. Enforcing them in the browser would reject passwords the backend accepts — a functional break fabricated from a drawing. **RESOLVED — Product Owner ruling (2026-12-22): keep the backend's 8-character minimum; any extra password advice must read as optional.** The checklist now labels the two advisory rules `(recommended)`, only the enforced rule blocks submission, and no capability was fabricated to match a drawing. |
| B5-AUTH-04 | Session expiry / restricted account access | The Batch 3 brief lists "Session expiry" and "Restricted account access" as required states; no approved frame exists for either (the manifest has no such auth screen; the only permission frames are Settings `880952b2`, `f815aee9` and the Batch 2 page-level `… — Permission Denied` set). | `stitch-manifest.json` (280 screens) | **BLOCKED — DESIGN (category A).** The authenticated shell's existing session-expiry handling is unchanged and no auth-family screen was invented for these two states. |
| ~~B5-AUTH-06~~ | Settings access restricted | The approved frame `880952b2…` draws a full-canvas "Access restricted" gate inside the Stitch shell and names the permission `MANAGE_SETTINGS`, a placeholder that does not exist in the contract (`backend/app/core/permissions.py` uses `settings:update`). | `880952b2…`, `f815aee9…` vs `backend/app/core/permissions.py` | **Implemented** — `SettingsAccessGate` reproduces the frame's gate and shows the real contract key; a permission name is never invented to match a drawing. Measured 62.9 % against the full frame because the canonical shell (rail/header) still differs from the Stitch shell generation, which is `B5-SHELL-01`/`B1-DS-01`, not a gate defect. |
| B5-AUTH-05 | Reset-link failure taxonomy | `/auth/reset-password` returns HTTP 400 (length, generic) or 401/403 with free-text `detail`; there is no structured code that separates "expired" from "invalid or already used", which the design draws as two different terminal cards. | `backend/app/routers/auth_v2.py` | Implementation classifies on status + message text (`src/lib/password-reset.ts::resetFailureState`, unit-tested) and falls back to the retryable request-failed state for anything unrecognised. A `{ code: "RESET_EXPIRED" | "RESET_INVALID" }` detail would make the mapping authoritative. |

## Batch 6 (category A — no approved reference exists)

| Gap id | Area | Screen | Route | Desktop/mobile | States required | Backend contract | Blocker |
|---|---|---|---|---|---|---|---|
| B6-PUB-01 | Public marketing | Landing page | `/` | desktop + mobile | default, pricing section on page, FAQ open/closed, dark theme, mobile menu open, reduced motion | none (static content) | **No approved Stitch frame exists in the export set** (`stitch-manifest.json` contains no landing/marketing design). The current `/` is a pre-Stitch implementation and must not be restyled or redesigned speculatively. |
| B6-PUB-02 | Public marketing | Pricing page | `/pricing` (route does not exist yet) | desktop + mobile | plan comparison, per-plan detail, annual/monthly toggle if supported, FAQ, CTA to sign-up | `GET /billing/plans` (plan catalog already exists and is used by `/dashboard/billing`) | **No approved Stitch frame exists.** Plan prices and limits must come from the live catalog, never hardcoded. |
| B6-PUB-03 | Public marketing | Public legal/trust pages | `/docs` exists; privacy/security/terms do not | desktop + mobile | default | none | No approved design. |
| B6-PUB-04 | Public marketing | Public shareable invoice/verification page (if product wants one) | — | desktop + mobile | default, expired link | unknown | No approved design and no stated contract. |

For B6-PUB-01 and B6-PUB-02 the Product Owner needs to generate: a desktop landing frame, a mobile
landing frame, a desktop pricing frame and a mobile pricing frame. Required content per frame:
navigation with sign-in and primary CTA, hero, platform capability block, workflow block, pricing
block driven by the live plan catalog (Free / Starter / Pro / Business / Enterprise with seat and
document limits), FAQ, footer with legal links. Both frame sets must be provided before Batch 6
implementation starts.

## Admin console (separate register, not started here)

Staff sign-in, staff MFA, admin home, executive overview, organizations list, organization detail,
support cases, incidents and operational queues are separate gaps owned by the Admin Console design
pack. They are not part of the customer frontend register above and Campaign IV is out of scope for
this worktree.

## PostHog

No customer-facing PostHog dashboard is authorised, and none is designed here. A workspace privacy or
consent panel remains **conditional** on Product Owner approval plus a supported server-side contract.

## Batch 2 reconciliation (candidate `6e49634`)

Eight distinct route families (AP overview, invoices register, aging, exceptions,
payments, payment exceptions, reconciliation, insights, workspace overview, invoice
history, AP processing) have structural captures on desktop and mobile; 38 frames are
published under `docs/product-audit/visual-evidence/batch-2/captures/`. This does not
close any pixel gap.

| Gap id | Area | Screen | Route | Status |
|---|---|---|---|---|
| B1-NATIVE-01 | Exact pixel target | All Batch 2 desktop/mobile frames | per frame | **BLOCKED — PIXEL REFERENCE AUTHORITY**: owner-approved native PNGs not supplied; §15 forbids PDF rasterisation as pixel target |
| B2-LEGACY-01 | Structural design | Invoices register inner markup, Exceptions, Approvals, Reconciliation, Invoice history filters/table, AP processing | existing dashboard routes | **CORRECTION REQUIRED** — PageHeading/tokens applied; full page-specific Stitch restyle not completed this batch. Functional tables, filters, totals and actions preserved. |
| B2-APPR-01 | Design + contract | p24 Approval already changed | `/dashboard/document/[id]/ap-processing` (approval step) | **BLOCKED / NOT IMPLEMENTED** — no version/ETag conflict contract to drive a faithful stale-approval state |
| B2-CONTRACT-01 | Contract | Workspace overview monthly invoice-intake chart | `/dashboard` | **BLOCKED** — document summary is point-in-time only; card states what is missing |
| B1-TEST-01 | Verification | Authenticated Batch 2 journeys | — | **BLOCKED** — no authorised non-production staging/credentials |

Categories remain separate: customer frontend (this register); Admin Console, Customer
PostHog and Admin PostHog are out of scope and unchanged.

## Final Batch 2 closure update (`0a0585d`)

| Gap id | Area | Screen | Status / smallest action |
|---|---|---|---|
| B2-INST-01 | Customer frontend | p20 payment instruction list; p21 instruction detail | **BLOCKED** — no approved route/contract for global instruction list or detail drawer; Batches/History tabs are labelled supported views, not equivalents. Product Owner/backend must supply route + contract or approve equivalence. |
| B2-APPR-01 | Customer frontend | p24 approval already changed | **BLOCKED / NOT IMPLEMENTED** — no invoice version/ETag/conflict body contract |
| B2-LEGACY-01 | Customer frontend | Exceptions, Reconciliation, AP register inner table, AP processing | **CORRECTION REQUIRED** — heading/canonical outer composition and functional safeguards done; full page-specific inner restyle outstanding (AP processing FreePi 2 owned) |
| B1-NATIVE-01 | Exact pixel authority | all Batch 2 frames | **BLOCKED** — no owner-approved native PNGs |
| B2-CONTRACT-01 | Contract | Workspace overview monthly intake | **BLOCKED** — point-in-time summary only |
| B1-TEST-01 | Verification | authenticated journeys | **BLOCKED** — no authorised staging |

## Batch 4 closure update (`a0c55e3`)

| Gap id | Area | Screen | Route | Classification | Status / smallest action |
|---|---|---|---|---|---|
| B4-VIS-04 | AP Reports | AP Insights — ready state | `/dashboard/insights` | **A** (no approved design) + **F** (the loading export was paired with the ready state) | **Owner dependency — Product Owner.** `stitch-manifest.json` holds only loading (`8d1daa52…`), empty (`7ffb2d1f…`), load failure (`b558f0b0…`) and mobile (`3c074485…`) exports; there is no approved desktop ready-state frame. The frame-geometry defect behind the 2560×2400 vs 2560×2104 dimension mismatch is fixed in `a0c55e3` (capture at the export's own CSS height 1280×1052, matching `reports-insights-loading`); `reports-insights` is now dimension-comparable (44.715 %, 0 unmatched px) and classified a state/reference gap, not an implementation defect. Supply the ready-state desktop frame. |
