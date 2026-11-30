# InvoiAI AP MVP — Revised Ticket Proposal

> **Status:** Awaiting product-owner approval. Local Markdown backlog; not published to an external tracker.
> **Date:** 2026-11-08 (supersedes the 2026-11-07 draft)
> **Source of truth:** `docs/PRODUCTION_ROADMAP.md` (including the 2026-11-07 Sage amendment and the 2026-11-08 signup, team-pricing, and frontend-direction amendment) and the reconciled `docs/AP_MVP_IMPLEMENTATION_SPEC.md`.
> **Change from the earlier draft:** Sage work is retained, not removed. Sage is retargeted from a product-family selection to a fixed Sage Accounting AP scope. Tickets 11–14 remain numbered; their backend role/billing contracts stay in this phase, while design foundation and public landing/pricing UI are deferred. The former tickets 11–29 shift to 15–33.

## Current implementation phase: BACKEND/API ONLY

Acceptance criteria in Tickets 1–39 must describe backend, API, worker, persistence, security, or integration behavior for this phase. Frontend-only criteria are moved to the clearly marked **Deferred Frontend Phase** below. When a criterion combines client presentation with a backend contract, the API/data requirement remains in the numbered ticket and only the presentation requirement is deferred. Ticket numbers and dependency edges remain unchanged.

## Why there are 39 core tickets

The initial core proposal had 33 tickets. Six supplemental backend/API tickets (34–39) are appended while unresolved product decisions remain explicit blockers. Conditional Stitch workflows in Tickets 40–44 remain in `docs/engineering/tickets/REVIEW_DRAFT.md` and are not part of this core proposal.

The earlier draft had 29 tickets. The product-owner direction adds four reviewable slices and keeps signup and onboarding separate:

- **Ticket 7 stays registration only.** It collects first name, surname, business email, and password or Google, with an optional mobile number. Keeping it small is the point.
- **Ticket 10 stays business onboarding.** It becomes the resumable wizard and creates the first workspace. Splitting registration from onboarding avoids one long form.
- **Ticket 11 is new: AP roles, invitations, approver assignment, and seat usage.** These are user-visible and span auth, organization membership, and billing. They cannot be hidden inside onboarding or billing without becoming untestable.
- **Ticket 12 is new: pricing, trial, invoice allowance, and GBP/USD billing.** Plan catalog, trial, seats, allowance, checkout, and the billing surface form one coherent slice with its own acceptance criteria.
- **Ticket 13 is new: design foundation and product UI system.** Token consolidation, glass/contrast rules, motion, and Lottie policy must land before new product surfaces are styled ad hoc.
- **Ticket 14 is new: public landing and pricing journey.** It is public-only, depends on the live catalog from ticket 12 and the tokens from ticket 13, and keeps Scroll Craft storytelling out of the authenticated app.
- **Old tickets 11–29 shift to 15–33.** Their scope is preserved except for cross-references, the removal of the permanent Free plan, and the trial/seat wording.

The earlier fixes remain:

- **Import seams versus provider imports.** Tickets 19–21 build the manual path and the provider-neutral seam; the real imports are proven inside each provider slice (26–29). This fixes the dependency order without adding a ticket.
- **The Sage slice stays split.** Ticket 28 covers authorization, business selection, and reference-data reads; ticket 29 covers Purchase Transactions write-back, retry/duplicate, and boundary enforcement.

No Sage work is removed: Sage trial-business evidence, duplicate prevention, retry reconciliation, and the excluded-resource test remain explicit acceptance criteria. Sage Business Cloud Accounting API has no development sandbox, so Sage evidence comes from **API 3.1 against a Sage trial business account**. Xero and QuickBooks Online keep their sandbox evidence.

## At a glance

| # | Ticket | Blocked by |
|---|---|---|
| 1 | Sage AP capability verification and ADR | None |
| 2 | Provider contract test harness and provider evidence template | 3 |
| 3 | Canonical migration chain and reproducible CI | None |
| 4 | Tenant isolation, RLS, and audit indexes | 3 |
| 5 | Private storage, quarantine, attachment scanning, and restore | 3 |
| 6 | Observability, alerts, and operator runbooks | 3, 4 |
| 7 | Account registration, six-digit email OTP, and server-side verification gate | 3 |
| 8 | Google sign-in, sessions, and password recovery | 7 |
| 9 | Administrator MFA and step-up | 7 |
| 10 | Resumable business onboarding, workspace creation, market currency, and cache isolation | 7, 8 |
| 11 | AP roles, invitations, approver assignment, and seat usage | 4, 10 |
| 12 | Pricing, trial, invoice allowance, seats, and GBP/USD billing | 10, 11 |
| 13 | Design foundation, tokens, and product UI system | None |
| 14 | Public landing and pricing journey | 12, 13 |
| 15 | Upload intake and processing timeline | 5, 7 |
| 16 | Forwarding-email intake with quarantine and scanning | 5, 15 |
| 17 | Extraction evidence, deterministic validation, and duplicate review | 15, 16 |
| 18 | Single document review surface | 17 |
| 19 | Vendors and provider-neutral supplier import seam | 4, 7 |
| 20 | Chart of accounts, GL coding, coding rules, and provider-neutral COA sync | 19 |
| 21 | Purchase orders, goods receipts, and CSV import | 19 |
| 22 | Two-way and three-way matching with line allocation and tolerances | 20, 21, 35 |
| 23 | Approval workflow, limits, separation of duties, and reapproval | 22 |
| 24 | Provider connection lifecycle and organization selection (Xero and QuickBooks Online) | 4, 6, 23 |
| 25 | Provider-neutral approved-bill write-back foundation | 24 |
| 26 | Xero vertical slice | 2, 19, 20, 23, 25, 39 |
| 27 | QuickBooks Online vertical slice | 2, 19, 20, 23, 25, 39 |
| 28 | Sage connection, business selection, and reference-data reads | 1, 2, 19, 20, 24 |
| 29 | Sage Purchase Transactions write-back and boundary enforcement | 2, 25, 28, 39 |
| 30 | Cross-provider duplicate, retry, and currency verification | 26, 27, 29 |
| 31 | Payment instruction CSV/PDF export and customer-reported status | 23 |
| 32 | AP dashboard, search, quota behavior, billing surface, and cleanup | 18, 23, 31 |
| 33 | Launch hardening and pilot readiness | 5, 6, 30, 31, 32 |
| 34 | Verify matching schema and allocation runtime state | None |
| 35 | Add tenant-scoped matching-tolerance storage and API | 34; D1, D2 |
| 36 | Align approval due dates and escalation behavior | 23; D9 |
| 37 | Add tenant-scoped intake security, allowlist, and quarantine APIs | 5, 16; D5 |
| 38 | Add durable batch progress and retry status | 15; D6 |
| 39 | Add accounting sync history and recovery APIs | 25 |

### Suggested first wave

- Start **1** (Sage verification) and **3** (migration/CI) immediately. Ticket 13 is deferred frontend work and does not block backend/API tickets.
- After 3: **2**, **4**, **5**, and **7** can proceed in parallel.
- After 7 and 8: **10**. After 10: **11**. After 10 and 11: **12**. After 12 and 13: **14**.
- After 4 and 7: **19** can start; after 5 and 7: **15**.
- Do not start **28** before ticket 1 records the Sage ADR; do not start **29** before **28** and **25** are done.
- Do not publish final GBP/USD prices, invoice allowances, additional-seat rates, or proration from ticket 12 or 14 until the product owner approves them. The seat structure and trial terms are already approved.

