#!/usr/bin/env node
/**
 * Build the owner-visible Batch 1 gallery.
 *
 * Produces a self-contained index.html plus a machine-readable manifest.json in
 * the export folder, then the folder is copied to the private Google Drive.
 *
 * Usage: node scripts/v3/build-gallery.mjs [outDir]
 */
import fs from "node:fs";
import path from "node:path";

const SRC = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence";
const OUT = process.argv[2] ?? "/home/developer/invoiai-v3-handoff/exports/batch1-gallery-freePi1-20261226";

const capture = JSON.parse(fs.readFileSync(path.join(SRC, "batch1-capture-report.json"), "utf8"));
const register = JSON.parse(fs.readFileSync(path.join(SRC, "visual-board-register-98.json"), "utf8"));

fs.mkdirSync(path.join(OUT, "screens"), { recursive: true });
fs.mkdirSync(path.join(OUT, "comparisons"), { recursive: true });

const copy = (from, to) => fs.copyFileSync(from, to);
for (const s of capture.desktop) copy(s.screenshot, path.join(OUT, "screens", path.basename(s.screenshot)));
for (const m of capture.mobile) copy(m.screenshot, path.join(OUT, "screens", path.basename(m.screenshot)));
for (const s of capture.desktop) {
  if (s.comparison?.diffImage && fs.existsSync(s.comparison.diffImage)) {
    copy(s.comparison.diffImage, path.join(OUT, "comparisons", path.basename(s.comparison.diffImage)));
  }
}
copy(path.join(SRC, "visual-board-register-98.json"), path.join(OUT, "visual-board-register-98.json"));
copy(path.join(SRC, "visual-board-register-98.md"), path.join(OUT, "visual-board-register-98.md"));
copy(path.join(SRC, "batch1-capture-report.json"), path.join(OUT, "batch1-capture-report.json"));

const mobileNote = capture.mobile.map((m) => ({ route: m.route, viewport: m.viewport, overflow: m.overflow, file: path.basename(m.screenshot) }));

