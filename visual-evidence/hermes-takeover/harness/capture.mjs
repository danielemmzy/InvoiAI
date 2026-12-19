import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { DESKTOP, MOBILE } from "./selectors.mjs";

const require = createRequire("/tmp/hermes-takeover/frontend/package.json");
const { chromium } = require("@playwright/test");
const ROOT = "/tmp/hermes-takeover/visual-evidence/hermes-takeover";
const BASE = process.env.HERMES_BASE || "http://127.0.0.1:3232";
const REF_ROOT = "/home/developer/stitch-recovery";
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const workspace = { id: "hermes-synthetic", name: "Acme Global Ops", type: "business", role: "owner" };
const user = { user_id: "synthetic", email: "sarah.jenkins@acme.test", plan: "business", is_verified: true, onboarding_complete: true };

function todayAt(h, m) { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); }
const desktopDocs = [
  { id: "doc-eu-9482", file_name: "continental_cloud_q4_inv9482.pdf", file_type: "pdf", industry: "general", document_type: "invoice", status: "ready", validation_warnings: [], created_at: todayAt(10, 42), vendor_name: "Continental Cloud AG", document_number: "INV-EU-9482", currency: "EUR", total_amount: "18250.00", capture_status: "complete", human_review_status: "pending", file_size_bytes: Math.round(1.8 * 1024 * 1024), page_count: 3, source_channel: "Web Direct", uploader_name: "Sarah Jenkins" },
  { id: "doc-zeiss-88910", file_name: "zeiss_optical_sensors_batch_01.pdf", file_type: "pdf", industry: "general", document_type: "invoice", status: "processing", validation_warnings: [], created_at: todayAt(10, 39), vendor_name: "Zeiss Optronics", document_number: "ZE-88910", currency: "EUR", total_amount: "9410.00", capture_status: "processing", capture_progress: 74, processing_progress: 74, file_size_bytes: Math.round(4.2 * 1024 * 1024), page_count: 1, source_channel: "Email Ingestion", uploader_name: "Inbound Gateway" },
  { id: "doc-nordic-1049", file_name: "nordic_logistics_bol_invoice.pdf", file_type: "pdf", industry: "general", document_type: "invoice", status: "ready", validation_warnings: [], created_at: todayAt(10, 35), vendor_name: "Nordic Freight Solutions", document_number: "NFS-1049", currency: "EUR", total_amount: "3120.00", capture_status: "complete", human_review_status: "accepted", file_size_bytes: 890 * 1024, page_count: 2, source_channel: "Web Direct", uploader_name: "Sarah Jenkins" },
  { id: "doc-cooltech-1092", file_name: "datacenter_rack_cooling_nov.pdf", file_type: "pdf", industry: "general", document_type: "invoice", status: "ready", validation_warnings: [], created_at: todayAt(10, 14), vendor_name: "CoolTech Infra", document_number: "CT-1092", currency: "EUR", total_amount: "4200.00", capture_status: "complete", human_review_status: "accepted", file_size_bytes: Math.round(2.1 * 1024 * 1024), page_count: 1, source_channel: "Email Ingestion", uploader_name: "Inbound Gateway" },
  { id: "doc-meridian-4421", file_name: "meridian_consulting_retainer.pdf", file_type: "pdf", industry: "general", document_type: "invoice", status: "ready", validation_warnings: [], created_at: todayAt(9, 50), vendor_name: "Meridian Advisory", document_number: "MA-4421", currency: "USD", total_amount: "12500.00", capture_status: "complete", human_review_status: "pending", file_size_bytes: 640 * 1024, page_count: 1, source_channel: "Web Direct", uploader_name: "Sarah Jenkins" },
];
const mobileFields = { vendor_name: "Northstar Logistics", document_number: "INV-2026-0941", document_date: "2026-04-01", due_date: "", currency: "USD", subtotal: "", tax_amount: "", total_amount: "14820.00" };
const mobileFixture = {
  document: { id: "doc-1048", ...mobileFields, due_date: null, document_type: "invoice", file_name: "Illustrative invoice preview", status: "ready", capture_status: "complete", human_review_status: "pending", intelligence_status: "not_requested", created_at: "2026-04-01T12:00:00Z" },
  structured_data: { sections: { document: mobileFields }, raw_totals: mobileFields, extraction_confidence: "high" },
  ocr: { confidence_score: "0.986", page_count: 1, key_value_pairs: mobileFields },
  line_items: [], source_document: null, analysis: null, vendor: null, ready: true, actions: ["run_ap", "run_ai_analysis"],
};
const plans = [{ id: "business", display_name: "Business", price_monthly: 349, price_annual_monthly: 279, contact_sales: false, seats: "Unlimited", monthly_documents: "Unlimited", max_batch_upload: 50, max_accounting_integrations: 5, max_matching_ways: 3, max_business_workspaces: "Unlimited", export_formats: ["csv"], features: [] }];
const integrations = [{ id: "int-sap", provider: "sap", is_active: true, account_name: "SAP Live Link", metadata: { last_sync_at: new Date(Date.now() - 2 * 60 * 1000).toISOString(), status: "healthy" } }];