---

## Foundation and gates

### 1. Sage AP capability verification and ADR

**What it delivers:** The team has verified, from official Sage documentation and a **Sage trial business account on API 3.1**, exactly how the agreed Sage Accounting AP resource areas behave. The result is a short ADR and an evidence record that the rest of the Sage work can rely on.

**Blocked by:** None.

- [ ] The target is confirmed as **Sage Business Cloud Accounting API 3.1**. The ADR records that Sage has **no development sandbox**, so all read/write evidence comes from a Sage trial business account. Sage Active, Sage 50, Sage 100, and Sage Intacct are not substitutes.
- [ ] The exact Sage Accounting product, edition/version, supported UK/US regions, and regional base URL/token endpoints are recorded from official documentation.
- [ ] The ADR states whether “Sage Accounting Start (Quotes & Invoicing Only)” supports supplier purchase transactions, or is not AP-compatible.
- [ ] The authorization flow, redirect rules, token lifetime/refresh, scopes, and business-selection mechanism are recorded. Resource-area names are not treated as scopes.
- [ ] The **User Accounts** response and the way to list businesses the authorized user can access are proven in the Sage trial business account.
- [ ] **Contacts**, **Chart of Accounts**, **Status Codes & Types**, **Currencies**, **Taxes**, and relevant **Settings** read shapes are captured with sample responses from the trial business.
- [ ] **Purchase Transactions** create/read/update is proven for one supplier invoice in the trial business; relevant credit-note behavior is proven or explicitly marked unavailable.
- [ ] Currency results for GBP, USD, and NGN are recorded as supported, rate-required, or unsupported.
- [ ] The optional **Attachments** capability is checked and a first-slice include/exclude decision is recorded.
- [ ] The excluded areas are listed explicitly: Banking, Payments & Receipts, bank accounts, journals/ledger, Sales Transactions, Opening Balances, Products & Services, Reporting.
- [ ] The ADR records the evidence, limitations, and any app-review or partner-approval requirement. No production code is shipped in this ticket.

### 2. Provider contract test harness and provider evidence template

**What it delivers:** One behavioral test suite can exercise Xero, QuickBooks Online, and Sage with fake transports, so duplicate creation, retry, organization headers, currency gates, and excluded-resource calls are checked the same way for every provider.

**Blocked by:** 3.

- [ ] The harness runs in CI and can register a fake transport per provider.
- [ ] It asserts no provider call before approval, exactly one create call on the first attempt, adoption of an existing record after a timeout, retry after 5xx, stop after 4xx, and backoff after 429.
- [ ] It asserts the correct organization/tenant/realm/business header per provider without assuming an unverified header name for Sage.
- [ ] It asserts that a provider without PO support fails with a typed unsupported error instead of calling an endpoint.
- [ ] It includes a negative assertion that Sage never calls an excluded resource.
- [ ] A provider evidence template records provider, environment (Xero/QuickBooks sandbox or Sage trial business), API version, test date, operator, resource coverage, currency results, retry result, and duplicate result.

### 3. Canonical migration chain and reproducible CI

**What it delivers:** A new developer or CI runner can install, migrate, and run the full suite from a clean checkout, and the migration path matches staging.

**Blocked by:** None.

- [ ] One canonical migration path is declared and the manifest text that points elsewhere is corrected.
- [ ] Missing test dependencies and async configuration are fixed; the suite collects with no errors.
- [ ] The runtime and dependencies are pinned; CI reproduces the local result.
- [ ] A staging-versus-migration comparison check exists and reports drift.
- [ ] No feature ticket may use an unpinned local test run as acceptance evidence.

### 4. Tenant isolation, RLS, and audit indexes

**What it delivers:** A second tenant cannot read, list, search, download, export, or process the first tenant's records through any API or worker path.

**Blocked by:** 3.

- [ ] RLS is enabled on tenant-owned tables used by the AP workflow.
- [ ] Policies use active membership; service-role access remains limited to workers.
- [ ] Two-user/two-organization tests cover list, detail, search, export, download, document storage, and background jobs.
- [ ] Workers derive the organization from the record, not from a job payload.
- [ ] Audit indexes support querying by organization, actor, resource, event, and time.
- [ ] Cross-tenant attempts return a safe denial without leaking record existence.
- [ ] Access-control and financial-authority mutations use durable audit events; a request cannot report success while silently losing a required audit event. Use the existing audit architecture and select transaction/outbox semantics during implementation based on current persistence seams.
- [ ] Tests prove same-organization references for memberships, groups, delegations, authorities and their audit rows; cross-tenant IDs do not disclose existence.

### 5. Private storage, quarantine, attachment scanning, and restore

**What it delivers:** Uploaded and emailed invoices are stored privately, suspicious files are quarantined, and a backup can be restored and verified.

**Blocked by:** 3.

- [ ] Files are validated by content, not just extension; oversized and spoofed files are rejected.
- [ ] Private storage uses short-lived signed downloads; no public bucket or permanent URL exists.
- [ ] Malware-positive and policy-failed attachments enter quarantine and do not reach OCR.
- [ ] A backup restore is performed and the restored records are verified.
- [ ] Retention/deletion hooks do not delete records needed by an open approval or audit trail.

### 6. Observability, alerts, and operator runbooks

**What it delivers:** Operators can see queue age, extraction failures, provider sync failures by provider, webhook lag, notification delivery, trial/seat/allowance state, and quota state, and they have a runbook for each failure.

**Blocked by:** 3, 4.

- [ ] Metrics and structured logs cover API latency/errors, queue age, OCR/extraction failures, provider sync by provider, webhook lag, notifications, plan usage, seat usage, trial state, and allowance usage.
- [ ] Alerts have a named owner and a runbook.
- [ ] Runbooks cover stuck workers, provider outage, webhook replay, restore, customer-data deletion, and secret rotation.
- [ ] A test alert is delivered end to end.
- [ ] Logs never contain tokens, OTPs, raw documents, or provider payloads.

---

## Identity and onboarding

### 7. Account registration, six-digit email OTP, and server-side verification gate

**What it delivers:** A new user can register with first name, surname, business email, and password (or Google), verify with a six-digit email code, and reach the workspace only after verification. Mobile is optional and never blocks signup.

**Blocked by:** 3.

- [ ] Registration API accepts and validates first name, surname, business email, password, and optional mobile with country code; it does not require company registration number, tax ID, or payment card.
- [ ] Email OTP codes are hashed, single-use, never logged, and never returned in API responses.
- [ ] Unverified users receive a server-side denial on dashboard, documents, AP, approvals, integrations, and exports.
- [ ] Resend and verification are rate-limited and non-enumerating.
- [ ] Email OTP works with no SMS dependency; a user in Nigeria or anywhere SMS is unavailable can finish signup.
- [ ] Backend tests cover signup, verification, rate limits, enumeration resistance, and server-side denial.

### 8. Google sign-in, sessions, and password recovery

**What it delivers:** A user can sign in with Google, maintain a safe session, log out, and recover a password without account enumeration.

**Blocked by:** 7.

