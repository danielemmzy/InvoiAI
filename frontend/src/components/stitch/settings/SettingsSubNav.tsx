"use client";

/**
 * Settings sub-navigation shared by the General Settings sections
 * (`/dashboard/settings/organization?section=…`).
 *
 * Transcribed from the approved frame `0026d4946a03468397458a35771f2971`
 * ("General Settings: Account"): a white card with a hairline border, seven
 * rows; the active row carries the filled icon, the primary tint and the
 * 1.5 px primary dot.
 *
 * The seven labels are the reference's own labels and each one resolves to a
 * live surface — the same seven destinations the approved settings hub offers,
 * so the two screens cannot drift:
 *   Account            personal profile / security
 *   Organization       legal entity, currency, fiscal calendar
 *   Team & Access      members, invitations, approval groups
 *   AP Rules & Limits  signing authority and routing
 *   Chart of Accounts  GL codes and ERP sync
 *   Integrations       ERP and payment connections
 *   Billing            plan, usage and invoices
 */

import Link from "next/link";
import { Icon } from "@/components/stitch/payments/payment-ui";

export type SettingsSection = "account" | "general" | "team";

type Item = { id: string; label: string; icon: string; href: string };

const ITEMS: Item[] = [
  { id: "account", label: "Account", icon: "person", href: "/dashboard/settings/organization?section=account" },
  { id: "general", label: "Organization", icon: "apartment", href: "/dashboard/settings/organization?section=general" },
  { id: "team", label: "Team & Access", icon: "group", href: "/dashboard/settings/organization?section=team" },
  { id: "ap-rules", label: "AP Rules & Limits", icon: "gavel", href: "/dashboard/settings/ap-rules" },
  { id: "chart-of-accounts", label: "Chart of Accounts", icon: "account_tree", href: "/dashboard/settings/accounting" },
  { id: "integrations", label: "Integrations", icon: "sync_alt", href: "/integrations" },
  { id: "billing", label: "Billing", icon: "payments", href: "/dashboard/billing" },
];

export default function SettingsSubNav({ active }: { active: SettingsSection }) {
  return (
    <aside className="col-span-12 lg:col-span-3 bg-surface-white border border-border-subtle rounded-2xl p-2 shadow-sm">
      <nav aria-label="Settings Sections" className="flex flex-col gap-1">
        {ITEMS.map((item) => {
          if (item.id === active) {
            return (
              <span
                key={item.id}
                aria-current="page"
                className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-surface-container-low text-primary font-semibold text-label-md font-label-md"
              >
                <span className="flex items-center gap-2.5">
                  <Icon name={item.icon} className="text-[18px] [font-variation-settings:'FILL'_1]" />
                  <span>{item.label}</span>
                </span>
                <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-primary" />
              </span>
            );
          }
          return (
            <Link
              key={item.id}
              href={item.href}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-text-secondary font-medium text-label-md font-label-md hover:bg-surface-container-low hover:text-on-surface transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-primary-container"
            >
              <Icon name={item.icon} className="text-[18px]" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

/** Page header shared by the three sections: breadcrumb, title, one-line purpose. */
export function SettingsPageHeader({
  crumbs,
  description,
  title = "General Settings",
}: {
  crumbs: string[];
  description: string;
  /**
   * Page title. Defaults to the legacy wording for the settings screens the
   * approved boards have not re-titled; a board-backed screen passes its own
   * approved title (board SET-04 is "Company details").
   */
  title?: string;
}) {
  return (
    <div className="mb-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-body-sm font-body-sm text-text-secondary mb-1">
        {crumbs.map((crumb, index) => (
          <span key={crumb} className="flex items-center gap-2">
            {index > 0 ? <Icon name="chevron_right" className="text-[14px]" /> : null}
            <span className={index === crumbs.length - 1 ? "text-on-surface font-medium" : undefined}>{crumb}</span>
          </span>
        ))}
      </nav>
      <h1 className="text-headline-md font-headline-md text-on-surface">{title}</h1>
      <p className="text-body-md font-body-md text-text-secondary mt-1">{description}</p>
    </div>
  );
}
