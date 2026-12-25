/**
 * Shared navigation model for the InvoiAI customer dashboard shell.
 * One source of truth: every page family renders the same hierarchy.
 *
 * Adopted verbatim from canonical FreePi 1 shell revision
 * 7c105495a5d0f9416a65a476a1dfbf47824ae12b, with two additive extensions that
 * the FreePi 2 route ownership requires (both keep the canonical default
 * behaviour when the new arguments are omitted):
 *
 *   1. `activeHref()` — longest-prefix active-route resolution, so nested routes
 *      (`/dashboard/vendors/<id>`, `/dashboard/purchase-orders/<id>`) keep their
 *      parent destination marked current and `/dashboard/ap` never steals the
 *      current state from `/dashboard/ap/exceptions`.
 *   2. `navGroupsFor()` / `mobileNavFor()` — the same shell hierarchy for the
 *      personal-finance workspace, which owns its own destination set.
 *
 * Both are reported as proposed upstream extensions in
 * `docs/engineering/BATCH_U_SHELL_MIGRATION_REGISTER.md`.
 */
export type NavItem = { label: string; href: string; icon: string; count?: number; tone?: "error" | "warning" };
export type NavGroup = { heading: string; items: NavItem[] };

/**
 * V3 grouped navigation (approved 24 December 2026): Overview, then the
 * Accounts Payable / Procurement / Reconciliation / Reports / Settings module
 * families. Invoices, Exceptions and Approvals are Work Queue tabs, not global
 * destinations — their standalone routes stay live as deep links, they just no
 * longer appear in the rail.
 *
 * The Reconciliation group points at the canonical SRI routes FreePi 2 owns
 * (published at 4b0855a8). FreePi 1 does not duplicate those screens; the rail
 * only names them. The supplier/PO-scoped monetary totals behind them stay
 * under the backend scope hold — the navigation does not assert they are
 * available.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Overview",
    items: [{ label: "Overview", href: "/dashboard", icon: "dashboard" }],
  },
  {
    heading: "Accounts Payable",
    items: [
      { label: "Work Queue", href: "/dashboard/work-queue", icon: "assignment_late" },
      { label: "Documents", href: "/dashboard/history", icon: "folder_open" },
      { label: "Payments", href: "/dashboard/ap/payments", icon: "payments" },
    ],
  },
  {
    heading: "Procurement",
    items: [
      { label: "Suppliers", href: "/dashboard/vendors", icon: "domain" },
      { label: "Purchase Orders", href: "/dashboard/purchase-orders", icon: "shopping_bag" },
      { label: "Goods Receipts", href: "/dashboard/purchase-orders?view=receipts", icon: "local_shipping" },
    ],
  },
  {
    heading: "Reconciliation",
    items: [
      { label: "Reconciliation", href: "/dashboard/ap/reconciliation", icon: "hub" },
      { label: "Cases", href: "/dashboard/ap/reconciliation/cases", icon: "rule" },
      { label: "Statements", href: "/dashboard/ap/reconciliation/statements", icon: "description" },
      { label: "Close checklist", href: "/dashboard/ap/reconciliation/close", icon: "fact_check" },
    ],
  },
  {
    heading: "Reports",
    items: [{ label: "AP insights", href: "/dashboard/insights", icon: "bar_chart" }],
  },
  {
    heading: "Settings",
    items: [
      { label: "Settings hub", href: "/dashboard/settings", icon: "settings" },
      { label: "Team", href: "/dashboard/settings/organization-access", icon: "group" },
      { label: "Accounting integrations", href: "/dashboard/settings/accounting", icon: "sync_alt" },
      { label: "Billing & Usage", href: "/dashboard/billing", icon: "credit_card" },
    ],
  },
];

/**
 * Personal-finance workspaces. The shell, header, search field, profile menu
 * and mobile chrome are identical; only the destinations differ, because a
 * personal workspace has no AP ledger to navigate. Grouped in the same V3
 * section style as the business rail.
 */
export const PERSONAL_NAV_GROUPS: NavGroup[] = [
  {
    heading: "Overview",
    items: [{ label: "Overview", href: "/dashboard/personal", icon: "dashboard" }],
  },
  {
    heading: "Personal finance",
    items: [
      { label: "Income", href: "/dashboard/personal/income", icon: "south_west" },
      { label: "Expenses", href: "/dashboard/personal/expenses", icon: "north_east" },
      { label: "Budget", href: "/dashboard/personal/budget", icon: "savings" },
      { label: "Bills", href: "/dashboard/personal/bills", icon: "calendar_month" },
      { label: "Goals", href: "/dashboard/personal/goals", icon: "flag" },
      { label: "Accounts", href: "/dashboard/personal/accounts", icon: "account_balance_wallet" },
    ],
  },
  {
    heading: "Settings",
    items: [
      { label: "Settings hub", href: "/dashboard/settings", icon: "settings" },
      { label: "Billing & Usage", href: "/dashboard/billing", icon: "credit_card" },
    ],
  },
];

