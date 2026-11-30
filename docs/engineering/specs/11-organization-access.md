# 11 — Organization access, team and financial authority APIs

## Problem statement

Financial actions depend on workspace membership, permissions, approval authority, group membership, delegation, and segregation-of-duties checks. These APIs exist in part but were not represented in the original capability specs, so ticket work could omit access lifecycle behavior or mistake delegation for step reassignment.

## Current state — verified in source

FastAPI exposes `/organization-access/authorities`, `/delegations`, `/roles`, and `/sod-rules`; `/ap/groups` and group-member routes; `/members`; and `/workspaces`. Organization-access request schemas in source define:

- **Authority:** `membership_id` UUID; `approval_type` enum `invoice|payment`; three-character `currency`; nonnegative Decimal `limit_amount`; `can_self_approve` and `can_approve_exceptions` default false; optional `effective_from` and `effective_until` datetimes.
- **Delegation:** delegator/delegatee membership UUIDs; `scope` map of string to bool (default invoice true/payment false); `starts_at`, `ends_at`; optional reason.
- **Role creation:** lowercase `role_key` matching `[a-z0-9_]+` (2–64 chars), name (2–100 chars), optional description, permission string list.

Verified routes include GET/PUT authorities; GET/POST delegations and POST revoke; GET/POST roles; GET SOD rules. The router references `MANAGE_APPROVAL_AUTHORITY`, `MANAGE_DELEGATIONS`, `MANAGE_ROLES`, and `MANAGE_SOD` permission gates. Frontend clients consume these routes. Group APIs create/list/delete groups and list/add/remove group members; group claiming is separately covered in spec 01. Workspace list/create and membership endpoints exist. This source review does not establish the full member/workspace request schema, all role mutation capabilities, or deployed policy configuration. Existing route presence is not proof that every access change has complete audit coverage.

## Desired behavior and business rules

Organization membership is the authorization boundary; workspace selection cannot grant a permission that the member lacks. A user may hold multiple product roles, subject to explicit SOD checks. Approval authority is scoped by membership, approval type, currency, amount limit and effective interval. Delegation is time-bounded, scoped, revocable, and cannot expand the delegator's own authority or bypass SOD. Self-approval and exception-waiver rights are explicit and policy-controlled. Permission changes must affect new and pending financial actions consistently, without silently changing an already-recorded decision. Membership removal or role changes must not erase audit history.

Do not infer direct approval-step reassignment from delegation APIs. A proposed reassignment capability remains a separate decision in `OPEN_DECISIONS.md`.

## User stories

1. As a workspace owner, I want to invite only supported AP roles, so that each person receives appropriate access.
2. As a workspace admin, I want to see current members and their active roles, so that I can review who can access finance records.
3. As an authorized admin, I want to change a member's role with a fresh-authentication check, so that privileged changes are deliberate and attributable.
4. As a finance admin, I want to set invoice approval authority by currency and amount, so that approvals follow the organization's financial limits.
5. As a finance admin, I want to grant a bounded delegation with explicit scope and dates, so that absence coverage does not exceed the delegator's own authority.
6. As an authorized admin, I want to revoke a delegation and see its effective state, so that temporary authority ends predictably.
7. As an approver, I want the decision API to evaluate my current membership, authority and delegation, so that a stale UI cannot grant access.
8. As an invoice reviewer, I want SOD rules enforced by the approval service, so that a person cannot approve work they processed when policy forbids it.
9. As an organization owner, I want role and authority changes to preserve pending workflow history, so that access updates do not rewrite financial decisions.
10. As an auditor, I want member, authority, group and delegation changes attributed to an actor and time, so that access-related financial decisions are traceable.
11. As a group approver, I want group membership and claim eligibility to be checked server-side, so that only eligible members can take pooled work.
12. As an organization member, I want workspace selection to stay within my memberships, so that switching context cannot expose another organization's records.

## Workflow

Workspace admin lists members and roles → assigns or updates membership authority → optionally creates time-bounded delegation → policy/SOD validation rejects incompatible configurations → access changes are audited → approval/claim/waiver APIs re-evaluate current effective membership, authority and delegation at action time → revoke/expiry removes delegated authority prospectively. Group management follows the same tenant and permission checks; group claim remains an atomic work assignment, not an approval.

## API contract

### Existing routes

