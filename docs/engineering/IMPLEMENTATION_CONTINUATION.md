# Backend implementation continuation map

As of 2026-12-01. Backend/API only. Statuses summarize local issue files and evidence; the ticket and its acceptance criteria remain authoritative. Last ticket marked complete: 15. Conditional Tickets 40–44 are excluded from core work.

## Core tickets 1–39

| # | Capability | Status | Verified work/evidence | Remaining work, blocker, next action | Dependencies / independence |
|---|---|---|---|---|---|
| 1 | Sage capability/ADR | Deferred | Sage is explicitly out of scope | Keep Sage criteria deferred; no trial, docs, or adapter work | No dependency for unrelated work |
| 2 | Provider contracts/evidence | Complete for Xero and QBO; Sage deferred | Shared contracts for current providers | Sage-specific criteria stay deferred | 03 |
| 3 | Canonical migrations/CI | Complete (backend/API) | 32-migration manifest; local parity check | Hosted ledger discrepancy belongs to T4/T5 follow-up; do not rewrite history | None |
| 4 | Tenant isolation/RLS/audit | In progress | Staging RLS/API checks and durable member-removal audit: docs/database/ticket-04/staging-verification.md. Delegation create/revoke: docs/database/ticket-04/delegation-audit-verification.md. Dedicated authority upsert: docs/database/ticket-04/authority-audit-verification.md | Live two-tenant workers need staging runtime credentials. Role/access-profile, member-limit/legacy-authority synchronization, group and invitation audit mutations remain; verified slices do not complete T4 | 03; independent audit slices can proceed |
| 5 | Storage/quarantine/scanning/restore | In progress | Real PG17 restore of empty staging snapshot; docs/database/ticket-05/restore-verification.md | Retention and populated synthetic recovery; confirm disposable DB on 55433 before cleanup | 03; independent of most feature tickets |
| 6 | Observability/runbooks | Blocked by T4 | Foundations reviewed, no complete evidence | Metrics, alert ownership, runbooks after required tenant gates | 03,04; independent plumbing only if ticket allows |
| 7 | Registration/email OTP | Complete | Focused auth verification recorded | None identified | 03 |
| 8 | Google/session/password recovery | In progress | Workspace-only membership revocation regression-tested; local OAuth-independent contracts | Finish OAuth-independent checks; live Google verification requires staging OAuth config | 07; other work independent |
| 9 | Admin MFA/step-up | Complete | Security tests recorded | None identified | 07 |
| 10 | Resumable onboarding/workspace | In progress | Atomic completion and staging draft/resume/complete; accounting_software=none | Test “not sure”, provider capabilities, teammate invitations, broad tenant isolation; Sage remains deferred | 07,08; eligible checks independent |
| 11 | AP roles/invitations/seats | Blocked / eligible work pending | Existing membership foundation | Tenant-scoped role/invite operations after T4/T10 gates | 04,10; can progress where gates pass |
| 12 | Pricing/trial/allowance/seats | Blocked | Existing billing foundations only | Complete after T10/T11; do not settle unresolved pricing or enable live checkout | 10,11 |
| 13 | Design foundation/UI system | Deferred frontend | None in backend phase | Defer all visual work | Frontend phase |
| 14 | Landing/pricing UI | Deferred frontend | Backend plan contract remains separate | Defer UI work | 12,13 |
| 15 | Upload intake/timeline | Complete (backend/API) | Focused upload/storage regression suite, 34 tests recorded | None identified; T5 retention is separate | 05,07 |
| 16 | Forwarding email intake | In progress | Local contracts and duplicate-hash behavior tested | Verify staging inbound webhook persistence, duplicate delivery and idempotency; clean fixtures | 05,15; independent of OAuth |
| 17 | Extraction/validation/duplicate review | Blocked | No completion evidence | Start when both intake paths satisfy criteria | 15,16 |
| 18 | Invoice review API | Blocked | No completion evidence | Implement after extraction contract | 17 |
| 19 | Suppliers/vendors | Blocked/not implemented | Prior source review only | Tenant-safe supplier master after auth/isolation gates | 04,07 |
| 20 | COA/coding | Blocked | No completion evidence | After supplier foundation; simulation only if approved core criteria require | 19 |
| 21 | POs/receipts | Blocked | No completion evidence | After supplier foundation | 19 |
| 22 | Matching/variance | Blocked by dependencies and D1/D2 | Schema/source investigation only | Do not infer D1/D2; implement independent approved criteria only | 20,21,35 |
| 23 | Human approvals | Blocked | No completion evidence | After matching; preserve limits, human decision, audit and reapproval | 22; D4 gates direct reassignment |
| 24 | Provider lifecycle | Blocked | Existing Xero/QBO foundations | Continue after isolation, observability, approval dependencies | 04,06,23 |
| 25 | Provider-neutral writeback | Blocked | Existing provider code only | Implement after lifecycle foundation | 24 |
| 26 | Xero | Blocked | Contract foundation only | Complete supplier/COA, approvals, writeback, sync history dependencies | 02,19,20,23,25,39 |
| 27 | QuickBooks Online | Blocked | Existing adapter/contracts | Same shared prerequisites; Sage is not a dependency | 02,19,20,23,25,39 |
| 28 | Sage connect/read | Deferred | None claimed | Keep deferred | Sage out of scope |
| 29 | Sage writeback | Deferred | None claimed | Keep deferred | Sage out of scope |
| 30 | Cross-provider regression | Blocked | Xero/QBO contract base | Add after supported provider paths; exclude Sage | 26,27 |
| 31 | Payment export/customer status | Blocked/interim boundary | Roadmap and D12 boundary in proposal | Deterministic export groupings only. No persistent batch resource/lifecycle/membership/history unless D12 Option B; Ticket 44 conditional. No transfer/execution claims | 23; D7 scopes status/webhook |
| 32 | Dashboard/reporting | Blocked | Backend dashboard query/pagination changes exist, ticket incomplete | Finish queue semantics and focused API tests when workflow data is available | 18,23,31 |
| 33 | Launch readiness | Blocked | No release claim | Run after all dependencies and real CI/security/recovery gates | 05,06,30,31,32 |
| 34 | Matching schema/source investigation | Complete investigation | Gap analysis recorded in REVIEW_DRAFT.md | Deployed verification unknown; apply only verified staging fixes | Investigation complete |
| 35 | Matching tolerance API | Blocked by D1/D2 | Contract/gap documented | Wait for decisions; do not invent tolerance behavior | 34; consumed by 22 |
| 36 | Due dates/escalations | Blocked by D9 | Existing due date foundation only | Wait for D9; independent criteria only if ticket permits | 23 |
| 37 | Sender allowlist/intake security | Blocked by D5/prerequisites | Scope recorded in review draft | If activated, test allowlist never bypasses malware scan, authentication policy, or quarantine. D5 unresolved | 05,16,D5 |
| 38 | Durable batch progress/retry | Blocked by D6 | Customer-facing distinction documented | Wait for D6; not operator pause/resume/DLQ | 15,D6 |
| 39 | Shared sync history/recovery | Blocked by T25 dependency | Ownership documented | One shared history/retry contract; provider tickets consume it without duplicate retry logic | 25; then 26/27 |

