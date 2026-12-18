"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import "@/app/stitch.css";

/**
 * Stitch application shell — Work Queue reference frame.
 *
 * Structure, spacing and colour are transcribed from the approved Stitch
 * screen "Work Queue - Invoices" (2560x2598 → 1280x1299 CSS):
 *  - fixed 256px white rail, 36px nav rows with 8px radius
 *  - fixed 64px top bar starting at 256px, rgba(255,255,255,.95) + blur
 *  - page canvas: 24px padding, max-width 1720px, 16px vertical rhythm
 *  - below 1024px: 60px compact bar + fixed bottom navigation
 *
 * It is intentionally mounted only by routes that have been verified
 * against their Stitch reference; other routes keep the existing shell
 * until this layout passes the independent visual review.
 */

type NavItem = { label: string; href: string; icon: string; count?: number; tone?: "error" | "warning" };

const NAV_GROUPS: { heading: string; items: NavItem[] }[] = [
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
    items: [{ label: "Settings", href: "/dashboard/settings", icon: "settings" }],
  },
];

const MOBILE_NAV: NavItem[] = [
  { label: "Work Queue", href: "/dashboard/work-queue", icon: "inbox" },
  { label: "Invoices", href: "/dashboard/ap", icon: "receipt_long" },
  { label: "Exceptions", href: "/dashboard/ap/exceptions", icon: "warning" },
  { label: "Approvals", href: "/dashboard/approvals", icon: "check_circle" },
  { label: "Settings", href: "/dashboard/settings", icon: "settings" },
];

const CURRENCY_SYMBOLS: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", AED: "AED", INR: "₹" };

function currencyLabel(code?: string) {
  if (!code) return "Workspace default";
  return `${code} (${CURRENCY_SYMBOLS[code] ?? code})`;
}

function isActive(href: string, pathname: string) {
  if (href === "/dashboard/work-queue") return pathname.startsWith("/dashboard/work-queue");
  return pathname === href;
}

