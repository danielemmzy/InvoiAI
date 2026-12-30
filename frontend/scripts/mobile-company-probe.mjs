/**
 * Mobile company switcher probe — the real control the owner tapped.
 *
 * Opens the header's company button (`aria-label="Current company: …"`), then
 * measures the dialog that opens: its paint, whether it is the topmost element,
 * where focus lands, whether Escape dismisses it and whether focus returns to
 * the opener. Runs at the two phone widths the owner walked through.
 *
 *   node scripts/mobile-company-probe.mjs <baseUrl> [outJson]
 */
import { chromium } from "playwright";
import crypto from "node:crypto";
import { writeFileSync } from "node:fs";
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
const out = process.argv[3] || "/tmp/mobile-company.json";
const browser = await chromium.launch();
const results = [];

for (const [w, h] of [[390, 844], [320, 720]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const t = tenantCredentials("A");
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.fill("#login-email", t.email);
  await page.fill('input[type="password"]', t.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(5000);
  if (!page.url().includes("/dashboard")) {
    await page.goto(`${base}/dashboard`, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
  }
  if (page.url().includes("/mfa")) {
    const cells = page.locator(".au-otp input");
    await cells.first().waitFor({ timeout: 20000 });
    const code = totp(t.totp_secret);
    for (let i = 0; i < 6; i += 1) await cells.nth(i).fill(code[i]);
    await page.getByRole("button", { name: /^Verify$/ }).click();
    await page.waitForTimeout(6000);
  }
  await page.goto(`${base}/dashboard/work-queue`, { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);

  const opener = page.locator('[aria-label^="Current company"]').first();
  const openerPresent = (await opener.count()) > 0;
  const scrollBefore = await page.evaluate(() => window.scrollY);
  if (openerPresent) {
    await opener.click();
    await page.waitForTimeout(1500);
  }
  const opened = await page.evaluate(() => {
    const el = document.querySelector('[role="dialog"]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const mid = document.elementFromPoint(
      Math.round(r.left + r.width / 2),
      Math.round(r.top + Math.min(r.height / 2, 60)),
    );
    return {
      background: cs.backgroundColor,
      opacity: cs.opacity,
      zIndex: cs.zIndex,
      rect: { top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
      topmostInsidePanel: el.contains(mid),
      focusInside: el.contains(document.activeElement),
      focusTag: document.activeElement ? `${document.activeElement.tagName}` : null,
      bodyScrollLocked: getComputedStyle(document.body).overflow,
    };
  });

  let dismissed = null;
  let focusRestored = null;
  if (opened) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    dismissed = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
    focusRestored = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? (el.getAttribute("aria-label") || "").startsWith("Current company") : false;
    });
  }
  const scrollAfter = await page.evaluate(() => window.scrollY);
  results.push({ width: w, openerPresent, opened, dismissed, focusRestored, scrollBefore, scrollAfter });
  await page.screenshot({ path: `/tmp/shots/company-${w}.png` });
  await ctx.close();
}

await browser.close();
writeFileSync(out, JSON.stringify({ base, at: new Date().toISOString(), results }, null, 2));
console.log(JSON.stringify({ base, results }, null, 2));
