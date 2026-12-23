/**
 * The frame jobs for the Batch 3 evidence set. Kept separate from the capture runner so the
 * runner stays a runner and the job list can be read on its own.
 */

export const DESKTOP = { width: 1440, height: 900 };
export const MOBILE = { width: 390, height: 844 };

/** The 15 owned routes, at both compositions (30 frames). */
export const ROUTES = [
  { slug: "suppliers-directory", route: "/dashboard/vendors", refs: ["0ecc49c7"] },
  { slug: "supplier-profile", route: "/dashboard/vendors/v-overview", refs: ["55a771d5", "06b7ea03", "4eb9a115", "01159baa", "c3c89fd9", "ae3e1cab", "8289c15c", "cba80974", "561d6965", "c332a47c"] },
  { slug: "supplier-statement-reconciliation", route: "/dashboard/vendors?state=statement&vendor=v-apex", refs: ["354f5473"] },
  { slug: "add-supplier-modal", route: "/dashboard/vendors?state=add-supplier", refs: ["74d7257e"] },
  { slug: "po-hub", route: "/dashboard/purchase-orders", refs: ["250d52fd", "94ceef3a"] },
  { slug: "po-detail", route: "/dashboard/purchase-orders/po-99412?state=populated", refs: ["ce8e25f1", "b4175d42", "62a97435", "fbc7d014", "1c135444", "593b028a", "ea844e05", "3dda9a5c", "6788ca90", "2f577225", "8388bf5e", "e96bba41", "4470b8f5", "246be93b"] },
  { slug: "goods-receipt-register", route: "/dashboard/purchase-orders?view=receipts", refs: ["84057dc0"] },
  { slug: "matching-variance", route: "/dashboard/purchase-orders?view=variance", refs: ["f777a254"] },
  { slug: "document-intake", route: "/dashboard/upload", refs: ["bb37b577"] },
  { slug: "documents-history", route: "/dashboard/history", refs: [] },
  { slug: "batch-upload", route: "/dashboard/upload/batch?ids=d-linked-1", refs: [] },
  { slug: "batch-diagnostics", route: "/dashboard/upload/batch/diagnostics?ids=d-linked-1", refs: [] },
  { slug: "intake-exceptions", route: "/dashboard/upload/exceptions", refs: [] },
  { slug: "document-workbench", route: "/dashboard/document/doc-1", refs: ["06086f00", "1582fc70", "4582eb67", "0b385b15", "9d7ea735", "48e54de1", "4cc5551b", "69ddf201", "c406c655", "fa747d2c", "58e5ade3", "2d5c6df5", "e14f96eb", "1e6f5d98", "ed9d3925", "9a8c4916", "2b7d8325"] },
  { slug: "document-manual-keying", route: "/dashboard/document/doc-1/manual", refs: ["9820ddc5", "e4bf45b7"] },
  { slug: "document-ap-processing", route: "/dashboard/document/doc-1/ap-processing", refs: [] },
];

const receiptOpen = async (page) => {
  await page.getByRole("button", { name: /Record receipt/i }).first().click();
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: /^Record receipt$/ }).last().click();
  await page.waitForTimeout(1600);
};

const previewOpen = async (page) => {
  // The narrow composition opens the source in a sheet; on desktop the preview canvas is
  // already on the route. A missing button is not a failure — the assertion decides.
  await page.getByRole("button", { name: /View source document/i }).first().click({ timeout: 1500 }).catch(() => {});
  await page.waitForTimeout(2200);
};

