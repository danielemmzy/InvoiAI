#!/usr/bin/env node
/**
 * Build the canonical 98-board visual register from the approved reference PDF.
 *
 * The corrected model (26 Dec 2026, FreePi 1):
 *
 *   The Premium V3 Screen Review PDF has 51 pages. Pages 2..50 are the 49
 *   content pages. EVERY content page carries TWO desktop boards with two
 *   DIFFERENT board codes (top panel + lower panel) — they are not two states
 *   of one board.
 *
 *   => 98 unique approved desktop board states over 98 distinct board codes.
 *
 * The earlier register modelled this as "49 board codes x 2 states", which
 * kept the total at 98 but was structurally wrong: it invented a "second
 * state" for each left-column code and silently dropped all 49 right-column
 * codes. The crop manifest records only the first code per page, and 97
 * desktop boxes (page 45's lower panel is ADM-02, a separate board).
 *
 * Scope: 9 STAFF ADMIN boards are admin scope, the other 89 are customer scope.
 * The 20 mobile panels on 10 pages are mobile PROOFS of the same board, not
 * additional boards, so they never inflate the count.
 *
 * Usage: node scripts/v3/build-board-register.mjs [--out DIR]
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const AUTHORITY = path.join(ROOT, "scripts/v3/board-authority-98.json");
const CROP_MANIFEST =
  "/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2/crop-manifest.json";
const DEFAULT_OUT = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence";

const outArgIndex = process.argv.indexOf("--out");
const OUT = outArgIndex > -1 ? process.argv[outArgIndex + 1] : DEFAULT_OUT;

/** The lower panel box the detector missed on page 45 (ADM-02). */
const DERIVED_LOWER_BOX = { x: 36, y: 1020, w: 1204, h: 752 };

/** Batch 1 = the foundation proof boards (shell + first screen of each family). */
const BATCH1 = new Set([
  // FreePi 3 — the authentication family (AUTH-01 … AUTH-10)
  "AUTH-01", "AUTH-02", "AUTH-03", "AUTH-04", "AUTH-05",
  "AUTH-06", "AUTH-07", "AUTH-08", "AUTH-09", "AUTH-10",
  // FreePi 1 — the foundation screens (HOME / AP / Settings)
  "HOME-01", "AP-01", "AP-02", "AP-03", "SET-04", "SET-05",
  // FreePi 2 — the procurement family (PR-01 … PR-10, PR-05 is Batch 2)
  "PR-01", "PR-02", "PR-03", "PR-04", "PR-06", "PR-07", "PR-07D", "PR-08", "PR-09", "PR-10",
]);

/** Batch 1 foundation boards whose composition FreePi 1 owns. */
const FREEPI1_BOARDS = new Set(["HOME-01", "AP-01", "AP-02", "AP-03", "SET-04", "SET-05"]);

/** Owner of the screen. Auth / onboarding / staff admin are FreePi 3's. */
const ownerFor = (code, family) =>
  FREEPI1_BOARDS.has(code)
    ? "FreePi 1"
    : family === "ACCOUNT" || family === "ONBOARDING" || family === "STAFF ADMIN"
      ? "FreePi 3"
      : "FreePi 2";

const batchFor = (code, family) => {
  if (BATCH1.has(code)) return "Batch 1";
  if (code === "SET-05A") return "Batch 2";
  if (family === "ACCOUNT" || family === "ONBOARDING") return "Batch 3";
  return "Batch 2";
};