- [ ] Google uses the server-side authorization-code flow with state and nonce; provider tokens never reach browser storage.
- [ ] An existing account is linked only when the provider email is verified; no silent merge occurs.
- [ ] Server-side login, logout, refresh, forgot-password, and reset-password contracts work without account enumeration.
- [ ] Sessions rotate on refresh and are revoked on logout, password change, and membership removal.
- [ ] OAuth callback safely records/returns a cancelled or denied consent outcome without creating or linking an account.

### 9. Administrator MFA and step-up

**What it delivers:** Owners and administrators must use TOTP MFA, and sensitive actions require a fresh step-up challenge.

**Blocked by:** 7.

- [ ] TOTP enrollment and verification APIs work; ten recovery codes are generated, hashed, and single-use.
- [ ] An owner/admin without a factor is restricted to MFA setup, logout, and support.
- [ ] Step-up is enforced server-side for organization settings, role changes, provider connect/reconnect/switch, seat changes, exports, and future bank-detail actions.
- [ ] Recovery codes are hashed and single-use; regeneration requires step-up.
- [ ] MFA is separate from email verification and cannot be bypassed by the frontend.

### 10. Resumable business onboarding, workspace creation, market currency, and cache isolation

**What it delivers:** Onboarding APIs persist resumable workspace setup, create the initial organization and owner, enforce the approved market/currency rules, and isolate workspace data.

**Blocked by:** 7, 8.

- [ ] Onboarding APIs save and retrieve a draft and current step; a client can resume without losing answers.
- [ ] The typed API accepts business/workspace name, country, currency override, business type/registration status, industry, team size, monthly invoice volume, and accounting software.
- [ ] “No accounting software” and “not sure” are accepted and lead to manual AP.
- [ ] UK defaults to GBP, US defaults to USD, Nigeria may suggest NGN, and the currency remains editable.
- [ ] The API returns supported accounting-provider/capability information without claiming a quotes-only Sage edition is AP-compatible.
- [ ] Optional teammate invitations and approver assignment are accepted through the approved membership contract; seat enforcement belongs to ticket 11.
- [ ] The API does not require referral code, company registration number, or tax ID.
- [ ] The first workspace, owner membership, settings, and usage row are created atomically; completion is idempotent.
- [ ] Every workspace-scoped API derives the active organization from authorized server context; cross-tenant access is denied.
- [ ] Cross-tenant workspace access is denied.

**Implementation gate:** The current `OrganizationService.create_workspace` bootstraps the organization, owner membership, settings, and usage through separate Supabase requests and compensates by deleting the organization if setup fails. This is not a database transaction. Do not mark the atomic-creation acceptance item complete until a transaction-backed database RPC is designed against the deployed core schema and verified; that schema is not fully represented in this checkout.

---

## Team, pricing, and billing

### 11. AP roles, invitations, approver assignment, and seat usage

**What it delivers:** A workspace owner can invite a Workspace Admin, Invoice Reviewer, or Approver, assign an approver during onboarding or later, and see exactly how many seats are included, used, and pending. Each unique active member counts once.

**Blocked by:** 4, 10.

- [ ] The membership API accepts only the three AP roles — **Workspace Admin**, **Invoice Reviewer**, **Approver** — plus owner where appropriate, mapped to the existing permission set.
- [ ] Authorized owners can create, resend, cancel, change-role and remove-member operations through tenant-scoped APIs.
- [ ] An approver can be assigned during onboarding or later.
- [ ] Seat usage counts each unique active membership once; a member with several roles still counts once.
- [ ] Pending invitations, revoked invitations, removed members, and disabled members do not consume a seat.
- [ ] `GET /api/v2/billing/seats` (or equivalent) returns included, used, pending, available, and the plan's additional-seat rate.
- [ ] An invitation that would exceed the seat limit is blocked server-side with `SEAT_LIMIT_REACHED`.
- [ ] Changing a role never changes the seat count.
- [ ] Removing a member releases the seat immediately; the last-owner rule still applies.
- [ ] The seat API returns enough information to calculate and preview seat impact.
- [ ] Downgrading below the active member count keeps existing members but blocks new invitations until the count fits or seats are added.
- [ ] Tests cover multi-role member, pending invitation, removal, limit, downgrade, and cross-tenant denial.
- [ ] The seat-usage endpoint is the single source ticket 12 uses for add-on pricing and next-charge estimates.
- [ ] Member approval limits and authority limits use Decimal-safe request, storage and comparison behavior end-to-end; no float conversion changes a limit at currency precision boundaries.
- [ ] Authority/delegation create, update, role change and revoke operations produce durable audit events with actor, target, scope, before/after, time and outcome.
- [ ] Access changes do not rewrite pending approval history; approval and claim actions re-evaluate current effective membership and authority.

### 12. Pricing, trial, invoice allowance, seats, and GBP/USD billing

**What it delivers:** Backend billing APIs provide an approved plan catalog, time-limited trial, monthly invoice allowance separate from seats, and correct GBP/USD checkout and entitlement state.

**Blocked by:** 10, 11.

**Approval gate:** The **Solo/Duo/Team seat structure** (1/2/5 active seats plus paid additional seats) and the **14-day, 25-invoice, no-card trial with read-only plus export at the end** are approved. Still require product-owner approval: **final GBP/USD prices, monthly invoice allowances, additional-seat rate, and proration**. This ticket builds backend catalog/configuration/checkout contracts only; it must not hardcode invented values. If those amounts are missing, keep paid checkout gated off.

- [ ] The plan catalog stores name, GBP price, USD price, monthly invoice allowance, included seats, additional-seat rate, and feature list.
- [ ] The approved structure is represented: **Solo** (1 seat), **Duo** (2 seats), **Team** (5 seats), plus paid additional seats.
- [ ] No FREE plan or Free price ID exists; the public catalog exposes a trial, not a permanent free tier.
- [ ] Trial configuration uses the approved values: 14 days, 25 processed invoices, no card at signup, read-only plus export at the end.
- [ ] Stripe checkout sends the correct currency price and the seat quantity; it does not hardcode `quantity: 1`.
- [ ] A trial starts without a card; one trial per workspace.
- [ ] The invoice allowance counts documents entering the AP pipeline only. Approvals, exports, sync attempts, and supplier-payment instructions do not consume it.
- [ ] Backend exposes allowance thresholds/state at 80% and 100%; at the cap, only new AI/OCR extraction pauses. Manual work, review, approval, sync, export, and existing records continue.
- [ ] At trial end without a plan, server-side access becomes read-only plus export and exposes days left, invoices used, and end behavior.
- [ ] Billing APIs expose plan, trial, allowance, seat, next-charge, currency, invoice and payment-portal state plus cancellation/renewal actions.
- [ ] Backend returns GBP for UK workspaces and USD for US workspaces without silent currency fallback.
- [ ] Backend returns billing eligibility separately and never blocks Nigerian workspaces from AP.
- [ ] Supplier-payment count never affects billing.
- [ ] Tests cover trial start/end, cap pause, seat quantity, GBP/USD selection, no free plan, and allowance separation.

---

## Deferred Frontend Phase — UI implementation and design (Tickets 7–33)

The following existing ticket numbers and dependency edges are preserved, but these deliverables do not belong to the current BACKEND/API ONLY phase. They remain deferred frontend work; no new tickets are created here. The numbered tickets retain backend/API contracts in this proposal. Implement backend requirements without waiting for deferred presentation, except where an existing dependency is explicitly preserved.

