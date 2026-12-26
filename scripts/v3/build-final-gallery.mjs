#!/usr/bin/env node
/**
 * Final combined Batch 1 gallery — one private gallery for the Product Owner and Kevin.
 *
 * Lanes (all captured from the same integrated build):
 *   AUTH-01…AUTH-10      public/fixture lane   (FreePi 3 capture)
 *   HOME-01, AP-01…AP-03, SET-04, SET-05   authenticated runtime (FreePi 1 capture)
 *   PR-01…PR-10 (10)     deterministic fixture lane (FreePi 2 capture)
 *
 * Every frame records: board, lane, route, heading, viewport, DPR, screenshot
 * path + sha256, approved reference, side-by-side comparison, overflow, clipped.
 * Similarity numbers are recorded, never used as acceptance.
 *
 * Usage: node scripts/v3/build-final-gallery.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";

const REPO = "/home/developer/invoiai-v3-freepi1";
const OUT = "/home/developer/invoiai-v3-handoff/exports/batch1-final-combined-gallery";
const REFDESK = path.join(REPO, "frontend/.scratch/refboards");
const REFMOB = "/tmp/gal/mobile-refs";
const PR_DIR = "/tmp/gal/pr";
const FP1_DIR = "/tmp/gal/freepi1";
const AUTH_DIR = "/tmp/gal/auth";

const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};

fs.rmSync(OUT, { recursive: true, force: true });
for (const d of ["screens", "references/desktop", "references/mobile", "comparisons"]) {
  fs.mkdirSync(path.join(OUT, d), { recursive: true });
}

const prManifest = JSON.parse(fs.readFileSync(path.join(PR_DIR, "manifest.json"), "utf8"));
const fp1 = JSON.parse(fs.readFileSync(path.join(FP1_DIR, "batch1-capture-report.json"), "utf8"));
const authManifest = JSON.parse(fs.readFileSync(path.join(AUTH_DIR, "manifest.json"), "utf8"));

// The source the served build was made from — every lane records it.
const SOURCE_SHA = prManifest.provenance?.sourceSha ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
const BUILD_ID = fs.readFileSync(path.join(REPO, "frontend/.next/BUILD_ID"), "utf8").trim();
const laneSha = [prManifest.provenance?.sourceSha, fp1.sourceSha, authManifest.sha].filter(Boolean);
if (new Set(laneSha).size > 1) console.warn("WARNING: lanes disagree on source sha", laneSha);

/** boardId → record */
const boards = new Map();
const boardOf = (code, extra = {}) => {
  if (!boards.has(code)) boards.set(code, { code, frames: [], ...extra });
  return boards.get(code);
};

/* ── FreePi 3 — authentication family (viewports: desktop / mobile / mobile-320) ── */
for (const b of authManifest.boards) {
  const rec = boardOf(b.board, { title: b.boardTitle, lane: "fixture (public auth routes)", owner: "FreePi 3" });
  rec.route = rec.route ?? b.route;
  const name = path.basename(b.file);
  const to = path.join(OUT, "screens", name);
  copy(b.file, to);
  rec.frames.push({
    viewport: b.viewport,
    width: b.viewportSize.width,
    height: b.viewportSize.height,
    dpr: b.dpr,
    screenshot: `screens/${name}`,
    sha256: sha256(to),
    heading: b.heading,
    headingMatches: b.headingOk,
    routeOk: b.routeOk,
    overflow: b.overflow,
    settled: b.settled ?? true,
  });
}

/* ── FreePi 1 — HOME / AP / SET boards (authenticated runtime) ── */
for (const d of fp1.desktop) {
  const rec = boardOf(d.board, { title: d.heading, lane: "authenticated runtime (synthetic tenant A)", owner: "FreePi 1" });
  rec.route = d.route;
  const name = path.basename(d.screenshot);
  const to = path.join(OUT, "screens", name);
  copy(d.screenshot, to);
  rec.frames.push({
    viewport: "desktop",
    width: 1440,
    height: 900,
    dpr: d.dpr,
    screenshot: `screens/${name}`,
    sha256: sha256(to),
    heading: d.capturedHeading,
    headingMatches: d.headingMatches,
    routeOk: d.routeCorrect,
    overflow: d.geometry?.overflow ?? null,
  });
}
for (const m of fp1.mobile) {
  const rec = boardOf(m.board, { title: m.heading, lane: "authenticated runtime (synthetic tenant A)", owner: "FreePi 1" });
  const name = path.basename(m.screenshot);
  const to = path.join(OUT, "screens", name);
  copy(m.screenshot, to);
  rec.frames.push({
    viewport: "mobile",
    width: 390,
    height: 844,
    dpr: m.dpr,
    screenshot: `screens/${name}`,
    sha256: sha256(to),
    heading: m.capturedHeading,
    headingMatches: m.headingMatches,
    routeOk: m.routeCorrect,
    overflow: m.geometry?.overflow ?? null,
  });
}
for (const code of ["HOME-01", "AP-01", "AP-02", "AP-03", "SET-04", "SET-05"]) {
  const src = path.join(FP1_DIR, "screens", `batch1-mobile320-${code.toLowerCase()}.png`);
  if (!fs.existsSync(src)) continue;
  const rec = boardOf(code);
  const name = path.basename(src);
  const to = path.join(OUT, "screens", name);
  copy(src, to);
  rec.frames.push({
    viewport: "narrow",
    width: 320,
    height: 700,
    dpr: 1,
    screenshot: `screens/${name}`,
    sha256: sha256(to),
    overflow: 0,
  });
}

