import { navGroupsFor, activeHref } from "./nav.ts";

export type Crumb = { label: string; href?: string };

/**
 * Header breadcrumb trail, derived from the one navigation model.
 *
 * The approved boards show exactly two levels — the owning module group and the
 * current destination (`Accounts Payable / Work Queue`). A destination that is
 * its own group collapses to one crumb (Overview, Reports).
 *
 * Routes outside the rail (a document detail, a reconciliation case) keep their
 * owning group as the first crumb and add the route's own title as the second,
 * so a detail page always states which destination owns it.
 */
const DETAIL_PARENTS: Array<{ prefix: string; group: string; parent: Crumb }> = [
  { prefix: "/dashboard/document/", group: "Accounts Payable", parent: { label: "Work Queue", href: "/dashboard/work-queue" } },
  { prefix: "/dashboard/ap/reconciliation/cases/", group: "Reconciliation", parent: { label: "Overview", href: "/dashboard/ap/reconciliation" } },
  { prefix: "/dashboard/ap/reconciliation/advances/", group: "Reconciliation", parent: { label: "Advances", href: "/dashboard/ap/reconciliation/advances" } },
  { prefix: "/dashboard/ap/reconciliation/credits/", group: "Reconciliation", parent: { label: "Credits & refunds", href: "/dashboard/ap/reconciliation/credits" } },
  { prefix: "/dashboard/ap/reconciliation/delivery/", group: "Reconciliation", parent: { label: "Delivery vs invoice", href: "/dashboard/ap/reconciliation/delivery" } },
  { prefix: "/dashboard/ap/reconciliation/statements/", group: "Reconciliation", parent: { label: "Statements & close", href: "/dashboard/ap/reconciliation/statements" } },
  { prefix: "/dashboard/ap/reconciliation/suppliers/", group: "Reconciliation", parent: { label: "Statements & close", href: "/dashboard/ap/reconciliation/statements" } },
  { prefix: "/dashboard/vendors/", group: "Procurement", parent: { label: "Suppliers", href: "/dashboard/vendors" } },
  { prefix: "/dashboard/purchase-orders/", group: "Procurement", parent: { label: "Purchase orders", href: "/dashboard/purchase-orders" } },
];

const DETAIL_TITLES: Array<{ prefix: string; label: string }> = [
  { prefix: "/dashboard/document/", label: "Document" },
  { prefix: "/dashboard/ap/reconciliation/cases/", label: "Case" },
  { prefix: "/dashboard/ap/reconciliation/advances/request/", label: "Deposit request" },
  { prefix: "/dashboard/ap/reconciliation/advances/", label: "Advance case" },
  { prefix: "/dashboard/ap/reconciliation/credits/new", label: "Record a supplier claim" },
  { prefix: "/dashboard/ap/reconciliation/credits/", label: "Credit case" },
  { prefix: "/dashboard/ap/reconciliation/delivery/", label: "Discrepancy case" },
  { prefix: "/dashboard/ap/reconciliation/statements/", label: "Statement comparison" },
  { prefix: "/dashboard/ap/reconciliation/suppliers/", label: "Supplier statement" },
  { prefix: "/dashboard/vendors/", label: "Supplier" },
  { prefix: "/dashboard/purchase-orders/", label: "Purchase order" },
];

