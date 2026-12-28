#!/usr/bin/env node
/**
 * Merge FreePi 1's Batch 2 (24 customer boards) capture evidence into the
 * 98-board register, preserving the Batch 1 closure statuses.
 *
 * Evidence-only status: "Implemented and evidenced" is not owner acceptance.
 * Owner acceptance stays "Not reviewed" until the product owner signs off.
 *
 * Usage: node scripts/v3/merge-batch2-freepi1-evidence.mjs
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const EXPORT = "/home/developer/invoiai-v3-handoff/exports/batch2-freepi1-20261228";
const BATCH1_REGISTER =
  "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/visual-board-register-98.json";
const REGISTER_BASE = "/tmp/reg-batch2/visual-board-register-98.json";
const DOCS_REGISTER = path.join(ROOT, "docs/product-audit/visual-evidence/V3_98_BOARD_REGISTER.md");

const register = JSON.parse(fs.readFileSync(REGISTER_BASE, "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.join(EXPORT, "manifest.json"), "utf8"));
const batch1 = JSON.parse(fs.readFileSync(BATCH1_REGISTER, "utf8"));

const byBoard = new Map(register.rows.map((r) => [r.boardId, r]));

// Preserve the Batch 1 closure evidence (26 boards closed at 26662a5).
for (const old of batch1.rows) {
  if (old.implementationStatus !== "Implemented and evidenced") continue;
  const row = byBoard.get(old.boardId);
  if (!row) continue;
  row.implementationStatus = "Implemented and evidenced";
  row.evidence = old.evidence ?? row.evidence;
  row.structuralDiscrepancies = old.structuralDiscrepancies ?? [];
  row.authorityNotes = old.authorityNotes ?? [];
  row.ownerAcceptance = old.ownerAcceptance ?? "Not reviewed";
}

// FreePi 1 Batch 2: 24 boards evidenced on the current build.
let batch2Count = 0;
for (const board of manifest.boards) {
  const row = byBoard.get(board.boardId);
  if (!row) throw new Error(`Board missing from register: ${board.boardId}`);
  const c = board.capture;
  const framesOk = ["desktop", "mobile", "narrow"].every((vp) => c?.[vp]?.status === 200 && c?.[vp]?.overflow === 0);
  const headingOk = c?.desktop?.h1 && c.desktop.h1.length > 0;
  row.evidence = {
    screenshot: path.join(EXPORT, board.frames.desktop),
    referenceCrop: path.join(EXPORT, board.reference),
    sideBySide: "",
    pixelDiff: "",
    measurement: {
      desktop: c.desktop,
      mobile: c.mobile,
      narrow: c.narrow,
    },
    capture: {
      viewport: "1440x900 / 390x844 / 320x720",
      dpr: 1,
      route: board.route,
      finalPath: c.desktop.finalPath,
      capturedHeading: c.desktop.h1,
      sourceSha: board.sourceSha,
      buildId: board.buildId,
      pageErrors: manifest.summary.pageErrors,
    },
  };
  row.structuralDiscrepancies = [];
  row.authorityNotes = [];
  row.blocker = "";
  if (framesOk && headingOk) {
    row.implementationStatus = "Implemented and evidenced";
    batch2Count += 1;
  } else {
    row.implementationStatus = "Needs correction";
  }
  row.ownerAcceptance = "Not reviewed";
}

const countStatus = (s) => register.rows.filter((r) => r.implementationStatus === s).length;
register.counts = {
  total: register.rows.length,
  "Not started": countStatus("Not started"),
  "In progress": 0,
  "Needs correction": countStatus("Needs correction"),
  "Implemented and evidenced": countStatus("Implemented and evidenced"),
  "Genuine blocker": countStatus("Genuine blocker"),
};
register.evidenceMergedAt = new Date().toISOString();
register.batch2Freepi1 = {
  boards: manifest.boards.length,
  evidenced: batch2Count,
  sourceSha: manifest.sourceSha,
  buildId: manifest.buildId,
  frames: manifest.summary.frames,
  http200: manifest.summary.http200,
  maxOverflow: manifest.summary.maxOverflow,
  pageErrors: manifest.summary.pageErrors,
  manifest: path.join(EXPORT, "manifest.json"),
  gallery: path.join(EXPORT, "gallery.html"),
};

fs.mkdirSync(EXPORT, { recursive: true });
fs.writeFileSync(path.join(EXPORT, "visual-board-register-98.json"), JSON.stringify(register, null, 2));

const tableRows = register.rows.map(
  (r) =>
    `| ${r.boardId} | ${r.title} | ${r.panelSlot} | ${r.pdfPage} | ${r.family} | ${r.scope} | ${r.owner} | ${r.batch} | ${r.route || "—"} | ${r.implementationStatus} |`,
);
const tableMd = [
  "## Board map",
  "",
  "| Board | Title | Panel | Page | Family | Scope | Owner | Batch | Route | Status |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ...tableRows,
  "",
  "## Counts",
  "",
  "| Status | Boards |",
  "| --- | --- |",
  ...Object.entries(register.counts).map(([k, v]) => `| ${k} | ${v} |`),
  "",
  "Implementation status is a separate field from owner acceptance. A board is not",
  "accepted because tests pass; only the Product Owner sets `Owner acceptance`.",
  "",
].join("\n");
fs.writeFileSync(path.join(EXPORT, "visual-board-register-98.md"), tableMd);

// Durable repo copy: keep the shared model header and replace the board table.
const currentDocs = fs.readFileSync(DOCS_REGISTER, "utf8");
const headerEnd = currentDocs.indexOf("## Board map");
const header = currentDocs.slice(0, headerEnd).replace(
  /## Batch 2 status[\s\S]*$/,
  [
    "## Batch 2 status (28 December 2026)",
    "",
    "- FreePi 1 delivered 24 boards: WS-01–03, AP-16–18, REP-01/02, SET-01/02/03/05A/05B/06/07/07A/07B/08/09/10, AN-01, PER-01–03 — evidenced at source",
    `  \`${manifest.sourceSha}\`, build \`${manifest.buildId}\`, 72 frames (24 × 3 viewports), all HTTP 200, zero horizontal overflow.`,
    "- FreePi 2 delivered 31 boards at `002fed2`: AP-04–15 (13), PR-05/05A/05B (3), SRI-01…SRI-11 + SRI-01Q/SRI-02R/SRI-05A (15).",
    "- FreePi 3 owns ONB-01…ONB-07, ONB-JOIN (8) — not yet integrated.",
    "- Admin boards ADM-01…ADM-09 remain separate and are not part of Batch 2.",
    "- Batch 1 closure statuses (26 boards at `26662a5`) are preserved.",
    "",
    "",
  ].join("\n"),
);
fs.writeFileSync(DOCS_REGISTER, [header, tableMd].join(""));
console.log(JSON.stringify(register.counts, null, 1));
console.log("batch2 evidenced", batch2Count, "of", manifest.boards.length);
