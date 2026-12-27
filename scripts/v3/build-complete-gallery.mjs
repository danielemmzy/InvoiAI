#!/usr/bin/env node
/**
 * Assemble ONE complete Batch 1 owner gallery from the integrated build.
 *
 * Covers the whole Batch 1 scope in one place:
 *   FreePi 1  HOME-01, AP-01, AP-02, AP-03, SET-04, SET-05
 *   FreePi 2  PR-01, PR-02, PR-03, PR-04, PR-06, PR-07, PR-07D, PR-08, PR-09, PR-10
 *   FreePi 3  AUTH-01 … AUTH-10
 *
 * Every capture is taken from THIS build; the approved reference panel sits
 * beside each one. Similarity numbers are recorded, never used as acceptance.
 *
 * Usage: node scripts/v3/build-complete-gallery.mjs [outDir]
 */
import fs from "node:fs";
import path from "node:path";

const OUT =
  process.argv[2] ??
  "/home/developer/invoiai-v3-handoff/exports/batch1-gallery-complete-freePi1-20261227";
const REF = "/home/developer/invoiai-v3-freepi1/frontend/.scratch/refboards";
const FP1 = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence";
const PROC = "/tmp/cap-proc";
const AUTH = "/tmp/cap-auth";

const register = JSON.parse(fs.readFileSync(path.join(FP1, "visual-board-register-98.json"), "utf8"));
const fp1 = JSON.parse(fs.readFileSync(path.join(FP1, "batch1-capture-report.json"), "utf8"));
const proc = JSON.parse(fs.readFileSync(path.join(PROC, "manifest.json"), "utf8"));
const auth = JSON.parse(fs.readFileSync(path.join(AUTH, "manifest.json"), "utf8"));

const forDir = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
for (const d of ["screens/freepi1", "screens/procurement", "screens/auth", "references", "comparisons"]) {
  forDir(path.join(OUT, d));
}

const copy = (from, to) => {
  if (fs.existsSync(from)) fs.copyFileSync(from, to);
};
const rel = (p) => path.relative(OUT, p);

/* ── FreePi 1: six boards ─────────────────────────────────────────── */
const boards = [];
for (const shot of fp1.desktop) {
  if (!shot.board) continue;
  const target = path.join(OUT, "screens/freepi1", path.basename(shot.screenshot));
  copy(shot.screenshot, target);
  if (shot.comparison?.referencePanel) {
    copy(shot.comparison.referencePanel, path.join(OUT, "references", `${shot.board}.png`));
  }
  if (shot.comparison?.sideBySide) {
    copy(shot.comparison.sideBySide, path.join(OUT, "comparisons", `${shot.board}-desktop-side-by-side.png`));
  }
  if (shot.comparison?.diffImage) {
    copy(shot.comparison.diffImage, path.join(OUT, "comparisons", `${shot.board}-desktop-diff.png`));
  }
  const mobiles = fp1.mobile.filter((m) => m.board === shot.board);
  for (const m of mobiles) {
    copy(m.screenshot, path.join(OUT, "screens/freepi1", path.basename(m.screenshot)));
  }
  // The 320px narrow frame, written by scripts/v3/capture-narrow320.mjs beside
  // the two approved viewports. Present only when it was captured from the same
  // build; an absent frame stays absent rather than being substituted.
  const narrows = [];
  const narrowFile = path.join(FP1, "screens", `batch1-mobile320-${shot.board.toLowerCase()}.png`);
  if (fs.existsSync(narrowFile)) {
    const narrowTarget = path.join(OUT, "screens/freepi1", path.basename(narrowFile));
    copy(narrowFile, narrowTarget);
    narrows.push(rel(narrowTarget));
  }
  boards.push({
    family: "FreePi 1",
    boardId: shot.board,
    route: shot.route,
    heading: shot.capturedHeading,
    status: register.rows.find((r) => r.boardId === shot.board)?.implementationStatus ?? "",
    reference: `references/${shot.board}.png`,
    desktop: rel(target),
    mobile: mobiles.map((m) => rel(path.join(OUT, "screens/freepi1", path.basename(m.screenshot)))),
    narrow: narrows,
    sideBySide: shot.comparison?.sideBySide ? `comparisons/${shot.board}-desktop-side-by-side.png` : null,
    diff: shot.comparison?.diffImage ? `comparisons/${shot.board}-desktop-diff.png` : null,
    measurement: shot.comparison
      ? {
          exactPixelShare: shot.comparison.exactPixelShare,
          contentExactShare: shot.comparison.contentExactShare,
          normalizedRgbSimilarity: shot.comparison.normalizedRgbSimilarity,
        }
      : null,
    viewport: shot.viewport,
    dpr: shot.dpr ?? 1,
  });
}

