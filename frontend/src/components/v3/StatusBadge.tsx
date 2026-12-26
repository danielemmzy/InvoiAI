import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "error" | "violet";

/**
 * Canonical status badge (board AP-01 `Needs review` pill): rounded-full,
 * 13px/18px, 600 weight, 3px × 10px padding, tone from `--v3-*-bg/fg`.
 *
 * `label` must be the exact text the board shows; colour is never the only
 * signal, so the pill always carries its own words.
 */
export function StatusBadge({
  tone = "neutral",
  children,
  icon,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <span className={`v3-badge v3-badge--${tone}`}>
      {icon ? (
        <span aria-hidden="true" className="sk-i sk-i-14">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}

export default StatusBadge;
