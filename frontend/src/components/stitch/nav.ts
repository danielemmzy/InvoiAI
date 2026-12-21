/**
 * Shared navigation model for the InvoiAI customer dashboard shell.
 * One source of truth: every page family renders the same hierarchy.
 */
export type NavItem = { label: string; href: string; icon: string; count?: number; tone?: "error" | "warning" };

export const NAV_GROUPS: { heading: string; items: NavItem[] }[] = [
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

const CURRENCY_SYMBOLS: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", AED: "AED", INR: "₹" };

export const currencyLabel = (code?: string) =>
  code ? `${code} (${CURRENCY_SYMBOLS[code] ?? code})` : "Workspace default";

export const isActive = (href: string, pathname: string) =>
  href === "/dashboard/work-queue" ? pathname.startsWith("/dashboard/work-queue") : pathname === href;

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