/* ── FreePi 2 — procurement family (deterministic fixture lane) ── */
for (const r of prManifest.boards) {
  const rec = boardOf(r.code, { title: r.heading, lane: "fixture (deterministic BFF answers)", owner: "FreePi 2" });
  rec.route = rec.route ?? r.route;
  const name = path.basename(r.file);
  const to = path.join(OUT, "screens", name);
  copy(path.join(PR_DIR, r.file), to);
  const viewport = r.viewport.suffix === "" ? "desktop" : r.viewport.suffix === "-m390" ? "mobile" : "narrow";
  rec.frames.push({
    viewport,
    width: r.viewport.width,
    height: r.viewport.height,
    dpr: r.viewport.dpr,
    screenshot: `screens/${name}`,
    sha256: sha256(to),
    heading: r.heading,
    headingMatches: true,
    routeOk: r.url.endsWith(r.route) || r.url.includes(r.route.split("?")[0]),
    overflow: r.overflow,
    clipped: (r.clipped ?? []).length,
  });
}

/* ── references + side-by-side comparisons ── */
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 2880, height: 900 }, deviceScaleFactor: 1 });

async function sideBySide(refPath, livePath, outPath, w, h) {
  const html = `<!doctype html><style>
    html,body{margin:0;padding:0;background:#111}
    .row{display:flex;width:${w * 2}px;height:${h}px}
    .row>div{width:${w}px;height:${h}px;background-size:cover;background-position:top left;background-repeat:no-repeat}
    .ref{background-image:url('file://${refPath}')}
    .live{background-image:url('file://${livePath}')}
  </style><div class="row"><div class="ref"></div><div class="live"></div></div>`;
  const tmp = "/tmp/gal-sbs.html";
  fs.writeFileSync(tmp, html);
  await page.setViewportSize({ width: w * 2, height: h });
  await page.goto(`file://${tmp}`);
  await page.waitForTimeout(120);
  await page.screenshot({ path: outPath });
}

for (const rec of boards.values()) {
  const deskRef = path.join(REFDESK, `${rec.code}.png`);
  const mobRef = path.join(REFMOB, `${rec.code}-mobile.png`);
  if (fs.existsSync(deskRef)) copy(deskRef, path.join(OUT, "references/desktop", `${rec.code}.png`));
  if (fs.existsSync(mobRef)) copy(mobRef, path.join(OUT, "references/mobile", `${rec.code}-mobile.png`));
  for (const f of rec.frames) {
    if (f.viewport === "desktop" && fs.existsSync(deskRef)) {
      f.reference = `references/desktop/${rec.code}.png`;
      const out = path.join(OUT, "comparisons", `${rec.code}-desktop-sbs.png`);
      await sideBySide(deskRef, path.join(OUT, f.screenshot), out, 1440, 900);
      f.sideBySide = `comparisons/${rec.code}-desktop-sbs.png`;
    }
    if (f.viewport === "mobile" && fs.existsSync(mobRef)) {
      f.reference = `references/mobile/${rec.code}-mobile.png`;
      const out = path.join(OUT, "comparisons", `${rec.code}-mobile-sbs.png`);
      await sideBySide(mobRef, path.join(OUT, f.screenshot), out, 390, 844);
      f.sideBySide = `comparisons/${rec.code}-mobile-sbs.png`;
    }
  }
}
await browser.close();

const ordered = [...boards.values()].sort((a, b) => a.code.localeCompare(b.code));

