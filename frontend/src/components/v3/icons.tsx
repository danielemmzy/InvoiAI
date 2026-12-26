/**
 * INVOIAI V3 — CANONICAL ICON REGISTRY (single source of truth)
 *
 * One registry, one drawing grid, one stroke. Every glyph is a 24×24 outlined
 * SVG with 1.75 stroke, round caps and round joins, drawn in `currentColor`.
 * Colours, tile backgrounds and active/inactive variants come from the design
 * tokens (`src/styles/v3-tokens.css`) — never from a hard-coded hex here.
 *
 * The shapes are transcribed from the approved Premium V3 Screen Review
 * (sha256 1feb7a49…5046fb7) boards HOME-01, AP-01, AP-03, SET-04 and SET-05.
 *
 * Rules
 * ---
 * - Pages and shell components import `V3Icon` from `@/components/v3`; no page
 *   writes its own `<svg>`, emoji, unicode arrow or Material Symbols ligature
 *   for a Batch 1 surface.
 * - Sizes: sm 16, md 18, lg 20 — the three sizes measured in the boards.
 * - A glyph is stroked, never filled, except where `filled` variants are
 *   declared below (the active icon tile inverts colour, not geometry).
 * - Aliases are explicit: `alerts` is the same drawing as `warning`.
 */

import type { CSSProperties, SVGProps } from "react";

/** Structural description of one registry glyph. */
export type V3IconName =
  | "document"
  | "warning"
  | "alerts"
  | "clock"
  | "cube"
  | "wallet"
  | "home"
  | "recon"
  | "team"
  | "company"
  | "search"
  | "ellipsis"
  | "check"
  | "chevron-down"
  | "chevron-right"
  | "arrow-right"
  | "calendar"
  | "filter"
  | "chart"
  | "settings";

type Glyph = {
  /** Short description used in the registry document and a11y fallbacks. */
  description: string;
  /** Path data drawn with stroke only. */
  stroke: string[];
  /** Optional dots drawn with a round cap (keeps the stroke grammar). */
  dots?: string[];
};

/**
 * The registry. Order is stable and alphabetical-adjacent so a diff is legible.
 * Every entry is drawn inside the same 24×24 box with the same 2px safe inset.
 */
