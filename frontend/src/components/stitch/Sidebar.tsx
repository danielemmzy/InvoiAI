"use client";

import Link from "next/link";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { navGroupsFor, activeHref, initialsOf, type NavItem } from "./nav";

/**
 * Desktop sidebar (256px rail): InvoiAI branding, the active business and
 * workspace, one navigation hierarchy, and the profile card. Every dashboard
 * page mounts this same component — no page family owns a variant.
 */
export function Sidebar({
  pathname,
  workspaceName,
  workspaceEntity,
  userName,
  userRole,
  counts,
  onProfileClick,
  onSwitchWorkspace,
  workspaceType,
}: {
  pathname: string;
  workspaceName: string;
  workspaceEntity?: string;
  userName: string;
  userRole: string;
  counts?: { invoices?: number; exceptions?: number; approvals?: number };
  onProfileClick: () => void;
  onSwitchWorkspace?: () => void;
  /** "personal" renders the personal destination set; anything else is AP. */
  workspaceType?: string | null;
}) {
  const groups = navGroupsFor(workspaceType);
  const current = activeHref(groups, pathname);
  const countFor = (item: NavItem) => {
    if (item.label === "Exceptions") return counts?.exceptions;
    if (item.label === "Approvals") return counts?.approvals;
    if (item.label === "Work Queue") return counts?.invoices;
    return undefined;
  };

  return (
    <aside className="sk-rail" aria-label="Primary navigation">
      <div className="sk-rail-head">
        <div className="sk-brand">
          <div className="sk-brand-mark">
            <span aria-hidden="true" className="sk-i">account_balance</span>
          </div>
          <div className="sk-brand-text">
            <span className="sk-brand-name">InvoiAI</span>
            <span className="sk-brand-sub">AP workspace</span>
          </div>
        </div>
        <WorkspaceSwitcher name={workspaceName} entity={workspaceEntity} onSwitch={onSwitchWorkspace} />
      </div>

      <div className="sk-rail-nav">
        {groups.map((group) => (
          <nav className="sk-nav-group" key={group.heading} aria-label={group.heading}>
            <div className="sk-nav-label">
              <span className="sk-label-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "uppercase" }}>
                {group.heading}
              </span>
            </div>
            {group.items.map((item) => {
              const active = current === item.href;
              const count = countFor(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`sk-nav-item${active ? " sk-nav-item--active" : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  <span className="sk-nav-item-inner">
                    <span aria-hidden="true" className="sk-i sk-i-18">{item.icon}</span>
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
        <button type="button" className="sk-user-card" onClick={onProfileClick} aria-label="Account menu">
          <span className="sk-avatar">{initialsOf(userName) || "AP"}</span>
          <span className="sk-user-text">
            <span className="sk-user-name" style={{ textTransform: "capitalize" }}>{userName}</span>
            <span className="sk-user-role" style={{ textTransform: "capitalize" }}>{userRole}</span>
          </span>
          <span aria-hidden="true" className="sk-i sk-i-18" style={{ color: "var(--sk-text-secondary)" }}>expand_more</span>
        </button>
      </div>
    </aside>
  );
}

export default Sidebar;
