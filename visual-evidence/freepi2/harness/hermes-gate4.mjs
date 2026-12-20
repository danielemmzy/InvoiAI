/**
 * Hermes Gate 4 native-pixel evidence — the invoice intake operational family.
 *
 * Fifteen approved frames measured against the recovered Stitch originals with
 * the single metric implementation in run.mjs:
 *   13530be0 forwarding & security dialog, a00e4a85 rotate confirmation,
 *   c320d80f add-vendor-domain modal, 7a5a84fc security policies page,
 *   0cf8a52d batch ingestion console, a9034ad7 ingestion drawer, 77bfaadd
 *   paused drawer, b98a1caf congestion drawer, b0a65cb1 completed drawer,
 *   47ead7e4 parser exception drawer, 08927eeb preprocessing review,
 *   53ce7253 inbound quarantine log, 61d73617 quarantine & DLQ register,
 *   9820ddc5 / e4bf45b7 manual key-from-image workbench.
 *
 * Fixtures are synthetic and intercepted at the network boundary. Failure and
 * congestion states come from real response codes and real UI interaction, and
 * the signed source preview is a synthetic data URL stand-in for the signed URL
 * the API issues — the workbench itself renders whatever URL the API returns.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { compare, stageDirs, sha256File } from "./run.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");

const BASE = process.env.CAPTURE_BASE || "http://127.0.0.1:3100";
const OUT = "/tmp/freepi2/visual-evidence/freepi2";
const REPO = "/tmp/freepi2";
const MANIFEST = "/home/developer/stitch-recovery/manifest.json";
const WORKSPACE = { id: "gate4-synthetic", name: "Acme Global Ops", type: "business", role: "owner" };
const USER = { user_id: "synthetic-owner", id: "synthetic-owner", email: "ap@acme.example", plan: "business", is_verified: true, onboarding_complete: true };
const PLAYWRIGHT_VERSION = JSON.parse(fs.readFileSync("/home/developer/invoiai-frontend-launch/frontend/node_modules/@playwright/test/package.json", "utf8")).version;

const EMAIL = "ap-invoices@acmeglobal.invoiai.io";

const batchDocuments = [
  { id: "doc-b01", file_name: "INV-2026-0982-Grainger.pdf", vendor_name: "Grainger Industrial Supply", document_number: "INV-2026-0982", total_amount: "14289.40", currency: "USD", confidence: 0.982, capture_status: "complete", ap_status: "not_started" },
  { id: "doc-b02", file_name: "zeiss_optics_lens_nov.pdf", vendor_name: "Carl Zeiss Industrial", document_number: "ZB-77120", total_amount: "9800.00", currency: "EUR", confidence: null, capture_status: "processing", capture_progress: 74, ap_status: null },
  { id: "doc-b03", file_name: "nordic_freight_sea_8819.pdf", vendor_name: "Nordic Maritime Logistics", document_number: "NFS-8819", total_amount: null, currency: "EUR", confidence: 0.42, capture_status: "processing", capture_progress: 42, ap_status: null },
  { id: "doc-b04", file_name: "INV-88910-DUPLICATE.pdf", vendor_name: "Fastenal Industrial Co.", document_number: "INV-88910", total_amount: "3410.00", currency: "USD", confidence: 0.945, capture_status: "failed", capture_error: "ERR_OCR_UNREADABLE_MATRIX: halftone noise below threshold; no reliable line table recovered.", ap_status: null },
  { id: "doc-b05", file_name: "DHL_Express_AirWaybill_6601.pdf", vendor_name: "DHL Global Forwarding", document_number: "DHL-6601", total_amount: "1850.75", currency: "USD", confidence: 0.994, capture_status: "complete", ap_status: "matching", validation_warnings: ["File hash matches previous document INV-2026-0418 (duplicate suspected)", "Invoice number duplicates voucher DHL-6601"] },
  { id: "doc-b06", file_name: "Honeywell_Sensors_Q4.pdf", vendor_name: "Honeywell Process Solutions", document_number: "HON-Q4-4412", total_amount: "22430.00", currency: "USD", confidence: 0.967, capture_status: "complete", ap_status: null },
  { id: "doc-b07", file_name: "aws_cloud_monthly_oct.pdf", vendor_name: "Amazon Web Services Inc.", document_number: null, total_amount: null, currency: "USD", confidence: null, capture_status: "pending", ap_status: null },
];

const SYNTHETIC_PREVIEW = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1320" viewBox="0 0 1000 1320"><rect width="1000" height="1320" fill="#faf8f5"/><text x="64" y="120" font-family="Helvetica" font-size="34" font-weight="bold" fill="#0f1424">NORDIC FREIGHT SOLUTIONS AB</text><text x="64" y="156" font-family="Helvetica" font-size="16" fill="#3a3f52">Hamngatan 14, SE-411 17 Goteborg, Sweden</text><text x="64" y="184" font-family="Helvetica" font-size="16" fill="#3a3f52">Tax ID / VAT: DE814992019</text><text x="64" y="240" font-family="Helvetica" font-size="22" font-weight="bold" fill="#0f1424">FREIGHT INVOICE</text><rect x="64" y="272" width="872" height="150" fill="#fdf6e3"/><text x="80" y="304" font-family="Helvetica" font-size="15" fill="#1c1d22">Bill to: AP OPERATIONS GLOBAL CORP / Warehouse Berth 7A, North Pier</text><text x="80" y="332" font-family="Helvetica" font-size="15" fill="#1c1d22">PO Ref: PO-2026-88190   Invoice no: NFS-2026-8819</text><text x="80" y="360" font-family="Helvetica" font-size="15" fill="#1c1d22">Invoice date: 2026-11-18   Due date: 2026-12-18</text><text x="80" y="388" font-family="Helvetica" font-size="15" fill="#1c1d22">Terms: 30 days net   Currency: EUR</text>${[0, 1, 2, 3, 4].map((index) => `<text x="80" y="${470 + index * 34}" font-family="Helvetica" font-size="15" fill="#1c1d22">${["Ocean freight, Goteborg - Rotterdam", "Port handling and THC", "Fuel surcharge BAF", "Customs documentation", "Insurance, general cargo"][index]}</text><text x="820" y="${470 + index * 34}" font-family="Helvetica" font-size="15" fill="#1c1d22">${["1 840,00", "260,00", "310,00", "95,00", "120,00"][index]}</text>`).join("")}<line x1="64" y1="660" x2="936" y2="660" stroke="#b8b3a6"/><text x="640" y="700" font-family="Helvetica" font-size="16" fill="#1c1d22">Subtotal</text><text x="820" y="700" font-family="Helvetica" font-size="16" fill="#1c1d22">2 625,00</text><text x="640" y="730" font-family="Helvetica" font-size="16" fill="#1c1d22">VAT 25%</text><text x="820" y="730" font-family="Helvetica" font-size="16" fill="#1c1d22">656,25</text><text x="640" y="766" font-family="Helvetica" font-size="19" font-weight="bold" fill="#0f1424">Total EUR</text><text x="820" y="766" font-family="Helvetica" font-size="19" font-weight="bold" fill="#0f1424">3 281,25</text></svg>`,
)}`;

function intelligence(document) {
  return {
    document: {
      id: document.id, document_type: "invoice", file_name: document.file_name, status: document.capture_status === "complete" ? "ready" : document.capture_status,
      processing_step: document.capture_status === "complete" ? "capture_complete" : "capture",
      processing_progress: document.capture_progress ?? (document.capture_status === "complete" ? 100 : 0),
      vendor_name: document.vendor_name, document_number: document.document_number,
      total_amount: document.total_amount, currency: document.currency,
      capture_status: document.capture_status, capture_progress: document.capture_progress ?? (document.capture_status === "complete" ? 100 : 0),
      capture_error: document.capture_error || null, error_message: document.capture_error || null,
      human_review_status: "pending", intelligence_status: "not_requested",
      validation_warnings: document.capture_status === "failed" ? ["capture_failed"] : (document.validation_warnings || []),
      created_at: "2026-11-19T08:14:00Z",
    },
    structured_data: { sections: { document: { vendor_name: document.vendor_name, document_number: document.document_number, total_amount: document.total_amount, currency: document.currency } } },
    ocr: document.capture_status === "complete" || document.capture_status === "processing"
      ? { confidence: document.confidence ?? undefined, page_count: 1, key_value_pairs: { vendor_name: document.vendor_name } }
      : null,
    line_items: [],
    source_document: null,
    analysis: null,
    vendor: { id: "vendor-nordic", name: "Nordic Maritime Logistics" },
    ready: document.capture_status === "complete",
    actions: ["run_ap", "run_ai_analysis"],
  };
}

const workbenchDocument = {
  id: "doc-1048", document_type: "invoice", file_name: "NORDIC_FREIGHT_SEA_8819_SCAN.pdf", status: "processing",
  processing_step: "capture", processing_progress: 55, vendor_name: "Nordic Maritime Logistics",
  document_number: "NFS-2026-8819", total_amount: "3281.25", subtotal: "2625.00", tax_amount: "656.25",
  currency: "EUR", document_date: "2026-11-18", due_date: "2026-12-18", vat_number: "DE814992019",
  capture_status: "failed", capture_progress: 55,
  capture_error: "ERR_OCR_UNREADABLE_MATRIX: severe thermal-paper distortion and low-contrast halftone noise; line table not recoverable.",
  human_review_status: "pending", intelligence_status: "not_requested", created_at: "2026-11-19T08:14:00Z",
};

const historyRows = [
  { id: "doc-q1", file_name: "FAX_STATEMENT_NOISY_88102.tiff", file_type: "image", industry: "general", status: "failed", capture_status: "failed", capture_error: "ERR_OCR_UNREADABLE_MATRIX: halftone noise above tolerance; no line table recovered.", created_at: "2026-11-19T08:14:00Z" },
  { id: "doc-q2", file_name: "ENCRYPTED_VENDOR_INVOICE_1190.pdf", file_type: "pdf", industry: "general", status: "failed", capture_status: "failed", capture_error: "Corrupt payload: document is password protected.", created_at: "2026-11-18T16:02:00Z" },
  { id: "doc-q3", file_name: "DHL_Express_AirWaybill_6601.pdf", file_type: "pdf", industry: "general", status: "ready", capture_status: "complete", created_at: "2026-11-18T11:31:00Z", vendor_name: "DHL Global Forwarding" },
];

function frameDocuments(job) {
  if (job.documents === "quarantine") return historyRows;
  return batchDocuments.map((document) => ({
    id: document.id, file_name: document.file_name, file_type: "pdf", industry: "general",
    status: document.capture_status, capture_status: document.capture_status, capture_progress: document.capture_progress ?? 0,
    capture_error: document.capture_error || null, vendor_name: document.vendor_name, document_number: document.document_number,
    total_amount: document.total_amount, currency: document.currency, created_at: "2026-11-19T08:14:00Z",
  }));
}

function handlerFor(job) {
  return async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/^\/api\/bff/, "");
    const send = async (body, status = 200, headers = {}) => {
      await route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
    };
    if (pathname === "/workspaces") return send([WORKSPACE]);
    if (pathname === "/workspaces/active") return send(WORKSPACE);
    if (pathname === "/auth/me") return send(USER);
    if (pathname === "/billing/plans") return send([{ id: "business", display_name: "Business", max_batch_upload: 10 }]);
    if (pathname === "/ap/email-address") return send({ email_address: EMAIL, is_active: true, configured: true });
    if (pathname === "/ap/email-address/rotate" && request.method() === "POST") {
      if (job.rotateStatus && job.rotateStatus !== 200) return send({ detail: "Rotation requires step-up re-authentication." }, job.rotateStatus);
      return send({ email_address: "ap-invoices-2026-v2@acmeglobal.invoiai.io", is_active: true });
    }
    if (pathname === "/integrations") return send([]);
    if (pathname === "/documents" && request.method() === "GET") {
      const rows = frameDocuments(job);
      return send(rows, 200, { "x-total-count": String(rows.length) });
    }
    const intelligenceMatch = pathname.match(/^\/documents\/([^/]+)\/intelligence$/);
    if (intelligenceMatch) {
      const id = decodeURIComponent(intelligenceMatch[1]);
      if (job.wholePageUnavailable) return send({ detail: "Document retrieval failed." }, 503);
      if (id === "doc-1048" && job.workbench === "ready") {
        return send({
          document: correctionDocument,
          structured_data: {
            sections: { document: { vendor_name: correctionDocument.vendor_name, document_number: correctionDocument.document_number, document_date: correctionDocument.document_date, due_date: correctionDocument.due_date, currency: correctionDocument.currency, subtotal: correctionDocument.subtotal, tax_amount: correctionDocument.tax_amount, total_amount: correctionDocument.total_amount } },
            extraction_confidence: "high",
          },
          ocr: { confidence: 0.984, page_count: 1, key_value_pairs: { vendor_name: correctionDocument.vendor_name, invoice_number: correctionDocument.document_number } },
          line_items: [],
          source_document: { url: job.previewExpiresIn ? `${SYNTHETIC_PREVIEW}#grant` : SYNTHETIC_PREVIEW, mime_type: "image/svg+xml", file_name: correctionDocument.file_name, expires_in: job.previewExpiresIn ?? 900 },
          analysis: null, vendor: { id: "vendor-apex", name: correctionDocument.vendor_name },
          ready: true, actions: ["run_ap", "run_ai_analysis"],
        });
      }
      if (id === "doc-1048") {
        return send({
          document: workbenchDocument,
          structured_data: { sections: { document: { vendor_name: workbenchDocument.vendor_name, document_number: workbenchDocument.document_number, total_amount: workbenchDocument.total_amount } } },
          ocr: { confidence: 0.142, page_count: 1, key_value_pairs: {} },
          line_items: [],
          source_document: { url: job.previewExpiresIn ? `${SYNTHETIC_PREVIEW}#grant` : SYNTHETIC_PREVIEW, mime_type: "image/svg+xml", file_name: workbenchDocument.file_name, expires_in: job.previewExpiresIn ?? 900 },
          analysis: null, vendor: { id: "vendor-nordic", name: workbenchDocument.vendor_name },
          ready: false, actions: ["run_ap"],
        });
      }
      const document = batchDocuments.find((item) => item.id === id);
      if (!document) return send({ detail: "not found" }, 404);
      return send(intelligence(document));
    }
    const documentMatch = pathname.match(/^\/documents\/([^/]+)$/);
    if (documentMatch) {
      const id = decodeURIComponent(documentMatch[1]);
      if (id === "doc-1048") return send(job.workbench === "ready" ? correctionDocument : workbenchDocument);
      const document = batchDocuments.find((item) => item.id === id);
      if (!document) return send({ detail: "not found" }, 404);
      return send({ ...document, status: document.capture_status });
    }
    if (pathname.match(/^\/documents\/[^/]+\/(retry-processing|ocr)$/) && request.method() === "POST") {
      if (job.congestion) return send({ detail: "Rate limit exceeded for this workspace. Retry after back-off." }, 429);
      return send({ status: "queued" });
    }
    if (pathname.match(/^\/documents\/[^/]+\/review$/) && request.method() === "POST") return send({ status: "accepted" });
    if (pathname.match(/^\/documents\/[^/]+\/capture$/) && request.method() === "PATCH") return send({ document: workbenchDocument });
    const apStatusMatch = pathname.match(/^\/ap\/documents\/([^/]+)\/status$/);
    if (apStatusMatch) {
      const id = decodeURIComponent(apStatusMatch[1]);
      const document = batchDocuments.find((item) => item.id === id);
      return send({ id, ap_status: document?.ap_status || null, ap_enabled: Boolean(document?.ap_status) });
    }
    if (pathname.match(/^\/ap\/documents\/[^/]+\/prepare$/) && request.method() === "POST") return send({ status: "prepared" });
    if (pathname.endsWith("/ap/dashboard/invoices")) {
      if (job.invoices === "error") return send({ detail: "Temporary outage" }, 503);
      if (job.invoices === "denied") return send({ detail: "Permission denied" }, 403);
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const status = url.searchParams.get("status");
      const filtered = job.invoices === "empty" || job.invoices === "no-search"
        ? []
        : invoiceRows.filter((row) => (!search || `${row.vendor_name} ${row.invoice_number}`.toLowerCase().includes(search)) && (!status || row.status === status));
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || 10);
      return send({ items: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset });
    }
    if (pathname.startsWith("/ap/")) return send({});
    if (pathname === "/vendors" || pathname === "/ap/vendors") return send([]);
    return send([]);
  };
}

/* 03_Document_Intelligence_Correction correction fixture. Capture completed, so
   the correction editor, the validation rules and the intake review are all
   reachable; the amounts are inconsistent on purpose because that is the state
   the approved frame records (total does not reconcile with subtotal + tax, and
   the due date precedes the issue date). */
