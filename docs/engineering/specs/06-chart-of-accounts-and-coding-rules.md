# 06 — Chart of Accounts and coding rules API

## Problem

Invoice coding needs a valid tenant/provider account catalog and explainable recommendations that humans can correct and approve.

## Current state — verified

`/ap/chart-of-accounts` supports list/create/patch/deactivate/sync/seed. Coding routes expose document coding read, line coding update, and coding approval. `/ap/coding-rules` supports list/create; no update/delete or dry-run/simulation route was found. Approval routing `/ap/rules` is a different concept and must not be reused. Provider sync is bounded by spec 07.

## Desired behavior and rules

Account codes are unique within tenant/provider policy; inactive accounts cannot receive new coding. Rules provide deterministic, explainable suggestions based on approved fields and explicit conditions, with precedence and conflict behavior made visible. They never auto-approve coding or post bills. Coding totals must reconcile to invoice totals under approved currency/rounding rules; tax account mapping does not imply tax determination.

## Workflow and API contract

Sync/import accounts → validate conflicts → reviewer receives suggestions and explanation → edits line allocations → checks balance and account activity → authorized reviewer approves coding → material edit invalidates coding approval. Existing routes remain baseline.

**Proposed:** `PATCH|DELETE /ap/coding-rules/{rule_id}`; `POST /ap/coding-rules/simulate` with a bounded example invoice/line context, returning matching rule IDs, order, proposed coding, explanation and conflicts without persisting any invoice; optional rule version/effective dates only if required. Simulation must not accept arbitrary cross-tenant account IDs or execute provider writes. Validate conditions against an allowlisted schema, prevent executable expressions, bound rule complexity and return deterministic ordering.

## Data, permissions and tenancy

Reuse COA, coding-rule, line allocation and tax mapping data. Schema additions only after checking actual migrations/provider payloads. Admin manages catalog/rules; reviewer edits and approves line coding if role policy permits. All accounts/rules resolve inside organization and selected provider connection.

## Failure, audit and tests

Sync conflict must preserve both local/provider references and leave unresolved state for human choice. Audit account/rule changes, sync outcome, simulation inputs/result, line edits and approval. Test duplicate account codes, inactive account, deterministic ordering, conflicting rules, invalid conditions, injection payloads, balance rounding, provider failure, tenant crossing and no side effects from simulation.

## Dependencies and out of scope

Depends on specs 02, 07 and 10. Cross-reference Ticket 20 and related proposal items. No automated tax treatment, general ledger, autonomous coding approval or unsupported provider conflict resolution claims.