/**
 * Mobile bottom navigation (approved V3 concept): five persistent destinations
 * in stable order — Home, AP, Procure, Recon, More. AP opens the Work Queue,
 * Procure opens the procurement hub, Recon opens the existing reconciliation
 * surface until the SRI release replaces it. More carries no route: it opens
 * the full navigation drawer instead.
 */
export const MOBILE_NAV_MORE: NavItem = { label: "More", href: "", icon: "menu" };

export const MOBILE_NAV: NavItem[] = [
  { label: "Home", href: "/dashboard", icon: "home" },
  { label: "AP", href: "/dashboard/work-queue", icon: "receipt_long" },
  { label: "Procure", href: "/dashboard/purchase-orders", icon: "shopping_bag" },
  { label: "Recon", href: "/dashboard/ap/reconciliation", icon: "hub" },
  MOBILE_NAV_MORE,
];

export const PERSONAL_MOBILE_NAV: NavItem[] = [
  { label: "Overview", href: "/dashboard/personal", icon: "dashboard" },
  { label: "Income", href: "/dashboard/personal/income", icon: "south_west" },
  { label: "Expenses", href: "/dashboard/personal/expenses", icon: "north_east" },
  { label: "Budget", href: "/dashboard/personal/budget", icon: "savings" },
  { label: "Settings", href: "/dashboard/settings", icon: "settings" },
];

/** The destination hierarchy for a workspace type. Canonical default: AP. */
export const navGroupsFor = (workspaceType?: string | null): NavGroup[] =>
  workspaceType === "personal" ? PERSONAL_NAV_GROUPS : NAV_GROUPS;

/** The mobile destinations for a workspace type. Canonical default: AP. */
export const mobileNavFor = (workspaceType?: string | null): NavItem[] =>
  workspaceType === "personal" ? PERSONAL_MOBILE_NAV : MOBILE_NAV;

/** True when a nav destination carries a query requirement (e.g. a tab). */
const hrefQuery = (href: string): URLSearchParams | null => {
  const qIndex = href.indexOf("?");
  return qIndex === -1 ? null : new URLSearchParams(href.slice(qIndex + 1));
};

const queryMatches = (required: URLSearchParams, search: string | undefined): boolean => {
  if (!search) return false;
  const actual = new URLSearchParams(search);
  return [...required.entries()].every(([key, value]) => actual.get(key) === value);
};

const CURRENCY_SYMBOLS: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", AED: "AED", INR: "₹" };

export const currencyLabel = (code?: string) =>
  code ? `${code} (${CURRENCY_SYMBOLS[code] ?? code})` : "Workspace default";

/** Exact-match active test, kept for callers that only need one destination. */
export const isActive = (href: string, pathname: string) =>
  href === pathname || (href !== "/dashboard" && pathname.startsWith(`${href}/`));

/**
 * Longest-prefix active destination for the whole hierarchy.
 *
 * A route belongs to the most specific destination that contains it, so
 * `/dashboard/vendors/<id>` highlights Suppliers, `/dashboard/ap/exceptions`
 * highlights Exceptions (not Invoices), and `/dashboard/settings/*` highlights
 * the specific settings destination rather than the Settings hub.
 * Query strings and trailing slashes are ignored.
 */
/**
 * Legacy deep links whose global destinations became Work Queue tabs. A user
 * arriving on one of these routes still sees the owning destination highlighted
 * instead of a bare Overview fallback.
 */
const LEGACY_ROUTE_OWNERS: Record<string, string> = {
  "/dashboard/ap": "/dashboard/work-queue",
  "/dashboard/ap/exceptions": "/dashboard/work-queue",
  "/dashboard/approvals": "/dashboard/work-queue",
};

export function activeHref(groups: NavGroup[], pathname: string, search?: string): string | null {
  const path = (pathname || "").split("?")[0].replace(/\/+$/, "") || "/";
  let best: string | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      const required = hrefQuery(item.href);
      if (required && !queryMatches(required, search)) continue;
      const href = item.href.split("?")[0].replace(/\/+$/, "");
      const matches = path === href || path.startsWith(`${href}/`);
      if (matches && (!best || item.href.length > best.length)) best = item.href;
    }
  }
  if (best && best !== "/dashboard") return best;
  const owner = LEGACY_ROUTE_OWNERS[path];
  if (owner && groups.some((g) => g.items.some((i) => i.href === owner))) return owner;
  return best;
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
