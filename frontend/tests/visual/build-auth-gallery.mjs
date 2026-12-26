// Build the Batch 1 authentication gallery page from the captured board frames.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const DIR = process.env.CAPTURE_DIR || "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/final";
const CMP = "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/cmp";
const OUT = "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/gallery";
mkdirSync(OUT, { recursive: true });

const BOARDS = [
  ["AUTH-01", "Create your account", "/signup", "p.2 top"],
  ["AUTH-02", "Sign in", "/login", "p.2 lower"],
  ["AUTH-03", "Verify your email", "/verify-email", "p.3 top"],
  ["AUTH-04", "Reset your password", "/forgot-password", "p.3 lower"],
  ["AUTH-05", "Set a new password", "/reset-password", "p.4 top"],
  ["AUTH-06", "Set up authenticator", "/mfa?mode=enroll", "p.4 lower"],
  ["AUTH-07", "Save recovery codes", "/mfa (codes)", "p.5 top"],
  ["AUTH-08", "Two-step verification", "/mfa", "p.5 lower"],
  ["AUTH-09", "Recover access", "/mfa (recovery)", "p.6 top"],
  ["AUTH-10", "Session expired / access restricted", "/access-restricted", "p.6 lower"],
];

const b64 = (f) => "data:image/png;base64," + readFileSync(f).toString("base64");
let scores = {};
try { scores = JSON.parse(readFileSync(`${CMP}/scores.json`, "utf8")); } catch {}

const cards = BOARDS.map(([id, title, route, page]) => {
  const s = scores[id] || {};
  return `<section class="board">
  <header>
    <h2>${id} <span>${title}</span></h2>
    <p class="meta">Route <code>${route}</code> · board ${page} · desktop 1440×900 DPR 2 · mobile 390×844 DPR 2</p>
    <p class="score">desktop: mean abs RGB ${s.desktop?.meanAbsRGB ?? "–"} · exact pixel equality ${s.desktop?.exactPixelEquality ?? "–"}% · mobile (aspect-preserving): mean abs RGB ${s.mobile?.meanAbsRGB ?? "–"} · exact pixel equality ${s.mobile?.exactPixelEquality ?? "–"}%</p>
  </header>
  <div class="pair">
    <figure><img alt="${id} desktop capture" src="${b64(`${DIR}/${id}-desktop.png`)}"><figcaption>Desktop 1440×900</figcaption></figure>
    <figure><img alt="${id} mobile capture" src="${b64(`${DIR}/${id}-mobile.png`)}"><figcaption>Mobile 390×844</figcaption></figure>
  </div>
</section>`;
}).join("\n");

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>V3 Batch 1 — authentication gallery</title>
<style>
  :root { color-scheme: light; }
  body { margin:0; background:#eef2f8; font-family: "DM Sans", system-ui, sans-serif; color:#0e1c36; }
  h1 { font-size: 26px; margin: 24px 28px 4px; }
  .intro { margin: 0 28px 24px; color:#5a6b83; font-size: 14px; }
  .board { margin: 0 28px 34px; background:#fff; border-radius: 16px; padding: 18px 20px; box-shadow: 0 1px 4px rgba(14,28,54,.08); }
  .board h2 { font-size: 18px; margin: 0 0 4px; }
  .board h2 span { font-weight: 400; color:#5a6b83; }
  .meta, .score { margin: 0 0 2px; font-size: 13px; color:#5a6b83; }
  .pair { display:flex; gap: 18px; align-items: flex-start; margin-top: 12px; }
  figure { margin:0; }
  figure img { display:block; max-width: 100%; border-radius: 12px; border: 1px solid #dbe2ec; }
  .pair figure:first-child { flex: 0 0 62%; }
  .pair figure:last-child { flex: 1; }
  figcaption { font-size: 12px; color:#8e9aad; margin-top: 6px; }
</style></head>
<body>
<h1>V3 Batch 1 — authentication family gallery</h1>
<p class="intro">Ten approved boards (AUTH-01 … AUTH-10) captured from the served production build
on the canonical V3 tokens and component primitives (FreePi 1 contract v3).
Desktop 1440×900 and mobile 390×844 at DPR 2. Reference: corrected boards-v2 panels only,
compared aspect-preserving (the 312×664 mobile panel is never stretched to 390×844).</p>
${cards}
</body></html>`;

writeFileSync(`${OUT}/v3-batch1-auth-gallery.html`, html);
console.log("wrote", `${OUT}/v3-batch1-auth-gallery.html`, (html.length / 1e6).toFixed(1) + " MB");
