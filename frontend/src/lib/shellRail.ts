/**
 * Rail width per route family (approved desktop frames).
 *
 * The approved Stitch desktop frames are not drawn on one rail width: Work
 * Queue, Payments, Integrations, AP Aging and AP Rules use 256px, Settings,
 * Billing and AP Insights use 240px, and the Team frames use 288px. FreePi 1
 * originally took the width from each page's own shell mount; after Batch V
 * mounts the shell once, the layout asks this module instead, so a route cannot
 * drift from the frame it implements and no page re-mounts a shell to get its
 * width.
 *
 * The table is explicit rather than derived: the widths are measured from the
 * frames, and a new route must state which frame it implements instead of
 * inheriting a default that may be wrong.
 */

export type ShellRail = 240 | 256 | 288;

/** Routes whose approved frame uses a rail that is not the 256px default. */
const RAIL_BY_ROUTE: ReadonlyArray<readonly [string, ShellRail]> = [
  ["/dashboard/settings/organization-access", 288],
  ["/dashboard/settings/organization", 240],
  ["/dashboard/settings/accounting", 240],
  ["/dashboard/settings", 240],
  // Two settings children are their own 256px families in the approved frames:
  // the AP Rules screen and the intake settings screen. Without these entries
  // the 240px Settings parent would win on prefix and the rail would drift.
  ["/dashboard/settings/ap-rules", 256],
  ["/dashboard/settings/intake", 256],
  ["/dashboard/billing", 240],
  ["/dashboard/insights", 240],
];

export const DEFAULT_SHELL_RAIL: ShellRail = 256;

/**
 * Longest-prefix match, so `/dashboard/settings/organization-access` (288) wins
 * over `/dashboard/settings` (240) and `/dashboard/settings/accounting/anything`
 * keeps its 240px frame. Children that are their own family (AP Rules, intake
 * settings) are listed explicitly so a parent never inherits down onto them.
 */
export function railForPath(pathname: string | null | undefined): ShellRail {
  if (!pathname) return DEFAULT_SHELL_RAIL;
  let best: { route: string; rail: ShellRail } | null = null;
  for (const [route, rail] of RAIL_BY_ROUTE) {
    const matches = pathname === route || pathname.startsWith(`${route}/`);
    if (!matches) continue;
    if (!best || route.length > best.route.length) best = { route, rail };
  }
  return best?.rail ?? DEFAULT_SHELL_RAIL;
}