async function setup(page) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: BASE }]);
  await page.addInitScript(({ workspace, user }) => {
    localStorage.clear();
    localStorage.setItem("active_workspace_id", workspace.id);
    localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user, activeWorkspace: workspace }, version: 3 }));
  }, { workspace, user });
  await page.route("**/api/bff/**", async (route) => {
    const req = route.request(); const url = new URL(req.url()); const p = url.pathname;
    const json = (body, headers = {}) => route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(body) });
    if (p === "/api/bff/workspaces" || p === "/api/bff/workspaces/") return json([workspace]);
    if (p.endsWith("/workspaces/active")) return json(workspace);
    if (p.endsWith("/auth/me")) return json(user);
    if (p.endsWith("/billing/plans")) return json(plans);
    if (p.endsWith("/ap/email-address")) return json({ email_address: "invoices-emea@invoi.ai", is_active: true });
    if (p.endsWith("/integrations")) return json(integrations);
    if (p === "/api/bff/documents" || p === "/api/bff/documents/") return json(desktopDocs, { "x-total-count": "5" });
    if (p.endsWith("/documents/doc-1048/intelligence")) return json(mobileFixture);
    if (p.endsWith("/documents/doc-1048/status")) return json({ document_id: "doc-1048", ap_status: "not_started" });
    if (p.endsWith("/documents/doc-1048")) return json(mobileFixture.document);
    if (p.endsWith("/ap/action-access")) return json({ permissions: ["finance:view"] });
    return json([]);
  });
}
async function fonts(page) {
  await page.evaluate(async () => {
    await Promise.all([
      document.fonts.load('14px "DM Sans"'), document.fonts.load('600 14px "DM Sans"'),
      document.fonts.load('20px "Material Symbols Outlined"'),
    ]);
    await document.fonts.ready;
  });
  return page.evaluate(() => ({
    dmSans: document.fonts.check('14px "DM Sans"'),
    material: document.fonts.check('20px "Material Symbols Outlined"'),
    loaded: [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.weight} ${f.style}`),
  }));
}
async function measureApp(page, map, rootSelector) {
  return page.evaluate(({ map, rootSelector }) => {
    const out = [];
    for (const row of map) {
      const [name, , sel, flag] = row;
      let el = document.querySelector(sel);
      if (!el) { out.push([name, null]); continue; }
      const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      out.push([name, { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), computed: {
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, fontWeight: cs.fontWeight,
        letterSpacing: cs.letterSpacing, color: cs.color, backgroundColor: cs.backgroundColor,
        borderRadius: cs.borderRadius, padding: cs.padding, borderTopWidth: cs.borderTopWidth,
        borderBottomWidth: cs.borderBottomWidth, borderLeftWidth: cs.borderLeftWidth, borderRightWidth: cs.borderRightWidth,
        borderColor: cs.borderColor, boxShadow: cs.boxShadow, textAlign: cs.textAlign,
      } }]);
    }
    const rootEl = document.querySelector(rootSelector); const rootRect = rootEl?.getBoundingClientRect();
    return { root: rootRect ? { x: +rootRect.x.toFixed(2), y: +rootRect.y.toFixed(2), w: +rootRect.width.toFixed(2), h: +rootRect.height.toFixed(2) } : null, elements: out };
  }, { map, rootSelector });
}
async function measureReference(page, map) {
  return page.evaluate((map) => {
    const out = [];
    for (const row of map) {
      const [name, sel, , flag] = row;
      let el = document.querySelector(sel);
      if (el && flag === "parent") el = el.parentElement;
      if (el && flag === "sibling") el = el.parentElement?.parentElement?.nextElementSibling?.children?.[0] ?? null;
      if (el && flag === "sibling2") el = el.parentElement?.parentElement?.nextElementSibling?.children?.[1] ?? null;
      if (!el) { out.push([name, null]); continue; }
      const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      out.push([name, { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), computed: {
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, fontWeight: cs.fontWeight,
        letterSpacing: cs.letterSpacing, color: cs.color, backgroundColor: cs.backgroundColor,
        borderRadius: cs.borderRadius, padding: cs.padding, borderTopWidth: cs.borderTopWidth,
        borderBottomWidth: cs.borderBottomWidth, borderLeftWidth: cs.borderLeftWidth, borderRightWidth: cs.borderRightWidth,
        borderColor: cs.borderColor, boxShadow: cs.boxShadow, textAlign: cs.textAlign,
      } }]);
    }
    let root = null;
    const wrapper = document.querySelector('.px-space-lg.py-space-md');
    if (wrapper) {
      const cs = getComputedStyle(wrapper); const r = wrapper.getBoundingClientRect();
      root = { x: +(r.x + parseFloat(cs.paddingLeft)).toFixed(2), y: +(r.y + parseFloat(cs.paddingTop)).toFixed(2), w: +(r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)).toFixed(2), h: +(r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)).toFixed(2), computed: { padding: cs.padding } };
    } else {
      const status = document.querySelector('main > div:nth-child(1)'); const r = status?.getBoundingClientRect();
      if (r) root = { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) };
    }
    return { root, elements: out, bodyBg: getComputedStyle(document.body).backgroundColor, mainBg: getComputedStyle(document.querySelector('main') || document.body).backgroundColor };
  }, map);
}
async function capturePage(browser, screen) {
  const ctx = await browser.newContext({ viewport: screen.viewport, deviceScaleFactor: 2, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  await setup(page);
  await page.goto(BASE + screen.route, { waitUntil: "networkidle" });
  await page.waitForSelector(screen.readySelector, { state: "visible", timeout: 30000 });
  await page.waitForTimeout(700);
  const fontState = await fonts(page);
  if (screen.id === "82e5c4c9cfa4488390118514a8332000") {
    const count = await page.locator(".hi-table tbody tr").count();
    if (count !== 5) throw new Error(`expected 5 desktop queue rows, got ${count}`);
  }
  const appImagePath = screen.device === "desktop" ? `application/desktop/${screen.id}.png` : `application/mobile/${screen.id}.png`;
  await page.screenshot({ path: path.join(ROOT, appImagePath), fullPage: false });
  const geometry = await measureApp(page, screen.map, screen.appRootSelector);
  let contentShot = null;
  if (screen.device === "mobile") {
    await page.addStyleTag({ content: ".hc-m-actions{visibility:hidden !important;}" });
    contentShot = `application/mobile/${screen.id}-content-no-action-bar.png`;
    await page.screenshot({ path: path.join(ROOT, contentShot), fullPage: false });
    await page.locator("style").last().evaluate((el) => el.remove());
    await page.setViewportSize({ width: 390, height: 995 });
    await page.waitForTimeout(400);
    screen.declaredImage = `application/mobile/${screen.id}-declared-390x995.png`;
    await page.screenshot({ path: path.join(ROOT, screen.declaredImage), fullPage: false });
  }
  const shell = await page.evaluate(() => {
    const info = {};
    for (const [key, sel] of Object.entries({ topbar: ".dash-topbar", sidebar: ".sidebar", dashBody: ".dash-body", contextualBack: ".dash-body > div:first-child", pageRoot: ".hi-hub", mobileRoot: ".hc-mobile-capture", mobileHeader: ".dash-topbar", mobileActions: ".hc-m-actions", mobileStatus: ".hc-m-status-row" })) {
      const el = document.querySelector(sel); if (!el) continue;
      const r = el.getBoundingClientRect(); info[key] = { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) };
    }
    return info;
  });
  await ctx.close();
  return { appImagePath, fontState, geometry, consoleErrors, shell, contentShot };
}

// capture script continues in part 2 appended below

const SCREENS = [
  {
    device: "desktop", group: "desktop", id: "82e5c4c9cfa4488390118514a8332000", title: "Invoice Upload & Intake Hub",
    viewport: { width: 1280, height: 1126 }, dpr: 2, route: "/dashboard/upload", readySelector: ".hi-hub", appRootSelector: ".hi-hub", map: DESKTOP,
    appRootKind: "hub",
  },
  {
    device: "mobile", group: "mobile", id: "032358c241c843fd8ba4058c57725655", title: "Mobile Document Intelligence — Capture Review",
    viewport: { width: 390, height: 844 }, dpr: 2, route: "/dashboard/document/doc-1048", readySelector: ".hc-mobile-capture", appRootSelector: ".hc-m-status-row", map: MOBILE,
    appRootKind: "status",
  },
];

const manifest = JSON.parse(fs.readFileSync(path.join(REF_ROOT, "manifest.json"), "utf8"));
const browser = await chromium.launch();
const output = {};
try {
  for (const screen of SCREENS) {
    const refEntry = manifest.screens.find((s) => s.screen_id === screen.id);
    const refPng = path.join(REF_ROOT, refEntry.image.path);
    const refHtml = path.join(REF_ROOT, refEntry.html.path);
    const pngSha = sha(refPng), htmlSha = sha(refHtml);
    if (pngSha !== refEntry.image.sha256) throw new Error(`reference image hash mismatch for ${screen.id}`);
    if (htmlSha !== refEntry.html.sha256) throw new Error(`reference HTML hash mismatch for ${screen.id}`);
    const refExt = path.extname(refPng);
    const refPngOut = `references/${screen.id}${refExt}`;
    const refHtmlOut = `references/${screen.id}.html`;
    fs.mkdirSync(path.join(ROOT, "references"), { recursive: true });
    fs.copyFileSync(refPng, path.join(ROOT, refPngOut));
    fs.copyFileSync(refHtml, path.join(ROOT, refHtmlOut));
    if (sha(path.join(ROOT, refPngOut)) !== pngSha || sha(path.join(ROOT, refHtmlOut)) !== htmlSha) throw new Error("reference copy hash mismatch");

    // Application capture at native reference viewport (production build, fixture-backed synthetic BFF).
    const app = await capturePage(browser, screen);

    // Reference HTML geometry at identical viewport/DPR.
    const refCtx = await browser.newContext({ viewport: screen.viewport, deviceScaleFactor: screen.dpr, reducedMotion: "reduce" });
    const refPage = await refCtx.newPage();
    await refPage.goto("file://" + refHtml, { waitUntil: "networkidle" });
    await refPage.evaluate(async () => {
      await Promise.all([document.fonts.load('14px "DM Sans"'), document.fonts.load('600 14px "DM Sans"'), document.fonts.load('20px "Material Symbols Outlined"')]);
      await document.fonts.ready;
    });
    await refPage.waitForTimeout(900);
    const refFonts = await refPage.evaluate(() => ({
      dmSans: document.fonts.check('14px "DM Sans"'),
      material: document.fonts.check('20px "Material Symbols Outlined"'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      mainBg: getComputedStyle(document.querySelector("main") || document.body).backgroundColor,
      painted: !!document.querySelector("main") && getComputedStyle(document.querySelector("main")).backgroundColor !== "rgba(0, 0, 0, 0)",
    }));
    const refGeom = await measureReference(refPage, screen.map);
    await refCtx.close();

    const refMap = new Map(refGeom.elements.map(([n, r]) => [n, r]));
    const appMap = new Map(app.geometry.elements.map(([n, r]) => [n, r]));
    const combinedElements = screen.map.map(([name]) => [name, refMap.get(name) || null, appMap.get(name) || null]);

    const appGeom = app.geometry;
    const refRoot = refGeom.root;
    const appRoot = appGeom.root;
    const dpr = screen.dpr;
    const crop = (rect) => ({ x: Math.round(rect.x * dpr), y: Math.round(rect.y * dpr), w: Math.round(rect.w * dpr), h: Math.round(rect.h * dpr) });
    const appRootRect = screen.appRootKind === "hub"
      ? app.shell.pageRoot
      : app.shell.mobileStatus;
    if (!appRootRect) throw new Error("application root rect missing");

    const record = {
      screen_id: screen.id, title: screen.title, device: screen.device,
      source_commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: "/tmp/hermes-takeover", encoding: "utf8" }).trim(),
      source_branch: execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: "/tmp/hermes-takeover", encoding: "utf8" }).trim(),
      source_worktree_status: execFileSync("git", ["status", "--porcelain", "--", "frontend"], { cwd: "/tmp/hermes-takeover", encoding: "utf8" }).trim().split("\n").filter(Boolean),
      source_worktree_status_scope: "frontend source tree (evidence artifacts excluded)",
      source_hashes: Object.fromEntries([
        "frontend/src/app/dashboard/upload/page.tsx",
        "frontend/src/app/dashboard/document/[id]/page.tsx",
        "frontend/src/components/documents/InvoiceIntakeHub.tsx",
        "frontend/src/components/documents/invoice-intake.css",
        "frontend/src/components/documents/DocumentWorkbench.tsx",
        "frontend/src/components/documents/document-workbench.css",
        "frontend/src/components/documents/hermes-fonts.css",
        "frontend/src/components/documents/MaterialIcon.tsx",
        "frontend/src/hooks/useUpload.ts",
        "frontend/src/api/documents.ts",
        "frontend/src/types/index.ts",
        "frontend/src/components/layout/DashboardLayout.tsx",
      ].map((file) => [file, sha(path.join("/tmp/hermes-takeover", file))])),
      runtime: "Next.js production build (`npm run build` + `npm start`); no dev overlay",
      application_base_url: BASE,
      viewport_css: screen.viewport, device_scale_factor: dpr,
      full_page: false,
      fixture: {
        kind: "Playwright-intercepted synthetic BFF fixtures (not live backend, not authenticated staging E2E)",
        equivalence: screen.device === "desktop"
          ? "Five queue rows transcribe the reference document names, channels, uploader labels, statuses, amounts, sizes and page counts. Honest contract differences: local upload accepts PDF/JPEG/PNG/WebP at 10MB (not TIFF/XML at 25MB); 'Sync ERP Invoices' is disabled because no workspace sync contract; ERP status text derives from a fixture integration with status=healthy; uploader/channel/size/pages are optional API metadata."
          : "Captured field values match the reference fixture (Northstar Logistics, INV-2026-0941, 2026-04-01, empty due date, USD, 14,820.00, 1 page). Source preview remains an illustrative skeleton and the source sheet honestly reports unavailable when the API supplies no signed preview. Intake actions are reachable from the status row sheet so the main reference frame is not enlarged.",
      },
      reference_html: { file: refHtmlOut, sha256: htmlSha, manifest_sha256: refEntry.html.sha256 },
      reference_image: { file: refPngOut, sha256: pngSha, manifest_sha256: refEntry.image.sha256, dimensions_px: [refEntry.image.width || null, refEntry.image.height || null] },
      reference_manifest_declared: refEntry.declared,
      reference_fonts: refFonts,
      application_fonts: app.fontState,
      console_errors: app.consoleErrors,
      application_image: app.appImagePath,
      application_image_sha256: sha(path.join(ROOT, app.appImagePath)),
      application_image_content: app.contentShot || app.appImagePath,
      application_image_content_sha256: sha(path.join(ROOT, app.contentShot || app.appImagePath)),
      application_declared_image: screen.declaredImage || null,
      application_declared_image_sha256: screen.declaredImage ? sha(path.join(ROOT, screen.declaredImage)) : null,
      shell_geometry: { reference_header_or_shell: refRoot, application_shell: app.shell },
      geometry: { reference_root: refRoot, application_root: appRoot, elements: combinedElements },
    };

    if (screen.device === "desktop") {
      const refContent = { x: refRoot.x, y: refRoot.y, w: refRoot.w, h: Math.min(appRoot.h, refRoot.h) };
      const appContent = { x: appRoot.x, y: appRoot.y, w: appRoot.w, h: Math.min(appRoot.h, refRoot.h) };
      record.content_crop = {
        reference: crop(refContent), application: crop(appContent),
        reference_origin_css: { x: refContent.x, y: refContent.y }, application_origin_css: { x: appContent.x, y: appContent.y },
        reference_box_css: { w: refContent.w, h: refContent.h }, application_box_css: { w: appContent.w, h: appContent.h },
        note: "Reference box is the .px-space-lg.py-space-md inner content region (976 CSS wide). Application box is .hi-hub (964 CSS wide because the legacy DashboardLayout body padding is 38px vs reference 24px); 12 CSS px / 24 native px width is unmatched and reported.",
      };
    } else {
      const statusRef = refMap.get("statusRow");
      const statusApp = appMap.get("statusRow");
      if (!statusRef || !statusApp) throw new Error("mobile status row missing");
      const availRef = 844 - statusRef.y; // viewport cut and fixed action bar top at 724
      const hCss = Math.min(652, 844 - statusRef.y, 844 - statusApp.y);
      const refCropCss = { x: statusRef.x, y: statusRef.y, w: statusRef.w, h: hCss };
      const appCropCss = { x: statusApp.x, y: statusApp.y, w: statusApp.w, h: hCss };
      record.content_crop = {
        reference: crop(refCropCss), application: crop(appCropCss),
        reference_origin_css: { x: statusRef.x, y: statusRef.y }, application_origin_css: { x: statusApp.x, y: statusApp.y },
        reference_box_css: { w: statusRef.w, h: hCss }, application_box_css: { w: statusApp.w, h: hCss },
        note: "Content column above the reference fixed action bar top (y=724 CSS): status row, preview card and upper captured-details fields. Application action bar is hidden for this crop only to remove overlay; element geometry covers the remainder of the form and the action bar.",
      };
      record.action_crop = crop({ x: 0, y: 724, w: 390, h: 120 });
    }
    output[screen.group] = record;
  }
} finally {
  await browser.close();
}
fs.mkdirSync(path.join(ROOT, "raw"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "raw/capture.json"), JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify({ desktop: { app: output.desktop.application_image, console_errors: output.desktop.console_errors, fonts: output.desktop.application_fonts, content_crop: output.desktop.content_crop }, mobile: { app: output.mobile.application_image, console_errors: output.mobile.console_errors, fonts: output.mobile.application_fonts, content_crop: output.mobile.content_crop } }, null, 2));