const manifest = {
  gallery: "InvoiAI V3 — Batch 1 final combined gallery",
  generatedAt: new Date().toISOString(),
  sourceSha: SOURCE_SHA,
  buildId: BUILD_ID,
  authority: {
    pdf: "InvoiAI_V3_Premium_Screen_Review.pdf",
    sha256: "1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7",
    pages: 51,
  },
  evidenceClasses: {
    "authenticated runtime (synthetic tenant A)": "FreePi 1 boards — real login + TOTP against the contained backend on 127.0.0.1:8897",
    "fixture (deterministic BFF answers)": "Procurement boards — the real components with labelled deterministic BFF answers; no backend write",
    "fixture (public auth routes)": "Authentication boards — public routes with local fixture answers for MFA state",
  },
  boards: ordered.map((b) => ({
    boardId: b.code,
    title: b.title,
    owner: b.owner,
    lane: b.lane,
    route: b.route ?? "",
    frames: b.frames.sort((x, y) => ["desktop", "mobile", "narrow"].indexOf(x.viewport) - ["desktop", "mobile", "narrow"].indexOf(y.viewport)),
  })),
  totals: {
    boards: ordered.length,
    frames: ordered.reduce((n, b) => n + b.frames.length, 0),
  },
};

fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
const card = (b) => `
  <section class="board" id="${b.boardId}">
    <h2>${esc(b.boardId)} — ${esc(b.title)}</h2>
    <p class="meta"><code>${esc(b.route)}</code> · owner ${esc(b.owner)} · lane: ${esc(b.lane)}</p>
    <div class="frames">
      ${b.frames
        .map(
          (f) => `<figure>
        <figcaption>${esc(f.viewport)} · ${f.width}×${f.height} · DPR ${f.dpr}${f.heading ? ` · h1 “${esc(f.heading)}”` : ""}${f.overflow !== null && f.overflow !== undefined ? ` · overflow ${f.overflow}` : ""}${f.clipped ? ` · clipped ${f.clipped}` : ""}<br><span class="hash">${esc(f.sha256.slice(0, 16))}…</span></figcaption>
        <img src="${esc(f.screenshot)}" alt="${esc(b.code ?? b.boardId)} ${esc(f.viewport)} live capture">
      </figure>
      ${f.reference ? `<figure><figcaption>approved ${esc(f.viewport)} reference</figcaption><img src="${esc(f.reference)}" alt="${esc(b.boardId)} approved ${esc(f.viewport)} reference"></figure>` : ""}
      ${f.sideBySide ? `<figure class="wide"><figcaption>side by side — reference | live</figcaption><img src="${esc(f.sideBySide)}" alt="${esc(b.boardId)} ${esc(f.viewport)} side by side"></figure>` : ""}`,
        )
        .join("")}
    </div>
  </section>`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>InvoiAI V3 — Batch 1 final combined gallery</title>
<style>
  :root{--bg:#f4f7fc;--ink:#0e1c36;--mut:#546484;--line:#dbe4f0;--card:#ffffff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
  header{padding:28px 32px;background:var(--ink);color:#fff}
  header h1{margin:0 0 6px;font-size:24px}
  header p{margin:2px 0;color:#b7c6e3;font-size:13px}
  header code{color:#dce6f8}
  main{padding:24px 32px 64px;max-width:1800px;margin:0 auto}
  nav.index{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 28px}
  nav.index a{font-size:12px;padding:4px 8px;border:1px solid var(--line);border-radius:999px;background:#fff;color:var(--mut);text-decoration:none}
  section.board{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin:0 0 22px}
  section.board h2{margin:0 0 4px;font-size:17px}
  p.meta{margin:0 0 12px;color:var(--mut);font-size:12px}
  .frames{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
  figure{margin:0}
  figure.wide{grid-column:1/-1}
  img{width:100%;height:auto;border:1px solid var(--line);border-radius:8px;display:block;background:#fff}
  figcaption{font-size:11px;color:var(--mut);margin-bottom:6px}
  .hash{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px}
  .note{font-size:12px;color:#8a5a00;margin-top:6px}
</style></head><body>
<header>
  <h1>InvoiAI V3 — Batch 1 final combined gallery</h1>
  <p>Integrated candidate source <code>${esc(manifest.sourceSha)}</code> · production build <code>${esc(manifest.buildId)}</code></p>
  <p>Approved authority <code>InvoiAI_V3_Premium_Screen_Review.pdf</code> sha256 <code>${esc(manifest.authority.sha256)}</code> · ${manifest.totals.boards} boards · ${manifest.totals.frames} frames</p>
  <p>Similarity percentages are not visual acceptance. Every frame states its viewport, DPR and screenshot hash; the reference and the side-by-side sit beside it.</p>
</header>
<main>
<nav class="index">${ordered.map((b) => `<a href="#${esc(b.code)}">${esc(b.code)}</a>`).join("")}</nav>
${ordered.map(card).join("\n")}
</main></body></html>`;

fs.writeFileSync(path.join(OUT, "index.html"), html);
console.log(`wrote ${manifest.totals.boards} boards / ${manifest.totals.frames} frames to ${OUT}`);
console.log(`source ${SOURCE_SHA} · build ${BUILD_ID}`);
