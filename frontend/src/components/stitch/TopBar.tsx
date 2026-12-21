"use client";

import GlobalSearch from "./GlobalSearch";
import ProfileMenu from "./ProfileMenu";
import { currencyLabel } from "./nav";

/**
 * Desktop header: one search field, reporting/period context, and the profile
 * control. The workspace is shown in the sidebar only — never duplicated here.
 */
export function TopBar({
  userMenuOpen,
  onToggleProfile,
  userName,
  userRole,
  reportingCurrency,
}: {
  userMenuOpen: boolean;
  onToggleProfile: () => void;
  userName: string;
  userRole: string;
  reportingCurrency?: string;
}) {
  return (
    <header className="sk-topbar">
      <div className="sk-topbar-inner">
        <GlobalSearch />
        <div className="sk-topbar-right">
          <div className="sk-meta-pill">
            <span aria-hidden="true" className="sk-i">payments</span>
            <span>Reporting: {currencyLabel(reportingCurrency)}</span>
          </div>
          <div className="sk-meta-pill">
            <span aria-hidden="true" className="sk-i">calendar_today</span>
            <span>Period: All time</span>
          </div>
          <div className="sk-divider-v" />
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="sk-icon-btn"
              aria-label="Account menu"
              aria-expanded={userMenuOpen}
              onClick={onToggleProfile}
            >
              <span className="sk-avatar-sm">
                <span aria-hidden="true" className="sk-i">person</span>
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