const correctionDocument = {
  id: "doc-1048", document_type: "invoice", file_name: "INV-2025-1048.pdf", status: "ready",
  processing_step: "capture_complete", processing_progress: 100, vendor_name: "Apex Cloud Infrastructure Ltd.",
  document_number: "INV-2025-1048", total_amount: "14250.00", subtotal: "12500.00", tax_amount: "1250.00",
  currency: "USD", document_date: "2025-02-24", due_date: "2025-02-10", vat_number: "US-94-3829104",
  capture_status: "complete", capture_progress: 100, capture_error: null, error_message: null,
  human_review_status: "pending", intelligence_status: "complete", created_at: "2025-02-25T09:20:00Z",
};

const BATCH_IDS = batchDocuments.map((document) => document.id).join(",");

/* 02_Invoice_History rows, transcribed from the approved 954fb855 register so a
   filtered-empty frame measures layout rather than different data. */
const invoiceRows = [
  ["INV-1048", "Acme Corp", "2025-04-30", "paid", "reconciled", 12500, "USD"],
  ["INV-1047", "Global Tech", "2025-04-29", "open", "coding", 8750, "USD"],
  ["INV-1046", "Zenith Ltd", "2025-04-28", "overdue", "matching", 6200, "USD"],
  ["INV-1045", "Orion Group", "2025-04-27", "match_exception", "matching", 11300, "EUR"],
  ["INV-1044", "Metro Supplies", "2025-04-26", "awaiting_approval", "approved", 7850, "USD"],
].map(([invoice_number, vendor_name, issue_date, status, ap_status, amount, currency], index) => ({
  id: `invoice-${invoice_number}`,
  document_id: `doc-${invoice_number}`,
  vendor_id: `vendor-${String(vendor_name).toLowerCase().replace(/\s+/g, "-")}`,
  vendor_name,
  invoice_number,
  issue_date,
  due_date: "2025-05-30",
  amount,
  currency,
  status,
  ap_status,
  priority: "medium",
  tags: [],
  index,
}));

