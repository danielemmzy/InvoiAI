# 09 — AP reporting, aging and insights APIs

## Problem

Finance users need current operational summaries and aging that reconcile to the invoice source records and respect filters and tenant scope.

## Current state — verified

Routes exist for `/ap/dashboard/summary`, `/ap/dashboard/invoices`, `/ap/dashboard/top-vendors`, `/ap/dashboard/aging`, plus `/insights` and `/insights/generate`. These are source surfaces, not proof that a Stitch report/export screen is implemented. No dedicated audit-snapshot export or validated delinquency risk endpoint was found. The roadmap defers advanced analytics/custom reports.

## Desired behavior and business rules

Operational counts should be derived from explicit status definitions and consistent time boundaries; aging uses invoice due date and original currency without implicit FX. Exclude voided/archived records only according to a documented filter and show that scope. Insights are explanatory and may recommend; they cannot alter or approve financial state. No delinquency-risk score without product approval and evidence.

## Workflow

User selects a report and filters → API validates filters and organization scope → service computes from a consistent status/date definition → response includes freshness and currency context → export is available only if separately approved.

## API contract

**Verified:** dashboard and insights routes above. Define filter parity, date/currency semantics, freshness and paging using current schemas before clients rely on them.

**Proposed:** `GET /ap/reports/aging/export` only if an export remains a confirmed requirement. Return a point-in-time generated artifact or deterministic CSV with `generated_at`, filters, tenant, currency and source snapshot/version; no hidden total across currencies. No new “risk stratification” endpoint proposed.

## Data, permissions and tenancy

Reuse invoice, vendor, due-date and status data. Aggregations must be org-scoped at query level and RLS protected. Any report export requires finance read/export permission and records who exported it. Insights access follows invoice read capabilities and must not leak cross-org/model prompt data.

## Failure, audit and tests

Surface stale/partial data age and provider outage rather than silently returning zeros. Audit export generation/access and insight generation metadata without storing secrets. Test status bucket sums, boundary dates/timezones, currencies, archived/voided scope, pagination, filters, tenant isolation, large dataset query behavior and no write side effects from insight generation.

## Dependencies and out of scope

Depends on specs 01–08 and 10. Cross-reference Ticket 32. No custom BI, FX conversion, credit-risk prediction, tax reporting, audit snapshot feature unless decided, or UI redesign.