/** What the preview area is actually showing, and where its authorised link points. */
const previewDetail = async (page) => {
  const status = await page.locator("[data-preview-status]").first().getAttribute("data-preview-status", { timeout: 800 }).catch(() => null);
  const link = page.locator('a:has-text("Open invoice PDF"), a:has-text("Open the invoice document")').first();
  const href = await link.getAttribute("href", { timeout: 800 }).catch(() => null);
  const src = await page.locator(".hc-source iframe, .hc-source img").first().getAttribute("src", { timeout: 800 }).catch(() => null);
  const url = href ?? src ?? null;
  return {
    app_surface: "existing document viewer / authorised-file fallback",
    preview_status: status ?? (src ? "inline-viewer" : "unknown"),
    preview_control: href ? "Open invoice PDF (link)" : src ? "inline viewer element" : "none",
    authorised_source_url: Boolean(url && /\/documents\/|\/api\/bff\//.test(url)),
    url_scheme: url ? String(url).split(":")[0].slice(0, 24) : null,
    is_data_uri_placeholder: Boolean(url && String(url).startsWith("data:")),
  };
};

/** Proves the AP-processing preview holds the real invoice image, not a placeholder. */
const appPreviewImageDetail = async (page) => {
  await page.waitForSelector('img[data-preview-kind="image"]', { timeout: 15000 }).catch(() => {});
  await page
    .waitForFunction(() => {
      const img = document.querySelector('img[data-preview-kind="image"]');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    }, { timeout: 12000 })
    .catch(() => {});
  return page.evaluate(async () => {
    const img = document.querySelector('img[data-preview-kind="image"]');
    if (!img) return { preview_kind: null };
    const text = await (await fetch(img.src)).text();
    return {
      preview_kind: img.getAttribute("data-preview-kind"),
      src_scheme: String(img.src).slice(0, 5),
      natural_width: img.naturalWidth,
      svg_has_invoice:
        text.includes("INV-2025-8841") && text.includes("Apex Industrial Supply Co.") && text.includes("USD 18,450.00"),
    };
  });
};

/**
 * The states that are decided, not merely rendered (21 frames). A state frame that renders the
 * normal screen is a failure here, not a pass.
 */
export const STATES = [
  {
    slug: "supplier-directory-unreadable",
    route: "/dashboard/vendors",
    handler: { failPaths: [{ path: "/vendors", method: "GET" }] },
    expect: /Supplier counts unavailable|Unable to load suppliers/i,
    reject: /0 Active Vendors/i,
    both: true,
  },
  {
    slug: "po-hub-unreadable",
    route: "/dashboard/purchase-orders",
    handler: { failPaths: [{ path: "/purchase-orders", method: "GET" }] },
    expect: /totals unavailable|Unable to load purchase orders/i,
    reject: /\$0\.00 Committed Value/i,
    both: true,
  },
  {
    slug: "goods-receipt-register-unreadable",
    route: "/dashboard/purchase-orders?view=receipts",
    handler: { failPaths: [{ path: "/ap/matching/receipts/", method: "GET" }] },
    expect: /not a confirmation that no receipts exist|could not be read/i,
    reject: /^0 Total GRNs$/m,
    both: true,
  },
  { slug: "po-detail-permission-denied", route: "/dashboard/purchase-orders/denied", expect: /not authorized|permission|denied/i, both: true },
  { slug: "po-detail-unreadable", route: "/dashboard/purchase-orders/failure", expect: /Unable to load purchase order|unavailable|could not be read/i },
  { slug: "supplier-profile-not-found", route: "/dashboard/vendors/missing", expect: /not found|no longer|unavailable/i },
  { slug: "supplier-profile-denied", route: "/dashboard/vendors/denied", expect: /not authorized|permission|denied/i },
  {
    slug: "documents-history-unreadable",
    route: "/dashboard/history",
    handler: { failPaths: [{ path: "/ap/dashboard/invoices", method: "GET" }] },
    expect: /Unable to load invoices|could not be read/i,
  },
  {
    slug: "document-intake-plan-limits-unreadable",
    route: "/dashboard/upload",
    handler: { failPaths: [{ path: "/billing/plans", method: "GET" }] },
    expect: /plan limits unavailable|Unable to load/i,
  },
  {
    slug: "document-ap-processing-status-unreadable",
    route: "/dashboard/document/doc-1/ap-processing",
    handler: { failPaths: [{ path: "/ap/documents/", method: "GET" }] },
    expect: /Status refresh failed|could not be read|unavailable/i,
  },
  {
    slug: "goods-receipt-submission-failed",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    handler: { variant: "receipt-fail" },
    expect: /not confirmed|failed|could not|retry/i,
    open: receiptOpen,
  },
  {
    slug: "goods-receipt-unresolved-held",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    handler: { variant: "receipt-uncertain" },
    expect: /could not confirm whether this receipt was saved|still unresolved/i,
    reject: /Record again|Goods receipt .* recorded/i,
    both: true,
    open: receiptOpen,
  },
  {
    slug: "document-review-source-preview",
    route: "/dashboard/document/doc-1",
    fixture: "synthetic invoice PDF served from the authorised document-file route",
    expect: /Open the invoice document|Open invoice PDF/i,
    reject: /Preview is not a document|\[\]/,
    both: true,
    open: previewOpen,
    scrollTo: ".hc-preview-canvas, #preview-sheet [data-preview-status], [data-preview-status]",
    detail: previewDetail,
  },
  {
    slug: "document-manual-keying-preview",
    route: "/dashboard/document/doc-1/manual",
    fixture: "synthetic invoice PDF served from the authorised document-file route",
    expect: /Open the invoice document|Open invoice PDF|Authorized source document/i,
    reject: /Preview is not a document/,
    both: true,
    scrollTo: ".ix-scan, [data-preview-status]",
    detail: previewDetail,
  },
  {
    slug: "ap-processing-source-preview-image",
    route: "/dashboard/document/doc-1/ap-processing",
    fixture: "the same invoice served as an SVG image document (headless Chromium has no PDF rasteriser)",
    handler: { imageDocument: true },
    expect: /Accounts payable/i,
    reject: /Preview is not a document|Document preview unavailable/i,
    both: true,
    scrollTo: '[data-preview-kind="image"]',
    detail: appPreviewImageDetail,
    detailCheck: (d) => Boolean(d && d.preview_kind === "image" && d.src_scheme === "blob:" && d.natural_width > 0 && d.svg_has_invoice),
  },
];

/** The interaction surfaces: each opens the way a user does and proves it opened. */
export const DIALOGS = [
  {
    slug: "supplier-inspection-panel",
    route: "/dashboard/vendors",
    open: async (page) => page.locator("tbody tr").first().click(),
    probe: "text=Governance & Match Rules",
    marker: /Governance & Match Rules/i,
  },
  {
    slug: "blocked-vendor-drawer",
    route: "/dashboard/vendors",
    probe: '[role="dialog"][aria-label="Supplier profile and compliance hold"]',
    open: async (page) => {
      const holds = page.getByRole("button", { name: "View Hold" });
      const count = await holds.count();
      for (let index = 0; index < count; index += 1) {
        await holds.nth(index).scrollIntoViewIfNeeded().catch(() => {});
        await holds.nth(index).click({ timeout: 4000 }).catch(async () => {
          await holds.nth(index).click({ force: true }).catch(() => {});
        });
        if (await page.locator('[role="dialog"][aria-label="Supplier profile and compliance hold"]').first().isVisible().catch(() => false)) return;
      }
    },
    marker: /Compliance hold|Payment hold|Hold active|Unblock/i,
  },
  { slug: "document-request-drawer", route: "/dashboard/vendors/v-apex?state=documents", open: async () => {}, marker: /Vendor Document Requests/i },
  {
    slug: "credit-create-dialog",
    route: "/dashboard/vendors/v-apex",
    open: async (page) => {
      const buttons = page.getByRole("button", { name: /Record (supplier )?credit/i });
      const count = await buttons.count();
      for (let index = 0; index < count; index += 1) {
        const button = buttons.nth(index);
        await button.scrollIntoViewIfNeeded().catch(() => {});
        await button.click({ timeout: 4000 }).catch(async () => {
          await button.click({ force: true }).catch(() => {});
        });
        if (await page.getByText(/Credit note number/i).first().isVisible().catch(() => false)) return;
      }
    },
    probe: "text=Credit note number",
    marker: /Credit note number|Record supplier credit|New supplier credit/i,
  },
  { slug: "credit-apply-dialog", route: "/dashboard/vendors/v-apex?state=apply-credit", open: async () => {}, marker: /Apply credit|invoice/i },
  { slug: "credit-cancel-dialog", route: "/dashboard/vendors/v-apex?state=cancel-credit", open: async () => {}, marker: /Cancel credit|reason/i },
  { slug: "credit-events-drawer", route: "/dashboard/vendors/v-apex?state=credit-events", open: async () => {}, marker: /Credit Events/i },
  {
    slug: "record-goods-receipt-modal",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    open: async (page) => page.getByRole("button", { name: /Record receipt/i }).first().click(),
    marker: /Record goods receipt|Quantity received|Receive/i,
  },
  {
    slug: "po-audit-dialog",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    probe: '[aria-label="Audit history"]',
    open: async (page) => {
      const views = page.getByRole("button", { name: "View", exact: true });
      const count = await views.count();
      for (let index = count - 1; index >= 0; index -= 1) {
        await views.nth(index).click({ timeout: 4000 }).catch(() => {});
        if (await page.locator('[aria-label="Audit history"]').first().isVisible().catch(() => false)) return;
      }
    },
    marker: /Audit history/i,
  },
];

/** A statement that returned no currency and no figures (the Batch 2 pass 7 correction). */
export const STATEMENT_NO_FIGURES = {
  vendor_id: "v-apex",
  vendor_name: "Apex Industrial Supply Co.",
  currency: null,
  total_purchases: null,
  total_payments: null,
  total_balance: null,
  open_invoices: 0,
  avg_overdue_days: 0,
  risk_score: 0,
  risk_level: "low",
  fraud_flags: 0,
  trend: [],
  balance_by_status: [],
  recent_invoices: [],
};

/**
 * A GBP statement with one recent invoice.
 *
 * The default harness statement is USD with five invoices; the subledger frame must show this
 * GBP one-invoice statement so the frame and its stated fixture cannot disagree.
 */
export const STATEMENT_GBP_ONE = {
  vendor_id: "v-apex",
  vendor_name: "Apex Industrial Supply Co.",
  currency: "GBP",
  credit_limit: 50000,
  total_purchases: 24690.5,
  total_payments: 23456.93,
  total_balance: 1234.57,
  open_invoices: 1,
  avg_overdue_days: 0,
  risk_score: 12,
  risk_level: "low",
  fraud_flags: 0,
  trend: [],
  balance_by_status: [{ status: "open", amount: 1234.57 }],
  recent_invoices: [
    {
      id: "inv-gbp-1",
      vendor_id: "v-apex",
      vendor_name: "Apex Industrial Supply Co.",
      invoice_number: "INV-2025-8841",
      amount: 1234.57,
      currency: "GBP",
      status: "open",
      ap_status: "matched",
      priority: "medium",
      tags: [],
      issue_date: "2026-10-12",
      due_date: "2026-11-11",
      document_id: "d-gbp-1",
    },
  ],
};

/** Approval history with one readable workflow and one malformed one. */
export const MALFORMED_HISTORY = [
  {
    workflow: { id: "wf-good", status: "in_progress", workflow_type: "invoice_approval" },
    steps: [
      { id: "step-good", step_name: "AP approval", approver_role: "finance_manager", decision: null },
      { id: "step-broken" },
    ],
    history: [
      { id: "ev-good", action: "step_created", old_status: "pending", new_status: "open", created_at: "2026-11-01T10:00:00Z" },
      { id: "ev-broken" },
    ],
  },
  { workflow: { id: "wf-broken", status: "in_progress" }, steps: [], history: [] },
];

/** A step whose recorded decision is present but not readable (financial gate, Batch 3). */
export const UNREADABLE_DECISION_HISTORY = [
  {
    workflow: { id: "wf-decision", status: "in_progress", workflow_type: "invoice_approval" },
    steps: [
      { id: "step-unreadable", step_name: "AP approval", approver_role: "finance_manager", decision: 42 },
      { id: "step-open", step_name: "Controller approval", approver_role: "controller", decision: null },
    ],
    history: [
      { id: "ev-1", action: "step_created", old_status: "pending", new_status: "open", created_at: "2026-11-01T10:00:00Z" },
    ],
  },
];

/** Purchase orders where one row has no currency and one has no readable amount. */
export const PO_TOTALS_INCOMPLETE = {
  items: [
    { id: "po-a", po_number: "PO-2026-9001", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", description: "Q4 hardware", amount: 18450, matched_amount: 6200, currency: "GBP", is_open: true, issued_date: "2026-11-02", expiry_date: null, status: "open" },
    { id: "po-b", po_number: "PO-2026-9002", vendor_id: "v-north", vendor_name: "Northwind Components", description: "Valve assemblies", amount: null, matched_amount: null, currency: "GBP", is_open: true, issued_date: "2026-11-03", expiry_date: null, status: "open" },
    { id: "po-c", po_number: "PO-2026-9003", vendor_id: "v-meridian", vendor_name: "Meridian Freight", description: "Bonded freight", amount: 3900, matched_amount: 0, currency: null, is_open: true, issued_date: "2026-11-04", expiry_date: null, status: "open" },
  ],
  total: 3,
  limit: 25,
  offset: 0,
};

/** The five Batch 2 pass 7 frames, re-bound to this build. */
export const REBOUND = [
  {
    slug: "statement-modal-no-currency",
    route: "/dashboard/vendors?state=statement",
    overrides: [{ path: "/statement", body: STATEMENT_NO_FIGURES }],
    fixture: "statement with null currency and null totals",
    scope: '[role="dialog"]',
    expect: /Currency not returned/i,
    reject: /Currency: USD|\$0\.00/,
    both: true,
  },
  {
    slug: "statement-modal-subledger-gap",
    route: "/dashboard/vendors?state=statement",
    overrides: [{ path: "/statement", body: STATEMENT_GBP_ONE }],
    fixture: "GBP statement with one recent invoice (INV-2025-8841, £1,234.57)",
    scope: '[role="dialog"]',
    expect: /£1,234\.57[\s\S]*Not returned by this contract|Not returned by this contract[\s\S]*£1,234\.57/,
    reject: /\bUSD\b|\$1,234\.57|\$0\.00/,
  },

  {
    slug: "ap-processing-approval-history-partial",
    route: "/dashboard/document/doc-1/ap-processing",
    overrides: [{ path: "/approvals/document/", body: MALFORMED_HISTORY }],
    fixture: "approval history with one readable and one malformed workflow",
    expect: /could not be read and are not shown|could not be read and is not shown/i,
    reject: /Approval history is unavailable for this user/i,
    both: true,
    scrollTo: '[data-approval-history-gap="true"]',
  },
  {
    slug: "ap-processing-decision-unreadable",
    route: "/dashboard/document/doc-1/ap-processing",
    overrides: [{ path: "/approvals/document/", body: UNREADABLE_DECISION_HISTORY }],
    fixture: "approval step whose decision value is a number, not text",
    expect: /Decision not readable/i,
    reject: /Approval history is unavailable for this user/i,
    both: true,
    scrollTo: '[data-approval-history-gap="true"]',
  },
  {
    slug: "po-hub-incomplete-totals",
    route: "/dashboard/purchase-orders",
    overrides: [{ path: "/purchase-orders", body: PO_TOTALS_INCOMPLETE }],
    fixture: "purchase orders with one unreadable amount and one missing currency",
    expect: /1 PO with no readable amount excluded/i,
    reject: /\$0\.00 Committed Value|\bUSD\b/,
    both: true,
  },
];

/** The 06 Purchase Order Detail interaction states that exist only under a decision or a delay. */
export const PO_STATES = [
  {
    slug: "po-detail-loading",
    route: "/dashboard/purchase-orders/po-99412",
    handler: { hang: ["/purchase-orders/po-99412"] },
    fixture: "purchase order detail read held open (loading state)",
    // `networkidle` would wait out the 15s hang and land on the failure state, so the
    // loading frame is taken on `domcontentloaded` and asserts the loading copy itself.
    waitUntil: "domcontentloaded",
    expect: /Loading purchase order details/i,
  },
  {
    slug: "po-detail-not-found",
    route: "/dashboard/purchase-orders/missing",
    fixture: "purchase order id that the workspace does not hold",
    expect: /not found|no longer|unavailable/i,
  },
  {
    slug: "po-detail-closed",
    route: "/dashboard/purchase-orders/po-99301?state=populated",
    fixture: "closed purchase order (po-99301, is_open=false)",
    expect: /Closed order|CLOSED/i,
  },
  {
    slug: "po-detail-no-receipts",
    route: "/dashboard/purchase-orders/po-99415?state=populated",
    fixture: "purchase order po-99415 with an empty receipts read",
    expect: /0 recorded receipts/i,
  },
  {
    slug: "po-detail-receipt-evidence",
    route: "/dashboard/purchase-orders/po-99412?state=populated&evidence=grn-4410",
    fixture: "confirmed goods receipt GRN-4410 with its lines",
    expect: /GRN-4410|Receipt evidence/i,
  },
  {
    slug: "po-detail-record-form",
    route: "/dashboard/purchase-orders/po-99412?state=form",
    fixture: "record goods receipt form opened from the URL state",
    expect: /Record goods receipt|Quantity received/i,
  },
  {
    slug: "po-detail-validation-errors",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    fixture: "record form with a quantity above the remaining ordered units",
    expect: /cannot exceed the remaining/i,
    open: async (page) => {
      await page.getByRole("button", { name: /Record receipt/i }).first().click();
      await page.waitForTimeout(700);
      // The form pre-fills remaining quantities, so the invalid case is an over-receipt.
      await page.getByLabel("Quantity received").first().fill("999999");
      await page.getByRole("button", { name: /^Record receipt$/ }).last().click();
      await page.waitForTimeout(1000);
    },
  },
  {
    slug: "po-detail-submitting",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    handler: { goodsReceiptDelayMs: 6000 },
    fixture: "goods receipt write held open (submission in progress)",
    expect: /Submitting|Recording|Saving/i,
    open: async (page) => {
      await page.getByRole("button", { name: /Record receipt/i }).first().click();
      await page.waitForTimeout(700);
      await page.getByLabel("Quantity received").first().fill("1");
      await page.getByRole("button", { name: /^Record receipt$/ }).last().click();
      await page.waitForTimeout(900);
    },
  },
];
