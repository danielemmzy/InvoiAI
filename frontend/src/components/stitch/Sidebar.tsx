"use client";

import Link from "next/link";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { navGroupsFor, activeHref, navIcon } from "./nav";
import { IconTile } from "@/components/v3/icons";

/**
 * Canonical V3 desktop sidebar — one rail for every authenticated screen.
 *
 * Geometry measured from the approved Premium V3 Screen Review boards
 * (AP-01, PR-01, SRI-01Q, SET-05A, 1440×900 reference viewport):
 *
 *   rail            248px, `--v3-rail-bg` (#0e1c36)
 *   brand row       36px icon tile + 20px wordmark, 16px inset, 24px top
 *   workspace card  48px tall, `--v3-rail-card`, 12px radius
 *   section caption `WORKSPACE`, 11px uppercase, letter-spaced
 *   group row       44px tall, 32px icon tile + label + chevron
 *   child row       36px tall, indented under the open group
 *   active group    `--v3-rail-active-bg` + 3px `--v3-rail-active-edge`
 *   active child    `--v3-rail-active-child` pill
 *   footer          `Help & documentation` pill
 *
 * Exactly one group is open: the one that owns the current route. Groups never
 * render their children as global destinations, so Invoices / Exceptions /
 * Approvals stay Work Queue tabs and are never primary rail entries.
 */
export function Sidebar({
  pathname,
  workspaceName,
  workspaceEntity,
  onSwitchWorkspace,
  workspaceType,
  search,
}: {
  pathname: string;
  workspaceName: string;
  workspaceEntity?: string;
  onSwitchWorkspace?: () => void;
  /** "personal" renders the personal destination set; anything else is AP. */
  workspaceType?: string | null;
  /** Query string, so `?view=receipts` highlights Goods receipts. */
  search?: string;
  /** Kept for call-site compatibility; the account control lives in the header. */
  userName?: string;
  onProfileClick?: () => void;
}) {
  const groups = navGroupsFor(workspaceType);
  const current = activeHref(groups, pathname, search);

  return (
    <aside className="sk-rail v3-rail" aria-label="Primary navigation">
      <div className="v3-rail-head">
        <div className="v3-brand">
          <span className="v3-brand-tile" aria-hidden="true">
            I
          </span>
          <span className="v3-brand-name">InvoiAI</span>
        </div>
        {/* The approved rail caption under the workspace name is the literal
            string "Current workspace" — the entity name is not repeated there. */}
        <WorkspaceSwitcher name={workspaceName} entity="Current workspace" onSwitch={onSwitchWorkspace} />
      </div>

      <nav className="v3-rail-nav" aria-label="Workspace">
        <span className="v3-rail-caption">Workspace</span>
        {groups.map((group) => {
          const ownsCurrent = group.items.some((item) => item.href === current);
          const single = group.items.length === 1 && group.items[0].label === group.heading;

          if (single) {
            const item = group.items[0];
            const active = current === item.href;
            return (
              <Link
                key={group.heading}
                href={item.href}
                className={`v3-nav-row${active ? " v3-nav-row--active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <IconTile name={navIcon(group.icon ?? item.icon)} size={28} tone={active ? "railActive" : "railQuiet"} />
                <span className="v3-nav-text">{group.heading}</span>
              </Link>
            );
          }

          const panelId = `v3-nav-${group.heading.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
          return (
            <details
              key={group.heading}
              className={`v3-nav-group${ownsCurrent ? " v3-nav-group--current" : ""}`}
              open={ownsCurrent}
            >
              {/* The approved rail draws no disclosure chevron: the open group
                  is signalled by its expanded children and the active pill. */}
              <summary className={`v3-nav-row v3-nav-row--parent${ownsCurrent ? " v3-nav-row--active" : ""}`}>
                <IconTile name={navIcon(group.icon ?? group.items[0].icon)} size={28} tone={ownsCurrent ? "railActive" : "railQuiet"} />
                <span className="v3-nav-text">{group.heading}</span>
              </summary>
              <div className="v3-nav-children" id={panelId}>
                {group.items.map((item) => {
                  const active = current === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`v3-nav-child${active ? " v3-nav-child--active" : ""}`}
                      aria-current={active ? "page" : undefined}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </details>
          );
        })}
      </nav>

      <div className="v3-rail-foot">
        {/* The approved rail carries one support destination. `/docs` is the
            only help surface that exists, so the pill points there and no
            unsupported destination is invented. */}
        <Link href="/docs" className="v3-rail-help">
          Help &amp; documentation
        </Link>
      </div>
    </aside>
  );
}

export default Sidebar;
