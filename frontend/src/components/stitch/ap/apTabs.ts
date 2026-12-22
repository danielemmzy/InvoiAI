/**
 * One tab contract for every Accounts Payable page.
 *
 * The approved frames (Consistent Customer Desktop p5, p10, p11, p12) draw the
 * same four AP destinations on every AP screen. Keeping the list here means the
 * tabs cannot drift apart between Overview, Invoices, Aging, Exceptions and
 * Payments, and a page never re-implements its own copy. `Invoices` is the
 * navigation destination that opens `/dashboard/ap`, not a fifth tab.
 */
export type ApTabKey = "overview" | "aging" | "exceptions" | "payments";

export type ApTab = { key: ApTabKey; label: string; href: string; icon: string };

export const AP_TABS: readonly ApTab[] = [
  { key: "overview", label: "Overview", href: "/dashboard/ap?view=overview", icon: "insights" },
  { key: "aging", label: "Aging", href: "/dashboard/ap/aging", icon: "timeline" },
  { key: "exceptions", label: "Exceptions", href: "/dashboard/ap/exceptions", icon: "rule" },
  { key: "payments", label: "Payments", href: "/dashboard/ap/payments", icon: "payments" },
] as const;
