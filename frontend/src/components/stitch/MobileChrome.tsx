"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { navGroupsFor, mobileNavFor, activeHref } from "./nav";

/** Mobile application header: menu, brand, workspace pill, ERP status. */
export function MobileHeader({
  workspaceName,
  workspaceEntity,
  erpLabel,
  onOpenDrawer,
}: {
  workspaceName: string;
  workspaceEntity?: string;
  erpLabel?: string;
  onOpenDrawer: () => void;
}) {
  return (
    <div className="sk-mobile-bar">
      <div className="sk-mobile-bar-inner">
        <div className="sk-mobile-brand">
          <button type="button" className="sk-icon-btn" aria-label="Open navigation" onClick={onOpenDrawer}>
            <span aria-hidden="true" className="sk-i sk-i-18">menu</span>
          </button>
          <span className="sk-mobile-mark">IA</span>
          <div className="sk-mobile-brand-text">
            <div className="sk-mobile-title">InvoiAI</div>
            <div className="sk-mobile-pill">
              {workspaceName} · {workspaceEntity ?? "AP entity"}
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
  );
}

/**
 * Mobile bottom navigation (approved V3 concept): Home, AP, Procure, Recon,
 * More in stable order. The active item expands into a soft cobalt pill; More
 * is a non-navigating action that opens the full navigation drawer.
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
    <nav className="sk-bottom-nav" aria-label="Mobile navigation">
      {destinations.map((item) => {
        const active = current === item.href;
        if (item.href === "") {
          return (
            <button
              key={item.label}
              type="button"
              className="sk-bottom-item"
              aria-label={item.label}
              onClick={onMore}
            >
              <span aria-hidden="true" className="sk-i sk-i-18">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          );
        }
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`sk-bottom-item${active ? " sk-bottom-item--active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            <span aria-hidden="true" className="sk-i sk-i-18">{item.icon}</span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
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
  onSwitchWorkspace,
}: {
  open: boolean;
  pathname: string;
  workspaceName: string;
  workspaceEntity?: string;
  onClose: () => void;
  workspaceType?: string | null;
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
  const current = activeHref(groups, pathname);
  return (
    <>
      <div className="sk-scrim" onClick={onClose} />
      <aside className="sk-drawer sk-nav-drawer" role="dialog" aria-modal="true" aria-label="Navigation">
        <div className="sk-drawer-head">
          <div>
            <div className="sk-title-md">InvoiAI</div>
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
                      <span aria-hidden="true" className="sk-i sk-i-18">{item.icon}</span>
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
