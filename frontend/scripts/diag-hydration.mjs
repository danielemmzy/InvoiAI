/**
 * Diagnostics for the React #418 hydration mismatch on the two creation boards.
 *
 * It never suppresses, silences or works around the error. It records the exact
 * server HTML for the route and the client DOM after hydration, so the offending
 * node can be named from the difference instead of guessed.
 *
 *   node scripts/diag-hydration.mjs <route> [--utm=1]
 */
import { chromium } from "playwright";
import crypto from "node:crypto";
import { writeFileSync } from "node:fs";
import { tenantCredentials } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";

function totp(base32, step = 30) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of String(base32).toUpperCase().replace(/=+$/, "")) bits += A.indexOf(c).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const ctr = Math.floor(Date.now() / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(ctr / 2 ** 32), 0);
  buf.writeUInt32BE(ctr >>> 0, 4);
  const h = crypto.createHmac("sha1", Buffer.from(bytes)).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000).padStart(6, "0");
}

const route = process.argv[2] || "/dashboard/vendors/new";
const base = process.env.BASE || "http://localhost:3141";
const outDir = process.env.OUT || "/tmp/hydration";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("CONSOLE", m.type(), m.text().slice(0, 400)); });

const t = tenantCredentials("A");
await page.goto(`${base}/login`, { waitUntil: "networkidle" });
await page.fill("#login-email", t.email);
await page.fill('input[type="password"]', t.password);
await page.locator('button[type="submit"]').first().click();
await page.waitForTimeout(4000);
if (page.url().includes("/mfa")) {
  const cells = page.locator(".au-otp input");
  await cells.first().waitFor();
  const code = totp(t.totp_secret);
  for (let i = 0; i < 6; i += 1) await cells.nth(i).fill(code[i]);
  await page.getByRole("button", { name: /^Verify$/ }).click();
  await page.waitForTimeout(5000);
}

let ssr = null;
page.on("response", async (r) => {
  if (r.request().resourceType() === "document") console.log("DOC", r.status(), r.url());
  if (r.url().endsWith(route) && r.request().resourceType() === "document") {
    ssr = await r.text().catch(() => null);
  }
});
await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(3000);
const client = await page.evaluate(() => document.documentElement.outerHTML);

writeFileSync(`${outDir}/ssr.html`, ssr || "");
writeFileSync(`${outDir}/client.html`, client);
console.log("pageErrors:", errors.length, errors[0] || "none");
console.log("ssr bytes:", (ssr || "").length, "client bytes:", client.length);
await browser.close();