const jobs = [
  { slug: "intake-settings-dialog", route: "/dashboard/upload", reference: "13530be0a982403a98ff21d56cf47494", interactions: ["click:Intake Settings"] },
  { slug: "intake-rotate-confirm", route: "/dashboard/settings/intake", reference: "a00e4a852f7e48ba8bc6cdfbd88465b3", interactions: ["click:Rotate Address"] },
  { slug: "intake-add-domain", route: "/dashboard/settings/intake", reference: "c320d80f0be24f8ba7adb819083506f8", interactions: ["click:Add Allowed Domain"] },
  { slug: "intake-security-policies", route: "/dashboard/settings/intake", reference: "7a5a84fcb53a402da99fdc0ace09ac0a" },
  { slug: "intake-batch-console", route: `/dashboard/upload/batch?ids=${BATCH_IDS}&name=Batch_Nov26_Logistics.zip`, reference: "0cf8a52d35f94da0be264f3705e794ea" },
  { slug: "intake-batch-drawer", route: `/dashboard/upload/batch?ids=${BATCH_IDS}`, reference: "a9034ad713054b25b343dc9e78bee9a8", interactions: ["click:Ingestion Drawer"], postWait: 900 },
  { slug: "intake-batch-paused", route: `/dashboard/upload/batch?ids=${BATCH_IDS}`, reference: "77bfaadd46f6422aa26fcc829f475474", interactions: ["click:Paused / Worker Snapshot"], postWait: 900 },
  { slug: "intake-batch-congestion", route: `/dashboard/upload/batch?ids=${BATCH_IDS}`, reference: "b98a1caf48f44478958b25056d97ad11", interactions: ["click:Exceptions (", "click:Retry"], congestion: true, postWait: 1200 },
  { slug: "intake-batch-completed", route: `/dashboard/upload/batch?ids=${BATCH_IDS}`, reference: "b0a65cb1e20c4f9590b1de55d5e00ae4", interactions: ["click:Completed Batch Summary"], postWait: 1200 },
  { slug: "intake-batch-duplicate", route: `/dashboard/upload/batch?ids=${BATCH_IDS}`, reference: "d7a012fde3474747852dde417de2c8b9", interactions: ["click:Duplicate Conflict"], postWait: 900 },
  { slug: "intake-batch-exceptions", route: `/dashboard/upload/batch/diagnostics?ids=${BATCH_IDS}&doc=doc-b04`, reference: "47ead7e413be4fee9e9c705057527299", postWait: 1200 },
  { slug: "intake-batch-preprocess", route: `/dashboard/upload/batch?ids=${BATCH_IDS}`, reference: "08927eeb342d483198ccaa8867edcf61", interactions: ["click-inspect"], postWait: 900 },
  { slug: "intake-quarantine-inbound", route: "/dashboard/upload/exceptions", reference: "53ce72536ed4443e914ea38904c314cb", interactions: ["click:SPF / Security block"], documents: "quarantine", postWait: 900 },
  { slug: "intake-dlq", route: "/dashboard/upload/exceptions", reference: "61d73617868641558dc6db07f29ee370", documents: "quarantine", postWait: 900 },
  { slug: "intake-manual-keying", route: "/dashboard/document/doc-1048/manual", reference: "9820ddc5a2fa4fc186ec305f58810cc5", postWait: 1400 },
  { slug: "intake-manual-keying-compact", route: "/dashboard/document/doc-1048/manual", reference: "e4bf45b708da482082c5c84ec256094c", postWait: 1400 },
  /* Gate 5 — residual owned state variants. */
  /* The approved 6886c039 frame records the register filtered to Rejected / JPY; the
     route carries the same filters so the frame measures layout, not different data. */
  { slug: "hermes-history-filtered-empty", route: "/dashboard/history?status=rejected&currency=JPY", reference: "6886c039a7c4425cb81d32602a68e471", invoices: "empty", postWait: 1200 },
  { slug: "hermes-cap-preview-expired", route: "/dashboard/document/doc-1048", reference: "2b7d83259d744a99a3115bb096260069", workbench: "ready", previewExpiresIn: 1, postWait: 2600 },
  { slug: "hermes-cap-validation-errors", route: "/dashboard/document/doc-1048", reference: "c406c65564cc4711825d5b6a05695581", workbench: "ready", interactions: ["click:Edit / Correct fields", "click:Save corrections"], postWait: 1400 },
];

