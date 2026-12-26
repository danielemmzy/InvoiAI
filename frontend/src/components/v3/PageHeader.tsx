import type { ReactNode } from "react";

/**
 * Canonical page header (V3 primitive).
 *
 * Geometry from board AP-01: 30/38 page title in `--v3-fg-strong`, 16/24 muted
 * subtitle, action group right-aligned and 40px tall.
 *
 * The heading is a real `<h1>` — one per route — so the screen's accessible
 * name matches the board title and the header breadcrumb.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
  id = "v3-page-title",
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  /** Optional small overline; the approved boards carry none by default. */
  eyebrow?: string;
  id?: string;
}) {
  return (
    <div className="v3-page-head">
      <div className="v3-page-head-text">
        {eyebrow ? <span className="v3-label">{eyebrow}</span> : null}
        <h1 className="v3-page-title" id={id}>
          {title}
        </h1>
        {subtitle ? <p className="v3-page-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="v3-page-actions">{actions}</div> : null}
    </div>
  );
}

export default PageHeader;
