# InvoiAI Backend/API Specifications

**Status:** Engineering specification; no implementation is implied. These documents supplement `docs/AP_MVP_IMPLEMENTATION_SPEC.md` and the numbered proposal in `docs/AP_MVP_TICKET_PROPOSAL.md`. They do not create or change tickets.

## Authority and evidence

Product scope comes from `docs/PRODUCTION_ROADMAP.md`; the current Stitch-to-API map is `docs/design/stitch/invoiai-enterprise-work-queue/API_SCREEN_AUDIT.md`. This audit rechecked the FastAPI routers, services, repositories, migrations, frontend API clients and tests. “Verified” means present in checked-in source; it does not establish deployed database state, credentials, provider access, or production behavior. “Proposed” means a contract delta that needs implementation approval. Existing static Stitch prototypes are references and do not establish product scope.

The roadmap's top-level current decision and its later amendments supersede the older Round 9 Xero-only statement: launch scope is Xero, QuickBooks Online and Sage Accounting, within the Sage ADR boundary. The remaining gate is technical/provider evidence, not a product choice: Sage trial-business evidence is pending, and source review found no Sage router implementation. No provider is considered production-ready solely because a route or mockup exists.

## Capability specifications

| Spec | Coverage | Current proposal tickets to cross-reference (not new work) |
|---|---|---|
| [01 Queue and approvals](01-queue-and-approvals.md) | Independent work views, pagination, claim, approval decisions/history/overdue | 23, 33 |
| [02 Invoice processing, coding and exceptions](02-invoice-processing-coding-exceptions.md) | Lifecycle, coding, exception resolution/waiver, critical-field reapproval | 15–18, 20, 22–23, 33 |
| [03 Intake, documents and operations](03-intake-documents-and-operations.md) | Upload/OCR, email intake security, quarantine/event history, batches/workers/recovery | 15–18, 33 |
| [04 Supplier management](04-suppliers.md) | Supplier master, compliance-held status, statements and reconciliation boundary | 19, 33 |
| [05 PO, receipts, matching and tolerances](05-purchase-orders-matching.md) | POs, partial receipt/allocation, deterministic matching and configuration | 21–22, 33 |
| [06 COA and coding rules](06-chart-of-accounts-and-coding-rules.md) | Accounts, coding rules, deterministic evaluation/simulation | 20, 24, 33 |
| [07 Accounting integrations and recovery](07-accounting-integrations.md) | Supported provider connections, approved-bill sync, idempotency/recovery | 24–30, 33 |
| [08 Payment instructions](08-payment-instructions.md) | Preparation, export, human approvals and customer-reported status | 31, 33 |
| [09 AP reporting](09-ap-reporting.md) | Operational summary, aging and bounded insights | 32, 33 |
| [10 Cross-cutting integrity](10-cross-cutting-integrity.md) | Authorization, tenant isolation, audit, financial invariants and verification gates | 1–6, 33 |
| [11 Organization access](11-organization-access.md) | Members, roles, authority limits, groups, delegations, SOD and workspace boundaries | 1–6, 23, 33 |

## Delivery aids

- [Dependency overview](DEPENDENCIES.md)
- [Implementation sequence](IMPLEMENTATION_ORDER.md)
- [Gap summary](GAP_SUMMARY.md)
- [Open product decisions](OPEN_DECISIONS.md)
- [Focused API contract reference](API_CONTRACTS.md)
- [86-screen crosswalk](SCREEN_CROSSWALK.md)

## Common contract conventions

- API prefix is `/api/v2`. Existing endpoint names are listed as verified; any endpoint explicitly labeled **proposed** does not exist today.
- Organization context comes from the authenticated server-side request context. Clients must not select another organization by supplying `org_id`; every resource lookup and write must be scoped to the resolved organization and independently authorized.
- Paginated list additions use cursor pagination with stable ordering, opaque cursors and a bounded page size, following the existing queue pagination schemas. Keep legacy response shapes until consumers are migrated under a separately approved frontend task.
- Use ISO-8601 UTC timestamps, UUID identifiers, ISO currency codes and decimal strings/numeric JSON values with documented currency precision. Never use binary floating point for persisted financial calculations.
- Use `400` for malformed input, `401` for unauthenticated requests, `403` for insufficient capability, `404` for absent or cross-tenant resources (avoid existence leaks), `409` for state/idempotency conflicts, `422` for domain validation, and `429` for rate/plan limits. Return stable error codes and safe messages; never expose storage paths, tokens or provider secrets.
- Mutating operations that can be retried must be idempotent or reject duplicate requests explicitly. State transitions must use compare-and-set/transactional semantics so concurrent retries cannot duplicate bills, receipts, events or approvals.
- Every spec has a test matrix; the highest-value seam is the HTTP router with auth/org dependency overrides exercising the real service/repository/query implementation, with controlled provider/storage boundaries. Add focused unit tests for pure rules and integration tests against the migration-backed database. Do not claim provider behavior based on mocks alone.

## Explicitly excluded

These specs do not define login, signup, MFA, password reset, onboarding, UI redesign, vendor self-service, procurement authoring, a general ledger, bank custody or payment execution. AI may extract and recommend but may never approve or execute financial actions. No sanctions screening, bank verification, tax compliance or external validation claim is supported absent an actual verified provider integration.