| Existing ticket(s) | Deferred frontend deliverables |
|---|---|
| 7–9 | Registration and OTP interactions/screens; Google login/consent screens; MFA enrollment/challenge and one-time recovery-code presentation. Backend identity, verification, sessions, MFA and step-up APIs remain in scope. |
| 10–11 | Resumable onboarding wizard and workspace switch/cache behavior; member invite/role management screens, approver assignment controls and seat-impact preview. Backend draft/workspace, membership, role, authority, seat and tenant contracts remain in scope. |
| 12 | Billing/settings page, allowance and seat meters, warnings, trial banner, locale-specific plan display and billing portal interactions. Backend catalog, pricing configuration, checkout, entitlement, allowance and seat APIs remain in scope. |
| 13–14 | Entire design/token system, visual primitives, motion/Lottie implementation, representative screen styling, visual/accessibility checks, public landing/pricing page and its storytelling. Ticket 14 continues to depend on backend Ticket 12 and deferred design Ticket 13. |
| 15–18 | Upload form/errors and processing timeline; forwarding address controls; extraction evidence and duplicate-review presentation; unified invoice review surface, loading/empty/error states, keyboard/responsive behavior. Backend upload, state, extraction, correction, duplicate, exception and waiver contracts remain in scope. |
| 19–23 | Supplier counts/last-sync/error presentation; coding suggestions and simulator UI; PO/receipt forms and registers; matching allocation/tolerance presentation; approval queues, history, claim/reassignment actions and decision controls. Backend contracts and decisions remain governed by their ticket acceptance criteria. |
| 24–30 | Provider cards, connect/organization selection, confirmation/reconnect/disconnect screens, capability/status/error recovery, sync progress and provider-facing status presentation. Backend OAuth, organization selection, provider adapters, shared Ticket 39 retry/history, provider evidence and recovery contracts remain in scope. |
| 31–32 | Export/status controls and visual status distinctions; dashboard queue, search/filter controls, URL state, empty/loading/error states, quota warnings, billing links/meters, navigation and integrations page. Backend export, status boundaries, dashboard/search/quota/billing and feature-gating contracts remain in scope. |
| 33 | Frontend staging walkthrough, UI accessibility/responsive checks, pilot-facing onboarding materials and visual release checks. Backend/API staging, security, migration, worker, provider evidence and runbook gates remain in scope. |

### 13. Design foundation, tokens, and product UI system

**What it delivers:** The product has one semantic token layer and a small set of premium, accessible primitives: restrained glass, glossy accents, a few dimensional moments, purposeful motion, and a clear Lottie policy. The direction applies to the authenticated product and must not reduce contrast on financial work.

**Phase:** Deferred frontend. **Blocked by:** None. Keep as a prerequisite to ticket 14 and new product surfaces; it does not block backend/API work.

- [ ] Consolidate the competing `:root` blocks in `frontend/src/app/globals.css` into one semantic token layer: surface, ink, muted, accent, border, danger, focus, radius, elevation, and motion.
- [ ] Keep the implemented DM Sans (UI) and Playfair Display (display) pairing; add no new font without a design review.
- [ ] Define glass/gloss/dimensional primitives and their contrast limits; never place blur behind dense text, table values, forms, review, or approval content.
- [ ] Define purposeful transitions of roughly 150–250 ms and a reduced-motion fallback.
- [ ] Define the Lottie policy: meaningful onboarding, success, or empty states only; local, licensed, lazy-loaded; remove or replace remote iframes.
- [ ] Apply the patterns to at least one representative product screen and document the table/form/review/approval rules.
- [ ] Check keyboard focus, contrast, screen-reader status text, mobile layout, and reduced motion.
- [ ] Add no 3D or animation dependency without a specific need; reuse Next.js, Tailwind, Radix, Lucide, React Query, React Hook Form, and Zod.
- [ ] Add visual checks or screenshots for light, dark, reduced-motion, and mobile states.

### 14. Public landing and pricing journey

**What it delivers:** A public landing/pricing page driven by the live catalog, showing approved Solo/Duo/Team plans in GBP or USD, a trial call to action, and no permanent free plan. Scroll Craft storytelling lives here only.

**Phase:** Deferred frontend. **Blocked by:** 12, 13. Ticket 12's backend plan catalog remains in the current phase; this public UI work waits for it and the deferred design foundation.

- [ ] Pricing reads the live plan catalog; no hardcoded USD prices, no “Free” card, and no “Start free” claim.
- [ ] Approved plan names, prices, invoice allowances, included seats, and the additional-seat note are shown for the visitor's currency/region.
- [ ] The trial CTA states duration, invoice cap, card requirement, and end behavior from approved values.
- [ ] Scroll Craft storytelling, dimensional moments, and glass/gloss accents appear only on public pages; no scroll hijack or heavy animation enters the app.
- [ ] Hero and pricing remain readable and fast; protect LCP/CLS and do not hide the CTA behind motion.
- [ ] Keyboard access, screen-reader labels, reduced motion, and mobile layouts work.
- [ ] Metadata and copy mention Xero, QuickBooks Online, Sage Accounting, and the no-accounting-software path accurately.
- [ ] Tests or screenshots cover UK GBP and US USD display.

---

## Intake and review

### 15. Upload intake and processing timeline

**What it delivers:** The document API accepts single and batch uploads and returns durable per-document validation, processing, duplicate and retry state.

**Blocked by:** 5, 7.

- [x] PDF and image uploads are accepted; unsupported, oversized, and spoofed files return stable per-file validation errors.
- [x] Batch upload returns per-file success/failure and does not fail the whole batch for one bad file.
- [x] The original file is immutable and stored privately with a content hash.
- [x] Duplicate hashes create a reviewable prompt, not a silent delete or overwrite.
- [x] Document status returns queued, reading, extracting, needs-review, failed, and retryable states.
- [x] Failed processing can be retried without re-upload.

### 16. Forwarding-email intake with quarantine and scanning

**What it delivers:** A supplier can email an invoice to a per-organization address and it becomes the same document type as an upload, with spoofed or unsafe mail quarantined.

**Blocked by:** 5, 15.

- [ ] Tenant-scoped APIs return one forwarding address per organization and allow an authorized administrator to rotate it.
- [ ] The inbound webhook verifies signature, timestamp, recipient, and replay window.
- [ ] SPF, DKIM, and DMARC failures quarantine the message and attachments for human review instead of silent acceptance or rejection.
- [ ] Attachments pass the same type, size, hash, storage, and duplicate checks as uploads.
- [ ] Repeated webhook delivery and cross-channel duplicates do not create duplicate documents.
- [ ] Sender, attachment-count, message-size, and organization rate limits are enforced.

### 17. Extraction evidence, deterministic validation, and duplicate review

**What it delivers:** Extraction/review APIs return header and line values with confidence and source evidence, deterministic validation results, and duplicate candidates that are never silently deleted.

**Blocked by:** 15, 16.

- [ ] Header and line items are extracted with confidence and raw evidence.
- [ ] Arithmetic, date, due-date, currency, supplier, and duplicate checks produce pass/warning/blocking outcomes.
- [ ] Duplicate candidates explain the match reasons and work across upload and email.
- [ ] A suspected duplicate enters `duplicate review`; it is never auto-deleted or auto-rejected.
- [ ] Corrections preserve the original extraction and record actor, prior value, new value, and timestamp.
- [ ] Money uses fixed-precision decimals; NGN and other non-GBP/USD amounts are preserved exactly.

### 18. Single document review surface

