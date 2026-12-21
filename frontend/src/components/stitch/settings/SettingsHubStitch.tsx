"use client";

/**
 * Settings hub — a landing of category tiles.
 *
 * Transcribed from the approved Stitch frame `a7cd9d04d5604e1a83dc4bd1b3d7e522`
 * ("Settings"): page header, then a single/two-column grid of opaque white
 * cards, each an anchor with an icon tile, title, description and an
 * "Open →" footer separated by a hairline rule.
 *
 * Every destination is a real, existing surface:
 *   account        -> account/profile settings view
 *   organization   -> the comprehensive organization settings form
 *   team           -> organization access & invitations
 *   rules          -> AP approval rules
 *   chart-of-accounts -> accounting / GL coding
 *   integrations   -> /integrations
 *   billing        -> /dashboard/billing
 * No card invents data; the hub is navigation only.
 */

import Link from "next/link";
import "@/app/stitch-features.css";

type Tile = {
  href: string;
  title: string;
  description: string;
  icon: string;
};

const TILES: Tile[] = [
  {
    href: "/dashboard/settings/organization?section=account",
    title: "Account Settings",
    description:
      "Update your personal profile, password, multi-factor authentication, and notification preferences.",
    icon: "manage_accounts",
  },
  {
    href: "/dashboard/settings/organization?section=general",
    title: "Organization Settings",
    description:
      "Configure legal entities, fiscal calendar, base currency, tax IDs, and company-wide defaults.",
    icon: "domain",
  },
  {
    href: "/dashboard/settings/organization-access",
    title: "Team & Access",
    description:
      "Manage AP specialists, controllers, role-based permissions, and SAML/SSO directory access.",
    icon: "group",
  },
  {
    href: "/dashboard/settings/ap-rules",
    title: "AP Rules & Approval Limits",
    description:
      "Define 2-way/3-way matching tolerances, automated routing workflows, and threshold approval tiers.",
    icon: "gavel",
  },
  {
    href: "/dashboard/settings/accounting",
    title: "Chart of Accounts",
    description:
      "Maintain GL codes, cost centers, department dimensions, and automated line-item coding rules.",
    icon: "account_tree",
  },
  {
    href: "/integrations",
    title: "Integrations",
    description:
      "Manage ERP connections (NetSuite, SAP, Workday), payment rails, email ingestion, and webhooks.",
    icon: "hub",
  },
  {
    href: "/dashboard/billing",
    title: "Billing & Usage",
    description:
      "Review your enterprise subscription plan, monthly invoice processing volume, and payment methods.",
    icon: "credit_card",
  },
];

function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>
      {name}
    </span>
  );
}

export default function SettingsHubStitch() {
  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {/* Page header */}
          <div className="mb-8">
            <h1 className="text-headline-lg font-headline-lg text-on-surface">Settings</h1>
            <p className="text-body-md font-body-md text-text-secondary mt-1.5">
              Manage your account, organization, AP governance, and connected systems.
            </p>
          </div>

          {/* Category tiles */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {TILES.map((tile) => (
              <Link
                key={tile.href}
                href={tile.href}
                className="group bg-surface-white border border-border-subtle rounded-xl p-6 shadow-sm hover:border-border-strong hover:bg-surface-container-low/30 transition-all duration-150 flex flex-col justify-between focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 rounded-lg bg-primary-fixed/60 text-primary flex items-center justify-center shrink-0">
                    <Icon name={tile.icon} className="text-[24px]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-title-md font-title-md text-on-surface">{tile.title}</h2>
                    <p className="text-body-md font-body-md text-text-secondary mt-1">
                      {tile.description}
                    </p>
                  </div>
                </div>
                <div className="mt-5 pt-4 border-t border-border-subtle flex items-center justify-between">
                  <span className="text-label-md font-label-md text-primary font-semibold group-hover:underline">
                    Open
                  </span>
                  <Icon
                    name="arrow_forward"
                    className="text-[18px] text-primary group-hover:translate-x-0.5 transition-transform"
                  />
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