/** Routes that exist today for a board (empty string when none is built yet). */
const ROUTES = {
  "HOME-01": "/dashboard",
  "WS-01": "/dashboard",
  "AP-01": "/dashboard/work-queue",
  "AP-02": "/dashboard/ap/exceptions",
  "AP-03": "/dashboard/approvals",
  "AP-04": "/dashboard/history",
  "AP-05": "/dashboard/upload",
  "AP-06": "/dashboard/upload/batch",
  "AP-07": "/dashboard/upload/batch",
  "PR-01": "/dashboard/vendors",
  "PR-02": "/dashboard/vendors/new",
  "PR-03": "/dashboard/vendors/[id]",
  "PR-04": "/dashboard/vendors/[id]/edit",
  "PR-06": "/dashboard/purchase-orders",
  "PR-07": "/dashboard/purchase-orders/new",
  "PR-07D": "/dashboard/purchase-orders/[id]",
  "PR-08": "/dashboard/purchase-orders?view=receipts",
  "PR-09": "/dashboard/purchase-orders/[id]/receipts/new",
  "PR-10": "/dashboard/purchase-orders/[id]?evidence=<grn>",
  "AUTH-01": "/signup",
  "AUTH-02": "/login",
  "AUTH-03": "/verify-email",
  "AUTH-04": "/forgot-password",
  "AUTH-05": "/reset-password",
  "AUTH-06": "/mfa",
  "AUTH-07": "/mfa",
  "AUTH-08": "/mfa",
  "AUTH-09": "/mfa",
  "AUTH-10": "/access-restricted",
  "REP-02": "/dashboard/ap/aging",
  "SET-01": "/dashboard/settings",
  "SET-02": "/dashboard/settings",
  "SET-04": "/dashboard/settings/organization",
  "SET-05": "/dashboard/settings/organization-access",
  "SET-05A": "/dashboard/settings/organization-access",
  "SET-06": "/dashboard/settings/ap-rules",
  "SET-07": "/dashboard/settings/accounting",
  "SET-08": "/dashboard/settings/accounting",
  "SET-09": "/dashboard/settings/intake",
  "SET-10": "/dashboard/billing",
  "AN-01": "/dashboard/insights",
  "SRI-01": "/dashboard/ap/reconciliation",
  "SRI-01Q": "/dashboard/ap/reconciliation/cases",
  "PER-01": "/dashboard/personal",
  "PER-02": "/dashboard/personal/expenses",
  "PER-03": "/dashboard/personal/budget",
};

const authority = JSON.parse(fs.readFileSync(AUTHORITY, "utf8"));
const manifest = JSON.parse(fs.readFileSync(CROP_MANIFEST, "utf8"));

const boxes = new Map();
for (const row of manifest.rows) {
  boxes.set(row.page, row);
}

const rows = [];
const counters = { customer: 0, admin: 0 };
const missing = [];

for (const page of authority.pages) {
  const [pageNo, lCode, lFamily, lScope, lTitle, rCode, rFamily, rScope, rTitle] = page;
  const m = boxes.get(pageNo);
  const lower = m?.desktop?.[1] ?? DERIVED_LOWER_BOX;
  if (!m?.desktop?.[1]) missing.push(rCode);
  const mobilePanels = m?.mobile?.length ?? 0;

  for (const [slot, code, family, scope, title, crop, panel] of [
    ["top panel", lCode, lFamily, lScope, lTitle, m?.desktop?.[0] ?? null, 0],
    ["lower panel", rCode, rFamily, rScope, rTitle, lower, 1],
  ]) {
    counters[scope] += 1;
    rows.push({
      boardId: code,
      boardState: "desktop reference (single approved state)",
      panelSlot: slot,
      panelIndex: panel,
      pdfPage: pageNo,
      family,
      scope,
      title,
      crop,
      cropDerived: panel === 1 && pageNo === 45,
      referenceViewport: "1440x900 (desktop)",
      mobileProofPanels: mobilePanels,
      route: ROUTES[code] ?? "",
      owner: ownerFor(code, family),
      batch: batchFor(code, family),
      implementationStatus: "Not started",
      evidence: {
        screenshot: "",
        referenceCrop: "",
        sideBySide: "",
        pixelDiff: "",
      },
      structuralDiscrepancies: [],
      ownerAcceptance: "Not reviewed",
      blocker: "",
    });
  }
}

const codes = rows.map((r) => r.boardId);
const uniqueCodes = new Set(codes);