/** Routes inside the dashboard that are not rail destinations. */
const EXTRA_DESTINATIONS: Record<string, Crumb> = {
  "/dashboard/upload": { label: "Upload and capture", href: "/dashboard/upload" },
  "/dashboard/upload/batch": { label: "Batch ingestion", href: "/dashboard/upload/batch" },
  "/dashboard/upload/exceptions": { label: "Capture exceptions", href: "/dashboard/upload/exceptions" },
  "/dashboard/ap": { label: "Invoices", href: "/dashboard/ap" },
  "/dashboard/ap/exceptions": { label: "Exceptions", href: "/dashboard/ap/exceptions" },
  "/dashboard/approvals": { label: "Approvals", href: "/dashboard/approvals" },
  "/dashboard/ap/aging": { label: "AP ageing", href: "/dashboard/ap/aging" },
  "/dashboard/ap/payments/exceptions": { label: "Payment exceptions", href: "/dashboard/ap/payments/exceptions" },
  "/dashboard/ap/reconciliation/advances": { label: "Advances", href: "/dashboard/ap/reconciliation/advances" },
  "/dashboard/ap/reconciliation/credits": { label: "Credits & refunds", href: "/dashboard/ap/reconciliation/credits" },
  "/dashboard/ap/reconciliation/credits/new": { label: "Record a supplier claim", href: "/dashboard/ap/reconciliation/credits/new" },
  "/dashboard/ap/reconciliation/delivery": { label: "Delivery vs invoice", href: "/dashboard/ap/reconciliation/delivery" },
  "/dashboard/ap/reconciliation/import": { label: "Import evidence", href: "/dashboard/ap/reconciliation/import" },
  "/dashboard/ap/reconciliation/inbox": { label: "Reconciliation inbox", href: "/dashboard/ap/reconciliation/inbox" },
  "/dashboard/settings/ap-rules": { label: "Approval rules", href: "/dashboard/settings/ap-rules" },
  "/dashboard/settings/account": { label: "My account", href: "/dashboard/settings/account" },
  "/dashboard/settings/security": { label: "My account", href: "/dashboard/settings/account" },
  "/dashboard/settings/integrations": { label: "Integrations", href: "/dashboard/settings/integrations" },
  "/dashboard/settings/integrations/connect": { label: "Integrations", href: "/dashboard/settings/integrations" },
  "/dashboard/settings/integrations/connection": { label: "Integrations", href: "/dashboard/settings/integrations" },
  "/dashboard/settings/organization-access/invite": { label: "Team & access", href: "/dashboard/settings/organization-access" },
  "/dashboard/settings/organization-access/member": { label: "Team & access", href: "/dashboard/settings/organization-access" },
  "/dashboard/analytics": { label: "Workspace analytics", href: "/dashboard/analytics" },
  "/workspace": { label: "Workspace companies", href: "/workspace/companies" },
  "/dashboard/settings/organization/advanced": { label: "Advanced", href: "/dashboard/settings/organization/advanced" },
  // Executable component reference for the canonical V3 library. Not a product
  // destination: it is the design-system proof page every agent imports from.
  "/dashboard/design": { label: "Component reference", href: "/dashboard/design" },
};

export function breadcrumbTrail(
  pathname: string,
  workspaceType?: string | null,
  /** The query string: a query-scoped destination (`?view=receipts` → Goods
   *  receipts) is only the current crumb when its query matches. */
  search?: string,
): Crumb[] {
  const path = (pathname || "/dashboard").split("?")[0].replace(/\/+$/, "") || "/";

  // Workspace surfaces (WS-01/02/03) sit under their own `Workspace / Companies` trail.
  if (path === "/workspace" || path.startsWith("/workspace/")) {
    return [{ label: "Workspace" }, { label: "Companies", href: "/workspace/companies" }];
  }

  // 1. A detail route under a known parent.
  for (const detail of DETAIL_PARENTS) {
    if (path.startsWith(detail.prefix) && path.length > detail.prefix.length) {
      const title = DETAIL_TITLES.find((t) => path.startsWith(t.prefix))?.label ?? "Detail";
      return [{ label: detail.group }, detail.parent, { label: title }];
    }
  }

  // 2. A rail destination: group heading → destination label.
  const groups = navGroupsFor(workspaceType);
  // The Overview destination is the prefix of every dashboard route, so a
  // deeper route that is not itself a destination would otherwise be shown as
  // "Overview". Treat the bare Overview match as "no destination" and let the
  // extra-destination table name the surface.
  const matched = activeHref(groups, path, search);
  const current = matched === "/dashboard" && path !== "/dashboard" ? null : matched;
  const owning = groups.find((group) => group.items.some((item) => item.href === current));
  const item = owning?.items.find((entry) => entry.href === current);
  if (owning && item) {
    // The approved boards always show two levels — `Overview / Overview` on
    // HOME-01, `Reports / Reports` on REP-01. A destination that is its own
    // group repeats its name; it never collapses to one crumb.
    return [{ label: owning.heading }, { label: item.label, href: item.href }];
  }

  // 3. A dashboard surface that is not a rail destination.
  const extra = EXTRA_DESTINATIONS[path];
  if (extra) {
    const owner = groups.find((group) =>
      group.items.some((entry) => entry.href === current || entry.href.split("?")[0] === path),
    );
    return owner ? [{ label: owner.heading }, extra] : [extra];
  }

  return [{ label: "Overview", href: "/dashboard" }];
}
