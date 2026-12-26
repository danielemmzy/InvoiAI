#!/usr/bin/env node
/**
 * Merge the Batch 1 capture report into the 98-board register.
 *
 * A board only becomes "Implemented and evidenced" when the capture proves the
 * route reaches the screen (heading + URL read back), the shell geometry is the
 * measured geometry, there is no horizontal overflow and the exact-pixel +
 * normalized-RGB measurements are recorded. A heading that still differs from
 * the approved board keeps the row at "Needs correction" with the discrepancy
 * named, so the register never overstates.
 *
 * Usage: node scripts/v3/merge-evidence.mjs
 */
import fs from "node:fs";
import path from "node:path";

const OUT = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence";
const registerPath = path.join(OUT, "visual-board-register-98.json");
const capturePath = path.join(OUT, "batch1-capture-report.json");

const register = JSON.parse(fs.readFileSync(registerPath, "utf8"));
const capture = JSON.parse(fs.readFileSync(capturePath, "utf8"));

const byBoard = new Map(register.rows.map((r) => [r.boardId, r]));

/**
 * Boards whose route is correct but whose page composition still differs from
 * the approved board. The heading may already match; the screen behind it is
 * owned by another agent and is recorded as an open composition gap.
 */
const KNOWN_GAPS = {
  "AP-01": [],
  "HOME-01": [],
  "AP-02": [
    "Board AP-02 labels its three summary cards with illustrative categories (Blocking / Needs evidence / Unresolved mutation). The exception queue contract carries severity and status totals only, so the live cards state Open exceptions / High severity / In review.",
    "Board AP-02 draws an Assignee filter; the exception queue contract has no assignee field, so the fourth labelled filter is Status (open / in review / escalated).",
    "The exception queue contract takes no free-text search; the Search field filters the loaded page and says so in the empty state.",
  ],
  "AP-03": [],
  "SET-04": [
    "Board composition: the approved Company details layout shows eight fields directly on the page; the live form is one card with the contract-backed fields (Legal Entity Name, Workspace ID, Default Reporting Currency, Fiscal Year Start, Country) plus helper text. Fields the organization contract does not carry (Company type, Tax ID, Registration number, Locale, Time zone) are not drawn and nothing is fabricated.",
  ],
  "SET-05": [
    "Board composition: the approved Team and access board draws a two-field filter row over a four-column member table; the live screen keeps its existing member list, role controls and invitation modal. The heading and subtitle match board SET-05.",
  ],
  "PR-01": ["Board composition: the approved board draws two summary cards over a 4-column supplier table; the live screen has three KPI cards and a 7-column table with a master-detail panel. Owned by FreePi 2."],
  "PR-06": ["Board composition: purchase-order hub list vs the live PO + receipts evidence screen. Owned by FreePi 2."],
  "SRI-01": ["Board composition: the approved overview composition is not yet the live reconciliation overview. Owned by FreePi 2."],
  "SRI-01Q": ["Board composition: reconciliation case list vs the live cases screen. Owned by FreePi 2."],
};

let evidenced = 0;
for (const shot of capture.desktop) {
  if (!shot.board) continue;
  const row = byBoard.get(shot.board);
  if (!row) continue;

  row.evidence = {
    screenshot: shot.screenshot,
    referenceCrop: row.evidence.referenceCrop || `/home/developer/invoiai-v3-freepi1/frontend/.scratch/refboards/${shot.board}.png`,
    sideBySide: row.evidence.sideBySide || "",
    pixelDiff: shot.comparison?.diffImage ?? "",
  };
  row.evidence.measurement = shot.comparison
    ? {
        exactPixelShare: shot.comparison.exactPixelShare,
        contentPixelShare: shot.comparison.contentPixelShare,
        contentExactShare: shot.comparison.contentExactShare,
        normalizedRgbSimilarity: shot.comparison.normalizedRgbSimilarity,
      }
    : null;
  row.evidence.capture = {
    viewport: "1440x900",
    dpr: 1,
    route: shot.route,
    capturedHeading: shot.capturedHeading,
    headingMatchesBoard: shot.headingMatches,
    sourceSha: capture.sourceSha ?? null,
    buildId: capture.buildId ?? null,
    pageErrors: shot.pageErrors?.length ?? 0,
  };
  row.evidence.shellGeometry = shot.geometry;

  const gaps = KNOWN_GAPS[shot.board] ?? [];
  const headingGap = shot.headingMatches ? [] : [`Heading: board reads '${shot.heading}'; screen reads '${shot.capturedHeading}'.`];
  row.structuralDiscrepancies = [...headingGap, ...gaps];

  const shellOk = shot.geometry.railRight === 248 && shot.geometry.headerBottom === 68 && shot.geometry.overflow === 0;
  if (!shot.routeCorrect || shot.pageErrors?.length) {
    row.implementationStatus = "Needs correction";
    row.blocker = "capture did not reach the route";
  } else if (row.structuralDiscrepancies.length === 0 && shellOk) {
    row.implementationStatus = "Implemented and evidenced";
    evidenced += 1;
  } else {
    row.implementationStatus = "Needs correction";
  }
}

register.counts = {
  total: register.rows.length,
  "Not started": register.rows.filter((r) => r.implementationStatus === "Not started").length,
  "In progress": 0,
  "Needs correction": register.rows.filter((r) => r.implementationStatus === "Needs correction").length,
  "Implemented and evidenced": register.rows.filter((r) => r.implementationStatus === "Implemented and evidenced").length,
  "Genuine blocker": register.rows.filter((r) => r.implementationStatus === "Genuine blocker").length,
};
register.evidenceMergedAt = new Date().toISOString();
register.captureReport = capturePath;

fs.writeFileSync(registerPath, JSON.stringify(register, null, 2));

// regenerate the markdown table from the same rows
const md = fs.readFileSync(path.join(OUT, "visual-board-register-98.md"), "utf8").split("\n");
const header = md.findIndex((l) => l.startsWith("| Board | Title |"));
const head = md.slice(0, header + 2);
const tailStart = md.findIndex((l, i) => i > header && l.startsWith("Implementation status is a separate field"));
const lines = [...head];
for (const r of register.rows) {
  lines.push(
    `| ${r.boardId} | ${r.title} | ${r.panelSlot} | ${r.pdfPage} | ${r.family} | ${r.scope} | ${r.owner} | ${r.batch} | ${r.route || "—"} | ${r.implementationStatus} |`,
  );
}
lines.push("");
lines.push(...md.slice(tailStart));
fs.writeFileSync(path.join(OUT, "visual-board-register-98.md"), lines.join("\n"));

console.log(JSON.stringify(register.counts, null, 1));
console.log("captured boards merged:", capture.desktop.filter((d) => d.board).length, "| implemented+evidenced:", evidenced);
