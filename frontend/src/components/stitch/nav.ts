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

export const NAV_GROUPS: NavGroup[] = [
  {
    heading: "AP workflow",
    items: [
      { label: "Work Queue", href: "/dashboard/work-queue", icon: "assignment_late" },
      { label: "Invoices", href: "/dashboard/ap", icon: "receipt_long" },
      { label: "Exceptions", href: "/dashboard/ap/exceptions", icon: "rule" },
      { label: "Approvals", href: "/dashboard/approvals", icon: "verified" },
    ],
  },
  {
    heading: "Operations",
    items: [
      { label: "Suppliers", href: "/dashboard/vendors", icon: "domain" },
      { label: "Purchase Orders & Receipts", href: "/dashboard/purchase-orders", icon: "shopping_bag" },
      // FreePi 2 owns the intake and document-processing surfaces. They are
      // listed here so the shared shell keeps every reachable route reachable:
      // dropping a destination in the name of consistency would be a
      // discoverability regression, not a visual one. Reported as a deviation
      // from the Work Queue frame in
      // docs/engineering/BATCH_U_SHELL_MIGRATION_REGISTER.md.
      { label: "Document Intake", href: "/dashboard/upload", icon: "upload_file" },
      { label: "Documents", href: "/dashboard/history", icon: "folder_open" },
      { label: "Reports", href: "/dashboard/insights", icon: "bar_chart" },
    ],
  },
  {
    heading: "Administration",
    items: [
      { label: "Settings", href: "/dashboard/settings", icon: "settings" },
      // Every approved Administration sidebar in the Team frames (`3a22831e…`,
      // `9ebbbbb5…`, `80ded284…`, `f5eb939c…`) lists Team beside Settings.
      { label: "Team", href: "/dashboard/settings/organization-access", icon: "group" },
      { label: "Integrations", href: "/integrations", icon: "sync_alt" },
      { label: "Billing & Usage", href: "/dashboard/billing", icon: "credit_card" },
    ],
  },
];

/**
 * Personal-finance workspaces. The shell, header, search field, profile menu
 * and mobile chrome are identical; only the destinations differ, because a
 * personal workspace has no AP ledger to navigate.
 */
export const PERSONAL_NAV_GROUPS: NavGroup[] = [
  {
    heading: "Personal",
    items: [
      { label: "Overview", href: "/dashboard/personal", icon: "dashboard" },
      { label: "Income", href: "/dashboard/personal/income", icon: "south_west" },
      { label: "Expenses", href: "/dashboard/personal/expenses", icon: "north_east" },
      { label: "Budget", href: "/dashboard/personal/budget", icon: "savings" },
      { label: "Bills", href: "/dashboard/personal/bills", icon: "calendar_month" },
      { label: "Goals", href: "/dashboard/personal/goals", icon: "flag" },
      { label: "Accounts", href: "/dashboard/personal/accounts", icon: "account_balance_wallet" },
    ],
  },
  {
    heading: "Administration",
    items: [
      { label: "Settings", href: "/dashboard/settings", icon: "settings" },
      { label: "Billing & Usage", href: "/dashboard/billing", icon: "credit_card" },
    ],
  },
];

/** Mobile uses the same destinations with shorter labels. */
export const MOBILE_NAV: NavItem[] = [
  { label: "Work Queue", href: "/dashboard/work-queue", icon: "inbox" },
  { label: "Invoices", href: "/dashboard/ap", icon: "receipt_long" },
  { label: "Exceptions", href: "/dashboard/ap/exceptions", icon: "warning" },
  { label: "Approvals", href: "/dashboard/approvals", icon: "check_circle" },
  { label: "Settings", href: "/dashboard/settings", icon: "settings" },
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
export function activeHref(groups: NavGroup[], pathname: string): string | null {
  const path = (pathname || "").split("?")[0].replace(/\/+$/, "") || "/";
  let best: string | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      const href = item.href.replace(/\/+$/, "");
      const matches = path === href || path.startsWith(`${href}/`);
      if (matches && (!best || href.length > best.length)) best = item.href;
    }
  }
  return best;
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