const register = {
  generatedAt: new Date().toISOString(),
  authority: {
    pdf: authority.authority.file,
    pdfSha256: authority.authority.sha256,
    pdfPages: authority.authority.pdfPages,
    contentPages: authority.authority.contentPages,
    referenceViewport: authority.authority.referenceViewport,
    crops: authority.authority.crops,
  },
  reconciliation: {
    priorModel: "49 board codes x 2 states = 98 rows",
    priorModelDefect:
      "The crop manifest records one board code per page (the left column). The earlier register paired each of those 49 codes with an invented 'second state' and dropped the 49 right-column codes.",
    measured: {
      pdfPages: 51,
      contentPages: 49,
      boardCodes: uniqueCodes.size,
      desktopBoardStates: rows.length,
      mobileProofPanels: manifest.rows.reduce((n, r) => n + (r.mobile?.length ?? 0), 0),
      pagesWithMobileProofs: manifest.rows.filter((r) => r.mobile?.length).length,
      detectedDesktopBoxes: manifest.rows.reduce((n, r) => n + (r.desktop?.length ?? 0), 0),
    },
    conclusion:
      "98 unique approved desktop board states over 98 distinct board codes. Mobile panels are proofs of the same board and never inflate the count. Desktop panel boxes detected on the lower slot: 97; page 45's lower panel is ADM-02, whose box is derived from the standard lower-panel geometry and flagged cropDerived.",
    derivedCrops: missing,
    scope: {
      customer: counters.customer,
      admin: counters.admin,
      adminCodes: rows.filter((r) => r.scope === "admin").map((r) => r.boardId),
    },
    batch1Codes: [...BATCH1].filter((c) => uniqueCodes.has(c)).sort(),
  },
  counts: {
    total: rows.length,
    "Not started": rows.filter((r) => r.implementationStatus === "Not started").length,
    "In progress": 0,
    "Needs correction": 0,
    "Implemented and evidenced": 0,
    "Genuine blocker": 0,
  },
  rows,
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "visual-board-register-98.json"), JSON.stringify(register, null, 2));

const md = [];
md.push("# V3 visual acceptance register — 98 unique approved boards");
md.push("");
md.push(`Generated ${register.generatedAt} by FreePi 1 (Batch 1).`);
md.push("");
md.push(`Authority: \`${authority.authority.file}\` sha256 \`${authority.authority.sha256}\`,`);
md.push(`${authority.authority.pdfPages} PDF pages, ${authority.authority.contentPages} content pages,`);
md.push("2 desktop boards per content page.");
md.push("");
md.push("## Accounting reconciliation");
md.push("");
md.push("| Measure | Value |");
md.push("| --- | --- |");
md.push(`| PDF pages | ${register.reconciliation.measured.pdfPages} |`);
md.push(`| Content pages | ${register.reconciliation.measured.contentPages} |`);
md.push(`| Desktop board boxes detected by the crop manifest | ${register.reconciliation.measured.detectedDesktopBoxes} |`);
md.push(`| **Unique approved desktop board states** | **${register.reconciliation.measured.desktopBoardStates}** |`);
md.push(`| Distinct board codes | ${register.reconciliation.measured.boardCodes} |`);
md.push(`| Mobile proof panels (10 pages) | ${register.reconciliation.measured.mobileProofPanels} |`);
md.push(`| Customer scope | ${register.reconciliation.scope.customer} |`);
md.push(`| Admin scope | ${register.reconciliation.scope.admin} |`);
md.push("");
md.push(register.reconciliation.priorModelDefect);
md.push("");
md.push(register.reconciliation.conclusion);
md.push("");
md.push("Admin scope (STAFF ADMIN family): " + register.reconciliation.scope.adminCodes.join(", "));
md.push("");
md.push("## Boards");
md.push("");
md.push("| Board | Title | Panel | Page | Family | Scope | Owner | Batch | Route | Status |");
md.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const r of rows) {
  md.push(
    `| ${r.boardId} | ${r.title} | ${r.panelSlot} | ${r.pdfPage} | ${r.family} | ${r.scope} | ${r.owner} | ${r.batch} | ${r.route || "—"} | ${r.implementationStatus} |`,
  );
}
md.push("");
md.push("Implementation status is a separate field from owner acceptance. A board is not");
md.push("accepted because tests pass; only the Product Owner sets `Owner acceptance`.");
md.push("");
fs.writeFileSync(path.join(OUT, "visual-board-register-98.md"), md.join("\n"));

console.log(JSON.stringify(register.counts, null, 1));
console.log("codes", uniqueCodes.size, "rows", rows.length);
console.log("scope", register.reconciliation.scope.customer, "customer /", register.reconciliation.scope.admin, "admin");
console.log("derived crops:", missing.join(", ") || "none");
console.log("wrote", OUT);