/* ── FreePi 2 procurement: ten boards ─────────────────────────────── */
const procShots = (proc.boards ?? []).filter(Boolean);
for (const frame of procShots) {
  const board = frame.code ?? frame.board;
  if (!board) continue;
  const file = frame.file;
  if (!file) continue;
  const src = path.isAbsolute(file) ? file : path.join(PROC, file);
  const target = path.join(OUT, "screens/procurement", path.basename(src));
  copy(src, target);
  copy(path.join(REF, `${board}.png`), path.join(OUT, "references", `${board}.png`));
  const isDesktop = /^(PR-[\w]+)\.png$/.test(path.basename(src));
  let boardEntry = boards.find((b) => b.boardId === board);
  if (!boardEntry) {
    boardEntry = {
      family: "FreePi 2",
      boardId: board,
      route: frame.route ?? frame.url ?? "",
      heading: frame.heading ?? "",
      status: register.rows.find((r) => r.boardId === board)?.implementationStatus ?? "",
      reference: `references/${board}.png`,
      desktop: null,
      mobile: [],
      narrow: [],
      sideBySide: null,
      diff: null,
      measurement: null,
      viewport: frame.viewport ?? null,
      dpr: 2,
    };
    boards.push(boardEntry);
  }
  if (isDesktop) boardEntry.desktop = rel(target);
  else if (/m390|mobile/.test(path.basename(src))) boardEntry.mobile.push(rel(target));
  else if (/m320/.test(path.basename(src))) (boardEntry.narrow ??= []).push(rel(target));
}

/* ── FreePi 3 authentication: ten boards ──────────────────────────── */
const authShots = (auth.boards ?? []).filter(Boolean);
for (const frame of authShots) {
  const board = frame.board;
  const file = frame.file;
  if (!board || !file) continue;
  const src = path.isAbsolute(file) ? file : path.join(AUTH, file);
  const target = path.join(OUT, "screens/auth", path.basename(src));
  copy(src, target);
  copy(path.join(REF, `${board}.png`), path.join(OUT, "references", `${board}.png`));
  let boardEntry = boards.find((b) => b.boardId === board);
  if (!boardEntry) {
    boardEntry = {
      family: "FreePi 3",
      boardId: board,
      route: frame.route ?? frame.url ?? "",
      heading: frame.heading ?? "",
      status: register.rows.find((r) => r.boardId === board)?.implementationStatus ?? "",
      reference: `references/${board}.png`,
      desktop: null,
      mobile: [],
      narrow: [],
      sideBySide: null,
      diff: null,
      measurement: frame.scores ?? null,
      viewport: frame.viewport ?? null,
      dpr: 2,
    };
    boards.push(boardEntry);
  }
  const base = path.basename(src);
  const vp = String(frame.viewport ?? "");
  if (/desktop/.test(base) || vp === "desktop") boardEntry.desktop = rel(target);
  else if (/mobile-320/.test(base) || vp === "mobile-320") (boardEntry.narrow ??= []).push(rel(target));
  else if (/mobile/.test(base) || vp === "mobile") boardEntry.mobile.push(rel(target));
}

boards.sort((a, b) => a.boardId.localeCompare(b.boardId));

