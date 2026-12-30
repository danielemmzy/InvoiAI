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
import { ICON_NAME_SET } from "../v3/iconNames.ts";
import type { V3IconName } from "../v3/iconNames.ts";

export type NavItem = { label: string; href: string; icon: string; count?: number; tone?: "error" | "warning" };
/**
 * A canonical navigation group.
 *
 * `heading` is the parent row label. When `items` has one entry whose label
 * equals `heading`, the group renders as a single destination row (Overview,
 * Reports). Otherwise the group renders as a collapsible parent row whose
 * children are `items` — the approved V3 rail shape.
 *
 * `icon` is the icon of the parent row tile; each child may carry its own
 * `icon` (children render label-only in the approved boards).
 */
export type NavGroup = { heading: string; icon?: string; items: NavItem[] };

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
    icon: "home",
    items: [{ label: "Overview", href: "/dashboard", icon: "home" }],
  },
  {
    heading: "Accounts Payable",
    icon: "document",
    items: [
      { label: "Work Queue", href: "/dashboard/work-queue", icon: "document" },
      { label: "Documents", href: "/dashboard/history", icon: "document" },
      { label: "Payments", href: "/dashboard/ap/payments", icon: "wallet" },
    ],
  },
  {
    heading: "Procurement",
    icon: "cube",
    items: [
      { label: "Suppliers", href: "/dashboard/vendors", icon: "company" },
      { label: "Purchase orders", href: "/dashboard/purchase-orders", icon: "cube" },
      { label: "Goods receipts", href: "/dashboard/purchase-orders?view=receipts", icon: "cube" },
    ],
  },
  {
    heading: "Reconciliation",
    icon: "recon",
    items: [
      { label: "Overview", href: "/dashboard/ap/reconciliation", icon: "recon" },
      { label: "Advances", href: "/dashboard/ap/reconciliation/cases?workflow=supplier_advances", icon: "recon" },
      { label: "Credits & refunds", href: "/dashboard/ap/reconciliation/cases?workflow=credits_and_refunds", icon: "recon" },
      { label: "Delivery vs invoice", href: "/dashboard/ap/reconciliation/cases?workflow=delivery_vs_invoice", icon: "recon" },
      { label: "Statements & close", href: "/dashboard/ap/reconciliation/statements", icon: "recon" },
    ],
  },
  {
    heading: "Reports",
    icon: "chart",
    // Approved REP-01 panel (Premium V3 Screen Review p36): the Reports group
    // opens onto AP insights, Ageing and Workspace analytics.
    items: [
      { label: "AP insights", href: "/dashboard/insights", icon: "chart" },
      { label: "Ageing", href: "/dashboard/ap/aging", icon: "calendar" },
      { label: "Workspace analytics", href: "/dashboard/analytics", icon: "chart" },
    ],
  },
  {
    heading: "Settings",
    icon: "settings",
    items: [
      { label: "Company", href: "/dashboard/settings/organization", icon: "company" },
      { label: "Team & access", href: "/dashboard/settings/organization-access", icon: "team" },
      { label: "Accounting", href: "/dashboard/settings/accounting", icon: "wallet" },
      { label: "Integrations", href: "/dashboard/settings/integrations", icon: "recon" },
      { label: "Billing", href: "/dashboard/billing", icon: "wallet" },
      { label: "My account", href: "/dashboard/settings", icon: "team" },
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
export const MOBILE_NAV_MORE: NavItem = { label: "More", href: "", icon: "ellipsis" };

export const MOBILE_NAV: NavItem[] = [
  { label: "Home", href: "/dashboard", icon: "home" },
  { label: "AP", href: "/dashboard/work-queue", icon: "document" },
  { label: "Procure", href: "/dashboard/purchase-orders", icon: "cube" },
  { label: "Recon", href: "/dashboard/ap/reconciliation", icon: "recon" },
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

/**
 * Route families whose pages live under one destination that is not their URL
 * parent. Every AP document screen (`/dashboard/document/<id>`, `/ap-processing`,
 * `/manual`, `/classify`, `/approval-history`) belongs to the AP destination, so
 * the mobile band highlights AP there instead of falling back to Overview —
 * which previously made Home look current on a document screen.
 */
const ROUTE_FAMILY_OWNERS: Record<string, string> = {
  "/dashboard/document": "/dashboard/work-queue",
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
  const family = Object.keys(ROUTE_FAMILY_OWNERS).find(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
  if (family) {
    const target = ROUTE_FAMILY_OWNERS[family];
    if (groups.some((g) => g.items.some((i) => i.href === target))) return target;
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

/* ─────────────────────────────────────────────────────────────────────────
   CANONICAL ICON REGISTRY BRIDGE
   `NavItem.icon` is a registry name (`src/components/v3/icons.tsx`). Every
   value in this file is already a registry name; `navIcon()` is the one place
   that turns an unknown/legacy value into a registry glyph, so no surface can
   fall back to a Material Symbols ligature or an arbitrary substitute.
   ───────────────────────────────────────────────────────────────────────── */
const NAV_ICON_ALIAS: Record<string, string> = {
  dashboard: "chart",
  south_west: "recon",
  north_east: "recon",
  savings: "wallet",
  calendar_month: "calendar",
  flag: "check",
  account_balance_wallet: "wallet",
  credit_card: "wallet",
  receipt_long: "document",
  shopping_bag: "cube",
  hub: "recon",
  person: "team",
  group: "team",
  business: "company",
  bar_chart: "chart",
  swap_horiz: "recon",
  menu: "ellipsis",
};

export function navIcon(name?: string): V3IconName {
  if (!name) return "document";
  if (ICON_NAME_SET.has(name)) return name as V3IconName;
  const alias = NAV_ICON_ALIAS[name];
  if (alias && ICON_NAME_SET.has(alias)) return alias as V3IconName;
  return "document";
}