**What it delivers:** Document APIs expose source references, extracted values and correction operations, and typed exception actions needed by the deferred review surface.

**Blocked by:** 17.

- [ ] Review APIs return the source reference, header, lines, confidence, validation summary, duplicate candidates and vendor match in a tenant-scoped contract.
- [ ] AP processing reuses the canonical document-review API contract; a second competing document-editing contract is not introduced.
- [ ] Save and continue persists corrections and recalculates totals.
- [ ] Exception resolve/waive requests use typed schemas. A waiver requires a nonblank reason; resolve and waive return distinct resulting states and stable validation/conflict errors.
- [ ] Mutations verify document/exception organization ownership and expected state/version; retries do not duplicate events or erase exception history.
- [ ] Route tests cover malformed bodies, empty waiver reason, stale state and same/cross-tenant identifiers.

---

## AP core

### 19. Vendors and provider-neutral supplier import seam

**What it delivers:** An AP clerk can create, edit, and link suppliers with no accounting connection, and the supplier-import path is provider-neutral so each provider slice can prove its own import without changing the workflow.

**Blocked by:** 4, 7.

- [ ] Manual vendor create/edit/search works without any accounting connection.
- [ ] Supplier import is dispatched from the active provider connection, never from the first connection row or a default provider.
- [ ] The import is idempotent and maps by external ID first, then normalized supplier name; a re-run creates no duplicates.
- [ ] Sage supplier mapping is limited to **Contacts** fields needed for matching; unnecessary personal and bank details are never requested or stored.
- [ ] An unknown extracted supplier must be linked or created before bill sync.
- [ ] Creating a supplier in the accounting system is an explicit, audited action, never a silent side effect.
- [ ] Supplier import APIs return counts, last-sync timestamps and per-resource safe errors.
- [ ] Real Xero, QuickBooks, and Sage supplier imports are proven in tickets 26–28, not asserted here.

### 20. Chart of accounts, GL coding, coding rules, and provider-neutral COA sync

**What it delivers:** An AP clerk can code invoice lines against a seeded manual chart or a chart imported from the connected provider.

**Blocked by:** 19.

- [ ] COA import dispatch is provider-neutral and idempotent; a re-run does not duplicate accounts.
- [ ] Only active, postable accounts are selectable.
- [ ] A starter COA seed works with no provider connected.
- [ ] Rule precedence is exact vendor rule, description/SKU pattern, history, then AI suggestion.
- [ ] Every suggestion states its source and a short explanation.
- [ ] A human approves line coding; a line without an active account is a blocking exception.
- [ ] A coding change after approval revokes approval.
- [ ] Real Xero, QuickBooks, and Sage COA imports are proven in tickets 26–28.
- [ ] Coding-rule update/deactivation and a bounded, deterministic `POST /api/v2/ap/coding-rules/simulate` dry-run are available; simulation returns matching rules/order, proposed coding and conflicts without persisting, approving or posting an invoice.
- [ ] Rule conditions use an allowlisted schema, are bounded and non-executable; account/rule references are tenant-scoped and simulation is side-effect-free.
- [ ] COA sync conflicts preserve local and provider references and remain unresolved until a human chooses a provider-supported resolution; no silent overwrite occurs. Unsupported provider resolution returns an explicit conflict outcome and does not mutate external data.
- [ ] Tests cover simulation determinism/no-write behavior, invalid or unsafe conditions, account conflicts, stale resolution, unsupported provider actions, permissions, audit and tenant isolation.

### 21. Purchase orders, goods receipts, and CSV import

**What it delivers:** An AP clerk can match invoices against manual/CSV POs or provider POs where that provider supports them, and record partial goods receipts in InvoiAI.

**Blocked by:** 19.

- [ ] Manual PO creation and CSV PO import work with no provider connected.
- [ ] PO import dispatch uses the active provider connection; no provider is assumed.
- [ ] Xero PO import is proven in ticket 26 and remains Xero's source of truth.
- [ ] QuickBooks PO import is proven or explicitly marked unavailable in ticket 27; it is not claimed without evidence.
- [ ] Sage has no PO sync in the agreed AP scope; ticket 28 records the limitation and manual/CSV POs work.
- [ ] Goods receipts can be entered manually or by CSV and accumulate partially against PO lines.
- [ ] An allocated receipt cannot be silently edited; void requires a reason and audit event.
- [ ] A PO change after allocation flags the match for review without rewriting the allocation.
- [ ] Goods-receipt requests use typed schemas and validate PO/line ownership, organization, positive Decimal quantities and available allocation.
- [ ] Receipt header and every receipt line commit atomically; failure leaves neither a partial header nor partial lines.
- [ ] Repeated receipt requests are idempotent or conflict explicitly; partial receipts preserve remaining quantities and edits/voids are audited.
- [ ] Migration-backed integration tests cover line-insert failure, cross-org PO/line IDs, over-receipt, concurrent receipt writes and retry.

### 22. Two-way and three-way matching with line allocation and tolerances

**What it delivers:** An invoice can be matched to zero, one, or many POs and receipts, with line-level partial allocation and configurable tolerances.

**Blocked by:** 20, 21, 35.

- [ ] Two-way and three-way matching modes work with partial invoices and partial deliveries.
- [ ] An invoice may reference zero, one, or many POs/receipts.
- [ ] Line-level allocations persist, prevent over-allocation, and return remaining quantity and amount in the API contract.
- [ ] Price, quantity, and tax tolerances are configurable per organization and per transaction.
- [ ] A mismatch or missing PO/receipt blocks approval unless an authorized approver waives it with a reason and audit event.
- [ ] A successful match never auto-approves.
- [ ] A PO change after allocation flags the match without silently rewriting it.
- [ ] The matcher consumes the single effective-tolerance storage/API contract from Ticket 35; it does not create a second tolerance store or precedence resolver.
- [ ] Tests cover configured tolerance boundaries, allocation conservation, source changes and re-match behavior using Ticket 35's effective-rule version/source.

### 23. Approval workflow, limits, separation of duties, and reapproval

**What it delivers:** Approval APIs return actionable queue state and enforce authority, limits, segregation of duties, decision history and reapproval on critical changes.

**Blocked by:** 22.

- [ ] Approval queue APIs return amount, supplier, due date, coding, matching result, exceptions, authority context and pagination.
- [ ] Approve, request changes, and reject require a reason where the workflow requires one.
- [ ] Limits are enforced in workspace currency; foreign-currency invoices use the invoice-date rate for comparison only and are flagged for FX review.
- [ ] The submitter cannot approve above the configured self-approval threshold; owner/admin self-approval below it is audited.
- [ ] A change to supplier, invoice number/date, currency, total, tax, line amount, GL coding, or allocation revokes approval.
- [ ] Match and coding exceptions block approval unless validly waived.
- [ ] Delegations expire and overdue steps escalate.
- [ ] Approval works with no accounting connection.
- [ ] Every decision records actor, time, amount, currency, authority, and reason.
- [ ] Waiver requires a currently authorized approver, a nonblank reason, configured SOD checks and durable audit; general `MANAGE_FINANCE` access alone is not approval authority.
- [ ] Approval-limit comparisons use Decimal and explicit currency; tests cover just below, at and above limits, including supported FX comparison behavior.
- [ ] Ticket 23 supplies the approval workflow/step data consumed by Ticket 36; Ticket 36 owns D9-approved due-date and escalation timing. Ticket 23 does not invent a separate SLA policy.
- [ ] Direct pending-step reassignment is included only if D4 approves it; if approved, require a typed version-checked action, eligible same-organization approver, authority/SOD checks, reason and durable audit. Delegation remains separate. If D4 rejects it, reassignment is out of scope.

