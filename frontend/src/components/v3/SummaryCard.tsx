import Link from "next/link";
import type { ReactNode } from "react";

export type SummaryTone = "info" | "warning" | "success" | "error" | "violet" | "neutral";

/**
 * Canonical summary / KPI card — board AP-01: icon tile + label on one row,
 * a 26/32 tabular figure, then a `View →` link on the right.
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
  icon?: ReactNode;
  href?: string;
  hrefLabel?: string;
  note?: string;
  /** True when the underlying data could not be read. */
  unavailable?: boolean;
}) {
  const shown = unavailable || value === null || value === undefined ? "—" : value;
  return (
    <article className="v3-summary-card">
      <div className="v3-summary-card-head">
        {icon ? (
          <span className={`v3-badge v3-badge--${tone}`} aria-hidden="true" style={{ width: 32, height: 32, padding: 0, justifyContent: "center" }}>
            <span className="sk-i sk-i-18">{icon}</span>
          </span>
        ) : null}
        <span className="v3-summary-card-title">{label}</span>
      </div>
      <span className="v3-summary-card-figure">{shown}</span>
      <div className="v3-summary-card-foot">
        <span className="v3-hint">{unavailable ? "Not available" : (note ?? "")}</span>
        {href ? (
          <Link href={href} className="v3-summary-card-link">
            {hrefLabel} →
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export default SummaryCard;