export const ICON_REGISTRY: Record<V3IconName, Glyph> = {
  document: {
    description: "Invoice / document record with a folded corner and two lines",
    stroke: [
      "M13.6 3.2H8.2A2.2 2.2 0 0 0 6 5.4v13.2a2.2 2.2 0 0 0 2.2 2.2h7.6a2.2 2.2 0 0 0 2.2-2.2V7.4L13.6 3.2Z",
      "M13.4 3.4v4.2h4.4",
      "M9 12.6h6",
      "M9 16.4h3.8",
    ],
  },
  warning: {
    description: "Exclamation inside an outlined triangle",
    stroke: ["M12 4.4 3.9 18.2a1 1 0 0 0 .87 1.5h14.46a1 1 0 0 0 .87-1.5L12 4.4Z", "M12 10.2v4.2"],
    dots: ["M12 17.1h.01"],
  },
  alerts: {
    description: "Header alerts tile — the warning triangle (alias of `warning`)",
    stroke: ["M12 4.4 3.9 18.2a1 1 0 0 0 .87 1.5h14.46a1 1 0 0 0 .87-1.5L12 4.4Z", "M12 10.2v4.2"],
    dots: ["M12 17.1h.01"],
  },
  clock: {
    description: "Clock with hands at a quarter past",
    stroke: ["M20.6 12a8.6 8.6 0 1 1-17.2 0 8.6 8.6 0 0 1 17.2 0Z", "M12 7.4V12l3.1 1.9"],
  },
  cube: {
    description: "Parcel / cube with a split top face — receipts and procurement",
    stroke: [
      "M20.6 8.4 12 3.4 3.4 8.4v7.2L12 20.6l8.6-5V8.4Z",
      "M3.4 8.4 12 13.4l8.6-5",
      "M12 13.4v7.2",
    ],
  },
  wallet: {
    description: "Wallet with a clasp — approved unpaid balance",
    stroke: [
      "M3.4 8.6A2.6 2.6 0 0 1 6 6h12a2.6 2.6 0 0 1 2.6 2.6v6.8A2.6 2.6 0 0 1 18 18H6a2.6 2.6 0 0 1-2.6-2.6V8.6Z",
      "M20.6 10.8h-3.8a1.6 1.6 0 0 0 0 3.2h3.8",
    ],
  },
  home: {
    description: "House with a door — Overview / Home",
    stroke: [
      "M3.6 10.4 12 3.6l8.4 6.8v8.4a1.6 1.6 0 0 1-1.6 1.6h-3.3v-5.1H8.5v5.1H5.2a1.6 1.6 0 0 1-1.6-1.6v-8.4Z",
    ],
  },
  recon: {
    description: "Two opposing arrows — reconciliation / Recon",
    stroke: [
      "M3.6 9.2h13.2",
      "M13.6 5.8 16.8 9.2l-3.2 3.4",
      "M20.4 14.8H7.2",
      "M10.4 11.4 7.2 14.8l3.2 3.4",
    ],
  },
  team: {
    description: "Two people — team and access tile",
    stroke: [
      "M12.4 9a2.9 2.9 0 1 1-5.8 0 2.9 2.9 0 0 1 5.8 0Z",
      "M3.8 19.6c0-3 2.7-5 5.6-5s5.6 2 5.6 5",
      "M15.9 6.6a2.1 2.1 0 1 1 2.6 3.4",
      "M17 14.4c2.1.5 3.6 2.3 3.6 4.6",
    ],
  },
  company: {
    description: "Two building volumes — company details and the workspace switcher",
    stroke: [
      "M4.2 20.4V6.6A1.4 1.4 0 0 1 5.6 5.2h6.2a1.4 1.4 0 0 1 1.4 1.4v13.8",
      "M13.2 10.6h4.6a1.4 1.4 0 0 1 1.4 1.4v8.4",
      "M3 20.4h18",
      "M7.4 9h2.6M7.4 12.6h2.6M7.4 16.2h2.6",
    ],
  },
  search: {
    description: "Magnifier",
    stroke: ["M17.4 11a6.4 6.4 0 1 1-12.8 0 6.4 6.4 0 0 1 12.8 0Z", "M15.6 15.6 20.2 20.2"],
  },
  ellipsis: {
    description: "Three horizontal dots — the More destination",
    stroke: [],
    dots: ["M6.2 12h.01", "M12 12h.01", "M17.8 12h.01"],
  },
  check: {
    description: "Tick — an approval already decided",
    stroke: ["M4.6 12.8 9.4 17.6 19.4 6.6"],
  },
  "chevron-down": {
    description: "Chevron used by every select, dropdown and disclosure",
    stroke: ["M6.8 9.6 12 14.8l5.2-5.2"],
  },
  "chevron-right": {
    description: "Row-level affordance (Open ›)",
    stroke: ["M9.6 6.8 14.8 12l-5.2 5.2"],
  },
  "arrow-right": {
    description: "Inline link arrow (View →)",
    stroke: ["M4.6 12h14.2", "M13.4 6.6 18.8 12l-5.4 5.4"],
  },
  calendar: {
    description: "Calendar — the date range filter",
    stroke: ["M3.6 6.2h16.8v13.2H3.6z", "M3.6 10.4h16.8", "M8.2 3.4v4.2M15.8 3.4v4.2"],
  },
  filter: {
    description: "Funnel — status / assignee filters",
    stroke: ["M4 6.2h16l-6.2 7.1v5.2l-3.6-2.1v-3.1L4 6.2Z"],
  },
  chart: {
    description: "Three columns — Reports",
    stroke: ["M5.4 20V12.4", "M12 20V4.6", "M18.6 20v-5.6"],
  },
  settings: {
    description: "Gear — Settings",
    stroke: [
      "M15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0Z",
      "M19.3 14.9a1.5 1.5 0 0 0 .3 1.7l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.5 1.5 0 0 0-1.7-.3 1.5 1.5 0 0 0-.9 1.4v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.5 1.5 0 0 0-1-1.4 1.5 1.5 0 0 0-1.7.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.5 1.5 0 0 0 .3-1.7 1.5 1.5 0 0 0-1.4-.9h-.2a1.9 1.9 0 1 1 0-3.8h.1a1.5 1.5 0 0 0 1.4-1 1.5 1.5 0 0 0-.3-1.7l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4v-.2a1.9 1.9 0 1 1 3.8 0v.1a1.5 1.5 0 0 0 .9 1.4 1.5 1.5 0 0 0 1.7-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.5 1.5 0 0 0-.3 1.7v.1a1.5 1.5 0 0 0 1.4.9h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.5 1.5 0 0 0-1.4.9Z",
    ],
  },
};

