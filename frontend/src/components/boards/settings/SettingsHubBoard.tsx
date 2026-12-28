"use client";

/**
 * SET-01 — Settings hub.
 *
 * Approved board (Premium V3 Screen Review p37 lower, `Settings / Company`):
 * heading + "Manage companies" action, six summary tiles, footer actions
 * `Manage companies` and `Open selected section`.
 *
 * The hub is navigation only. Each tile names a real destination that exists
 * in this build; no tile asserts data.
 */

import Link from "next/link";
import { SummaryCard, type SummaryTone } from "@/components/v3";
import { BoardFooter, BoardPage } from "@/components/boards/BoardKit";

type Tile = {
  href: string;
  title: string;
  description: string;
  icon: string;
  tone: SummaryTone;
};

const TILES: Tile[] = [
  { href: "/dashboard/settings/account", title: "Profile & security", description: "Your password, MFA, preferences", icon: "team", tone: "info" },
  { href: "/dashboard/settings/organization", title: "Company details", description: "Legal organization, currency, locale", icon: "company", tone: "violet" },
  { href: "/dashboard/settings/organization-access", title: "Team & access", description: "Members, invitations, roles", icon: "team", tone: "success" },
  { href: "/dashboard/settings/ap-rules", title: "Approval rules", description: "Approval thresholds and routing", icon: "check", tone: "warning" },
  { href: "/dashboard/settings/accounting", title: "Accounting & intake", description: "Accounts, default intake settings", icon: "document", tone: "info" },
  { href: "/dashboard/settings/integrations", title: "Integrations & billing", description: "Connections, plan, usage", icon: "wallet", tone: "success" },
];

export default function SettingsHubBoard() {
  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Settings hub</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
        <div className="v3-page-actions">
          <Link href="/workspace/companies" className="v3-btn v3-btn--primary">Manage companies</Link>
        </div>
      </div>

      <div className="v3-summary-grid">
        {TILES.map((tile) => (
          <SummaryCard
            key={tile.href}
            label={tile.title}
            value={tile.description}
            tone={tile.tone}
            icon={tile.icon}
            href={tile.href}
            hrefLabel="View"
          />
        ))}
      </div>

      <BoardFooter>
        <Link href="/workspace/companies" className="v3-btn v3-btn--secondary v3-board-footer-btn">
          Manage companies
        </Link>
        <Link href="/dashboard/settings/organization" className="v3-btn v3-btn--primary v3-board-footer-btn">
          Open selected section
        </Link>
      </BoardFooter>
    </BoardPage>
  );
}
