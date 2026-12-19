/**
 * Frame registry — approved Stitch frames this suite can verify frame-to-frame.
 *
 * Every entry pins the reference artefact identity (screen id + image SHA-256),
 * the application route, the target UI state and the capture geometry. The
 * reference is rendered from its own approved HTML at the same CSS viewport and
 * device scale factor as the application, so both screenshots land on the same
 * native pixel grid and neither image is ever resized before comparison.
 */

export const REFERENCE_ROOT = "/home/developer/stitch-recovery/screens";

/** Reference captures are 2.5x their CSS layout width (3200 / 1280). */
export const REFERENCE_SCALE = 2.5;

export const frames = [
  {
    slug: "wq-invoices-desktop",
    family: "Work Queue",
    state: "Invoices — default",
    reference: "e3f66fbb70324045addf905e43105772",
    referenceImage: "e3f66fbb70324045addf905e43105772.jpg",
    route: "/dashboard/work-queue?view=invoices",
    authed: true,
    viewport: { width: 1280, height: 1166 },
    geometry: [
      ["rail", "aside", ".sk-rail"],
      ["topbar", "header", ".sk-topbar-inner"],
      ["main", "main", "main.sk-main"],
      ["page-header", "main > div", ".sk-page-head"],
    ],
  },
  {
    slug: "wq-exceptions-desktop",
    family: "Work Queue",
    state: "Exceptions — default",
    reference: "f2fe2a54e916453f80744cff4235c4a0",
    referenceImage: "f2fe2a54e916453f80744cff4235c4a0.jpg",
    route: "/dashboard/work-queue?view=exceptions",
    authed: true,
    viewport: { width: 1280, height: 1260 },
    geometry: [
      ["rail", "aside", ".sk-rail"],
      ["topbar", "header", ".sk-topbar-inner"],
      ["main", "main", "main.sk-main"],
      ["page-header", "main > div", ".sk-page-head"],
    ],
  },
  {
    slug: "wq-approvals-desktop",
    family: "Work Queue",
    state: "Approvals — default",
    reference: "2e7707f1ead54b0b979e9fe2cfbdc5d0",
    referenceImage: "2e7707f1ead54b0b979e9fe2cfbdc5d0.jpg",
    route: "/dashboard/work-queue?view=approvals",
    authed: true,
    viewport: { width: 1280, height: 1293 },
    geometry: [
      ["rail", "aside", ".sk-rail"],
      ["topbar", "header", ".sk-topbar-inner"],
      ["main", "main", "main.sk-main"],
      ["page-header", "main > div", ".sk-page-head"],
    ],
  },
  {
    slug: "wq-invoices-mobile",
    family: "Work Queue",
    state: "Invoices — mobile",
    reference: "b82bcae928a84c7e95db4df053abbcce",
    referenceImage: "b82bcae928a84c7e95db4df053abbcce.png",
    route: "/dashboard/work-queue?view=invoices",
    authed: true,
    scale: 2,
    viewport: { width: 390, height: 1041 },
    geometry: [],
  },
  {
    slug: "wq-exceptions-mobile",
    family: "Work Queue",
    state: "Exceptions — mobile",
    reference: "93300ed6faea440c8a13e3ca15b12d3b",
    referenceImage: "93300ed6faea440c8a13e3ca15b12d3b.png",
    route: "/dashboard/work-queue?view=exceptions",
    authed: true,
    scale: 2,
    viewport: { width: 390, height: 936 },
    geometry: [],
  },
  {
    slug: "wq-approvals-mobile",
    family: "Work Queue",
    state: "Approvals — mobile",
    reference: "57fdf63ed09f48478aa477a3abce2519",
    referenceImage: "57fdf63ed09f48478aa477a3abce2519.png",
    route: "/dashboard/work-queue?view=approvals",
    authed: true,
    scale: 2,
    viewport: { width: 390, height: 1158 },
    geometry: [],
  },
];

export function frameBySlug(slug) {
  const frame = frames.find((entry) => entry.slug === slug);
  if (!frame) throw new Error(`Unknown frame: ${slug}`);
  return frame;
}
