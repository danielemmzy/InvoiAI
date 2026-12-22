"use client";

import Link from "next/link";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { navGroupsFor, activeHref, initialsOf } from "./nav";

/**
 * Desktop sidebar (230px rail): InvoiAI branding, the active workspace, one
 * WORKSPACE navigation group and the workspace profile row.
 *
 * Geometry is Kevin's Desktop Navigation Side by Side revision (Consistent
 * Customer Desktop p2–4, 1140×720 artboard): 230px navy rail `#0e1c36`,
 * 32px rows on a 35px pitch, active row `#28467c` with a 3px `#a8c1ff` edge.
 * Every dashboard page mounts this same component — no page family owns a
 * variant, and only the active highlight changes between routes.
 */
export function Sidebar({
  pathname,
  workspaceName,
  workspaceEntity,
  userName,
  onProfileClick,
  onSwitchWorkspace,
  workspaceType,
}: {
  pathname: string;
  workspaceName: string;
  workspaceEntity?: string;
  userName: string;
  onProfileClick: () => void;
  onSwitchWorkspace?: () => void;
  /** "personal" renders the personal destination set; anything else is AP. */
  workspaceType?: string | null;
}) {
  const groups = navGroupsFor(workspaceType);
  const current = activeHref(groups, pathname);

  return (
    <aside className="sk-rail" aria-label="Primary navigation">
      <div className="sk-rail-head">
        <div className="sk-brand">
          <div className="sk-brand-mark">
            <span aria-hidden="true" className="sk-i sk-i-18">account_balance</span>
          </div>
          <span className="sk-brand-name">InvoiAI</span>
        </div>
        <WorkspaceSwitcher name={workspaceName} entity={workspaceEntity} onSwitch={onSwitchWorkspace} />
      </div>

      <div className="sk-rail-nav">
        {groups.map((group) => (
          <nav className="sk-nav-group" key={group.heading} aria-label={group.heading}>
            <div className="sk-nav-label">
              <span className="sk-label-sm">{group.heading}</span>
            </div>
            {group.items.map((item) => {
              const active = current === item.href;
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
                </Link>
              );
            })}
          </nav>
        ))}
      </div>

      <div className="sk-rail-user">
        <button type="button" className="sk-user-card" onClick={onProfileClick} aria-label="Workspace profile">
          <span className="sk-avatar">{initialsOf(workspaceName || userName) || "AP"}</span>
          <span className="sk-user-text">
            <span className="sk-user-name">Workspace profile</span>
          </span>
        </button>
      </div>
    </aside>
  );
}

export default Sidebar;