## Conditional Tickets 40–44

| # | Capability | Decision/boundary | Handling |
|---|---|---|---|
| 40 | Supplier statement reconciliation | D3; T19 owns supplier master only | Conditional; await scope for source, matching and reconciliation |
| 41 | Point-in-time AP aging snapshots | D8; T32 owns current dashboard freshness | Conditional; await consistency, retention and export decision |
| 42 | Vendor disputes | D11; T18 rejection history is not a dispute lifecycle | Conditional; await actors, states and communication boundary |
| 43 | Operator worker congestion, pause/resume and DLQ controls | D6/D10; T38 is customer progress/retry | Conditional; await operator access and control semantics |
| 44 | Persistent payment instruction batch lifecycle | D12 Option B; T31 interim scope is deterministic grouping only | Conditional; await persistence, lifecycle, membership, retention and permitted action decisions |

## Decision gates and verification limits

Keep unresolved decisions D1, D2, D5, D6, D7, D8, D9, D10, D11, and D12 unresolved as recorded in docs/engineering/specs/OPEN_DECISIONS.md. D3/D4 also govern their explicitly conditional supplier statement/direct reassignment behavior. Do not silently choose options. Google OAuth configuration is an external verification dependency, not a product decision.

Recorded local/staging evidence is not GitHub Actions evidence. T4 live API coverage includes list/search/detail/foreign-tenant 404, upload/download, CSV export metadata, durable audit write, and fixture cleanup. Delegation create/revoke and the dedicated authority-upsert endpoint now have staging RPC audit/isolation/cleanup checks plus disposable PostgreSQL audit-failure rollback tests; these are not live FastAPI/worker checks. Legacy authority synchronization and other mutations remain, as do live two-tenant workers. T5 is an actual PG17 restore of an empty snapshot, not populated recovery; retention remains open. T8 workspace-only revocation is tested; Google OAuth is unverified. T10 draft/resume/completion is tested; not-sure, invitation, provider capability and broad tenant checks remain. T16 staging webhook persistence/idempotency remains open. Check live CI and update these states only with current evidence.
