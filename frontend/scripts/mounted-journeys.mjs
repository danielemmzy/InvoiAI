/**
 * FreePi 1 — mounted authenticated frontend journeys.
 *
 * Drives the real protected BFF of this worktree's production build against the
 * isolated backend on 127.0.0.1:8897 with the shared synthetic tenant A. Real
 * password + real TOTP; nothing is stubbed, bypassed or weakened.
 *
 * Recorded per journey: the h1 the page paints, the canonical shell marker, any
 * uncaught page error, and the status of every /api/bff read the route made.
 * No credential, cookie, token or TOTP seed is written anywhere.
 *
 *   node scripts/v3/mounted-journeys.mjs http://localhost:3141 <out.json>
 */
import { writeFileSync } from "node:fs";
import crypto from "node:crypto";
import { chromium } from "playwright";
import { tenantCredentials } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";

/** RFC 6238 TOTP for the synthetic tenant's enrolled authenticator. */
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

/**
 * Real sign-in: password, then the approved AUTH-08 six-cell authenticator code.
 * The shared helper's selectors predate the Batch 1 auth boards, so the code
 * entry is driven through the board's own cells here.
 */
async function signIn(page, base) {
  const t = tenantCredentials("A");
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.fill("#login-email", t.email);
  await page.fill('input[type="password"]', t.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(4000);
  if (!page.url().includes("/mfa")) return page.url();
  const cells = page.locator(".au-otp input");
  await cells.first().waitFor({ state: "visible", timeout: 20_000 });
  const code = totp(t.totp_secret);
  for (let i = 0; i < 6; i += 1) await cells.nth(i).fill(code[i]);
  await page.getByRole("button", { name: /^Verify$/ }).click();
  await page.waitForTimeout(5000);
  return page.url();
}

const base = process.argv[2] || "http://localhost:3141";
const out = process.argv[3] || "/tmp/mounted-journeys.json";

/** Static (parameterless) authenticated routes across the customer boards. */
const ROUTES = [
  ["HOME-01", "/dashboard"],
  ["AP-01", "/dashboard/work-queue"],
  ["AP-02", "/dashboard/ap/exceptions"],
  ["AP-03", "/dashboard/approvals"],
  ["AP-04", "/dashboard/history"],
  ["AP-05", "/dashboard/upload"],
  ["AP-05M", "/dashboard/upload/capture"],
  ["AP-06", "/dashboard/upload/batch"],
  ["AP-16", "/dashboard/ap/payments"],
  ["AP-17", "/dashboard/ap/payments/review"],
  ["AP-18", "/dashboard/ap/payments/exceptions"],
  ["REP-01", "/dashboard/insights"],
  ["REP-02", "/dashboard/ap/aging"],
  ["AN-01", "/dashboard/analytics"],
  ["PR-01", "/dashboard/vendors"],
  ["PR-02", "/dashboard/vendors/new"],
  ["PR-06", "/dashboard/purchase-orders"],
  ["PR-07", "/dashboard/purchase-orders/new"],
  ["PR-08", "/dashboard/purchase-orders?view=receipts"],
  ["SRI-01", "/dashboard/ap/reconciliation"],
  ["SRI-02", "/dashboard/ap/reconciliation/advances"],
  ["SRI-04", "/dashboard/ap/reconciliation/credits"],
  ["SRI-06", "/dashboard/ap/reconciliation/delivery"],
  ["SRI-08", "/dashboard/ap/reconciliation/statements"],
  ["SRI-10", "/dashboard/ap/reconciliation/close"],
  ["SET-01", "/dashboard/settings"],
  ["SET-02", "/dashboard/settings/account"],
  ["SET-03", "/dashboard/settings/security"],
  ["SET-04", "/dashboard/settings/organization"],
  ["SET-05", "/dashboard/settings/organization-access"],
  ["SET-06", "/dashboard/settings/ap-rules"],
  ["SET-07", "/dashboard/settings/integrations"],
  ["SET-08", "/dashboard/settings/accounting"],
  ["SET-09", "/dashboard/settings/intake"],
  ["SET-10", "/dashboard/billing"],
  ["PER-01", "/dashboard/personal"],
  ["PER-02", "/dashboard/personal/expenses"],
  ["PER-03", "/dashboard/personal/budget"],
  ["WS-01", "/workspace"],
  ["WS-02", "/workspace/companies"],
];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const rows = [];
let landed = null;
try {
  landed = await signIn(page, base);
  rows.push({
    board: "AUTH-02",
    route: "/login",
    journey: "synthetic sign-in (real password + real TOTP)",
    landed,
    ok: String(landed).includes("/dashboard"),
  });
  const reloaded = await page.reload({ waitUntil: "domcontentloaded" }).then(() => page.url());
  rows.push({
    board: "HOME-01",
    route: "/dashboard",
    journey: "session survives a full reload",
    landed: reloaded,
    ok: String(reloaded).includes("/dashboard"),
  });
} catch (error) {
  rows.push({ board: "AUTH-02", route: "/login", journey: "synthetic sign-in", ok: false, error: String(error) });
}
const storage = await context.storageState();
await context.close();

if (!landed || !String(landed).includes("/dashboard")) {
  writeFileSync(out, JSON.stringify({ base, rows }, null, 2));
  await browser.close();
  console.log(JSON.stringify({ base, rows }, null, 2));
  process.exit(1);
}

for (const [board, route] of ROUTES) {
  const pageErrors = [];
  const bff = [];
  // Reuse the authenticated cookie jar from the sign-in context.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: storage });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => pageErrors.push(String(e.message).slice(0, 200)));
  pg.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/bff/")) bff.push({ path: u.pathname, status: r.status() });
  });
  let heading = null;
  let shell = null;
  let finalUrl = route;
  try {
    const res = await pg.goto(`${base}${route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await pg.waitForTimeout(2500);
    finalUrl = pg.url();
    heading = await pg.locator("h1").first().innerText().catch(() => null);
    shell = await pg.locator("aside.v3-rail").count();
    rows.push({
      board,
      route,
      document: res ? res.status() : null,
      finalUrl,
      heading: heading ? heading.trim().replace(/\s+/g, " ").slice(0, 90) : null,
      canonicalShell: shell > 0,
      pageErrors,
      bff: bff.slice(0, 12),
      redirectToLogin: finalUrl.includes("/login"),
    });
  } catch (error) {
    rows.push({ board, route, ok: false, error: String(error).slice(0, 200), pageErrors, bff });
  }
  await ctx.close();
}

await browser.close();
const summary = {
  base,
  backend: "http://127.0.0.1:8897",
  tenant: "A (synthetic)",
  at: new Date().toISOString(),
  journeys: rows.length,
  rendered: rows.filter((r) => r.heading).length,
  notRedirectedToLogin: rows.filter((r) => r.redirectToLogin === false).length,
  withPageErrors: rows.filter((r) => r.pageErrors?.length).length,
  rows,
};
writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, rows: undefined }, null, 2));