const manifest = {
  gallery: "InvoiAI V3 — Batch 1 complete owner gallery (integrated build)",
  generatedAt: new Date().toISOString(),
  sourceSha: fp1.sourceSha,
  buildId: fp1.buildId,
  base: "http://localhost:3141 / http://127.0.0.1:3100 (same production build)",
  backend: "127.0.0.1:8897 — synthetic tenant A (authenticated) and fixture-backed lanes",
  boardCount: boards.length,
  registerCounts: register.counts,
  boards,
};
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));
for (const f of ["visual-board-register-98.json", "visual-board-register-98.md"]) {
  copy(path.join(FP1, f), path.join(OUT, f));
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const img = (src, cap) => (src ? `<figure><img src="${esc(src)}" alt="${esc(cap)}"><figcaption>${esc(cap)}</figcaption></figure>` : "");

const cards = boards
  .map(
    (b) => `
    <section class="card" id="${esc(b.boardId)}">
      <h2>${esc(b.boardId)} · ${esc(b.heading)} <span class="pill">${esc(b.family)}</span> <span class="pill status">${esc(b.status || "—")}</span></h2>
      <p class="meta">route <code>${esc(b.route)}</code></p>
      <div class="pair">
        ${img(b.desktop, `${b.boardId} desktop 1440×900 — this build`)}
        ${img(b.reference, `approved reference board ${b.boardId}`)}
        ${img(b.sideBySide, "side by side — reference | live")}
        ${img(b.diff, "pixel difference (white = identical)")}
      </div>
      <div class="pair mobiles">
        ${b.mobile.map((m) => img(m, `${b.boardId} mobile 390×844 — this build`)).join("")}
        ${(b.narrow ?? []).map((m) => img(m, `${b.boardId} narrow 320×720 — this build`)).join("")}
      </div>
      ${b.measurement ? `<p class="nums">exact ${b.measurement.exactPixelShare ?? "—"} · content exact ${b.measurement.contentExactShare ?? "—"} · RGB ${b.measurement.normalizedRgbSimilarity ?? "—"} (recorded, never used as acceptance)</p>` : ""}
    </section>`,
  )
  .join("\n");

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>InvoiAI V3 — Batch 1 complete gallery</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 body{margin:0;background:#f2f6fb;color:#16263f;font:15px/22px system-ui,sans-serif}
 header{background:#fff;border-bottom:1px solid #dbe4f0;padding:24px 32px}
 h1{margin:0 0 6px;font-size:24px}
 main{padding:24px 32px 64px;display:flex;flex-direction:column;gap:20px}
 .card{background:#fff;border:1px solid #dbe4f0;border-radius:12px;padding:18px}
 .card h2{margin:0 0 6px;font-size:17px}
 .meta,.nums{color:#526680;font-size:13px;margin:0 0 12px}
 .pill{display:inline-block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;padding:2px 8px;border-radius:999px;background:#e9efff;color:#234ddb;vertical-align:middle}
 .status{background:#e4f6f2;color:#0d6b56}
 .pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}
 .mobiles{grid-template-columns:repeat(auto-fit,minmax(180px,1fr));margin-top:10px}
 figure{margin:0}
 img{width:100%;height:auto;border:1px solid #dbe4f0;border-radius:10px;display:block}
 figcaption{color:#526680;font-size:12px;margin-top:5px}
 code{background:#eef3f9;padding:1px 5px;border-radius:5px;font-size:12px}
</style></head><body>
<header>
  <h1>InvoiAI V3 — Batch 1 complete owner gallery</h1>
  <div>source <code>${esc(manifest.sourceSha)}</code> · build <code>${esc(manifest.buildId)}</code> · ${manifest.boardCount} boards · generated ${esc(manifest.generatedAt)}</div>
  <div>register: ${Object.entries(register.counts).map(([k, v]) => `${esc(k)}: ${v}`).join(" · ")}</div>
</header>
<main>${cards}</main></body></html>`;
fs.writeFileSync(path.join(OUT, "index.html"), html);

console.log("gallery:", OUT);
console.log("boards:", boards.length, "| sources: freepi1", fp1.desktop.length, "procurement", procShots.length, "auth", authShots.length);
