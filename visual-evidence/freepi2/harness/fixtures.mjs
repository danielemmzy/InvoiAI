// Synthetic visual-test fixtures for FreePi 2 supplier/procurement screens.
// These are intercepted at /api/bff/** in Playwright only; nothing here is production data.

export const WORKSPACE_ID = "local-workspace-visual";

/**
 * A real, minimal invoice PDF whose text is uncompressed, so a reader — or a test —
 * can verify the document's actual content rather than merely its existence. The
 * identity is the fixture invoice it previews: Apex Industrial Supply Co.,
 * INV-2025-8841, invoice date 2026-10-12, due 2026-11-11, USD 18,450.00, three lines.
 *
 * It lives in this module on purpose: a second ESM module imported by both a spec and
 * this file resolved twice under the Playwright loader and lost its named exports.
 */
export const INVOICE_PDF_IDENTITY = {
  supplier: "Apex Industrial Supply Co.",
  address: "42 Foundry Road, Chicago, IL 60607, United States",
  number: "INV-2025-8841",
  issued: "2026-10-12",
  due: "2026-11-11",
  currency: "USD",
  purchaseOrder: "PO-99412",
  remit: "Remit to Apex Industrial Supply Co., Chicago IL",
  total: "18,450.00",
  lines: [
    ["Hydraulic hose assembly 3/4in", "12", "420.00", "5,040.00"],
    ["Bearing kit, sealed", "8", "615.00", "4,920.00"],
    ["Maintenance labour (hours)", "45", "188.67", "8,490.00"],
  ],
};

/**
 * A second, distinguishable synthetic invoice.
 *
 * Adversarial preview cases need two documents that cannot be confused: a delayed
 * response for one must be provably *not* the other, so each PDF carries its own
 * supplier, number, date and total in the bytes themselves.
 */
export const INVOICE_PDF_B_IDENTITY = {
  supplier: "West Coast Freight Ltd.",
  address: "18 Harbour Way, Oakland, CA 94607, United States",
  number: "INV-1072",
  issued: "2026-09-30",
  due: "2026-10-30",
  currency: "USD",
  purchaseOrder: "PO-99360",
  remit: "Remit to West Coast Freight Ltd., Oakland CA",
  total: "7,280.00",
  lines: [
    ["Port drayage", "4", "1,220.00", "4,880.00"],
    ["Terminal handling fee", "4", "600.00", "2,400.00"],
  ],
};

const INVOICE_PDF_A_IDENTITY = INVOICE_PDF_IDENTITY;

