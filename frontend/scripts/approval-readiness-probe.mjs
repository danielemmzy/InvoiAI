/**
 * AP readiness and approval screen probe.
 *
 * Signs in, reads the authoritative readiness contract through the preview's
 * own BFF, then records what the approvals screen offers this caller. Nothing
 * from the session is printed, and no decision is ever submitted.
 *
 *   node scripts/approval-readiness-probe.mjs <baseUrl> <shotDir> [label]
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
const label = process.argv[4] || "readiness";
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
const out = { base, label, at: new Date().toISOString(), widths: [] };

for (const [w, h] of [[1440, 900], [390, 844]]) {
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

  const readiness = await page.evaluate(async () => {
    const r = await fetch("/api/bff/approvals/readiness", { credentials: "include" });
    const body = await r.json().catch(() => null);
    return { status: r.status, body };
  });

  await page.goto(`${base}/dashboard`, { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  const checklist = await page.evaluate(() =>
    [...document.querySelectorAll("[data-setup-step]")].map((el) => ({
      step: el.getAttribute("data-setup-step"),
      text: (el.textContent || "").trim().slice(0, 90),
      link: el.querySelector("a")?.getAttribute("href") ?? null,
    })),
  );
  await page.screenshot({ path: `${shots}/${label}-home-${w}.png` });

  await page.goto(`${base}/dashboard/approvals`, { waitUntil: "networkidle" });
  await page.waitForTimeout(3500);
  const screen = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")].filter((b) =>
      /^(Approve|Reject|Return for correction)$/.test((b.textContent || "").trim()),
    );
    return {
      decisions: buttons.map((b) => ({ label: (b.textContent || "").trim(), disabled: b.disabled })),
      notices: [...document.querySelectorAll(".ap-wiz-notice")].map((n) => (n.textContent || "").trim().slice(0, 140)),
    };
  });
  await page.screenshot({ path: `${shots}/${label}-approvals-${w}.png` });
  out.widths.push({ w, readiness, checklist, screen });
  await ctx.close();
}

await browser.close();
writeFileSync(`${shots}/${label}-probe.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2).slice(0, 2500));