export function StitchShell({
  children,
  counts,
  workspace,
  user,
  reportingCurrency,
  erpLabel,
}: {
  children: ReactNode;
  counts?: { invoices?: number; exceptions?: number; approvals?: number };
  workspace?: { name: string; entity?: string };
  user?: { name: string; role: string };
  reportingCurrency?: string;
  erpLabel?: string;
}) {
  const pathname = usePathname() || "";
  const router = useRouter();
  const { logout } = useAuth();
  const [query, setQuery] = useState("");
  const [userMenu, setUserMenu] = useState(false);
  const wsName = workspace?.name ?? "Workspace";
  const wsEntity = workspace?.entity ?? "AP entity";
  const userName = user?.name ?? "AP Specialist";
  const userRole = user?.role ?? "AP Specialist";
  const initials = userName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

  const countFor = (item: NavItem) => {
    if (item.label === "Exceptions") return counts?.exceptions;
    if (item.label === "Approvals") return counts?.approvals;
    if (item.label === "Work Queue") return counts?.invoices;
    return undefined;
  };

  return (
    <div className="sk-app">
      <aside className="sk-rail" aria-label="Primary navigation">
        <div className="sk-rail-head">
          <div className="sk-brand">
            <div className="sk-brand-mark">
              <span className="sk-i">account_balance</span>
            </div>
            <div className="sk-brand-text">
              <span className="sk-brand-name">InvoiAI</span>
              <span className="sk-brand-sub">AP workspace</span>
            </div>
          </div>
          <div className="sk-workspace" title={`Active workspace: ${wsName}`}>
            <div className="sk-workspace-text">
              <span className="sk-workspace-name">{wsName}</span>
              <span className="sk-workspace-entity">{wsEntity}</span>
            </div>

          </div>
        </div>

        <div className="sk-rail-nav">
          {NAV_GROUPS.map((group) => (
            <nav className="sk-nav-group" key={group.heading} aria-label={group.heading}>
              <div className="sk-nav-label">
                <span className="sk-label-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "uppercase" }}>
                  {group.heading}
                </span>
              </div>
              {group.items.map((item) => {
                const active = isActive(item.href, pathname);
                const count = countFor(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`sk-nav-item${active ? " sk-nav-item--active" : ""}`}
                    aria-current={active ? "page" : undefined}
                  >
                    <span className="sk-nav-item-inner">
                      <span className="sk-i sk-i-18">{item.icon}</span>
                      <span>{item.label}</span>
                    </span>
                    {typeof count === "number" && count > 0 ? (
                      <span className={`sk-count${item.label === "Exceptions" ? " sk-count--warning" : item.label === "Work Queue" ? " sk-count--error" : ""}`}>
                        {count.toLocaleString()}
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </nav>
          ))}
        </div>

        <div className="sk-rail-user">
          <button type="button" className="sk-user-card" onClick={() => setUserMenu((v) => !v)} aria-label="Account menu">
            <span className="sk-avatar">{initials || "AP"}</span>
            <span className="sk-user-text">
              <span className="sk-user-name">{userName}</span>
              <span className="sk-user-role">{userRole}</span>
            </span>
            <span className="sk-i sk-i-18" style={{ color: "var(--sk-text-secondary)" }}>expand_more</span>
          </button>
        </div>
      </aside>

      <div className="sk-shell">
        <header className="sk-topbar">
          <div className="sk-topbar-inner">
            <form
              className="sk-search"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                const q = query.trim();
                router.push(q ? `/dashboard/work-queue?q=${encodeURIComponent(q)}` : "/dashboard/work-queue");
              }}
            >
              <span className="sk-i">search</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search invoices, vendors, POs"
                aria-label="Search invoices, vendors and POs"
              />
              <span className="sk-kbd">⌘K</span>
            </form>
            <div className="sk-topbar-right">
              <div className="sk-meta-pill">
                <span className="sk-i">payments</span>
                <span>Reporting: {currencyLabel(reportingCurrency)}</span>
              </div>
              <div className="sk-meta-pill">
                <span className="sk-i">calendar_today</span>
                <span>Period: All time</span>
              </div>
              <div className="sk-divider-v" />
              <div style={{ position: "relative" }}>
                <button
                  type="button"
                  className="sk-icon-btn"
                  aria-label="Account menu"
                  aria-expanded={userMenu}
                  onClick={() => setUserMenu((v) => !v)}
                >
                  <span className="sk-avatar-sm">
                    <span className="sk-i">person</span>
                  </span>
                </button>
                {userMenu ? (
                  <div className="sk-menu" role="menu">
                    <div className="sk-menu-head">
                      <span className="sk-title-sm">{userName}</span>
                      <span className="sk-body-sm" style={{ color: "var(--sk-text-secondary)" }}>{userRole}</span>
                    </div>
                    <button type="button" className="sk-menu-item sk-menu-row" role="menuitem" onClick={() => router.push("/dashboard/settings")}>
                      <span className="sk-i sk-i-16">settings</span>
                      Account settings
                    </button>
                    <button
                      type="button"
                      className="sk-menu-item sk-menu-row"
                      role="menuitem"
                      onClick={() => {
                        setUserMenu(false);
                        logout();
                      }}
                    >
                      <span className="sk-i sk-i-16">logout</span>
                      Sign out
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </header>

        <div className="sk-mobile-bar">
          <div className="sk-mobile-bar-inner">
            <div className="sk-mobile-brand">
              <span className="sk-icon-btn" aria-hidden="true">
                <span className="sk-i sk-i-18">menu</span>
              </span>
              <span className="sk-mobile-mark">{initials || "IA"}</span>
              <div className="sk-mobile-brand-text">
                <div className="sk-mobile-title">InvoiAI</div>
                <div className="sk-mobile-pill">
                  {wsName} · {wsEntity}
                </div>
              </div>
            </div>
            <div className="sk-mobile-actions">
              {erpLabel ? (
                <span className="sk-mobile-erp">
                  <span className="sk-mobile-erp-dot" />
                  {erpLabel}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <main className="sk-main">{children}</main>

        <nav className="sk-bottom-nav" aria-label="Mobile navigation">
          {MOBILE_NAV.map((item) => {
            const active = isActive(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`sk-bottom-item${active ? " sk-bottom-item--active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <span className="sk-i sk-i-18">{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export default StitchShell;
