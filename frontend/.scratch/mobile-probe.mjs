/**
 * One-off geometry probe: reference mobile frame vs live application.
 * Usage: node .scratch/mobile-probe.mjs <frame-slug> [--base=http://127.0.0.1:3111]
 */
import path from "node:path";
import { createRequire } from "node:module";
import { frameBySlug, REFERENCE_ROOT } from "../tests/visual/frames.mjs";
import { bffRoutes, sessionScript, workspaceId } from "../tests/visual/fixtures.mjs";

const frontendRoot = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const slug = process.argv[2];
const base = (process.argv.find((a) => a.startsWith("--base=")) ?? "--base=http://127.0.0.1:3111").slice(7);
const frame = frameBySlug(slug);
const scale = frame.scale ?? 2;

const browser = await chromium.launch();
const ctxOpts = {
  viewport: frame.viewport,
  deviceScaleFactor: scale,
  locale: "en-GB",
  timezoneId: "Europe/London",
  reducedMotion: "reduce",
  colorScheme: "light",
};

// reference
const refCtx = await browser.newContext(ctxOpts);
const refPage = await refCtx.newPage();
await refPage.goto("file://" + path.join(REFERENCE_ROOT, frame.reference, `${frame.reference}.html`));
await refPage.evaluate(() => document.fonts?.ready);
const refProbe = await refPage.evaluate(() => {
  const nav = document.querySelector("nav[aria-label]");
  const items = nav ? [...nav.querySelectorAll("a")] : [];
  const active = items.find((a) => a.getAttribute("aria-current") === "page");
  const card = document.querySelector("main a.block, section a.block");
  const cardFoot = card?.querySelector("div:last-child");
  const badge = card?.querySelector("span.inline-flex");
  const cs = (el) => (el ? getComputedStyle(el) : null);
  return {
    navItems: items.map((a) => a.textContent.replace(/\s+/g, " ").trim()),
    activeBg: active ? cs(active).backgroundColor : null,
    activeColor: active ? cs(active).color : null,
    activeFontWeight: active ? cs(active).fontWeight : null,
    navHeight: nav ? Math.round(nav.getBoundingClientRect().height) : null,
    navPadding: nav ? cs(nav).padding : null,
    card: card ? Math.round(card.getBoundingClientRect().height) : null,
    cardPadding: card ? cs(card).padding : null,
    cardFootPadTop: cardFoot ? cs(cardFoot).paddingTop : null,
    cardFootMarginTop: cardFoot ? cs(cardFoot).marginTop : null,
    cardGap: card?.parentElement ? cs(card.parentElement).rowGap : null,
    badgeHeight: badge ? Math.round(badge.getBoundingClientRect().height) : null,
    badgeFont: badge ? cs(badge).fontSize + "/" + cs(badge).fontWeight : null,
    h1: (() => { const h = document.querySelector("h1"); return h ? Math.round(h.getBoundingClientRect().height) + " " + cs(h).fontSize + " " + cs(h).fontWeight : null; })(),
    erp: (() => { const e = [...document.querySelectorAll("header span")].find((s) => /synced/i.test(s.textContent)); return e ? e.textContent.trim() : null; })(),
  };
});
await refCtx.close();

// app
const appCtx = await browser.newContext(ctxOpts);
await appCtx.route("**/api/bff/**", (route) => bffRoutes({
  paymentsCurrency: frame.paymentsCurrency,
  settings: frame.fixtures === "settings",
})(route));
await appCtx.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
await appCtx.addInitScript(sessionScript(), {
  workspace: workspaceId,
  path: frame.route,
  workspaceName: "Acme Corp",
  entity: "US-HQ",
  currency: "USD",
  email: "sarah.jenkins@acmeglobal.example",
  role: "ap_specialist",
});
const appPage = await appCtx.newPage();
await appPage.goto(base + frame.route, { waitUntil: "domcontentloaded" });
await appPage.waitForLoadState("networkidle").catch(() => {});
await appPage.waitForTimeout(500);
await appPage.evaluate(() => document.fonts?.ready);
const appProbe = await appPage.evaluate(() => {
  const nav = document.querySelector("nav.sk-bottom-nav, nav[aria-label='Mobile navigation']");
  const items = nav ? [...nav.querySelectorAll("a")] : [];
  const active = items.find((a) => a.getAttribute("aria-current") === "page");
  const card = document.querySelector(".sk-mobile-card");
  const cardFoot = card?.querySelector(".sk-mobile-card-foot");
  const badge = card?.querySelector(".sk-mobile-badge");
  const cs = (el) => (el ? getComputedStyle(el) : null);
  return {
    navItems: items.map((a) => a.textContent.replace(/\s+/g, " ").trim()),
    activeBg: active ? cs(active).backgroundColor : null,
    activeColor: active ? cs(active).color : null,
    activeFontWeight: active ? cs(active).fontWeight : null,
    navHeight: nav ? Math.round(nav.getBoundingClientRect().height) : null,
    navPadding: nav ? cs(nav).padding : null,
    card: card ? Math.round(card.getBoundingClientRect().height) : null,
    cardPadding: card ? cs(card).padding : null,
    cardFootPadTop: cardFoot ? cs(cardFoot).paddingTop : null,
    cardFootMarginTop: cardFoot ? cs(cardFoot).marginTop : null,
    cardGap: card?.parentElement ? cs(card.parentElement).rowGap : null,
    badgeHeight: badge ? Math.round(badge.getBoundingClientRect().height) : null,
    badgeFont: badge ? cs(badge).fontSize + "/" + cs(badge).fontWeight : null,
    h1: (() => { const h = document.querySelector(".sk-mobile-head h1"); return h ? Math.round(h.getBoundingClientRect().height) + " " + cs(h).fontSize + " " + cs(h).fontWeight : null; })(),
    erp: (() => { const e = document.querySelector(".sk-mobile-erp"); return e ? e.textContent.trim() : null; })(),
  };
});
await appCtx.close();
await browser.close();

const keys = Object.keys(refProbe);
const rows = keys.map((k) => {
  const r = JSON.stringify(refProbe[k]);
  const a = JSON.stringify(appProbe[k]);
  return `${r === a ? "  " : "≠ "}${k.padEnd(18)} ref=${r}  app=${a}`;
});
console.log(rows.join("\n"));