---

## Accounting providers

### 24. Provider connection lifecycle and organization selection (Xero and QuickBooks Online)

**What it delivers:** Integration APIs support explicit organization selection, connection lifecycle/status, reconnect/disconnect and safe provider switching under the provider-neutral contract.

**Blocked by:** 4, 6, 23.

- [ ] Integration APIs return Xero, QuickBooks Online, and Sage capability/verification states.
- [ ] The OAuth callback never auto-selects the first organization, tenant, or realm.
- [ ] APIs return authorized Xero tenants and the QuickBooks company, and accept an explicit administrator-selected organization external ID/name/region; the server never auto-selects.
- [ ] At most one active accounting connection exists per workspace; connecting another requires an explicit switch.
- [ ] Reconnect updates the same row; disconnect keeps local documents, approvals, exports, and audit history.
- [ ] Switching organization/provider enforces MFA step-up and checks in-flight or approved-but-unsynced bills.
- [ ] Tokens remain encrypted and are never returned to the client or logged.
- [ ] The provider-neutral adapter interface is extended so Sage can register without changing the worker contract.
- [ ] Connection APIs return the supported product/edition when a provider has edition-dependent capabilities.

### 25. Provider-neutral approved-bill write-back foundation

**What it delivers:** An approved invoice is claimed once, checked, created in the selected provider, verified, and stored with an accurate sync outcome and retryable state, without duplicate bills.

**Blocked by:** 24.

- [ ] The provider factory returns Xero, QuickBooks, and Sage adapters; it raises a typed configuration error only when credentials or selection are missing.
- [ ] `BillSyncWorker` resolves the adapter from the active connection and does not hardcode QuickBooks.
- [ ] The worker verifies approval, AP-enabled state, no existing provider bill ID, approved coding, linked supplier, and currency policy before any POST.
- [ ] A deterministic `erp_sync_key` and unique constraint prevent independent duplicate syncs.
- [ ] A pre-flight lookup adopts exactly one existing bill; zero creates; more than one or a mismatched match stops with an ambiguity error.
- [ ] A timeout after create reconciles before retry.
- [ ] Currency returns supported, rate-required, or unsupported before any POST; the invoice's stored amount and currency never change.
- [ ] Failure returns the invoice to approved with a safe error code and retryable outcome; Ticket 39 supplies the shared retry action and orchestration.
- [ ] The manual no-connection path never invokes the worker and remains fully usable.
- [ ] Provider-neutral sync-attempt identity, idempotency, status and safe failure outcome are persisted as the single source Ticket 39 exposes; no second sync-history store is introduced.
- [ ] Retry eligibility and orchestration are owned by Ticket 39; Ticket 25 records provider outcome and retryable state without duplicating the shared retry API or policy.

### 26. Xero vertical slice

**What it delivers:** An administrator connects a chosen Xero tenant, imports suppliers/accounts/POs, and an approved invoice becomes one correct `ACCPAY` bill in a Xero sandbox.

**Blocked by:** 2, 19, 20, 23, 25, 39.

- [ ] The selected Xero tenant header is correct on every request.
- [ ] Supplier, COA, and PO imports are idempotent and map by external IDs.
- [ ] An approved invoice creates one `ACCPAY` bill with the original supplier, number, dates, currency, lines, tax references, and account codes.
- [ ] No bill is created before approval and authorization checks.
- [ ] A timeout reconciles to the existing bill; a retry cannot create a second one.
- [ ] 5xx retries, 4xx stops with a field-level reason, 429 backs off, and 401/403 prompts reconnect.
- [ ] Unsupported currency blocks auto-post but keeps the invoice approved and exportable.
- [ ] A Xero sandbox proof is recorded before this ticket is accepted.
- [ ] Xero-specific adapter behavior consumes Ticket 39's shared sync history/retry orchestration; this ticket adds provider mapping and contract evidence, not a second retry policy, state machine, or retry API.

### 27. QuickBooks Online vertical slice

**What it delivers:** The existing QuickBooks integration is reused safely, with correct currency and audited duplicate protection, and an approved invoice becomes one correct bill in a QuickBooks sandbox.

**Blocked by:** 2, 19, 20, 23, 25, 39.

- [ ] Existing OAuth, realm storage, client, sync classes, and provider adapter are reused, not rebuilt.
- [ ] The selected QuickBooks company name is stored and returned by the connection API.
- [ ] Supplier and COA imports work; PO sync coverage is verified or explicitly marked unavailable.
- [ ] The hardcoded USD default is removed; the document currency is passed.
- [ ] Duplicate protection follows the common `erp_sync_key` plus pre-flight lookup contract.
- [ ] A timeout reconciles to the existing bill; ambiguity stops without a second POST.
- [ ] Failures return a safe error and retryable status through the shared Ticket 39 contract.
- [ ] A QuickBooks sandbox proof is recorded before this ticket is accepted.
- [ ] QuickBooks-specific adapter behavior consumes Ticket 39's shared sync history/retry orchestration; this ticket adds provider mapping and contract evidence, not a second retry policy, state machine, or retry API.

### 28. Sage connection, business selection, and reference-data reads

**What it delivers:** An administrator connects a Sage business, selects it explicitly, and InvoiAI reads only the agreed Sage AP resource areas needed before any write.

**Blocked by:** 1, 2, 19, 20, 24.

- [ ] The verified Sage authorization flow, regional endpoints, scopes, and business-selection mechanism from the ticket 1 ADR are used on **Sage Accounting API 3.1**. No endpoint or header is inferred.
- [ ] Connection responses identify the supported Sage Accounting product/edition and never label a quotes-only edition AP-compatible.
- [ ] The callback does not auto-select; the administrator chooses exactly one business returned by **User Accounts**, and its external ID, name, and region are stored.
- [ ] **Contacts** are used for supplier matching only; unnecessary personal and bank details are not imported.
- [ ] **Chart of Accounts** imports active postable accounts idempotently.
- [ ] **Status Codes & Types** are read and reflected in local sync state; no custom status or type is written.
- [ ] **Currencies** are read and reported as supported, rate-required, or unsupported for GBP, USD, and NGN; no conversion is performed.
- [ ] **Taxes** are read and mapped only; no determination, calculation, or filing.
- [ ] Relevant **Settings** are read only as needed; unrelated configuration is not stored.
- [ ] Attachments are not implemented in this slice.
- [ ] A Sage trial-business proof for connection, business selection, and every read above is recorded before acceptance. Sage has no development sandbox.

### 29. Sage Purchase Transactions write-back and boundary enforcement

**What it delivers:** An approved invoice becomes one correct purchase transaction in the selected Sage business, with retry, duplicate protection, and a proven boundary that excludes every unapproved Sage resource.

**Blocked by:** 2, 25, 28, 39.

