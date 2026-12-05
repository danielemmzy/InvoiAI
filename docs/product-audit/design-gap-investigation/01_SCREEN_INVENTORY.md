# InvoiAI screen inventory

**Scope:** read-only inventory of the isolated frontend worktree, product/engineering documents, mounted backend router source and Stitch exports. This is a static review; routes, clients, and handlers are not runtime proof. No application files were changed.

## Product boundary

The Production Roadmap is the scope authority: AP-first, human-controlled coding and approvals, no AR lifecycle, no payment execution/custody, no vendor portal, no personal-finance experience in the AP shell, and no mobile receiving. Payment states must be customer-reported. The current branch has provisional mobile adaptations; none is an approved mobile design. The Stitch desktop exports remain the visual authority.

## Existing routes and disposition

| Route | Purpose / observed surface | Existing functionality and API family | Inventory status |
|---|---|---|---|
| `/` | Entry/redirect | Root app route | KEEP pending auth/redirect runtime check |
| `/(auth)/login` | Sign in | Auth client, email/password and Google flow | IMPROVE only against existing Stitch auth references |
| `/(auth)/signup` | Registration | Auth client | IMPROVE; preserve current validation |
| `/(auth)/verify-email` | OTP verification | Auth client | IMPROVE; dedicated state coverage should be mapped to auth exports |
| `/(auth)/mfa` | MFA challenge | Auth client | IMPROVE; TOTP supported; FIDO2 Stitch concept is not supported by current contract |
| `/(auth)/forgot-password` | Recovery request | Auth client | KEEP/verify states |
| `/(auth)/reset-password` | Set new password | Auth client | KEEP/verify expired/invalid/success states |
| `/dashboard` | Overview/dashboard | Dashboard/AP summary hooks | IMPROVE; avoid duplicating independent Work Queue counts |
| `/dashboard/work-queue` | Invoice/exception/approval work views | AP invoice, summary, exception queue, approval hooks | Existing implementation; desktop reference exists; current responsive behavior is provisional, not mobile-approved |
| `/dashboard/ap` | AP overview/control center | AP summary, invoices, vendors and reports | KEEP; preserve this route and its behavior |
| `/dashboard/history` | Invoice/document history | Documents list/summary | IMPROVE; dense listing and action continuity need review |
| `/dashboard/upload` | Upload and forwarding address | Single/batch document upload, email address/rotation | Existing; batch result is not a persistent batch-monitor contract |
| `/dashboard/document/[id]` | Document review/intelligence | Document details, workflow, intelligence, capture, OCR/retry, source preview | Existing; state handoff and extraction evidence require coherent completion |
| `/dashboard/document/[id]/ap-processing` | Matching/coding/exception/approval processing | AP workflow, matching, receipts, coding, exceptions, approval history | Existing; preserve saved state and return context |
| `/dashboard/ap/exceptions` | AP exception queue | Exception queue/list and resolve/waive mutations | Existing; queue search/export capabilities are limited by API |
| `/dashboard/approvals` | Approval queue/history | Pending/overdue/history/decision/group claim APIs | Existing; queue action eligibility and context continuity need verification |
| `/dashboard/vendors` | Supplier directory | Vendor list, status and search | Existing; no external verification claims without provider evidence |
| `/dashboard/vendors/[vendorId]` | Supplier details | Vendor detail, invoices/POs/statement/credits where exposed | Existing; statement is read-only, not reconciliation |
| `/dashboard/purchase-orders` | PO list | PO list/detail/create/update API | Existing; provider remains source of truth when connected |
| `/dashboard/purchase-orders/[id]` | PO detail/evidence | PO detail and goods-receipt list API | Existing route; line-level evidence is limited to returned data |
| `/dashboard/ap/aging` | Aging report | AP aging endpoint | Existing; no immutable report snapshot contract verified |
| `/dashboard/ap/payments` | Payment instructions/status | Payment instruction queue/events/export | Existing; must not imply money movement or independently verified payment |
| `/dashboard/insights` | AP insight list | Insight list/generate/dismiss | Existing; AI output is advisory, not authoritative financial decisions |
| `/dashboard/settings` | Settings hub | Organization/settings clients | Existing; availability is contract-limited |
| `/dashboard/settings/accounting` | Accounting and COA | Integrations, COA, sync APIs | Existing; only supported providers/actions may be surfaced |
| `/dashboard/settings/ap-rules` | AP rules/approval settings | Approval rules/groups and coding rules | Existing; no matching-tolerance API or coding-rule simulation API found |
| `/dashboard/settings/organization-access` | Members, roles, authorities, delegations | Member and organization-access APIs | Existing; server permission remains authoritative |
| `/dashboard/billing` | Workspace billing/usage | Billing plans/subscription/seats | Existing but plan/trial decisions must follow roadmap and runtime configuration |
| `/workspace` | Workspace selection/context | Workspace APIs/store | Existing; no fabricated subsidiary behavior |
| `/onboarding` | Workspace onboarding | Draft/save/complete | Existing; provider optional/manual AP remains valid |
| `/integrations` | Integration entry | Integration client | Existing; current router has QuickBooks and Xero routes; roadmap/provider state differs across historical decisions, so confirm current approved provider set before presenting all |
| `/dashboard/personal/*` (8 routes) | Personal finance | Finance API | RETIRE from AP navigation/redirect per roadmap; retained code is not AP launch approval |
| `/vendor-portal/[token]` | Vendor portal | Public/vendor API family | RETIRE/keep unlinked; explicitly out of MVP |
| `/docs` | Product/help docs | Local/document content | KEEP only if maintained and linked appropriately |

The route inventory above was enumerated from `frontend/src/app/**/page.tsx`. Eight personal-finance routes are `/dashboard/personal`, `/accounts`, `/bills`, `/budget`, `/expenses`, `/goals`, `/import`, and `/income` under that prefix.

## Shared components and API architecture

- `DashboardLayout` owns the AP shell and navigation; Work Queue and AP routes must not create parallel shell semantics.
- API requests go through `frontend/src/api/client.ts` and typed client modules (`ap.ts`, `approvals.ts`, `documents.ts`, `purchase-orders.ts`, `insights.ts`, `members.ts`, `organizationAccess.ts`, `settings.ts`, `workspaces.ts`, etc.). Hooks under `frontend/src/hooks/` use React Query and workspace context.
- Shared UI includes `Button`, `Badge`, `Modal`, `PageState`, `EmptyState`, `Toast`, and `Spinner`; reuse existing behavior and styles rather than introducing a second system.
- Work Queue implementation is an independent set of invoice, exception, and approval views. It must not sum separate endpoint totals into a misleading universal count.
- `GLCodingPanel`, `APMatchingPanel`, document preview/capture, exception actions, and approval history are established processing components; preserve the saved workflow and `returnTo` context.

## Screens visible in source but outside AP launch

Personal finance and vendor portal routes are present but explicitly outside the AP MVP. They should be kept distinct from AP design tasks and not used to infer product scope. Architecture route-map Stitch artifacts are reference diagrams, not customer-facing product screens.

## Design status

`docs/design/README.md` records the AP workflow note as **Review requested**, not product-owner approved. The current task treats existing Stitch exports as approved visual references per the user's instruction. Existing mobile responsive adaptations remain **provisional developer-created adaptations**. No mobile reference was verified in the Stitch export.