/** The three measured icon sizes. No surface picks a fourth. */
export const ICON_SIZE = { sm: 16, md: 18, lg: 20, xl: 24 } as const;
export type V3IconSize = keyof typeof ICON_SIZE;

const STROKE = 1.75;
const DOT_STROKE = 2.3;

export type V3IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: V3IconName;
  /** Size token; defaults to `md` (18px). */
  size?: V3IconSize | number;
  /** Decorative by default — set this to expose a name to assistive tech. */
  label?: string;
};

/**
 * The one icon component for V3 surfaces.
 *
 * Renders a 24×24 outlined glyph at the requested size, inheriting colour from
 * the containing tile. Geometry never changes between the active and inactive
 * states — the tile background and the ink token do.
 */
export function V3Icon({ name, size = "md", label, style, ...rest }: V3IconProps) {
  const glyph = ICON_REGISTRY[name];
  if (!glyph) return null;
  const px = typeof size === "number" ? size : ICON_SIZE[size];
  const dims: CSSProperties = { width: px, height: px, flexShrink: 0, display: "block" };
  return (
    <svg
      viewBox="0 0 24 24"
      width={px}
      height={px}
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      style={{ ...dims, ...style }}
      {...rest}
    >
      {glyph.stroke.map((d) => (
        <path key={d} d={d} />
      ))}
      {glyph.dots?.map((d) => (
        <path key={d} d={d} strokeWidth={DOT_STROKE} />
      ))}
    </svg>
  );
}

/** The semantic tones a tile can carry — measured from the HOME-01 / AP-01 cards. */
export type V3IconTone =
  | "brand"
  | "teal"
  | "amber"
  | "rose"
  | "violet"
  | "neutral"
  | "onBrand"
  | "railQuiet"
  | "railActive";

export type V3IconTileProps = {
  name: V3IconName;
  /** Tile size in px. Approved sizes: 28 (nav), 32 (card), 40 (mobile header), 44 (header action). */
  size?: number;
  tone?: V3IconTone;
  /** Corner radius override; defaults to size * 0.3 (10px at 32). */
  radius?: number;
  label?: string;
};

const TILE_RADIUS: Record<V3IconTone, string> = {
  brand: "var(--v3-icon-tile-brand-bg)",
  teal: "var(--v3-icon-tile-teal-bg)",
  amber: "var(--v3-icon-tile-amber-bg)",
  rose: "var(--v3-icon-tile-rose-bg)",
  violet: "var(--v3-icon-tile-violet-bg)",
  neutral: "var(--v3-icon-tile-neutral-bg)",
  onBrand: "var(--v3-icon-tile-onbrand-bg)",
  railQuiet: "var(--v3-icon-tile-rail-bg)",
  railActive: "var(--v3-icon-tile-rail-active-bg)",
};
const TILE_INK: Record<V3IconTone, string> = {
  brand: "var(--v3-icon-tile-brand-fg)",
  teal: "var(--v3-icon-tile-teal-fg)",
  amber: "var(--v3-icon-tile-amber-fg)",
  rose: "var(--v3-icon-tile-rose-fg)",
  violet: "var(--v3-icon-tile-violet-fg)",
  neutral: "var(--v3-icon-tile-neutral-fg)",
  onBrand: "var(--v3-icon-tile-onbrand-fg)",
  railQuiet: "var(--v3-icon-tile-rail-fg)",
  railActive: "var(--v3-icon-tile-rail-active-fg)",
};

/**
 * The canonical inset icon tile: a tinted square that carries one glyph.
 *
 * Active/inactive is a tone swap (`brand` ↔ `onBrand` on the blue pill), never
 * a different glyph — so a destination keeps one shape everywhere.
 */
export function IconTile({ name, size = 32, tone = "brand", radius, label }: V3IconTileProps) {
  const r = radius ?? Math.round(size * 0.3125);
  return (
    <span
      className={`v3-icon-tile v3-icon-tile--${tone}`}
      style={{
        width: size,
        height: size,
        borderRadius: r,
        background: TILE_RADIUS[tone],
        color: TILE_INK[tone],
      }}
    >
      <V3Icon name={name} size={size >= 40 ? "xl" : size >= 32 ? "lg" : "md"} label={label} />
    </span>
  );
}

export default V3Icon;