- [ ] An approved invoice creates one purchase transaction with the original supplier, reference, dates, currency, lines, account references, and existing tax references.
- [ ] The provider status/type is read back and reconciles supplier, reference, amount, currency, date, and line count before the bill is marked synced.
- [ ] Relevant credit notes are created/updated only if ticket 1 verified the capability; otherwise they remain local with an explicit local-only state.
- [ ] A rate-required currency needs a human-confirmed rate before retry; an unsupported currency sets `blocked_currency` and keeps the invoice approved and exportable.
- [ ] A timeout reconciles to the existing transaction; a retry cannot create a duplicate; multiple or mismatched matches stop with an ambiguity error.
- [ ] 401/403 prompts reconnect, 429 backs off, 4xx stops with a safe field-level reason, and 5xx retries.
- [ ] The adapter calls no excluded Sage resource, and the negative contract test fails the build if it does.
- [ ] A Sage trial-business proof for one write on API 3.1, timeout reconciliation, duplicate prevention, currency decisions, and excluded resources is recorded before acceptance.
- [ ] Sage-specific adapter behavior consumes Ticket 39's shared sync history/retry orchestration; this ticket adds provider mapping and evidence, not a second retry policy, state machine, or retry API.

### 30. Cross-provider duplicate, retry, and currency verification

**What it delivers:** The same invoice scenario is proven against Xero, QuickBooks Online, and Sage, and the team has one evidence matrix showing where each provider posts, requires a rate, or blocks a currency.

**Blocked by:** 26, 27, 29.

- [ ] The provider contract suite passes for all three adapters.
- [ ] Each provider creates zero duplicate bills across timeout, retry, reconnect, and concurrent-worker scenarios.
- [ ] Each provider's organization/business header and idempotency behavior are evidenced.
- [ ] GBP, USD, and NGN results are recorded per provider as posted, rate-required, or blocked.
- [ ] Unsupported-currency and rate-required paths keep the invoice approved and exportable.
- [ ] Sage proves its negative boundary: no Banking, Payments & Receipts, bank-account, journal/ledger, Sales, Opening Balances, Products & Services, or Reporting calls.
- [ ] The shared API distinguishes 401/403, 429, 4xx, 5xx, and timeout as recoverable/non-recoverable outcomes.
- [ ] The evidence matrix distinguishes Xero/QuickBooks sandbox evidence from Sage trial-business evidence on API 3.1 and is attached to the release record.

---

## Payment, dashboard, and launch

### 31. Payment instruction CSV/PDF export and customer-reported status

**What it delivers:** An authorized user can export approved invoices for payment, then record a manual payment status that is always labelled customer-reported.

**Blocked by:** 23.

- [ ] Approved invoices become available for CSV and PDF export.
- [ ] CSV uses fixed decimal formatting, RFC 4180 quoting, and formula-injection protection.
- [ ] PDF or print-optimized output shows the same fields, totals, and a “customer-reported, not bank-verified” label.
- [ ] Exports are organization- and role-scoped and contain no bank credentials.
- [ ] Users can record only the D7-approved customer-reported statuses with date, amount, reference, and note; all remain explicitly unverified.
- [ ] Status history is append-only, idempotent, and audited.
- [ ] The API keeps approved, exported, and customer-reported-paid states distinct.
- [ ] Export works when accounting sync is missing, failed, or blocked by currency.
- [ ] No supplier payment is initiated, executed, or settled.
- [ ] D12 interim boundary: payment exports may use deterministic groupings only. No persistent batch resource, lifecycle, membership management or batch history is allowed unless D12 Option B is approved; Ticket 44 remains conditional and owns that work only after separate approval.
- [ ] Payment execution/provider paths remain disabled or guarded in MVP. No webhook changes status unless D7 approves a status-only provider boundary and signature verification, replay/idempotency protection, tenant/instruction binding and source-attributed audit are implemented.
- [ ] Tests prove disallowed provider events cannot change status and no path initiates or confirms money movement.

### 32. AP dashboard, search, quota behavior, billing surface, and cleanup

**What it delivers:** Dashboard APIs provide tenant-scoped counts, next-action state, filters and paginated results, and enforce business-workspace quota, billing and feature boundaries.

**Blocked by:** 18, 23, 31.

- [ ] Dashboard summary APIs return tenant-scoped counts and a stable next-action code for review, exception, approval, sync, currency review, payment export or status reporting.
- [ ] Server-side search/filter contracts cover number, supplier, amount, currency, date, status and assignee with bounded pagination.
- [ ] APIs return safe, stable validation and failure responses.
- [ ] Connection APIs expose the no-accounting-connection state while preserving manual AP behavior.
- [ ] Quota APIs expose 80%/100% thresholds and state; at the cap only new AI/OCR extraction pauses, while manual work, approvals, sync, export and existing records continue.
- [ ] Billing and seat APIs return separate allowance/seat values and permitted actions.
- [ ] Personal-finance APIs are unavailable in the business workspace.
- [ ] Vendor-portal and bank-change collection endpoints remain disabled or gated server-side.
- [ ] Backend plan catalog has no permanent Free plan or Free price ID.
- [ ] Integration APIs return supported providers, organization/business selection state, status, capabilities, edition/currency limits and Sage verification state.

### 33. Launch hardening and pilot readiness

**What it delivers:** Backend/API, migration, security, worker and provider acceptance gates pass in staging with evidence from Xero/QuickBooks sandboxes and a Sage trial business.

**Blocked by:** 5, 6, 30, 31, 32.

- [ ] Every acceptance criterion in section 7 of the spec is green in staging.
- [ ] Cross-tenant, RLS, decimal, duplicate-bill, webhook-replay, migration, and backup-restore tests pass in CI.
- [ ] Each provider has recorded evidence for organization selection, imports, approved write, timeout reconciliation, and duplicate prevention: Xero and QuickBooks from their sandboxes, Sage from a trial business account on API 3.1.
- [ ] Backend manual AP APIs work end to end with no accounting connection and preserve NGN invoice amounts.
- [ ] Signup/verification APIs support email OTP; optional mobile/SMS does not gate supported countries.
- [ ] Backend pricing, trial, seat, and allowance contracts pass with approved values; no permanent Free plan is returned.
- [ ] Supplier payment execution and bank connectivity remain disabled.
- [ ] Operator runbooks cover stuck workers, provider outages, webhook replay, restore, customer-data deletion, and secret rotation.
- [ ] The release record states which provider capabilities are verified and which are narrowed or unavailable.

---

## Supplemental backend/API tickets (34–39)

These six tickets extend the proposed core backlog. Decisions D1, D2, D5, D6, D7 and D9 remain explicit implementation blockers for the affected behavior. Conditional workflows 40–44 remain only in `docs/engineering/tickets/REVIEW_DRAFT.md` and are not included here.

### 34. Verify matching schema and allocation runtime state

**What it delivers:** The team has source-backed evidence of the checked-in tolerance/allocation schema, the actual service read/write paths, and what remains unknown about deployed state, without changing code or data.

**Blocked by:** None.

- [ ] Inventory checked-in definitions, alterations, policies and indexes for matching tolerances and document-match allocations, including migration order and dependencies.
- [ ] Trace tolerance reads and allocation writes/reads through services, repositories and tests; record fields and defaults.
- [ ] Use only an authorized read-only non-production database connection, if available, to record catalog/RLS/migration-version evidence. If unavailable, retain deployed existence as unknown; do not infer it or query production.
- [ ] Specify or run a migration-backed integration check for the tolerance query and allocation persistence; record the result or blocker.
- [ ] Recommend any migration/runtime follow-up without implementing it in this investigation.
- [ ] Record the D1/D2 decisions that source evidence cannot settle.

### 35. Add tenant-scoped matching-tolerance storage and API

