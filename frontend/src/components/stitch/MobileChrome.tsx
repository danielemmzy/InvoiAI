"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { navGroupsFor, mobileNavFor, activeHref, navIcon } from "./nav";
import { V3Icon } from "@/components/v3/icons";

/** Fired by a page's mobile action bar so the shell opens the navigation drawer. */
export const OPEN_NAVIGATION_EVENT = "invoiai:open-navigation";

/**
 * INVOIAI V3 — SHARED MOBILE SHELL (measured from the approved 390 panels)
 *
 * The mobile chrome is its own composition, not a compressed desktop layout.
 * Every part of it is transcribed from the MOBILE reference panels of HOME-01,
 * AP-01 and SET-05 in the approved Premium V3 Screen Review:
 *
 *   header          62px  — InvoiAI text wordmark · company dropdown · team tile
 *   breadcrumb band 47px  — "Module / Destination" + chevron, its own band
 *   bottom nav      54px  — Home · AP · Procure · Recon · More
 *   action bar      64px  — page primary action + More (fixed, above the nav)
 *
 * There is no hamburger and no "IA" square: the approved mobile header carries
 * the wordmark, the company switcher and the team tile, and nothing else.
 */

/**
 * The mobile company pill carries the short company name: the first word of the
 * workspace name, exactly as the approved 390px panels show (`Cedarline`).
 * The full legal name stays on the desktop rail card and in the drawer.
 */