/** The fixture PDF for one identity. Both invoices are built the same way. */
export function invoicePdfFor(identity) {
  const rows = identity.lines.map((row, index) => {
    const y = 620 - index * 24;
    return [
      pdfText(10, 60, y, row[0]),
      pdfText(10, 360, y, row[1]),
      pdfText(10, 420, y, row[2]),
      pdfText(10, 500, y, row[3]),
    ].join("\n");
  }).join("\n");

  const content = [
    pdfText(18, 60, 760, identity.supplier),
    pdfText(10, 60, 740, identity.address),
    pdfText(14, 60, 700, `Invoice ${identity.number}`),
    pdfText(10, 60, 680, `Invoice date: ${identity.issued}   Due date: ${identity.due}`),
    pdfText(10, 60, 664, `Currency: ${identity.currency}   Payment terms: Net 30`),
    pdfText(10, 60, 640, "Description"),
    pdfText(10, 360, 640, "Qty"),
    pdfText(10, 420, 640, "Unit price"),
    pdfText(10, 500, 640, "Amount"),
    rows,
    pdfText(12, 420, 520, "Total due"),
    pdfText(12, 500, 520, `${identity.currency} ${identity.total}`),
    pdfText(9, 60, 480, `Purchase order ${identity.purchaseOrder}`),
    pdfText(9, 60, 464, identity.remit),
  ].join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

/** The invoice on the fixture document A (INV-2025-8841). */
export function invoicePdf() {
  return invoicePdfFor(INVOICE_PDF_A_IDENTITY);
}

/** The invoice on the fixture document B (INV-1072) — a distinguishable document. */
export function invoicePdfB() {
  return invoicePdfFor(INVOICE_PDF_B_IDENTITY);
}

/**
 * The same invoice as an SVG image document.
 *
 * Headless Chromium cannot rasterise a PDF, so a PDF-only fixture can never be photographed as
 * "the preview shows the invoice". The preview hook classifies SVG as a real image document
 * (inspected as text, not trusted by label), so this variant lets a frame prove the authorised
 * source is rendered with its actual invoice content — supplier, number, dates, lines, total.
 */
export function invoiceSvg(identity = INVOICE_PDF_IDENTITY) {
  const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const rows = identity.lines.map((row, index) => {
    const y = 560 - index * 26;
    return `<text x="40" y="${y}" font-size="13" fill="#151A32">${esc(row[0])}</text><text x="540" y="${y}" font-size="13" text-anchor="end" fill="#151A32">${esc(row[1])}</text><text x="620" y="${y}" font-size="13" text-anchor="end" fill="#151A32">${esc(row[2])}</text><text x="720" y="${y}" font-size="13" text-anchor="end" fill="#151A32">${esc(row[3])}</text>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="760" viewBox="0 0 760 760" role="img" aria-label="Invoice ${esc(identity.number)} from ${esc(identity.supplier)}">
<rect width="760" height="760" fill="#ffffff"/>
<rect x="0" y="0" width="760" height="10" fill="#315CF6"/>
<text x="40" y="70" font-size="24" font-weight="700" fill="#151A32">${esc(identity.supplier)}</text>
<text x="40" y="98" font-size="13" fill="#5D6886">${esc(identity.address)}</text>
<text x="40" y="140" font-size="18" font-weight="700" fill="#151A32">Invoice ${esc(identity.number)}</text>
<text x="40" y="164" font-size="13" fill="#5D6886">Invoice date: ${esc(identity.issued)}   Due date: ${esc(identity.due)}</text>
<text x="40" y="186" font-size="13" fill="#5D6886">Currency: ${esc(identity.currency)}   Payment terms: Net 30</text>
<line x1="40" y1="206" x2="720" y2="206" stroke="#DCE3F7"/>
<text x="40" y="232" font-size="11" font-weight="700" fill="#5D6886">DESCRIPTION</text>
<text x="540" y="232" font-size="11" font-weight="700" text-anchor="end" fill="#5D6886">QTY</text>
<text x="620" y="232" font-size="11" font-weight="700" text-anchor="end" fill="#5D6886">UNIT PRICE</text>
<text x="720" y="232" font-size="11" font-weight="700" text-anchor="end" fill="#5D6886">AMOUNT</text>
${rows}
<line x1="40" y1="610" x2="720" y2="610" stroke="#DCE3F7"/>
<text x="560" y="644" font-size="13" font-weight="700" text-anchor="end" fill="#151A32">Total due</text>
<text x="720" y="644" font-size="16" font-weight="700" text-anchor="end" fill="#151A32">${esc(identity.currency)} ${esc(identity.total)}</text>
<text x="40" y="690" font-size="12" fill="#5D6886">Purchase order ${esc(identity.purchaseOrder)}</text>
<text x="40" y="710" font-size="12" fill="#5D6886">${esc(identity.remit)}</text>
</svg>`;
}

function pdfEscape(text) {
  return String(text).replace(/([()\\])/g, "\\$1");
}

function pdfText(size, x, y, value) {
  return `BT /F1 ${size} Tf ${x} ${y} Td (${pdfEscape(value)}) Tj ET`;
}



const invoicesApex = [
  { id: "inv-8841", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", invoice_number: "INV-2025-8841", amount: 18450, currency: "USD", status: "match_exception", ap_status: "exception", priority: "high", tags: [], issue_date: "2025-02-14", due_date: "2025-03-16", document_id: "d-8841" },
  { id: "inv-8790", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", invoice_number: "INV-2025-8790", amount: 12400, currency: "USD", status: "overdue", ap_status: "awaiting_approval", priority: "high", tags: [], issue_date: "2025-01-10", due_date: "2025-02-09", document_id: "d-8790" },
  { id: "inv-8852", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", invoice_number: "INV-2025-8852", amount: 24800, currency: "USD", status: "open", ap_status: "matched", priority: "medium", tags: [], issue_date: "2025-02-18", due_date: "2025-03-20", document_id: "d-8852" },
  { id: "inv-8712", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", invoice_number: "INV-2025-8712", amount: 31200, currency: "USD", status: "paid", ap_status: "posted", priority: "low", tags: [], issue_date: "2025-01-04", due_date: "2025-02-03", document_id: "d-8712" },
  { id: "inv-9940", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", invoice_number: "INV-2024-9940", amount: 19750.5, currency: "USD", status: "paid", ap_status: "posted", priority: "low", tags: [], issue_date: "2024-12-19", due_date: "2025-01-18", document_id: "d-9940" },
];

const statementApex = {
  vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", currency: "USD",
  credit_limit: 100000, total_purchases: 482910.5, total_payments: 418660.5, total_balance: 64250,
  open_invoices: 5, avg_overdue_days: 14, risk_score: 18, risk_level: "low", fraud_flags: 0,
  trend: [
    { month: "2025-01", billed: 52000, paid: 48000 },
    { month: "2025-02", billed: 64250, paid: 41200 },
  ],
  balance_by_status: [{ status: "open", amount: 64250 }],
  recent_invoices: invoicesApex,
};

const vendorApexDetail = {
  id: "v-apex", name: "Apex Industrial Supply Co.", total_spend: 482910.5, open_balance: 64250, currency: "USD",
  risk_score: 18, risk_level: "low", fraud_flags: 0, is_preferred: true, is_blocked: false, is_active: true, is_verified: true,
  email: "billing@apexindustrial.com", phone: "+1-312-555-0194", website: "https://apexindustrial.example",
  tax_id: "36-4829104", registration_number: "IL-8841203", category: "Industrial Parts",
  address_line1: "4500 Westford Industrial Pkwy", address_line2: "Suite 300", city: "Chicago", state: "IL", postal_code: "60632", country: "United States",
  invoice_count: 48, po_count: 12, receipt_count: 9, total_document_count: 60,
  block_reason: null, typical_currency: "USD",
  bank_name: "First Midwest Commercial Bank", bank_country: "US",
  metadata: {
    supplier_code: "SUP-00412", tier: "preferred", payment_terms: "Net 30",
    primary_contact: "Marcus Vance", primary_contact_title: "Director of Accounts",
    remittance_method: "ACH / Wire", erp_provider: "NetSuite",
    created_date: "Oct 14, 2023",
  },
  notes: "Primary supplier for Midwest plant maintenance and industrial fasteners. Standard Net 30 terms apply to all purchase orders.",
  created_at: "2023-10-14T10:00:00Z", updated_at: "2025-02-20T15:00:00Z",
};

const vendorOverviewDetail = {
  ...vendorApexDetail, id: "v-overview", notes: null, invoice_count: 0, po_count: 0, receipt_count: 0, total_document_count: 0,
  metadata: { supplier_code: "SUP-00412", tier: "preferred", payment_terms: "Net 30", primary_contact: "Marcus Vance", primary_contact_title: "Director of Accounts", remittance_method: "ACH / Wire", erp_provider: "NetSuite", created_date: "Oct 14, 2023" },
};

const invoiceRow = (id, vendor_id, vendor_name, number, amount, status, issue, due) => ({
  id, vendor_id, vendor_name, invoice_number: number, amount, currency: "USD", status, ap_status: status === "paid" ? "posted" : "matched", priority: "medium", tags: [], issue_date: issue, due_date: due, document_id: `d-${id}`,
});

const vendors = [
  {
    ...vendorApexDetail, id: "v-apex",
  },
  {
    id: "v-continental", name: "Continental Cloud AG", total_spend: 984200, open_balance: 142850, currency: "EUR",
    risk_score: 12, risk_level: "low", fraud_flags: 0, is_preferred: true, is_blocked: false, is_active: true, is_verified: true,
    email: "billing@continentalcloud.de", phone: "+49 69 555 0194", tax_id: "DE-28941042", category: "Cloud Services",
    address_line1: "Mainzer Landstraße 180", city: "Frankfurt", state: "HE", postal_code: "60327", country: "Germany",
    invoice_count: 32, po_count: 18, receipt_count: 15, total_document_count: 50,
    metadata: { supplier_code: "SUP-9941", payment_terms: "Net 30", primary_contact: "Klaus Weber", remittance_method: "SEPA", erp_provider: "NetSuite" },
  },
  {
    id: "v-nordic", name: "Nordic Freight Solutions", total_spend: 241000, open_balance: 18250, currency: "EUR",
    risk_score: 24, risk_level: "medium", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "invoicing@nordicfreight.se", phone: "+46 8 555 0194", tax_id: "SE-55691039", category: "Logistics & Freight",
    address_line1: "Sveavägen 44", city: "Stockholm", state: "", postal_code: "111 34", country: "Sweden",
    invoice_count: 14, po_count: 8, receipt_count: 6, total_document_count: 22,
    metadata: { supplier_code: "SUP-7714", payment_terms: "Net 15", primary_contact: "Erik Lind" },
  },
  {
    id: "v-zeiss", name: "Zeiss Optronics GmbH", total_spend: 141000, open_balance: 9410, currency: "EUR",
    risk_score: 16, risk_level: "low", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "ap@zeiss-optronics.de", tax_id: "DE-109283741", category: "Hardware & Optical",
    address_line1: "Carl-Zeiss-Straße 22", city: "Oberkochen", state: "BW", postal_code: "73447", country: "Germany",
    invoice_count: 9, po_count: 6, receipt_count: 5, total_document_count: 15,
    metadata: { supplier_code: "SUP-8820", payment_terms: "Net 45", primary_contact: "Hanna Richter" },
  },
  {
    id: "v-blocked", name: "Atlas Industrial Fasteners Ltd.", total_spend: 88400, open_balance: 12400, currency: "GBP",
    risk_score: 82, risk_level: "high", fraud_flags: 1, is_preferred: false, is_blocked: true, is_active: true, is_verified: false,
    email: "accounts@atlasfasteners.example", phone: "+44 20 555 0194", tax_id: "GB-918273645", category: "Industrial Fasteners",
    address_line1: "14 Foundry Lane", city: "Birmingham", state: "", postal_code: "B1 2AA", country: "United Kingdom",
    blocked_reason: "Bank change verification pending — payments blocked by compliance hold.",
    blocked_at: "2026-11-18T10:15:00Z",
    bank_name: "Barclays Commercial", metadata: { supplier_code: "SUP-00644", payment_terms: "Net 30", primary_contact: "D. Morris" },
    invoice_count: 7, po_count: 4, receipt_count: 3, total_document_count: 11,
  },
  {
    id: "v-mobile", name: "Northstar Logistics", total_spend: 182400, open_balance: 16400, currency: "USD",
    risk_score: 15, risk_level: "low", fraud_flags: 0, is_preferred: true, is_blocked: false, is_active: true, is_verified: true,
    email: "ap@northstarlogistics.example", tax_id: "36-1122334", category: "Logistics & Freight",
    city: "Chicago", state: "IL", country: "United States",
    invoice_count: 11, po_count: 6, receipt_count: 5, total_document_count: 17,
    metadata: { supplier_code: "SUP-00777", payment_terms: "Net 30", primary_contact: "Jordan Lee" },
  },
  {
    id: "v-cooltech", name: "CoolTech Infra Corp", total_spend: 204600, open_balance: 34200, currency: "USD",
    risk_score: 14, risk_level: "low", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "finance@cooltechinfra.example", tax_id: "US-94-3829104", category: "Infrastructure",
    city: "Newark", state: "DE", country: "United States",
    invoice_count: 1, po_count: 3, receipt_count: 2, total_document_count: 6,
    metadata: { supplier_code: "SUP-6602", payment_terms: "Net 30", primary_contact: "Sarah Davis", remittance_method: "ACH Domestic", erp_provider: "NetSuite" },
  },
  {
    id: "v-helios", name: "Helios Microelectronics", total_spend: 118500, open_balance: 0, currency: "EUR",
    risk_score: 19, risk_level: "low", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "ap@heliosmicro.example", tax_id: "NL-771928401B02", category: "Electronics",
    city: "Eindhoven", state: "", country: "Netherlands",
    invoice_count: 0, po_count: 2, receipt_count: 2, total_document_count: 4,
    metadata: { supplier_code: "SUP-8820", payment_terms: "Net 30", primary_contact: "Pieter Vos", remittance_method: "SEPA", erp_provider: "SAP" },
  },
];

const statementFor = (vendor, overrides = {}) => {
  const invoices = overrides.invoices ?? [];
  const totalPurchases = overrides.total_purchases ?? vendor.total_spend ?? 0;
  const totalPayments = overrides.total_payments ?? Math.max(0, totalPurchases - (vendor.open_balance ?? 0));
  return {
    vendor_id: vendor.id, vendor_name: vendor.name, currency: vendor.currency || "USD",
    credit_limit: 100000, total_purchases: totalPurchases, total_payments: totalPayments,
    total_balance: overrides.total_balance ?? vendor.open_balance ?? 0,
    open_invoices: overrides.open_invoices ?? invoices.filter((i) => !["paid", "reconciled"].includes(i.status)).length,
    avg_overdue_days: overrides.avg_overdue_days ?? 8, risk_score: vendor.risk_score ?? 20,
    risk_level: vendor.risk_level ?? "low", fraud_flags: vendor.fraud_flags ?? 0,
    trend: overrides.trend ?? [{ month: "2025-01", billed: 52000, paid: 48000 }, { month: "2025-02", billed: 64250, paid: 41200 }],
    balance_by_status: overrides.balance_by_status ?? [{ status: "open", amount: vendor.open_balance ?? 0 }],
    recent_invoices: invoices,
  };
};

const vendorDetails = Object.fromEntries(vendors.map((v) => [v.id, v]));
vendorDetails["v-apex"] = { ...vendorApexDetail, id: "v-apex" };
vendorDetails["v-overview"] = vendorOverviewDetail;
vendorDetails["v-populated"] = { ...vendorApexDetail, id: "v-populated", name: "Apex Industrial Supply Co." };
vendorDetails["v-history"] = { ...vendorApexDetail, id: "v-history", name: "Apex Industrial Supply Co." };
vendorDetails["v-noinv"] = { ...vendorApexDetail, id: "v-noinv", name: "Meridian Packaging Co.", tax_id: "36-1122334", email: "ap-billing@meridianpackaging.example", metadata: { supplier_code: "SUP-00891", payment_terms: "Net 30" }, notes: "Preferred packaging vendor.", invoice_count: 0 };
vendorDetails["v-incomplete"] = { ...vendorApexDetail, id: "v-incomplete", name: "Northstar Freight LLC", tax_id: null, email: null, is_preferred: false, metadata: { supplier_code: "SUP-00520", payment_terms: "Net 30", primary_contact: "Marcus Vance (Account Exec)", primary_contact_title: "Account Exec" }, address_line1: null, city: null, state: null, postal_code: null, country: null, notes: "Freight carrier for regional routes." };
vendorDetails["v-optional"] = { ...vendorApexDetail, id: "v-optional", name: "Zenith Logistics", is_preferred: false, bank_name: "Pacific Commercial Bank", provider: null, notes: null, metadata: { supplier_code: "SUP-00310", payment_terms: "Net 30", primary_contact: "Elena Vance", payment_method: "ACH Electronic Transfer", remittance_method: "ACH Electronic Transfer" } };
vendorDetails["v-mobile"] = { ...vendorDetails["v-mobile"] };
vendorDetails["v-robotics"] = { ...vendorDetails["v-apex"], id: "v-robotics", name: "Apex Industrial Robotics GmbH", country: "Germany", city: "Frankfurt", tax_id: "DE-814992019", metadata: { supplier_code: "SUP-7741", payment_terms: "Net 30", primary_contact: "Klaus Weber" } };

const statementByVendor = {
  "v-apex": statementApex,
  "v-overview": statementFor(vendorOverviewDetail, { total_purchases: 482910.5, total_payments: 418660.5, total_balance: 64250, invoices: [] }),
  "v-populated": statementFor(vendorDetails["v-populated"], { total_purchases: 482910.5, total_payments: 418660.5, total_balance: 64250, invoices: invoicesApex.slice(0, 3), open_invoices: 2 }),
  "v-history": statementFor(vendorDetails["v-history"], { invoices: invoicesApex, open_invoices: 3 }),
  "v-noinv": statementFor(vendorDetails["v-noinv"], { total_purchases: 0, total_payments: 0, total_balance: 0, invoices: [], open_invoices: 0 }),
  "v-incomplete": statementFor(vendorDetails["v-incomplete"], { total_purchases: 48920, total_payments: 42470, total_balance: 6450, invoices: [invoiceRow("inv-n1", "v-incomplete", "Northstar Freight LLC", "INV-2025-4102", 6450, "open", "2025-02-10", "2025-03-12")], open_invoices: 1 }),
  "v-optional": statementFor(vendorDetails["v-optional"], { total_purchases: 418920, total_payments: 394420, total_balance: 24500, invoices: [
    invoiceRow("inv-z1", "v-optional", "Zenith Logistics", "INV-2025-0842", 14200, "pending_approval", "2025-02-14", "2025-03-16"),
    invoiceRow("inv-z2", "v-optional", "Zenith Logistics", "INV-2025-0791", 10300, "in_review", "2025-02-02", "2025-03-04"),
    invoiceRow("inv-z3", "v-optional", "Zenith Logistics", "INV-2025-0615", 38450, "paid", "2025-01-18", "2025-02-17"),
  ], open_invoices: 2 }),
  "v-blocked": statementFor(vendorDetails["v-blocked"], { invoices: [invoiceRow("inv-b1", "v-blocked", "Atlas Industrial Fasteners Ltd.", "INV-2026-1182", 12400, "hold", "2026-10-01", "2026-11-01")], open_invoices: 1 }),
  "v-mobile": statementFor(vendorDetails["v-mobile"], { invoices: [] }),
};

const creditsByVendor = {
  "v-apex": [
    { id: "credit-1", vendor_id: "v-apex", credit_number: "CM-2026-0042", reason: "Damaged pallet credit", amount: 4200, remaining_amount: 4200, currency: "USD", issued_at: "2026-10-12T10:00:00Z", expires_at: "2027-04-12T10:00:00Z", status: "open", notes: "Issued for damaged pallet on PO-2026-8841.", created_at: "2026-10-12T10:00:00Z" },
    { id: "credit-2", vendor_id: "v-apex", credit_number: "CM-2026-0031", reason: "Short shipment adjustment", amount: 1500, remaining_amount: 0, currency: "USD", issued_at: "2026-09-02T10:00:00Z", expires_at: "2027-03-02T10:00:00Z", status: "applied", notes: "Applied to INV-2026-8712.", created_at: "2026-09-02T10:00:00Z" },
  ],
  "v-populated": [
    { id: "credit-1", vendor_id: "v-populated", credit_number: "CM-2026-0042", reason: "Damaged pallet credit", amount: 4200, remaining_amount: 4200, currency: "USD", issued_at: "2026-10-12T10:00:00Z", expires_at: "2027-04-12T10:00:00Z", status: "open", created_at: "2026-10-12T10:00:00Z" },
  ],
};

const po99412 = {
  id: "po-99412", org_id: WORKSPACE_ID, vendor_id: "v-apex", po_number: "PO-99412", description: "Industrial components and fasteners",
  amount: 45000, matched_amount: 28000, currency: "USD", is_open: true, issued_date: "2026-10-10", expiry_date: "2026-10-30",
  status: "partially_received", metadata: { supplier_code: "SUP-00412", payment_terms: "Net 30", cost_center: "CC-840 · Cloud Ops", requester: "Marcus Chen" },
  created_at: "2026-10-10T09:00:00Z", updated_at: "2026-10-14T14:30:00Z",
  lines: [
    { id: "line-1", line_number: 1, description: "Dedicated Ocean Freight Container (40ft HC) — Shanghai to Los Angeles", sku: "OFR-40HC", quantity_ordered: 4, unit_price: 6250, line_total: 25000 },
    { id: "line-2", line_number: 2, description: "Port Handling, Customs Clearance & Brokerage Services", sku: "SVC-PORT", quantity_ordered: 4, unit_price: 1500, line_total: 6000 },
    { id: "line-3", line_number: 3, description: "Inland Drayage & Cold-Chain Distribution (LA Port to Regional DC)", sku: "DRY-COLD", quantity_ordered: 10, unit_price: 1100, line_total: 11000 },
    { id: "line-4", line_number: 4, description: "Palletized Cargo Insurance & Temperature Telemetry Monitoring", sku: "INS-TEMP", quantity_ordered: 1, unit_price: 3000, line_total: 3000 },
  ],
};

const po99415 = {
  id: "po-99415", org_id: WORKSPACE_ID, vendor_id: "v-apex", po_number: "PO-99415", description: "Maintenance supplies",
  amount: 24850, matched_amount: 0, currency: "USD", is_open: true, issued_date: "2026-10-14", expiry_date: "2026-10-28",
  status: "pending_receipt", metadata: { supplier_code: "SUP-00412", payment_terms: "Net 30", requester: "Marcus Vance" },
  created_at: "2026-10-14T09:00:00Z", updated_at: "2026-10-14T09:00:00Z",
  lines: [
    { id: "l415-1", line_number: 1, description: "Industrial Hydraulic Valve Assembly", sku: "HYD-400", quantity_ordered: 20, unit_price: 850, line_total: 17000 },
    { id: "l415-2", line_number: 2, description: "High-Pressure Stainless Manifold", sku: "MAN-220", quantity_ordered: 10, unit_price: 420, line_total: 4200 },
    { id: "l415-3", line_number: 3, description: "Pressure Transducer Kit", sku: "PTK-118", quantity_ordered: 15, unit_price: 190, line_total: 2850 },
    { id: "l415-4", line_number: 4, description: "Mounting Flange Kit", sku: "FLG-1022", quantity_ordered: 5, unit_price: 160, line_total: 800 },
  ],
};

const po99301 = {
  id: "po-99301", org_id: WORKSPACE_ID, vendor_id: "v-apex", po_number: "PO-99301", description: "Closed valve and sensor order",
  amount: 48500, matched_amount: 48500, currency: "USD", is_open: false, issued_date: "2024-09-18", expiry_date: "2024-10-14",
  status: "closed", metadata: { supplier_code: "SUP-00412", payment_terms: "Net 30" },
  created_at: "2024-09-18T09:00:00Z", updated_at: "2024-10-14T09:00:00Z",
  lines: [
    { id: "l301-1", line_number: 1, description: "Hydraulic Valve Assembly — Series 400", sku: "HVA-400-IND", quantity_ordered: 50, unit_price: 420, line_total: 21000 },
    { id: "l301-2", line_number: 2, description: "Precision Pressure Sensor Kit", sku: "PPS-92-CAL", quantity_ordered: 100, unit_price: 185, line_total: 18500 },
    { id: "l301-3", line_number: 3, description: "Industrial Gasket & Sealant Pack", sku: "IGS-12-STD", quantity_ordered: 200, unit_price: 45, line_total: 9000 },
  ],
};

const po202508492 = {
  id: "po-2025-08492", org_id: WORKSPACE_ID, vendor_id: "v-continental", po_number: "PO-2025-08492", description: "Enterprise compute infrastructure",
  amount: 48500, matched_amount: 18000, currency: "USD", is_open: true, issued_date: "2025-03-01", expiry_date: "2025-03-28",
  status: "partially_received", metadata: { supplier_code: "SUP-00184", payment_terms: "Net 30" },
  created_at: "2025-03-01T09:00:00Z", updated_at: "2025-03-10T09:00:00Z",
  lines: [
    { id: "l492-1", line_number: 1, description: "Enterprise Compute Nodes (c6i.8xlarge)", sku: "C6I-8XL", quantity_ordered: 10, unit_price: 3500, line_total: 35000 },
    { id: "l492-2", line_number: 2, description: "Managed Storage Tier 1 (NVMe 10TB)", sku: "NVME-10TB", quantity_ordered: 5, unit_price: 2000, line_total: 10000 },
    { id: "l492-3", line_number: 3, description: "24/7 Enterprise Support & SLA", sku: "SUP-247", quantity_ordered: 1, unit_price: 3500, line_total: 3500 },
  ],
};

const po20248841 = {
  id: "po-2024-8841", org_id: WORKSPACE_ID, vendor_id: "v-apex", po_number: "PO-2024-8841", description: "Data infrastructure hardware",
  amount: 84600, matched_amount: 27200, currency: "USD", is_open: true, issued_date: "2024-10-01", expiry_date: "2024-10-28",
  status: "partially_received", metadata: { supplier_code: "VND-4092", payment_terms: "Net 30" },
  created_at: "2024-10-01T09:00:00Z", updated_at: "2024-10-10T09:00:00Z",
  lines: [
    { id: "l841-1", line_number: 1, description: "Dell PowerEdge R760xs Server", sku: "R760XS", quantity_ordered: 10, unit_price: 6800, line_total: 68000 },
    { id: "l841-2", line_number: 2, description: "Enterprise NVMe SSD 3.84TB", sku: "NVME-384", quantity_ordered: 20, unit_price: 830, line_total: 16600 },
  ],
};

const po20268812 = {
  id: "po-2026-8812", org_id: WORKSPACE_ID, vendor_id: "v-robotics", po_number: "PO-2026-8812", description: "Robotic articulated arm components",
  amount: 25050, matched_amount: 12000, currency: "EUR", is_open: true, issued_date: "2026-10-20", expiry_date: "2026-11-26",
  status: "partially_received", metadata: { supplier_code: "SUP-7741", payment_terms: "Net 30", requester: "Marcus Chen" },
  created_at: "2026-10-20T09:00:00Z", updated_at: "2026-11-10T09:00:00Z",
  lines: [
    { id: "l8812-1", line_number: 1, description: "Robotic Articulated Arm Joint Motors", sku: "RA-8802", quantity_ordered: 50, unit_price: 640, line_total: 32000 },
    { id: "l8812-2", line_number: 2, description: "Precision Optical Sensor Encoders", sku: "SEN-4100", quantity_ordered: 100, unit_price: 185, line_total: 18500 },
    { id: "l8812-3", line_number: 3, description: "Heavy-duty Mounting Flange Kit", sku: "FLG-1022", quantity_ordered: 25, unit_price: 120, line_total: 3000 },
  ],
};

const poMobile8841 = {
  id: "po-mobile-8841", org_id: WORKSPACE_ID, vendor_id: "v-apex", po_number: "PO-2026-8841", description: "Hydraulic valve and sensor procurement",
  amount: 48500, matched_amount: 24000, currency: "USD", is_open: true, issued_date: "2026-10-12", expiry_date: "2026-11-12",
  status: "partially_received", metadata: { supplier_code: "SUP-00412", payment_terms: "Net 30" },
  created_at: "2026-10-12T09:00:00Z", updated_at: "2026-10-21T09:00:00Z",
  lines: [
    { id: "lm-1", line_number: 1, description: "Industrial Hydraulic Valve Assembly", sku: "HYD-400", quantity_ordered: 50, unit_price: 520, line_total: 26000 },
    { id: "lm-2", line_number: 2, description: "High-Pressure Stainless Manifold", sku: "MAN-220", quantity_ordered: 20, unit_price: 450, line_total: 9000 },
    { id: "lm-3", line_number: 3, description: "Precision Pressure Transducer Kit", sku: "PTK-118", quantity_ordered: 30, unit_price: 450, line_total: 13500 },
  ],
};

const poListRows = [
  { id: "po-99412", po_number: "PO-99412", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", description: "Industrial components and fasteners", amount: 45000, matched_amount: 28000, currency: "USD", is_open: true, issued_date: "2026-10-10", expiry_date: "2026-10-30", status: "partially_matched" },
  { id: "po-99415", po_number: "PO-99415", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", description: "Maintenance supplies", amount: 24850, matched_amount: 0, currency: "USD", is_open: true, issued_date: "2026-10-14", expiry_date: "2026-10-28", status: "open" },
  { id: "po-2026-8841", po_number: "PO-2026-8841", vendor_id: "v-continental", vendor_name: "Continental Cloud AG", description: "Cloud Infrastructure Nodes & VPC Transit", amount: 40210, matched_amount: 42150, currency: "EUR", is_open: true, issued_date: "2026-11-12", expiry_date: "2026-12-12", status: "partially_matched" },
  { id: "po-2026-7910", po_number: "PO-2026-7910", vendor_id: "v-zeiss", vendor_name: "Zeiss Optronics GmbH", description: "Hardware Eng optical components", amount: 9410, matched_amount: 0, currency: "EUR", is_open: true, issued_date: "2026-11-04", expiry_date: "2026-12-04", status: "open" },
  { id: "po-2026-6624", po_number: "PO-2026-6624", vendor_id: "v-nordic", vendor_name: "Nordic Freight Solutions", description: "Supply Chain freight", amount: 18250, matched_amount: 18250, currency: "EUR", is_open: false, issued_date: "2026-10-28", expiry_date: "2026-11-28", status: "matched" },
];

const poDetailById = {
  "po-99412": po99412, "po-99415": po99415, "po-99301": po99301,
  "po-2025-08492": po202508492, "po-2024-8841": po20248841,
  "po-2026-8841": { ...po99412, id: "po-2026-8841", po_number: "PO-2026-8841", vendor_id: "v-continental", amount: 40210, matched_amount: 42150, currency: "EUR", issued_date: "2026-11-12", expiry_date: "2026-12-12" },
  "po-2026-8812": po20268812,
  "po-mobile-8841": poMobile8841,
};

const receiptLine = (id, poLineId, description, sku, qtyOrdered, qtyRecv, unitPrice) => ({
  id, purchase_order_line_id: poLineId, description, sku, quantity_ordered: qtyOrdered, quantity_received: qtyRecv,
  quantity_accepted: qtyRecv, quantity_rejected: 0, unit_of_measure: "EA", unit_price: unitPrice, notes: null,
});

const receiptsByPo = {
  "po-99412": [
    { id: "grn-4410", receipt_number: "GRN-4410", purchase_order_id: "po-99412", status: "confirmed", received_at: "2026-10-14T14:30:00Z", source: "manual", notes: "Delivery note: DN-2026-99410-EU · Warehouse: HQ Warehouse — Dock B", lines: [
      receiptLine("rl-1", "line-2", "Port Handling, Customs Clearance & Brokerage Services", "SVC-PORT", 4, 4, 1500),
      receiptLine("rl-2", "line-3", "Inland Drayage & Cold-Chain Distribution (LA Port to Regional DC)", "DRY-COLD", 10, 10, 1100),
    ] },
    { id: "grn-4382", receipt_number: "GRN-4382", purchase_order_id: "po-99412", status: "confirmed", received_at: "2026-10-11T09:15:00Z", source: "manual", notes: "Delivery note: DN-2026-88102 · Warehouse: HQ Warehouse — Dock A", lines: [
      receiptLine("rl-3", "line-4", "Palletized Cargo Insurance & Temperature Telemetry Monitoring", "INS-TEMP", 1, 1, 3000),
    ] },
  ],
  "po-99415": [],
  "po-99301": [
    { id: "grn-40219", receipt_number: "GRN-40219", purchase_order_id: "po-99301", status: "complete", received_at: "2024-10-14T10:00:00Z", source: "manual", notes: "Delivery note: DN-40219 · Warehouse: HQ Warehouse — Dock B", lines: [
      receiptLine("r301-1", "l301-1", "Hydraulic Valve Assembly — Series 400", "HVA-400-IND", 50, 50, 420),
      receiptLine("r301-2", "l301-2", "Precision Pressure Sensor Kit", "PPS-92-CAL", 100, 100, 185),
      receiptLine("r301-3", "l301-3", "Industrial Gasket & Sealant Pack", "IGS-12-STD", 200, 200, 45),
    ] },
  ],
  "po-2025-08492": [
    { id: "grn-4490", receipt_number: "GRN-4490", purchase_order_id: "po-2025-08492", status: "confirmed", received_at: "2025-03-10T11:00:00Z", source: "manual", notes: "Delivery note: DN-4490 · Warehouse: Austin Central Fulfillment (WH-02)", lines: [
      receiptLine("r492-1", "l492-1", "Enterprise Compute Nodes (c6i.8xlarge)", "C6I-8XL", 10, 4, 3500),
      receiptLine("r492-2", "l492-2", "Managed Storage Tier 1 (NVMe 10TB)", "NVME-10TB", 5, 2, 2000),
    ] },
  ],
  "po-2024-8841": [
    { id: "grn-4401", receipt_number: "GRN-4401", purchase_order_id: "po-2024-8841", status: "confirmed", received_at: "2024-10-10T10:00:00Z", source: "manual", notes: "Delivery note: DN-2024-8810 · Warehouse: Austin Central (WH-02)", lines: [
      receiptLine("r841-1", "l841-1", "Dell PowerEdge R760xs Server", "R760XS", 10, 4, 6800),
    ] },
  ],
  "po-2026-8841": [
    { id: "grn-8841", receipt_number: "GRN-2026-8841", purchase_order_id: "po-2026-8841", status: "confirmed", received_at: "2026-11-20T14:30:00Z", source: "manual", notes: "Delivery note: DN-2026-99410-EU · Warehouse: Frankfurt DC · Bay 4", lines: [
      receiptLine("r861-1", "line-2", "Dedicated VPC Bandwidth Transit", "VPC-TRANSIT", 1, 1, 8500),
      receiptLine("r861-2", "line-3", "Cold Storage Archive TB", "ARCH-TB", 200, 200, 45),
    ] },
  ],
  "po-2026-7910": [
    { id: "grn-8810", receipt_number: "GRN-2026-8810", purchase_order_id: "po-2026-7910", status: "partial_delivery", received_at: "2026-11-19T09:15:00Z", source: "manual", notes: "Delivery note: DN-881902-ZO · Warehouse: Frankfurt DC · Bay 2", lines: [
      receiptLine("r7910-1", "l7910-1", "Optical Sensor Assembly", "OPT-410", 20, 12, 780),
    ] },
    { id: "grn-8794", receipt_number: "GRN-2026-8794", purchase_order_id: "po-2026-7910", status: "confirmed", received_at: "2026-11-18T17:40:00Z", source: "manual", notes: "Delivery note: CMR-SE-449102 · Warehouse: Amsterdam Hub · Yard 1", lines: [
      receiptLine("r7910-2", "l7910-2", "Lens Calibration Kit", "CAL-112", 10, 10, 390),
    ] },
  ],
  "po-2026-6624": [
    { id: "grn-8650", receipt_number: "GRN-2026-8650", purchase_order_id: "po-2026-6624", status: "confirmed", received_at: "2026-11-16T11:10:00Z", source: "manual", notes: "Delivery note: FX-400192-CT · Warehouse: London Yard · Bay 1", lines: [
      receiptLine("r6624-1", "l6624-1", "Cold Chain Freight Lane", "COLD-LANE", 5, 5, 2100),
    ] },
  ],
  "po-mobile-8841": [
    { id: "grn-4410-mobile", receipt_number: "GRN-4410", purchase_order_id: "po-mobile-8841", status: "confirmed", received_at: "2026-10-21T14:32:00Z", source: "manual", notes: "Delivery note: DN-2026-99410-EU · Warehouse: Austin Fulfillment Hub (WH-02)", lines: [
      receiptLine("rm-1", "lm-1", "Industrial Hydraulic Valve Assembly", "HYD-400", 50, 25, 520),
      receiptLine("rm-2", "lm-2", "High-Pressure Stainless Manifold", "MAN-220", 20, 10, 450),
    ] },
    { id: "grn-4382-mobile", receipt_number: "GRN-4382", purchase_order_id: "po-mobile-8841", status: "confirmed", received_at: "2026-10-18T09:15:00Z", source: "manual", notes: "Delivery note: DN-2026-88102 · Warehouse: Austin Fulfillment Hub (WH-02)", lines: [
      receiptLine("rm-3", "lm-3", "Precision Pressure Transducer Kit", "PTK-118", 30, 15, 450),
    ] },
  ],
  "po-2026-8812": [
    { id: "grn-8812", receipt_number: "GRN-8801", purchase_order_id: "po-2026-8812", status: "confirmed", received_at: "2026-11-10T10:00:00Z", source: "manual", notes: "Delivery note: DN-2026-7710 · Warehouse: Frankfurt Distribution Center — Dock 03", lines: [
      receiptLine("r8812-1", "l8812-1", "Robotic Articulated Arm Joint Motors", "RA-8802", 50, 30, 640),
      receiptLine("r8812-2", "l8812-2", "Precision Optical Sensor Encoders", "SEN-4100", 100, 50, 185),
      receiptLine("r8812-3", "l8812-3", "Heavy-duty Mounting Flange Kit", "FLG-1022", 25, 25, 120),
    ] },
  ],
};

const documentRequests = [
  { id: "docreq-1", request_type: "w9", status: "pending", requested_at: "2026-11-10T09:00:00Z", due_at: "2026-11-30T09:00:00Z", token: "portal-token-synthetic", vendor_id: "v-apex" },
  { id: "docreq-2", request_type: "bank_verification", status: "pending", requested_at: "2026-11-12T09:00:00Z", due_at: "2026-11-26T09:00:00Z", token: "portal-token-bank", vendor_id: "v-apex" },
];

const creditEvents = [
  { id: "ev-1", actor_id: "user-1", event_type: "issued", details: { note: "Credit created from vendor return" }, created_at: "2026-10-12T10:00:00Z" },
  { id: "ev-2", actor_id: "user-1", event_type: "viewed", details: { note: "Credit reviewed by AP" }, created_at: "2026-10-13T11:00:00Z" },
];

const linkedDocuments = [
  {
    id: "d-linked-1", org_id: WORKSPACE_ID, vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.",
    purchase_order_id: "po-99412", document_type: "invoice", industry: "general", source: "upload",
    file_name: "INV-2025-8841.pdf", file_type: "pdf", status: "processed", pipeline_stage: "completed",
    processing_step: "ap_ready", processing_message: null, processing_progress: 100, error_message: null,
    validation_warnings: [], created_at: "2026-10-14T08:00:00Z", updated_at: "2026-10-14T09:00:00Z",
    document_number: "INV-2025-8841", document_date: "2026-10-12", due_date: "2026-11-11",
    currency: "USD", subtotal: 17850, total_amount: 18450, amount_due: 18450, total_quantity: 45,
    line_item_count: 4, human_review_status: "accepted", intelligence_status: "complete", capture_status: "complete", capture_progress: 100,
  },
  {
    id: "d-linked-2", org_id: WORKSPACE_ID, vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.",
    purchase_order_id: "po-99412", document_type: "invoice", industry: "general", source: "upload",
    file_name: "INV-2025-8852.pdf", file_type: "pdf", status: "processed", pipeline_stage: "completed",
    processing_step: "ap_ready", processing_message: null, processing_progress: 100, error_message: null,
    validation_warnings: [], created_at: "2026-10-15T08:00:00Z", updated_at: "2026-10-15T09:00:00Z",
    document_number: "INV-2025-8852", document_date: "2026-10-15", due_date: "2026-11-14",
    currency: "USD", subtotal: 24000, total_amount: 24800, amount_due: 24800, total_quantity: 20,
    line_item_count: 3, human_review_status: "accepted", intelligence_status: "complete", capture_status: "complete", capture_progress: 100,
  },
];


// One fully extracted document, so the workbench, manual keying and the
// upload-to-approval workflow can be captured in their populated normal state.
// Synthetic and deterministic: nothing here is production data.
const intelligenceDoc1 = {
  document: {
    id: "doc-1", document_type: "invoice", file_name: "INV-2025-8841.pdf",
    status: "processed", pipeline_stage: "completed", workflow_route: "accounts_payable",
    processing_step: "ap_ready", processing_message: "Ready for AP matching", processing_progress: 100,
    error_message: null, validation_warnings: [],
    vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.",
    total_amount: 18450, currency: "USD", ap_enabled: true,
    human_review_status: "accepted", intelligence_status: "complete",
    capture_status: "complete", capture_progress: 100, capture_error: null, capture_overrides: {},
    purchase_order_id: "po-99412", gl_account_id: "gl-6200", gl_account_code: "6200", gl_account_name: "Maintenance & Repairs",
  },
  ocr: {
    confidence: 0.97,
    text: "APEX INDUSTRIAL SUPPLY CO.\nINV-2025-8841  Issued 2026-10-12  Due 2026-11-11\nNet 30",
    raw_text: "APEX INDUSTRIAL SUPPLY CO.\nINV-2025-8841  Issued 2026-10-12  Due 2026-11-11\nNet 30",
    pages: [{ page_number: 1, text: "APEX INDUSTRIAL SUPPLY CO.\nINV-2025-8841", confidence: 0.97 }],
    key_value_pairs: { invoice_number: "INV-2025-8841", invoice_date: "2026-10-12", due_date: "2026-11-11", total: "18450.00" },
  },
  analysis: {
    summary: "Invoice from Apex Industrial Supply Co. for maintenance parts against PO-99412.",
    document_type: "invoice", confidence: 0.96,
    fields: { invoice_number: "INV-2025-8841", total: "18450.00", currency: "USD" },
  },
  embedding: { model_used: "text-embedding-3-small", created_at: "2026-10-14T09:00:00Z" },
  vendor: {
    name: "Apex Industrial Supply Co.", risk_score: 18, risk_level: "low", is_verified: true, is_blocked: false,
    total_spend: 482910.5, average_spend: 10060.6, invoice_count: 48, fraud_flags: 0, anomaly_count: 0,
    ai_summary: "Long-standing supplier, no open disputes.", ai_risk_explanation: "Consistent delivery and pricing history.",
  },
  vendor_embedding_ready: true,
  source_document: { url: "/api/bff/documents/doc-1/file", file_name: "INV-2025-8841.pdf", file_type: "pdf", mime_type: "application/pdf", expires_in: 900 },
  ready: true,
  line_items: [
    { line_number: 1, description: "Hydraulic hose assembly 3/4in", sku: "HH-3Q-4410", quantity: 12, unit_price: 420, line_total: 5040 },
    { line_number: 2, description: "Bearing kit, sealed", sku: "BK-2210", quantity: 8, unit_price: 615, line_total: 4920 },
    { line_number: 3, description: "Maintenance labour (hours)", sku: null, quantity: 45, unit_price: 188.667, line_total: 8490 },
  ],
  structured_data: {
    industry: "general", document_type: "invoice", extraction_confidence: "high",
    sections: {
      document: { invoice_number: "INV-2025-8841", invoice_date: "2026-10-12", due_date: "2026-11-11" },
      vendor: { name: "Apex Industrial Supply Co.", tax_id: "36-4829104" },
      line_items: [
        { description: "Hydraulic hose assembly 3/4in", quantity: 12, unit_price: 420, line_total: 5040 },
        { description: "Bearing kit, sealed", quantity: 8, unit_price: 615, line_total: 4920 },
        { description: "Maintenance labour (hours)", quantity: 45, unit_price: 188.667, line_total: 8490 },
      ],
    },
    raw_totals: { subtotal: 17850, tax: 600, total: 18450 },
  },
  actions: ["review", "ap_handoff"],
};

const apStatusByDocument = {
  "d-linked-1": {
    id: "d-linked-1", ap_enabled: true, ap_status: "exception", ap_match_mode: "three_way",
    match_status: "exception", two_way_match_passed: false, three_way_match_passed: false,
    purchase_order_id: "po-99412", goods_receipt_id: "grn-4410", gl_coding_status: "pending",
    erp_bill_id: null, payment_ready_at: null, processing_step: "matching_exception",
    processing_message: "Price variance exceeds configured tolerance", processing_progress: 80, error_message: null,
    updated_at: "2026-10-15T10:00:00Z",
  },
  "d-linked-2": {
    id: "d-linked-2", ap_enabled: true, ap_status: "matched", ap_match_mode: "three_way",
    match_status: "matched", two_way_match_passed: true, three_way_match_passed: true,
    purchase_order_id: "po-99412", goods_receipt_id: "grn-4410", gl_coding_status: "complete",
    erp_bill_id: "ERP-2041", payment_ready_at: "2026-10-16T10:00:00Z", processing_step: "ap_ready",
    processing_message: "Three-way match passed", processing_progress: 100, error_message: null,
    updated_at: "2026-10-16T10:00:00Z",
  },
};

const apExceptionsByDocument = {
  "d-linked-1": [
    {
      id: "exc-linked-1", document_id: "d-linked-1", exception_type: "price_variance", severity: "high",
      status: "open", message: "Invoice line unit price exceeds the PO line price by more than tolerance.",
      expected_value: "$40,000.00 PO line total", actual_value: "$46,200.00 invoice line total", variance: "+15.5%",
      created_at: "2026-10-15T10:00:00Z", updated_at: "2026-10-15T10:00:00Z",
    },
  ],
  "d-linked-2": [],
};

const defaultApStatus = { ap_status: "pending", match_status: null, two_way_match_passed: null, three_way_match_passed: null };

/**
 * Stateful Upload-to-Approval journey (`variant: "journey"`, additive).
 *
 * Every other fixture in this file answers the same thing forever, which is fine for a screenshot
 * and useless for a journey: intake review, matching, GL coding and submission only mean something
 * if the *server* moves. This one keeps the document's real workflow state and refuses the actions
 * the product refuses — a submission before coding is complete answers 409, not a cheerful 200.
 *
 * Nothing here is production data; it is a contract-shaped script of one document's life.
 */
const JOURNEY_DOCUMENT_ID = "doc-journey";
const JOURNEY_LINES = [
  { line_number: 1, id: "line-1", description: "Hydraulic hose assembly 3/4in", sku: "HH-3Q-4410", quantity: 12, unit_price: 420, line_total: 5040 },
  { line_number: 2, id: "line-2", description: "Bearing kit, sealed", sku: "BK-2210", quantity: 8, unit_price: 615, line_total: 4920 },
  { line_number: 3, id: "line-3", description: "Maintenance labour (hours)", sku: null, quantity: 45, unit_price: 188.667, line_total: 8490 },
];
const JOURNEY_ACCOUNTS = [
  { id: "gl-6200", account_code: "6200", account_name: "Maintenance & Repairs", account_type: "expense", is_active: true, is_postable: true },
  { id: "gl-6300", account_code: "6300", account_name: "Consumables", account_type: "expense", is_active: true, is_postable: true },
  { id: "gl-1400", account_code: "1400", account_name: "Inventory", account_type: "asset", is_active: true, is_postable: true },
];

function createJourney() {
  const state = {
    uploaded: false,
    review: "pending", // pending → accepted
    capture: {},        // document header fields written by a correction
    apStatus: "pending",
    matchMode: null,
    glCodingStatus: "pending",
    codings: {},        // lineItemId → gl account id
    purchaseOrderId: null,
    runs: 0,
    submits: 0,
  };

  const document = () => ({
    ...intelligenceDoc1.document,
    id: JOURNEY_DOCUMENT_ID,
    status: "processed",
    file_name: "INV-2025-9001.pdf",
    human_review_status: state.review === "accepted" ? "accepted" : "pending",
    capture_status: "complete",
    capture_overrides: { ...state.capture },
    ap_enabled: true,
    ...state.capture,
  });

  const codingComplete = () => JOURNEY_LINES.every((line) => state.codings[line.id]);

  const status = () => ({
    id: JOURNEY_DOCUMENT_ID,
    ap_enabled: true,
    ap_status: state.apStatus,
    ap_match_mode: state.matchMode,
    match_status: state.matchMode ? "matched" : null,
    two_way_match_passed: state.matchMode === "two_way" || state.matchMode === "three_way" ? true : null,
    three_way_match_passed: state.matchMode === "three_way" ? true : null,
    purchase_order_id: state.purchaseOrderId,
    goods_receipt_id: state.purchaseOrderId ? "grn-4410" : null,
    gl_coding_status: state.glCodingStatus,
    erp_bill_id: null,
    payment_ready_at: null,
    processing_step: state.apStatus,
    processing_message: state.apStatus === "awaiting_approval" ? "Waiting for approver decision"
      : state.apStatus === "coding" ? "Every line needs a GL account before approval"
      : "Validated and queued for matching",
    processing_progress: state.apStatus === "awaiting_approval" ? 90 : 80,
    error_message: null,
    updated_at: new Date().toISOString(),
  });

  // The queue row is the `approval_queue` contract, not a guess: the shared Approvals screen reads
  // `total_amount`, `document_number`, `health_score` and `due_date` straight off it.
  const approvalItem = () => ({
    org_id: "local-workspace-visual",
    workflow_id: "wf-1",
    step_id: "step-1",
    step_name: "Finance manager approval",
    step_number: 1,
    due_date: new Date(Date.now() + 86400000).toISOString(),
    document_id: JOURNEY_DOCUMENT_ID,
    document_number: state.capture.document_number || "INV-2025-9001",
    vendor_name: state.capture.vendor_name || intelligenceDoc1.document.vendor_name,
    total_amount: Number(state.capture.total_amount || intelligenceDoc1.document.total_amount),
    currency: "USD",
    document_type: "invoice",
    health_score: 96,
    risk_level: "low",
    recommendation: "review",
    is_urgent: false,
    initiated_at: new Date().toISOString(),
    approver_id: null,
    approver_group_id: null,
    claimed_by: null,
  });

  return async ({ p, method, req, send, url }) => {
    if (method === "POST" && p === "/documents") {
      state.uploaded = true;
      state.review = "pending";
      state.apStatus = "pending";
      state.capture = {};
      state.codings = {};
      state.glCodingStatus = "pending";
      state.matchMode = null;
      state.purchaseOrderId = null;
      state.runs = 0;
      state.submits = 0;
      return send({ id: JOURNEY_DOCUMENT_ID, status: "processing", document_type: "invoice", file_name: "INV-2025-9001.pdf", industry: "general", pipeline_stage: "extracting", processing_step: "ocr", processing_message: "Reading the document", processing_progress: 30, validation_warnings: [], created_at: new Date().toISOString() }, 201);
    }
    if (method === "GET" && p === "/documents") {
      return send([{ id: JOURNEY_DOCUMENT_ID, document_type: "invoice", file_name: "INV-2025-9001.pdf", status: "processed", created_at: new Date().toISOString(), amount: state.capture.total_amount || intelligenceDoc1.document.total_amount, currency: "USD", vendor_name: state.capture.vendor_name || intelligenceDoc1.document.vendor_name, vendor_id: intelligenceDoc1.document.vendor_id }, ...linkedDocuments]);
    }
    if (method === "GET" && p === `/documents/${JOURNEY_DOCUMENT_ID}`) return send(document());
    if (method === "GET" && p === `/documents/${JOURNEY_DOCUMENT_ID}/intelligence`) {
      return send({ ...intelligenceDoc1, document: document(), line_items: JOURNEY_LINES });
    }
    if (method === "POST" && p === `/documents/${JOURNEY_DOCUMENT_ID}/review`) {
      const decision = url.searchParams.get("decision");
      if (decision !== "approve" && decision !== "reject") return send({ detail: "decision must be approve or reject" }, 422);
      state.review = decision === "approve" ? "accepted" : "rejected";
      if (decision === "approve") state.apStatus = "matching";
      return send({ id: JOURNEY_DOCUMENT_ID, human_review_status: state.review });
    }
    if (method === "PATCH" && p === `/documents/${JOURNEY_DOCUMENT_ID}/capture`) {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
      const editable = ["vendor_name", "document_number", "document_date", "due_date", "currency", "subtotal", "tax_amount", "total_amount", "vat_number", "document_type"];
      for (const key of editable) if (key in body) state.capture[key] = body[key];
      return send({ ...document(), capture_overrides: { ...state.capture } });
    }
    if (method === "GET" && p === `/ap/documents/${JOURNEY_DOCUMENT_ID}/status`) return send(status());
    if (method === "GET" && p === "/ap/chart-of-accounts") return send(JOURNEY_ACCOUNTS);
    if (method === "GET" && p === `/ap/codings/${JOURNEY_DOCUMENT_ID}`) {
      return send(JOURNEY_LINES.filter((line) => state.codings[line.id]).map((line) => {
        const account = JOURNEY_ACCOUNTS.find((item) => item.id === state.codings[line.id]);
        return { id: `coding-${line.id}`, document_id: JOURNEY_DOCUMENT_ID, line_item_id: line.id, gl_account_id: account.id, account_code: account.account_code, account_name: account.account_name, status: "saved", source: "manual" };
      }));
    }
    const codingLine = p.match(/^\/ap\/codings\/doc-journey\/line\/([^/]+)$/);
    if (method === "PUT" && codingLine) {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
      if (!JOURNEY_ACCOUNTS.some((item) => item.id === body.gl_account_id)) return send({ detail: "Unknown GL account" }, 422);
      state.codings[decodeURIComponent(codingLine[1])] = body.gl_account_id;
      if (codingComplete() && state.glCodingStatus === "pending") state.glCodingStatus = "complete";
      return send({ saved: true, gl_coding_status: state.glCodingStatus });
    }
    if (method === "POST" && p === `/ap/codings/${JOURNEY_DOCUMENT_ID}/approve`) {
      if (!codingComplete()) return send({ detail: "Every line needs a GL account before coding can be approved" }, 409);
      state.glCodingStatus = "approved";
      return send({ approved: true, gl_coding_status: state.glCodingStatus, ap_status: state.apStatus });
    }
    if (method === "POST" && p === `/ap/documents/${JOURNEY_DOCUMENT_ID}/run`) {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
      state.runs += 1;
      state.matchMode = body.match_mode || "two_way";
      state.purchaseOrderId = body.purchase_order_id || null;
      state.apStatus = "coding";
      return send({ queued: false, in_progress: false, ap_status: state.apStatus, document_id: JOURNEY_DOCUMENT_ID });
    }
    if (method === "POST" && p === `/ap/documents/${JOURNEY_DOCUMENT_ID}/submit-for-approval`) {
      if (state.apStatus === "awaiting_approval") {
        return send({ submitted: true, already_submitted: true, ap_status: state.apStatus, workflow_id: "wf-1" });
      }
      if (!(state.apStatus === "coding" && ["approved", "auto_coded"].includes(state.glCodingStatus))) {
        return send({ detail: "Matching and GL coding must be complete before submission" }, 409);
      }
      state.submits += 1;
      state.apStatus = "awaiting_approval";
      return send({ submitted: true, ap_status: state.apStatus, workflow_id: "wf-1" });
    }
    if (method === "GET" && p === "/ap/matching/purchase-orders") {
      return send([{ id: "po-99412", po_number: "PO-99412", vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", amount: 18450, currency: "USD", is_open: true }]);
    }
    if (method === "GET" && p === "/approvals") {
      return send(state.apStatus === "awaiting_approval" ? [approvalItem()] : []);
    }
    if (method === "GET" && p === "/approvals/overdue") return send([]);
    if (method === "GET" && p === `/approvals/document/${JOURNEY_DOCUMENT_ID}/history`) {
      return send([{
        workflow: {
          id: "wf-1", status: state.apStatus === "awaiting_approval" ? "pending" : "draft",
          workflow_type: "invoice_approval", execution_mode: "sequential", current_step: 1,
          current_stage: 1, total_steps: 1, initiated_at: new Date().toISOString(), completed_at: null,
        },
        history: [],
        steps: [{
          id: "step-1", step_name: "Finance manager approval", approver_role: "finance_manager", approver_id: null,
          approver_group_id: null, claimed_by: null, decision: null, decided_at: null, comment: null,
        }],
      }]);
    }
    return false;
  };
}

export function makeHandler({ variant = "default", hang = [], failPaths = [], goodsReceiptDelayMs = 0, imageDocument = false } = {}) {
  const receiptsState = Object.fromEntries(Object.entries(receiptsByPo).map(([key, rows]) => [key, rows.map((row) => ({ ...row }))]));
  const journey = variant === "journey" ? createJourney() : null;
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api\/bff/, "");
    const method = req.method();
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    // The one stateful script in this file: it owns its own paths and bows out for every other one.
    // `route.fulfill()` resolves to nothing, so "did it answer?" is tracked explicitly rather than
    // inferred from a return value — an inferred one fell through and answered the same route twice.
    if (journey) {
      let answered = false;
      await journey({ p, method, req, url, send: (body, status = 200) => { answered = true; return send(body, status); } });
      if (answered) return;
    }

    if (hang.some((h) => p.includes(h))) {
      await new Promise((resolve) => setTimeout(resolve, 15000));
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" }).catch(() => {});
    }
    // `some`'s callback variable is scoped to the callback, so this branch used to throw
    // `ReferenceError: f is not defined` the first time a lane injected a failure. The matched
    // entry is looked up instead of leaked.
    const failing = failPaths.find((entry) => p.includes(entry.path) && (!entry.method || entry.method === method));
    if (failing) {
      return send(
        typeof failing.body === "string" ? failing.body : { detail: failing.body?.detail || "Service unavailable" },
        failing.status || 500,
      );
    }

    if (p.endsWith("/workspaces")) return send([{ id: WORKSPACE_ID, name: "Northwind Trading Ltd", type: "business" }]);
    if (p.endsWith("/auth/mfa/factors")) return send({ factors: [], aal: "aal2", step_up_fresh: true });
    if (p.endsWith("/billing/seats")) return send({ included: 5, used: 3, pending: 1, available: 2, unlimited: false, additional_seat_rate: null });
    if (p.endsWith("/billing/subscription")) return send({ plan: "team", usage: { used: 142, limit: 500, remaining: 358, plan: "team", month: "2026-12", limit_reached: false }, subscription: { plan: "team", status: "active", current_period_end: "2027-01-06T00:00:00Z", cancel_at_period_end: false } });
    if (p.endsWith("/billing/plans")) return send([{ id: "team", display_name: "Team", price_monthly: 149, price_annual_monthly: 124, contact_sales: false, seats: 5, monthly_documents: 500, max_batch_upload: 50, max_accounting_integrations: 2, max_matching_ways: 3, max_business_workspaces: 1, export_formats: ["csv", "xlsx"], features: ["AP workflow", "Approvals", "ERP sync"] }]);
    if (p.endsWith("/members")) return send([]);

    // The authorized source document is a real PDF, not JSON. Without this branch the
    // preview request fell through to the catch-all list answer, and the viewer
    // dutifully rendered `[]` in place of the invoice.
    if (/^\/documents\/[^/]+\/(file|preview|download)$/.test(p)) {
      if (imageDocument) {
        return route.fulfill({
          status: 200,
          headers: { "content-type": "image/svg+xml", "cache-control": "no-store" },
          body: invoiceSvg(),
        });
      }
      const body = invoicePdf();
      return route.fulfill({
        status: 200,
        headers: { "content-type": "application/pdf", "content-disposition": "inline; filename=\"INV-2025-8841.pdf\"", "cache-control": "no-store" },
        body,
      });
    }

    if (p.endsWith("/organization-settings")) {
      const base = {
        organization: { id: WORKSPACE_ID, name: "Northwind Trading Ltd", slug: "northwind", plan: "team", industry: "Distribution", company_size: "51-200", country: "US", currency: "USD", tax_id: null, logo_url: null, website: null },
        settings: {
          default_currency: "USD", supported_currencies: ["USD", "EUR", "GBP"], timezone: "America/Chicago", fiscal_year_start_month: 1,
          date_format: "MMM d, yyyy", number_format: "1,234.56", default_language: "en", auto_analyze: true, ocr_language: "eng", default_industry: "Distribution",
          supported_document_types: ["invoice", "credit_note"], duplicate_threshold: 0.92, duplicate_window_days: 30, duplicate_amount_tolerance: 0.01,
          fraud_sensitivity: "medium", auto_reject_fraud_score: 90, fraud_alert_email: "finance@northwind.example", auto_create_vendors: false,
          vendor_match_threshold: 0.8, require_vendor_verification: true, ai_enabled: true, ai_model_preference: "default", ai_temperature: 0.2,
          enable_embeddings: false, copilot_enabled: true, copilot_memory_days: 30, copilot_max_context_docs: 5, analytics_enabled: true,
          analytics_retention_months: 12, email_notifications: true, notification_email: "ap@northwind.example", slack_webhook_url: "", outbound_webhook_url: "",
          brand_color: "#315cf6", custom_domain: "", sso_provider: "", sso_config: {}, policy_settings: {
            ap: { matching: { two_way_enabled: true, three_way_enabled: true, quantity_tolerance_percent: 0, price_tolerance_percent: 2.5, amount_tolerance: 250, tax_tolerance: 50, currency_mismatch_action: "block", vendor_mismatch_action: "block", missing_po_action: "exception", missing_receipt_action: "exception", partial_receipt_action: "exception", over_invoice_action: "exception", under_invoice_action: "warning", closed_po_action: "exception", auto_approve_within_tolerance: true, over_delivery_tolerance_percent: 0, freight_surcharge_tolerance: 5 } },
          },
        },
        permissions: ["settings:update", "settings:view", "finance:manage", "finance:view", "vendors:view", "vendors:manage"],
      };
      if (method === "PATCH") {
        let body = {};
        try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
        const patchMatching = body?.policy_settings?.ap?.matching;
        if (patchMatching) {
          base.settings.policy_settings.ap.matching = { ...base.settings.policy_settings.ap.matching, ...patchMatching };
        }
        return send(base);
      }
      return send(base);
    }

    if (p.endsWith("/ap/action-access")) {
      const perms = variant === "no-finance-manage"
        ? ["finance:view", "vendors:view", "vendors:manage"]
        : ["finance:manage", "finance:view", "vendors:view", "vendors:manage", "settings:view", "settings:update"];
      return send({ permissions: perms });
    }
    if (p.includes("/ap/dashboard/summary")) {
      return send({ currency: "USD", total_vendors: vendors.length, total_outstanding: 64250, open_amount: 64250, open_invoices: 5, overdue_amount: 12400, paid_amount: 418660.5, invoice_count: 48, total_invoices: 48, total_amount: 482910.5 });
    }
    if (p.includes("/ap/dashboard/invoices")) {
      const vendorId = url.searchParams.get("vendor_id") || "";
      const items = vendorId === "v-apex" || vendorId === "v-history" || vendorId === "v-populated" ? invoicesApex
        : vendorId === "v-noinv" || vendorId === "v-overview" || vendorId === "v-mobile" ? []
        : invoicesApex;
      return send({ items, total: items.length, limit: 100, offset: 0 });
    }

    // Vendors
    if (p === "/vendors" && method === "GET") {
      const query = (url.searchParams.get("query") || "").toLowerCase();
      const risk = url.searchParams.get("risk_level") || "";
      let rows = vendors;
      if (query) rows = rows.filter((v) => [v.name, v.tax_id, v.email, v.metadata?.supplier_code].some((x) => String(x || "").toLowerCase().includes(query)));
      if (risk) rows = rows.filter((v) => v.risk_level === risk);
      return send(rows);
    }
    if (p === "/vendors" && method === "POST") {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
      return send({ id: "v-created", ...body, total_spend: 0, open_balance: 0, risk_score: 0, risk_level: "low", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, created_at: new Date().toISOString() }, 201);
    }
    let m = p.match(/^\/vendors\/([^/]+)\/statement$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (id === "missing") return send({ detail: "Vendor not found" }, 404);
      if (id === "denied") return send({ detail: "Not authorized" }, 403);
      if (id === "failure") return send({ detail: "Vendor service unavailable" }, 500);
      const st = statementByVendor[id];
      if (!st) return send({ detail: "Vendor not found" }, 404);
      return send(st);
    }
    m = p.match(/^\/vendors\/([^/]+)\/credits$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (method === "POST") {
        let body = {};
        try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
        return send({ id: "credit-new", vendor_id: id, credit_number: body.credit_number || "CM-2026-0101", reason: body.reason, amount: body.amount, remaining_amount: body.amount, currency: body.currency || "USD", issued_at: body.issued_at || new Date().toISOString(), expires_at: body.expires_at || null, status: "open", notes: body.notes || null, created_at: new Date().toISOString() }, 201);
      }
      return send(creditsByVendor[id] || []);
    }
    if (p.match(/^\/vendors\/credits\/[^/]+\/events$/)) return send(creditEvents);
    if (p.match(/^\/vendors\/credits\/[^/]+\/(apply|cancel)$/)) return send({ ok: true });
    m = p.match(/^\/vendors\/([^/]+)\/document-requests$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (method === "POST") {
        let body = {};
        try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
        return send({ id: "docreq-new", request_type: body.request_type || "w9", status: "pending", requested_at: new Date().toISOString(), due_at: null, token: "portal-token-new", vendor_id: id }, 201);
      }
      return send(id === "v-apex" || id === "v-populated" ? documentRequests : []);
    }
    if (p.match(/^\/vendors\/[^/]+\/block$/)) {
      const detail = vendorDetails["v-blocked"];
      return send({ ...detail, is_blocked: method === "DELETE" ? false : true });
    }
    m = p.match(/^\/vendors\/([^/]+)$/);
    if (m && method === "GET") {
      const id = decodeURIComponent(m[1]);
      if (id === "missing" || id === "denied" || id === "failure") return send({ detail: "Vendor not found" }, id === "denied" ? 403 : id === "failure" ? 500 : 404);
      const detail = vendorDetails[id];
      if (!detail) return send({ detail: "Vendor not found" }, 404);
      return send(detail);
    }
    if (m && (method === "PATCH" || method === "PUT")) {
      const id = decodeURIComponent(m[1]);
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
      return send({ ...(vendorDetails[id] || vendorDetails["v-apex"]), ...body, id });
    }

    // AP documents, AP status, exceptions
    m = p.match(/^\/documents\/([^/]+)$/);
    if (m && method === "GET") {
      const did = decodeURIComponent(m[1]);
      const { document: doc } = intelligenceDoc1;
      return send({ ...doc, id: did });
    }
    if (/\/documents\/[^/]+\/intelligence$/.test(p)) {
      const did = decodeURIComponent(p.split("/")[2]);
      return send({ ...intelligenceDoc1, document: { ...intelligenceDoc1.document, id: did } });
    }
    if (p === "/documents" && method === "GET") return send(linkedDocuments);
    if (p.match(/^\/ap\/documents\/[^/]+\/status$/)) {
      const did = decodeURIComponent(p.split("/")[3]);
      return send(apStatusByDocument[did] || { id: did, ...defaultApStatus });
    }
    if (p === "/ap/exceptions" && method === "GET") return send([]);
    if (p === "/ap/exceptions/queue" && method === "GET") return send({ items: [], page: { limit: 25, total: 0, next_cursor: null, has_more: false } });
    m = p.match(/^\/ap\/exceptions\/([^/]+)$/);
    if (m && method === "GET") {
      const did = decodeURIComponent(m[1]);
      return send(apExceptionsByDocument[did] || []);
    }

    // Purchase orders
    if (p === "/purchase-orders" && method === "GET") {
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const vendorId = url.searchParams.get("vendor_id") || "";
      const isOpen = url.searchParams.get("is_open");
      let items = poListRows;
      if (search) items = items.filter((po) => [po.po_number, po.vendor_name, po.description].some((x) => String(x || "").toLowerCase().includes(search)));
      if (vendorId) items = items.filter((po) => po.vendor_id === vendorId);
      if (isOpen === "true") items = items.filter((po) => po.is_open);
      if (isOpen === "false") items = items.filter((po) => !po.is_open);
      const limit = Number(url.searchParams.get("limit") || 25);
      const offset = Number(url.searchParams.get("offset") || 0);
      return send({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
    }
    if (p.match(/^\/ap\/matching\/receipts\/[^/]+$/)) {
      const poId = decodeURIComponent(p.split("/").pop());
      return send(receiptsState[poId] || []);
    }
    m = p.match(/^\/purchase-orders\/([^/]+)$/);
    if (m && method === "GET") {
      const id = decodeURIComponent(m[1]);
      if (id === "missing" || id === "not-found") return send({ detail: "Purchase order not found" }, 404);
      if (id === "denied") return send({ detail: "Not authorized" }, 403);
      if (id === "failure") return send({ detail: "Purchase order service unavailable" }, 500);
      const detail = poDetailById[id];
      if (!detail) return send({ detail: "Purchase order not found" }, 404);
      return send(detail);
    }
    if (p === "/goods-receipts" && method === "POST") {
      let body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch { body = {}; }
      if (goodsReceiptDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, goodsReceiptDelayMs));
      if (variant === "receipt-fail") return send({ detail: "Receipt storage temporarily unavailable" }, 500);
      // A lost answer: the write may or may not have been admitted, so the surface must
      // hold the attempt and offer a read rather than another submission.
      if (variant === "receipt-uncertain") return send({ detail: "Gateway timeout" }, 504);
      const { lines = [], ...header } = body;
      const created = {
        id: "grn-created", ...header,
        receipt_number: header.purchase_order_id === "po-99412" ? "GRN-4418" : (header.receipt_number || "GRN-4418"),
        status: header.status || "confirmed",
        received_at: header.received_at || new Date().toISOString(),
        lines: lines.map((line, index) => ({
          id: `grn-created-line-${index}`, purchase_order_line_id: line.purchase_order_line_id || null,
          description: line.description, sku: line.sku, quantity_ordered: line.quantity_ordered,
          quantity_received: line.quantity_received, quantity_accepted: line.quantity_accepted ?? line.quantity_received,
          quantity_rejected: line.quantity_rejected ?? 0, unit_of_measure: "EA", unit_price: line.unit_price, notes: null,
        })),
      };
      if (header.purchase_order_id) {
        if (!receiptsState[header.purchase_order_id]) receiptsState[header.purchase_order_id] = [];
        receiptsState[header.purchase_order_id].unshift(created);
      }
      return send(created, 201);
    }
    if (p.includes("/goods-receipts")) return send([]);

    // default safe fallback
    return send([]);
  };
}