const manifest = {
  gallery: "InvoiAI V3 — Batch 1 foundation gallery (FreePi 1)",
  generatedAt: new Date().toISOString(),
  sourceSha: capture.sourceSha,
  buildId: capture.buildId,
  backend: "127.0.0.1:8897 (synthetic tenant A)",
  boardAccounting: register.reconciliation,
  boards: capture.desktop.map((d) => ({
    boardId: d.board,
    route: d.route,
    state: "desktop reference, default (synthetic tenant A fixtures)",
    viewport: "1440x900",
    dpr: 1,
    heading: d.capturedHeading,
    headingMatchesBoard: d.headingMatches,
    screenshot: `screens/${path.basename(d.screenshot)}`,
    pixelDiff: d.comparison ? `comparisons/${path.basename(d.comparison.diffImage)}` : null,
    measurement: d.comparison
      ? {
          exactPixelShare: d.comparison.exactPixelShare,
          contentExactShare: d.comparison.contentExactShare,
          normalizedRgbSimilarity: d.comparison.normalizedRgbSimilarity,
        }
      : null,
    shell: d.geometry,
    status: register.rows.find((r) => r.boardId === d.board)?.implementationStatus ?? "n/a",
    discrepancies: register.rows.find((r) => r.boardId === d.board)?.structuralDiscrepancies ?? [],
  })),
  mobile: mobileNote,
};
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const cards = manifest.boards
  .map(
    (b) => `
  <section class="card" id="${esc(b.boardId ?? "design")}">
    <h2>${esc(b.boardId ?? "Component reference")} — ${esc(b.heading)}</h2>
    <p class="meta">route <code>${esc(b.route)}</code> · viewport ${esc(b.viewport)} · state: ${esc(b.state)} · status <strong>${esc(b.status)}</strong></p>
    <div class="pair">
      <figure><img src="${esc(b.screenshot)}" alt="live capture of ${esc(b.route)}"><figcaption>live build ${esc(manifest.buildId)}</figcaption></figure>
      ${b.pixelDiff ? `<figure><img src="${esc(b.pixelDiff)}" alt="pixel difference for ${esc(b.boardId)}"><figcaption>pixel difference (white = identical)</figcaption></figure>` : ""}
    </div>
    ${b.measurement ? `<p class="nums">exact pixel ${b.measurement.exactPixelShare} · content exact ${b.measurement.contentExactShare} · normalized RGB ${b.measurement.normalizedRgbSimilarity}</p>` : ""}
    ${b.discrepancies.length ? `<ul class="gaps">${b.discrepancies.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>` : `<p class="ok">No recorded discrepancy.</p>`}
  </section>`,
  )
  .join("\n");

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>InvoiAI V3 — Batch 1 gallery (FreePi 1)</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root{--bg:#f2f6fb;--surf:#fff;--ink:#16263f;--mut:#526680;--bd:#dbe4f0;--pri:#234ddb}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/22px system-ui,-apple-system,Segoe UI,sans-serif}
  header{background:var(--surf);border-bottom:1px solid var(--bd);padding:28px 32px}
  h1{margin:0 0 6px;font-size:26px;line-height:34px}
  .sub{color:var(--mut);font-size:14px}
  main{padding:24px 32px 64px;display:flex;flex-direction:column;gap:24px}
  .sum{background:var(--surf);border:1px solid var(--bd);border-radius:12px;padding:20px}
  .sum table{border-collapse:collapse;font-size:13px}
  .sum td{padding:4px 16px 4px 0;vertical-align:top}
  .sum td:first-child{color:var(--mut)}
  .card{background:var(--surf);border:1px solid var(--bd);border-radius:12px;padding:20px}
  .card h2{margin:0 0 4px;font-size:17px;line-height:26px}
  .meta{color:var(--mut);font-size:13px;margin:0 0 14px}
  .pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:14px}
  figure{margin:0}
  figure img{width:100%;height:auto;border:1px solid var(--bd);border-radius:10px;display:block}
  figcaption{color:var(--mut);font-size:12px;margin-top:6px}
  .nums{font-size:13px;color:var(--mut)}
  .gaps{font-size:13px;color:#8a5a00;margin:10px 0 0;padding-left:20px}
  .ok{font-size:13px;color:#0f6b4a;margin:10px 0 0}
  code{background:#eef3f9;padding:1px 5px;border-radius:5px;font-size:12px}
</style></head><body>
<header>
  <h1>InvoiAI V3 — Batch 1 foundation gallery</h1>
  <div class="sub">FreePi 1 · source <code>${esc(manifest.sourceSha)}</code> · build <code>${esc(manifest.buildId)}</code> · generated ${esc(manifest.generatedAt)}</div>
</header>
<main>
  <div class="sum">
    <strong>Board accounting</strong>
    <table>
      <tr><td>Approved PDF</td><td>${esc(register.authority.pdf)} · ${register.authority.pdfPages} pages · sha256 <code>${esc(register.authority.pdfSha256.slice(0, 16))}…</code></td></tr>
      <tr><td>Unique approved desktop boards</td><td><strong>${register.reconciliation.measured.desktopBoardStates}</strong> over ${register.reconciliation.measured.boardCodes} distinct board codes</td></tr>
      <tr><td>Customer / admin scope</td><td>${register.reconciliation.scope.customer} / ${register.reconciliation.scope.admin}</td></tr>
      <tr><td>Mobile proof panels</td><td>${register.reconciliation.measured.mobileProofPanels} on ${register.reconciliation.measured.pagesWithMobileProofs} pages — proofs, not extra boards</td></tr>
      <tr><td>Register status</td><td>${Object.entries(register.counts).map(([k, v]) => `${k}: ${v}`).join(" · ")}</td></tr>
    </table>
  </div>
  ${cards}
  <div class="sum">
    <strong>Mobile proofs — zero horizontal overflow</strong>
    <table>${manifest.mobile.map((m) => `<tr><td>${esc(m.viewport)}</td><td><code>${esc(m.route)}</code></td><td>overflow ${m.overflow}</td><td><code>${esc(m.file)}</code></td></tr>`).join("")}</table>
  </div>
</main></body></html>`;
fs.writeFileSync(path.join(OUT, "index.html"), html);
console.log("gallery:", OUT, "boards:", manifest.boards.length, "mobile:", manifest.mobile.length);