async function runInteractions(page, interactions = []) {
  for (const step of interactions) {
    if (step.startsWith("click:")) {
      const label = step.slice(6);
      await page.getByRole("button", { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click({ timeout: 15000 }).catch(async () => {
        await page.getByRole("link", { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click({ timeout: 8000 }).catch(() => {});
      });
      await page.waitForTimeout(600);
    } else if (step === "click-inspect") {
      await page.locator('button[title="Inspect extraction"]').first().click({ timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(600);
    } else if (step.startsWith("clear:")) {
      // Clearing a required field is how the correction form reaches its validation state.
      await page.getByLabel(step.slice(6), { exact: true }).first().fill("", { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
  }
}

async function main() {
  stageDirs();
  const browser = await chromium.launch();
  const browserVersion = browser.version();
  let candidateCommit = "unknown";
  let dirty = null;
  try {
    candidateCommit = execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    dirty = // Dirty means the measured source is mid-edit. The harness writes its own
    // outputs under visual-evidence/, so that directory is excluded: otherwise
    // every frame after the first would report dirty=True.
    execFileSync("git", ["-C", REPO, "status", "--porcelain", "--", ".", ":(exclude)visual-evidence/"], { encoding: "utf8" }).trim().length > 0;
  } catch { /* provenance stays unknown */ }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const only = process.env.ONLY ? process.env.ONLY.split(",").map((slug) => slug.trim()).filter(Boolean) : null;
  const queue = only ? jobs.filter((job) => only.includes(job.slug)) : jobs;
  const results = [];
  for (const job of queue) {
    const entry = manifest.screens.find((screen) => screen.screen_id === job.reference);
    if (!entry) throw new Error(`Reference ${job.reference} missing from the recovered manifest`);
    const ref = { screen_id: job.reference, ...entry };
    const cssWidth = entry.declared.w <= 900 ? 390 : 1280;
    const scale = entry.image.w / cssWidth;
    const cssHeight = Math.round(entry.image.h / scale);
    const group = cssWidth === 390 ? "mobile" : "desktop";
    job.group = group;
    const context = await browser.newContext({
      viewport: { width: cssWidth, height: cssHeight },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      timezoneId: "UTC",
      locale: "en-US",
    });
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    let failedResponses = 0;
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      if (/^Failed to load resource/.test(message.text())) return;
      consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("response", (response) => { if (response.status() >= 400) failedResponses += 1; });
    await context.addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: BASE }]);
    // Init scripts run in every frame, including the inert `data:` URL preview iframes the
    // manual-keying fixture renders. Those documents have no storage, so seeding must be
    // skipped there or the capture records a harness artefact as a page error.
    await page.addInitScript(({ workspace, user }) => {
      try {
        if (!/^https?:$/.test(window.location.protocol)) return;
        localStorage.setItem("active_workspace_id", workspace.id);
        localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user, activeWorkspace: workspace }, version: 3 }));
      } catch {
        /* opaque-origin frame: nothing to seed */
      }
    }, { workspace: WORKSPACE, user: USER });
    await page.route("**/api/bff/**", handlerFor(job));
    await page.goto(`${BASE}${job.route}`, { waitUntil: job.waitUntil || "networkidle", timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
    await runInteractions(page, job.interactions);
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(job.postWait ?? 1200);
    const selectors = [".ix-modal", ".ix-drawer", ".ix-page", ".ix-batch", ".hc-workbench", ".hh-history", ".ix"];
    const actualDomBox = await page.evaluate((candidates) => {
      for (const selector of candidates) {
        const nodes = Array.from(document.querySelectorAll(selector));
        for (const node of nodes) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, selector };
        }
      }
      return null;
    }, selectors).catch(() => null);
    job.actualDomBox = actualDomBox;
    const shotPath = path.join(OUT, "verification", group, `${job.slug}.capture.png`);
    await page.screenshot({ path: shotPath, fullPage: false, animations: "disabled" });
    const heading = await page.locator("h1, h2").first().textContent().catch(() => null);
    const result = await compare(job, shotPath, ref, null);
    fs.unlinkSync(shotPath);
    const verification = {
      slug: job.slug,
      group,
      route: job.route,
      stitch_screen_id: job.reference,
      stitch_title: entry.title,
      model_status: "PENDING_INDEPENDENT_REVIEW",
      provenance: {
        candidate_source_commit: candidateCommit,
        candidate_worktree_dirty_at_capture: dirty,
        dirty_check_scope: "git status excluding visual-evidence/ harness output",
        reference_manifest_path: MANIFEST,
        recovered_manifest_sha256: sha256File(MANIFEST),
        reference_image_path: entry.image.path,
        reference_original_sha256: entry.image.sha256,
        fixture_path: "visual-evidence/freepi2/harness/hermes-gate4.mjs",
        fixture_sha256: sha256File(new URL(import.meta.url).pathname),
        fixture_data_source: "synthetic intercepted /api/bff responses; not authenticated staging E2E",
      },
      capture: {
        viewport_css: `${cssWidth}x${cssHeight}`,
        device_scale_factor: 2,
        reference_scale_from_original: Number(scale.toFixed(4)),
        locale: "en-US",
        timezone: "UTC",
        reduced_motion: "reduce",
        fonts_ready: true,
        animations: "disabled",
        post_load_wait_ms: job.postWait ?? 1200,
        interactions: job.interactions ?? [],
        first_heading: heading,
        content_selector_used: actualDomBox?.selector || null,
        chromium_version: browserVersion,
        playwright_version: PLAYWRIGHT_VERSION,
        captured_at_utc: new Date().toISOString(),
      },
      console_errors: consoleErrors.slice(0, 10),
      page_errors: pageErrors.slice(0, 10),
      expected_failed_responses: failedResponses,
      discrepancies: [
        "Full-frame metrics include the FreePi 1-owned shared shell, which differs from the reference shell; owned page-content metrics are reported separately.",
        "Gate 4 frame: measured for review; independent disposition is not implied.",
        job.congestion ? "Congestion drawer opened by a real 429 from the retry endpoint, not by a URL flag." : null,
        job.reference.startsWith("9820ddc5") || job.reference.startsWith("e4bf45b7") ? "The signed source preview is a synthetic data URL fixture standing in for the signed URL the API issues." : null,
      ].filter(Boolean),
      ...result,
    };
    fs.writeFileSync(path.join(OUT, "verification", group, `${job.slug}.json`), JSON.stringify(verification, null, 2));
    results.push(verification);
    console.log(`CAPTURED ${job.slug} mad=${result.metrics.mean_absolute_channel_difference} match32=${result.metrics.matching_pixel_percent.threshold_32}% content_mad=${result.page_content_metrics?.mean_absolute_channel_difference ?? "n/a"} errors=${consoleErrors.length + pageErrors.length}+${failedResponses}`);
    await context.close();
  }
  await browser.close();
  // Aggregate register is only rewritten by a full run so a scoped re-capture
  // cannot silently drop the other frames' measurements.
  const aggName = process.env.AGGREGATE || null;
  if (!only || aggName) fs.writeFileSync(path.join(OUT, "verification", aggName || "hermes-gate4.json"), JSON.stringify(results, null, 2));
  console.log(`DONE ${results.length} captures`);
}

main().catch((error) => { console.error(error); process.exit(1); });
