"use client";

import Link from "next/link";
import GlobalSearch from "./GlobalSearch";
import ProfileMenu from "./ProfileMenu";
import { NavBreadcrumbs } from "./Breadcrumbs";
import { V3Icon } from "@/components/v3/icons";

/**
 * Canonical V3 header — one header for every authenticated screen.
 *
 * Approved geometry (board AP-01, 1440×900):
 *   68px white bar, 1px `--v3-border` rule
 *   breadcrumb at 32px from the rail edge, 14px `--v3-fg-muted`
 *   272×40 search field, 28px icon tile inside it
 *   44×44 alerts tile + 44×44 team tile
 *   `My account ⌄` pill, 40px tall
 *
 * The workspace identity stays in the rail; the header never duplicates it.
 */
export function TopBar({
  userMenuOpen,
  onToggleProfile,
  userName,
  userRole,
  search,
}: {
  userMenuOpen: boolean;
  onToggleProfile: () => void;
  userName: string;
  userRole: string;
  /** Query string, so a query-scoped destination names the right crumb. */
  search?: string;
}) {
  return (
    <header className="v3-topbar">
      <div className="v3-topbar-inner">
        <NavBreadcrumbs search={search} />

        <div className="v3-topbar-right">
          <GlobalSearch />
          <Link
            href="/dashboard/work-queue?tab=exceptions"
            className="v3-hdr-btn"
            aria-label="Exceptions needing attention"
          >
            <V3Icon name="alerts" size="lg" />
          </Link>
          <Link href="/dashboard/settings/organization-access" className="v3-hdr-btn v3-hdr-btn--mint" aria-label="Team & access">
            <V3Icon name="team" size="lg" />
          </Link>
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="v3-account"
              aria-label={`My account, ${userName}`}
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              onClick={onToggleProfile}
            >
              <span>My account</span>
              <span className="v3-account-caret" aria-hidden="true">
                <V3Icon name="chevron-down" size="sm" />
              </span>
            </button>
            {userMenuOpen ? <ProfileMenu userName={userName} userRole={userRole} onClose={onToggleProfile} /> : null}
          </div>
        </div>
      </div>
    </header>
  );
}

export default TopBar;
