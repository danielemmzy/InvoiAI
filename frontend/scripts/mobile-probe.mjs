/**
 * Owner-walkthrough mobile probe.
 *
 * Signs in through the preview, then measures the rendered geometry of the
 * shared KPI cards, the workspace switcher panel and the mobile navigation at
 * the requested widths, and writes a screenshot per check. No value from the
 * session is printed.
 *
 *   node scripts/mobile-probe.mjs <baseUrl> <shotDir> [label]
 */
import { chromium } from "playwright";
import crypto from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tenantCredentials } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";

function totp(b, step = 30) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of String(b).toUpperCase().replace(/=+$/, "")) bits += A.indexOf(c).toString(2).padStart(5, "0");
  const by = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) by.push(parseInt(bits.slice(i, i + 8), 2));
  const ctr = Math.floor(Date.now() / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(ctr / 2 ** 32), 0);
  buf.writeUInt32BE(ctr >>> 0, 4);
  const h = crypto.createHmac("sha1", Buffer.from(by)).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000).padStart(6, "0");
}

const base = process.argv[2] || "http://localhost:3155";
const shots = process.argv[3] || "/tmp/shots";
const label = process.argv[4] || "shot";
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();

async function signedIn(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const t = tenantCredentials("A");
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.fill("#login-email", t.email);
  await page.fill('input[type="password"]', t.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(5000);
  if (!page.url().includes("/dashboard")) { await page.goto(`${base}/dashboard`, { waitUntil: "networkidle" }); await page.waitForTimeout(2000); }
  if (page.url().includes("/mfa")) {
    const cells = page.locator(".au-otp input");
    await cells.first().waitFor({ timeout: 20000 });
    const code = totp(t.totp_secret);
    for (let i = 0; i < 6; i += 1) await cells.nth(i).fill(code[i]);
    await page.getByRole("button", { name: /^Verify$/ }).click();
    await page.waitForTimeout(6000);
  }
  return { ctx, page };
}

const report = { base, label, at: new Date().toISOString(), checks: [] };

/** KPI card geometry: does the icon tile overlap its title, and is the title clipped? */
function kpiProbe() {
  const out = [];
  document.querySelectorAll('.v3-summary-card').forEach((card) => {
    const tile = card.querySelector('.v3-icon-tile, .v3-badge');
    const title = card.querySelector('.v3-summary-card-title');
    const figure = card.querySelector('.v3-summary-card-figure');
    if (!tile || !title) return;
    const t = tile.getBoundingClientRect();
    const ti = title.getBoundingClientRect();
    const overlap = !(t.right <= ti.left + 1 || ti.right <= t.left + 1 || t.bottom <= ti.top + 1 || ti.bottom <= t.top + 1);
    out.push({
      label: (title.textContent || '').trim().slice(0, 40),
      overlap,
      gapPx: Math.round(ti.left - t.right),
      titleClipped: title.scrollWidth > title.clientWidth + 1,
      figure: (figure?.textContent || '').trim().slice(0, 30),
      figureClipped: figure ? figure.scrollWidth > figure.clientWidth + 1 : false,
      cardRight: Math.round(card.getBoundingClientRect().right),
      titleRight: Math.round(ti.right),
    });
  });
  return out;
}

for (const [w, h] of [[1440, 900], [390, 844], [320, 720]]) {
  const { ctx, page } = await signedIn({ width: w, height: h });

  // 1. Purchase order hub KPI cards.
  await page.goto(`${base}/dashboard/purchase-orders`, { waitUntil: "networkidle" });
  await page.waitForTimeout(4000);
  report.checks.push({ width: w, screen: "po-hub-kpi", cards: await page.evaluate(kpiProbe) });
  await page.screenshot({ path: `${shots}/${label}-po-hub-${w}.png` });

  // 2. Workspace switcher panel: open it the way the owner did.
  const opener = page.locator("[aria-label^='Switch workspace']:visible").first();
  if (await opener.count()) {
    await opener.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const panel = await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      // what is painted on top of the panel centre?
      const mid = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
      return {
        background: cs.backgroundColor,
        opacity: cs.opacity,
        zIndex: cs.zIndex,
        top: Math.round(r.top),
        width: Math.round(r.width),
        topmostInsidePanel: el.contains(mid),
        topmostTag: mid ? `${mid.tagName}.${mid.className}`.slice(0, 80) : null,
      };
    });
    report.checks.push({ width: w, screen: "workspace-switcher", panel });
    await page.screenshot({ path: `${shots}/${label}-switcher-${w}.png` });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    const closed = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
    report.checks.push({ width: w, screen: "workspace-switcher-escape", closedByEscape: closed });
  }

  // 3. Mobile navigation on an AP document route.
  if (w <= 390) {
    const docId = await page.evaluate(async () => {
      try {
        const r = await fetch("/api/bff/documents?limit=1", { credentials: "include" });
        const j = await r.json();
        const rows = Array.isArray(j) ? j : (j.items || j.documents || []);
        return rows[0]?.id || rows[0]?.document_id || null;
      } catch { return null; }
    });
    const navRoute = docId ? `/dashboard/document/${docId}/ap-processing` : "/dashboard/ap/exceptions";
    await page.goto(`${base}${navRoute}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(3500);
    report.checks.push({ width: w, screen: "mobile-nav-route", navRoute });
    const nav = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.v3m-bottomnav a, .v3m-bottomnav button')];
      return items.map((el) => ({
        label: (el.textContent || "").trim().slice(0, 24),
        current: el.getAttribute("aria-current") || el.getAttribute("data-current") || null,
        cls: el.className.slice(0, 60),
      }));
    });
    report.checks.push({ width: w, screen: "mobile-nav-ap", nav });
  }

  await ctx.close();
}

await browser.close();
writeFileSync(`${shots}/${label}-probe.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2).slice(0, 4000));