| Method/path | Request/query | Response | Authorization / validation |
|---|---|---|---|
| `GET /organization-access/authorities` | None | Active authority rows ordered by limit | `MANAGE_APPROVAL_AUTHORITY`; org-filtered. |
| `PUT /organization-access/authorities` | Authority schema listed above | Upserted authority record | `MANAGE_APPROVAL_AUTHORITY`; verifies membership belongs to current org and uppercases currency. No start/end ordering validation is present in the handler. |
| `GET /organization-access/delegations` | None | Active delegations | `MANAGE_DELEGATIONS`; org-scoped. |
| `POST /organization-access/delegations` | Delegation schema listed above | `201` created delegation | `MANAGE_DELEGATIONS`; validates `starts_at < ends_at`, both memberships in current org, and no self-delegation. Delegation-create audit is attempted but exceptions are swallowed, so audit completeness is not guaranteed. |
| `POST /organization-access/delegations/{delegation_id}/revoke` | Path UUID | Revoked record/status | `MANAGE_DELEGATIONS`; service receives current org. Revoke audit is best-effort and exceptions are swallowed. |
| `GET /organization-access/roles` | None | Active role profiles, system roles first | `MANAGE_ROLES`. |
| `POST /organization-access/roles` | Role schema listed above | `201` role profile | `MANAGE_ROLES`; rejects duplicate role key with 409 and creates a non-system role. No permission allowlist validation or update/deactivate route was found. |
| `GET /organization-access/sod-rules` | None | Org SOD rules ordered by key | `MANAGE_SOD`; no rule mutation route was found in this router. |
| `GET /members` | None | Organization member records | `VIEW_MEMBERS`. |
| `POST /members/invite` | `{email, role?, department?, spending_limit?}`; role is `OrgRole`, default `MEMBER`; optional spending limit currently uses float | `201` invitation/member record | Fresh MFA and `INVITE_MEMBERS`; owner invitation restricted to owner; other allowed role values are validated; seat exhaustion returns `409 SEAT_LIMIT_REACHED`. Spending limit upserts invoice authority. Financial precision should be changed to Decimal in a backward-compatible API revision. |
| `POST /members/accept-invite` | `{token}` | Accepted membership | Existing route; invitation token is sensitive and must not be logged. |
| `POST /members/{membership_id}/resend` and `/cancel-invitation` | Path membership UUID | Updated invitation state | Fresh MFA; exact permission/error contract should be captured from handler before ticketing. |
| `PATCH /members/{membership_id}/role` | `{role: OrgRole}` | Updated membership | Fresh MFA and `MANAGE_ROLES`; owner restrictions apply. |
| `PATCH /members/{membership_id}/access-role/{role_id}` | Path IDs | Updated membership | Fresh MFA and `MANAGE_ROLES`; org-scoped role, owner/last-owner safeguards. |
| `DELETE /members/{membership_id}` | Path membership UUID | Removal result | Fresh MFA and `REMOVE_MEMBERS`; preserves financial history. |
| `PATCH /members/{membership_id}/approval-limits` | `{spending_limit?, payment_approval_limit?, supervisor_id?}`; current limits are optional floats; supervisor is UUID | Updated membership/limit result | Fresh MFA; `MANAGE_AP_RULES` or `MANAGE_APPROVAL_AUTHORITY`; supervisor must be active, same-org, not self, and cannot form a cycle. Convert limit values to Decimal in the contract. |
| `/ap/groups` and `/workspaces` route families | Group create/list/delete and member list/add/remove; workspace list/create | Group/member/workspace records | Group routes use AP workflow permissions; workspace routes are user-scoped. Capture exact request/response schemas and handler permissions as ticket acceptance detail. |

All routes use authenticated organization context, never client-supplied `org_id`. Use `404` for resources outside the current org; `403` for insufficient permission; `422` for malformed scopes/intervals; `409` for SOD, stale authority or concurrent update conflicts. Access mutations should accept an expected version or use atomic compare-and-set where concurrent admin edits can race. Return effective/active status and timestamps; never return secrets.

### Proposed contract changes

- Add update/deactivate role endpoints only if product requirements need them; current source shows list/create, not a complete lifecycle.
- Add authority/delegation change history only if existing audit APIs cannot provide actor, timestamp, before/after and reason.
- Add no generic member permission override until product approves it; use role/authority constructs already modeled.
- Add explicit SOD enforcement tests at approval decision, group claim, exception waiver, payment instruction approval, and delegation creation. A UI warning is not enforcement.

## Data, tenancy, failure and audit

Reuse membership, role profile, authority, delegation, group and SOD models/services. Do not create a second permission model. Enforce same-org references in service and database/RLS. Failure must leave previous authority in place; partial changes to membership and authority must be transactional or clearly recoverable. Audit member invite/role changes, authority upserts, delegation create/revoke/expiry, group/member changes, SOD denials and workspace access changes with actor, target, before/after, reason, source and correlation ID. Do not log full sensitive financial data.

## Testing decisions

Use router-level tests with organization context and permission dependency overrides, exercising real access/SOD services; retain focused pure tests for scope/time/limit evaluation. Test cross-tenant memberships, non-admin access, invalid date ranges, delegation expiry/revoke, scope escalation, self-approval, currency/limit boundaries, role permission escalation, concurrent authority writes, membership removal with pending approval, audit event completeness, and legacy frontend client contracts. Prior art includes `test_v2_approval_workflow.py`, `test_approval_rules_configuration.py`, `test_approval_queue_pagination.py`, `test_member_seats.py`, and `test_workspace_currency.py`.

## Dependencies and out of scope

Depends on spec 10 and precedes approval decisions in spec 01. Cross-reference existing foundation and approval tickets, without creating new tickets. Login, signup, MFA, password reset, onboarding screens, SAML/FIDO2, identity-provider provisioning and frontend redesign remain out of scope.
