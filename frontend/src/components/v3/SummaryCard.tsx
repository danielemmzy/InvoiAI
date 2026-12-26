import Link from "next/link";
import type { ReactNode } from "react";
import { V3Icon, IconTile, type V3IconName, type V3IconTone } from "./icons";

export type SummaryTone = "info" | "warning" | "success" | "error" | "violet" | "neutral";

/** Semantic tone → the canonical tile tone (measured on HOME-01 / AP-01). */
const TONE_TILE: Record<SummaryTone, V3IconTone> = {
  info: "brand",
  warning: "amber",
  success: "teal",
  error: "rose",
  violet: "violet",
  neutral: "neutral",
};

/** Legacy icon names a caller may still pass, mapped onto the registry. */
const ICON_ALIAS: Record<string, V3IconName> = {
  description: "document",
  receipt_long: "document",
  assignment_late: "document",
  warning: "warning",
  rule: "warning",
  report_problem: "warning",
  schedule: "clock",
  pending_actions: "clock",
  autorenew: "clock",
  inventory_2: "cube",
  local_shipping: "cube",
  shopping_bag: "cube",
  verified: "check",
  check_circle: "check",
  account_balance: "wallet",
  account_balance_wallet: "wallet",
  payments: "wallet",
  home: "home",
  hub: "recon",
  swap_horiz: "recon",
  groups: "team",
  group: "team",
  business: "company",
  domain: "company",
  bar_chart: "chart",
  settings: "settings",
};

/** Resolve any icon string onto the one registry. */
function registryIcon(name?: string): V3IconName {
  if (!name) return "document";
  if (name in ICON_ALIAS) return ICON_ALIAS[name];
  return name as V3IconName;
}

/**
 * Canonical summary / KPI card — HOME-01 and AP-01.
 *
 * Approved composition (measured, 363×118 at the 1440 reference viewport):
 *
 *   [ 32px inset icon tile ]  Label
 *   Figure (30/32, tone-coloured, tabular)
 *   ▬▬▬▬ 40×4 accent rule                 View →
 *
 * `value` is a preformatted string. Money must already be formatted by the
 * caller's monetary helper; a missing or unsupported value renders the
 * unavailable marker (`—`) here rather than a zero.
 */
export function SummaryCard({
  label,
  value,
  tone = "info",
  icon,
  href,
  hrefLabel = "View",
  note,
  unavailable,
}: {
  label: string;
  value?: string | null;
  tone?: SummaryTone;
  /** Registry icon name (legacy Material names are mapped onto the registry). */
  icon?: string;
  href?: string;
  hrefLabel?: string;
  note?: string;
  /** True when the underlying data could not be read. */
  unavailable?: boolean;
}) {
  const shown = unavailable || value === null || value === undefined ? "—" : value;
  const glyph = registryIcon(icon);
  return (
    <article className="v3-summary-card" data-tone={tone}>
      <div className="v3-summary-card-head">
        <IconTile name={glyph} size={32} tone={TONE_TILE[tone]} />
        <span className="v3-summary-card-title">{label}</span>
      </div>
      <span className="v3-summary-card-figure">{shown}</span>
      <div className="v3-summary-card-foot">
        <span className="v3-summary-card-rule" aria-hidden="true" />
        {note ? <span className="v3-summary-card-note">{note}</span> : null}
        {href ? (
          <Link href={href} className="v3-summary-card-link">
            <span>{hrefLabel}</span>
            <V3Icon name="arrow-right" size="sm" />
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export default SummaryCard;

/** Rendered by pages that need the plain figure row of the mobile pair. */
export function SummaryCardSlot({ children }: { children: ReactNode }) {
  return <div className="v3-summary-grid">{children}</div>;
}
