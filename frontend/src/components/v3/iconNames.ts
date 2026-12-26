/**
 * INVOIAI V3 — canonical icon names (the plain-TS half of the registry).
 *
 * `icons.tsx` holds the drawings; this file holds only the names so that plain
 * module code (for example the shell navigation model) can validate an icon
 * without importing JSX, and so `node --test` can resolve it.
 *
 * Single source of truth: `ICON_REGISTRY` in `icons.tsx` is typed
 * `Record<V3IconName, Glyph>`, so a name added here must have a drawing there.
 */
export const ICON_NAMES = [
  "document",
  "warning",
  "alerts",
  "clock",
  "cube",
  "wallet",
  "home",
  "recon",
  "team",
  "company",
  "search",
  "ellipsis",
  "check",
  "chevron-down",
  "chevron-right",
  "arrow-right",
  "calendar",
  "filter",
  "chart",
  "settings",
] as const;

export type V3IconName = (typeof ICON_NAMES)[number];

/** Runtime membership set for name validation. */
export const ICON_NAME_SET: ReadonlySet<string> = new Set<string>(ICON_NAMES);
