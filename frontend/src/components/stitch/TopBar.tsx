"use client";

import Link from "next/link";
import GlobalSearch from "./GlobalSearch";
import ProfileMenu from "./ProfileMenu";
import { initialsOf } from "./nav";

/**
 * Desktop header: one search field, one documents shortcut and the account
 * control. The workspace is shown in the sidebar only — never duplicated here.
 *
 * Geometry from Kevin's Desktop Navigation Side by Side revision: 64px white
 * bar with a `#dde5f2` bottom rule, a 302×38 search field at x=23 inside the
 * content area, a 38×38 shortcut and a 30×30 initials control on the right.
 */
export function TopBar({
  userMenuOpen,
  onToggleProfile,
  userName,
  userRole,
}: {
  userMenuOpen: boolean;
  onToggleProfile: () => void;
  userName: string;
  userRole: string;
}) {
  return (
    <header className="sk-topbar">
      <div className="sk-topbar-inner">
        <GlobalSearch />
        <div className="sk-topbar-right">
          <Link href="/dashboard/history" className="sk-topbar-action" aria-label="Documents">
            <span aria-hidden="true" className="sk-i sk-i-18">description</span>
          </Link>
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="sk-topbar-avatar"
              aria-label="Account menu"
              aria-expanded={userMenuOpen}
              onClick={onToggleProfile}
            >
              {initialsOf(userName) || "AP"}
            </button>
            {userMenuOpen ? <ProfileMenu userName={userName} userRole={userRole} onClose={onToggleProfile} /> : null}
          </div>
        </div>
      </div>
    </header>
  );
}

export default TopBar;