**What it delivers:** Authorized workspace administrators can configure the approved matching policy, and the matcher can read one deterministic effective policy with its source and version.

**Blocked by:** 34; decisions D1 and D2.

- [ ] D1/D2 define supported scopes/precedence, transaction overrides, tax tolerance and field bounds before the persistence contract is frozen.
- [ ] A versioned migration creates or reconciles tolerance storage, constraints, indexes and organization RLS; the canonical migration chain remains reproducible.
- [ ] Tenant-scoped read/create/update/deactivate APIs use server-derived organization context and approved admin permission; cross-tenant identifiers fail safely.
- [ ] Typed schemas use Decimal-safe financial values and return the configured rule plus effective rule/source/version.
- [ ] Concurrent changes conflict rather than overwrite; all changes are durably audited.
- [ ] The resolver is deterministic and tests cover approved precedence, defaults, invalid values, Decimal boundaries, permissions, RLS, migration behavior and integration with Ticket 22.
- [ ] Ticket 22 consumes this single effective-policy contract; no second tolerance store or resolver is introduced.

### 36. Align approval due dates and escalation behavior

**What it delivers:** AP and payment approval deadlines and overdue processing follow one product-approved policy and remain consistent between queues and workers.

**Blocked by:** 23; decision D9.

- [ ] D9 approves due-date and escalation timing semantics, including payment-step deadlines, before behavior changes; no configurable SLA API is inferred.
- [ ] Relevant pending steps carry the approved deadline; AP and payment flows do not silently diverge.
- [ ] Overdue listing and scheduled escalation use the same approved boundary and handle null dates consistently.
- [ ] Escalation records history/audit, sends the approved notification, and is idempotent under retries; it does not reassign an approver unless separately approved under D4.
- [ ] Conflicting workflow and step deadlines are either used consistently or clearly retired from behavior.
- [ ] Tests cover before/at/after deadline boundaries, null dates, both workflows, worker replay/concurrency, tenant scope, audit and notification failure.

### 37. Add tenant-scoped intake security, allowlist, and quarantine APIs

**What it delivers:** Authorized tenant users can administer sender-domain policy, inspect intake events and quarantined records, and release eligible files only after every required security gate passes.

**Blocked by:** 5, 16; decision D5.

- [ ] D5 defines who may administer allowlists, inspect quarantine and release items, with separate permissions and allowed states.
- [ ] Proposed tenant-scoped APIs support allowlist read/create/update/deactivate, read-only effective authentication status, paginated quarantine/event lists, and typed release with reason and expected version. These are new APIs, not current behavior.
- [ ] SPF/DKIM/DMARC status is derived from verified authentication/DNS observations; no API mutates DNS or accepts an unverified “verified” claim.
- [ ] All queries/actions are organization-scoped, permission-checked, concurrency-safe and durably audited. Responses exclude raw email/document content, object paths, signed URLs and secrets.
- [ ] Allowlisting never bypasses malware scanning, sender-authentication policy, or quarantine requirements. Allowlisted messages still pass every configured gate and remain quarantined when a gate fails.
- [ ] Release requires a passing security rescan; scanner/policy failure leaves the item quarantined and cannot enqueue duplicate processing.
- [ ] Tests cover upload/email origins; allowlisted malicious, unauthenticated and policy-failed messages; scanner/rescan failures; stale versions; duplicate release; permissions; pagination; RLS and tenant isolation.

### 38. Add durable batch progress and retry status

**What it delivers:** If D6 approves persistent batch monitoring, tenant-scoped APIs expose per-file progress and safely retry only eligible failures; batch monitor UI is deferred frontend work.

**Blocked by:** 15; decision D6.

- [ ] D6 defines batch persistence, states, retention, partial failure, retry eligibility and bounds before implementation.
- [ ] Tenant-owned batch/items link to the existing upload/document lifecycle without creating a competing invoice state machine.
- [ ] Proposed status/list response exposes safe item IDs, state, attempts, timestamps and stable error codes, never raw content or storage secrets.
- [ ] Retry is permission-checked, idempotent, bounded and limited to approved retryable failures; concurrency/replay cannot create duplicate documents or jobs.
- [ ] Tests cover partial failures, limits, retry exhaustion, replay/concurrency, tenant isolation, permissions and compatibility with single-document status.
- [ ] If D6 rejects persistent customer-visible batches, retain per-document status/retry and mark these batch screens out of scope.

### 39. Add accounting sync history and shared recovery contract

**What it delivers:** Authorized AP users can inspect a tenant-safe history and progress timeline for provider bill syncs and retry eligible failures through one shared, idempotent contract.

**Blocked by:** 25.

- [ ] Ticket 25 provides the single provider-neutral sync-attempt identity, idempotency and outcome source; no competing job-history store is introduced.
- [ ] Proposed tenant-scoped list/detail/current-status APIs expose provider, document reference, state, attempt count, safe error, retryability, timestamps and safe external reference, never credentials/raw payloads.
- [ ] Active runs expose a bounded, sanitized, ordered progress/event timeline suitable for polling; raw provider logs/payloads are not returned.
- [ ] Ticket 39 alone owns retry eligibility, orchestration, idempotency and retry history. Provider tickets 26, 27 and 29 supply provider-specific adapter behavior/error mapping and consume this contract; they do not implement duplicate retry policies, state machines or APIs.
- [ ] Retry is rejected for succeeded, ambiguous, unsupported or non-retryable outcomes; preflight reconciliation prevents duplicate bills after timeout or replay.
- [ ] Every attempt/retry records correlation ID, actor/system actor, timestamps, outcome and audit data. A response does not claim sync success until the provider outcome is confirmed.
- [ ] Tests use fake provider transports and migration-backed tenant isolation, ordering, permission, retry and duplicate-prevention checks.

---

## Open items that still gate publication

1. The Sage capability ADR and **Sage trial-business evidence on API 3.1** (ticket 1) do not exist yet, including whether “Sage Accounting Start (Quotes & Invoicing Only)” supports supplier purchase transactions. Sage has no development sandbox.
2. Xero and QuickBooks sandbox proofs have not been run.
3. The manual no-connection path has not been verified end to end.
4. Final GBP/USD prices, monthly invoice allowances, additional-seat rate, and proration need product-owner approval before ticket 12 is implemented with real values. The Solo/Duo/Team seat structure is approved.
5. The approved trial terms are 14 days, 25 processed invoices, no card at signup, and read-only plus export at the end; they no longer gate publication.
6. The optional SMS OTP decision needs provider cost/coverage/friction evidence and product-owner approval. Email OTP alone is sufficient and must remain available in Nigeria.
7. The remaining product-owner decisions in section 9 of the spec still need sign-off; the signup field classification and frontend direction are recorded in the roadmap and spec.
8. The product owner approved generation of the core 1–39 backlog. Conditional Stitch workflows 40–44 remain outside this proposal in `docs/engineering/tickets/REVIEW_DRAFT.md`.
9. No tracker or `ready-for-agent` label has been configured, so this proposal must not be published as issues yet.
10. Core implementation blockers remain explicit: D1/D2 for Ticket 35, D5 for Ticket 37, D6 for Ticket 38, D7 for Ticket 31's webhook/status boundary, D9 for Ticket 36, and D4 if direct reassignment is approved in Ticket 23. D3, D8, D10, D11 and D12 gate only conditional Tickets 40–44; provider-specific COA conflict resolution in Ticket 20 must be limited to verified provider capabilities.
