"use client";

import Link from "next/link";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { MOBILE_NAV, NAV_GROUPS, isActive } from "./nav";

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
            <span className="sk-i sk-i-18">menu</span>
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

/** Mobile bottom navigation — five destinations, "Queue" for Work Queue. */
export function MobileBottomNav({ pathname }: { pathname: string }) {
  return (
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
  );
}

/** Reusable navigation drawer: the full hierarchy plus workspace identity. */
export function MobileNavDrawer({
  open,
  pathname,
  workspaceName,
  workspaceEntity,
  onClose,
}: {
  open: boolean;
  pathname: string;
  workspaceName: string;
  workspaceEntity?: string;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <>
      <div className="sk-scrim" onClick={onClose} />
      <aside className="sk-drawer sk-nav-drawer" role="dialog" aria-label="Navigation">
        <div className="sk-drawer-head">
          <div>
            <div className="sk-title-md">InvoiAI</div>
            <div className="sk-body-sm" style={{ color: "var(--sk-text-secondary)" }}>AP workspace</div>
          </div>
          <button type="button" className="sk-more" onClick={onClose} aria-label="Close navigation">
            <span className="sk-i sk-i-18">close</span>
          </button>
        </div>
        <div className="sk-drawer-body">
          <WorkspaceSwitcher name={workspaceName} entity={workspaceEntity} />
          {NAV_GROUPS.map((group) => (
            <nav className="sk-nav-group" key={group.heading} aria-label={group.heading}>
              <div className="sk-nav-label">
                <span className="sk-label-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "uppercase" }}>
                  {group.heading}
                </span>
              </div>
              {group.items.map((item) => {
                const active = isActive(item.href, pathname);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`sk-nav-item${active ? " sk-nav-item--active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={onClose}
                  >
                    <span className="sk-nav-item-inner">
                      <span className="sk-i sk-i-18">{item.icon}</span>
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