function shortCompany(name: string): string {
  const trimmed = (name || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const first = trimmed.split(/\s+/)[0];
  return first || trimmed || name || "Company";
}

/**
 * Mobile application header.
 *
 * Order, left to right, exactly as the approved panel: the InvoiAI wordmark,
 * the prominent company dropdown, the team icon tile.
 */
export function MobileHeader({
  workspaceName,
  onOpenDrawer,
  onOpenCompany,
}: {
  workspaceName: string;
  /** Kept for call-site compatibility with the previous shell signature. */
  workspaceEntity?: string;
  erpLabel?: string;
  onOpenDrawer: () => void;
  /** Company dropdown: opens the workspace/company switcher. */
  onOpenCompany?: () => void;
}) {
  const company = shortCompany(workspaceName);
  return (
    <div className="v3m-header">
      <Link href="/dashboard" className="v3m-wordmark">
        InvoiAI
      </Link>

      <button
        type="button"
        className="v3m-company"
        onClick={onOpenCompany ?? onOpenDrawer}
        aria-haspopup="dialog"
        aria-label={`Current company: ${company}. Change company`}
      >
        <span className="v3m-company-name">{company}</span>
        <span className="v3m-company-caret" aria-hidden="true">
          <V3Icon name="chevron-down" size="md" />
        </span>
      </button>

      <Link
        href="/dashboard/settings/organization-access"
        className="v3m-team-tile"
        aria-label="Team and access"
      >
        <V3Icon name="team" size="xl" />
      </Link>
    </div>
  );
}

/**
 * The separate breadcrumb band under the header.
 *
 * The approved mobile panel gives the breadcrumb its own full-width band with
 * a bottom rule and a disclosure chevron at the right edge — it is not a line
 * of text crammed into the header.
 */
export function MobileBreadcrumbBand({
  crumbs,
  onOpenDrawer,
}: {
  /** e.g. ["Overview", "Overview"] or ["Accounts Payable", "Work Queue"]. */
  crumbs: string[];
  onOpenDrawer: () => void;
}) {
  return (
    <button type="button" className="v3m-crumbbar" onClick={onOpenDrawer} aria-label="Open navigation">
      <span className="v3m-crumbbar-text">{crumbs.join(" / ")}</span>
      <span className="v3m-crumbbar-caret" aria-hidden="true">
        <V3Icon name="chevron-down" size="md" />
      </span>
    </button>
  );
}

/**
 * Mobile bottom navigation (approved V3 concept): Home, AP, Procure, Recon,
 * More in stable order.
 *
 * The active destination expands into a wide cobalt pill carrying its inset
 * icon tile and its label side by side; idle destinations keep the inset tile
 * above the label. Idle glyph tiles are tinted, the active one is inverted —
 * the geometry never changes, so a destination keeps one shape everywhere.
 */
export function MobileBottomNav({
  pathname,
  search,
  workspaceType,
  onMore,
}: {
  pathname: string;
  /** Optional query string for query-scoped destinations (tab highlights). */
  search?: string;
  workspaceType?: string | null;
  /** Opens the navigation drawer; supplied by the shell. */
  onMore?: () => void;
}) {
  const destinations = mobileNavFor(workspaceType);
  // The rail hierarchy is authoritative for where the caller is. A bottom-nav item is
  // current only when it owns that destination; without this, `/dashboard` would be
  // reported current for every route beneath it (e.g. a supplier profile).
  const railCurrent = activeHref(navGroupsFor(workspaceType), pathname, search);
  const current = destinations.some((d) => d.href === railCurrent) ? railCurrent : null;
  return (
    <nav className="v3m-bottomnav" aria-label="Mobile navigation">
      {destinations.map((item) => {
        const active = current === item.href;
        const glyph = navIcon(item.icon);
        if (item.href === "") {
          return (
            <button
              key={item.label}
              type="button"
              className="v3m-navitem"
              aria-label={item.label}
              onClick={onMore}
            >
              <span className="v3m-navtile" aria-hidden="true">
                <V3Icon name={glyph} size="md" />
              </span>
              <span className="v3m-navlabel">{item.label}</span>
            </button>
          );
        }
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`v3m-navitem${active ? " v3m-navitem--active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            <span className="v3m-navtile" aria-hidden="true">
              <V3Icon name={glyph} size="md" />
            </span>
            <span className="v3m-navlabel">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Fixed contextual action bar (approved mobile chrome).
 *
 * Sits directly above the bottom navigation: a scroll-affordance strip and one
 * row with the page's primary action plus the More disclosure. The page owns
 * the action; the shell owns the placement, height and safe-area inset.
 */
export function MobileActionBar({
  primary,
  secondary,
}: {
  primary?: {
    label: string;
    href?: string;
    onClick?: () => void;
    /** A held action stays visible but cannot dispatch (approved HOLD state). */
    disabled?: boolean;
    title?: string;
  };
  /** The approved second control is always the `More` disclosure. */
  secondary?: { label: string; href?: string; onClick?: () => void };
}) {
  if (!primary) return null;
  // The shell's own `More` disclosure opens the navigation drawer. A board that
  // owns a second real action passes it in as `secondary`.
  const second: { label: string; href?: string; onClick?: () => void } =
    secondary ?? {
      label: "More",
      onClick: () => {
        if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_NAVIGATION_EVENT));
      },
    };
  return (
    <div className="v3m-actionwrap">
      <div className="v3m-morebelow">More below · scroll content to see remaining sections</div>
      <div className="v3m-actionbar">
        {primary.href ? (
          <Link href={primary.href} className="v3m-action-primary">
            {primary.label}
          </Link>
        ) : (
          <button
            type="button"
            className="v3m-action-primary"
            onClick={primary.onClick}
            disabled={primary.disabled}
            title={primary.title}
          >
            {primary.label}
          </button>
        )}
        {second.href ? (
          <Link href={second.href} className="v3m-action-secondary">
            {second.label}
          </Link>
        ) : (
          <button type="button" className="v3m-action-secondary" onClick={second.onClick}>
            {second.label}
          </button>
        )}
      </div>
    </div>
  );
}

/** Reusable navigation drawer: the full hierarchy plus workspace identity. */
export function MobileNavDrawer({
  open,
  pathname,
  workspaceName,
  workspaceEntity,
  onClose,
  workspaceType,
  search,
  onSwitchWorkspace,
}: {
  open: boolean;
  pathname: string;
  workspaceName: string;
  workspaceEntity?: string;
  onClose: () => void;
  workspaceType?: string | null;
  /** Query string, so a query-scoped destination is the current one. */
  search?: string;
  onSwitchWorkspace?: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<Element | null>(null);

  // Accessibility (WCAG 2.2): the drawer is a modal navigation surface, so it
  // dismisses on Escape, moves focus into itself when it opens and returns
  // focus to the control that opened it when it closes. Body scrolling is
  // locked while it is open. One drawer, one focus manager — no competing trap.
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement;
    closeRef.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      const target = returnFocusRef.current;
      if (target instanceof HTMLElement && document.contains(target)) target.focus();
    };
  }, [open, onClose]);

  if (!open) return null;
  const groups = navGroupsFor(workspaceType);
  const current = activeHref(groups, pathname, search);
  return (
    <>
      <div className="sk-scrim" onClick={onClose} />
      <aside className="sk-drawer sk-nav-drawer" id="v3-navigation" role="dialog" aria-modal="true" aria-label="Navigation">
        <div className="sk-drawer-head">
          <div>
            <div className="v3m-drawer-wordmark">InvoiAI</div>
            <div className="sk-body-sm" style={{ color: "var(--sk-text-secondary)" }}>AP workspace</div>
          </div>
          <button type="button" ref={closeRef} className="sk-more" onClick={onClose} aria-label="Close navigation">
            <span aria-hidden="true" className="sk-i sk-i-18">close</span>
          </button>
        </div>
        <div className="sk-drawer-body">
          <WorkspaceSwitcher name={workspaceName} entity={workspaceEntity} onSwitch={onSwitchWorkspace} />
          {groups.map((group) => (
            <nav className="sk-nav-group" key={group.heading} aria-label={group.heading}>
              <div className="sk-nav-label">
                <span className="sk-label-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "uppercase" }}>
                  {group.heading}
                </span>
              </div>
              {group.items.map((item) => {
                const active = current === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`sk-nav-item${active ? " sk-nav-item--active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={onClose}
                  >
                    <span className="sk-nav-item-inner">
                      <V3Icon name={navIcon(item.icon)} size="md" />
                      <span>{item.label}</span>
                    </span>
                  </Link>
                );
              })}
            </nav>
          ))}
        </div>
      </aside>
    </>
  );
}
