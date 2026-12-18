// Synthetic visual-test fixtures for FreePi 2 supplier/procurement screens.
// These are intercepted at /api/bff/** in Playwright only; nothing here is production data.

export const WORKSPACE_ID = "local-workspace-visual";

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
    id: "v-continental", name: "Continental Cloud AG", total_spend: 984200, open_balance: 0, currency: "EUR",
    risk_score: 12, risk_level: "low", fraud_flags: 0, is_preferred: true, is_blocked: false, is_active: true, is_verified: true,
    email: "billing@continental-cloud.example", phone: "+49 69 555 0194", tax_id: "DE-294817263", category: "Cloud Services",
    address_line1: "Mainzer Landstraße 180", city: "Frankfurt", state: "HE", postal_code: "60327", country: "Germany",
    invoice_count: 32, po_count: 18, receipt_count: 15, total_document_count: 50,
    metadata: { supplier_code: "SUP-00184", payment_terms: "Net 30", primary_contact: "M. Dunlap", remittance_method: "SEPA", erp_provider: "NetSuite" },
  },
  {
    id: "v-nordic", name: "Nordic Freight Solutions", total_spend: 241000, open_balance: 18250, currency: "EUR",
    risk_score: 24, risk_level: "medium", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "ap@nordicfreight.example", phone: "+46 8 555 0194", tax_id: "SE-556817263", category: "Logistics & Freight",
    address_line1: "Sveavägen 44", city: "Stockholm", state: "", postal_code: "111 34", country: "Sweden",
    invoice_count: 14, po_count: 8, receipt_count: 6, total_document_count: 22,
    metadata: { supplier_code: "SUP-00210", payment_terms: "Net 30", primary_contact: "E. Lindqvist" },
  },
  {
    id: "v-zeiss", name: "Zeiss Optronics GmbH", total_spend: 141000, open_balance: 9410, currency: "EUR",
    risk_score: 16, risk_level: "low", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "ap@zeiss-optronics.example", tax_id: "DE-811274512", category: "Hardware & Optical",
    address_line1: "Carl-Zeiss-Straße 22", city: "Oberkochen", state: "BW", postal_code: "73447", country: "Germany",
    invoice_count: 9, po_count: 6, receipt_count: 5, total_document_count: 15,
    metadata: { supplier_code: "SUP-00226", payment_terms: "Net 45", primary_contact: "K. Vane" },
  },
  {
    id: "v-zenith", name: "Zenith Logistics", total_spend: 418920, open_balance: 24500, currency: "USD",
    risk_score: 21, risk_level: "low", fraud_flags: 0, is_preferred: false, is_blocked: false, is_active: true, is_verified: true,
    email: "ap@zenithlogistics.example", phone: "+1 562 555 0194", tax_id: "US-94-3829104", category: "Freight & Distribution",
    address_line1: "4800 Harbor Blvd", address_line2: "Suite 300", city: "Long Beach", state: "CA", postal_code: "90802", country: "United States",
    invoice_count: 31, po_count: 18, receipt_count: 15, total_document_count: 49,
    bank_name: "Pacific Commercial Bank", metadata: { supplier_code: "SUP-00310", payment_terms: "Net 30", primary_contact: "Elena Vance", erp_provider: "SAP" },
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
    { id: "grn-8841", receipt_number: "GRN-8841-A", purchase_order_id: "po-2026-8841", status: "confirmed", received_at: "2026-11-20T14:30:00Z", source: "manual", notes: "Delivery note: DN-2026-99410-EU · Warehouse: Frankfurt DC · Bay 4", lines: [
      receiptLine("r861-1", "line-2", "Dedicated VPC Bandwidth Transit", "VPC-TRANSIT", 1, 1, 8500),
      receiptLine("r861-2", "line-3", "Cold Storage Archive TB", "ARCH-TB", 200, 200, 45),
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

export function makeHandler({ variant = "default", hang = [], failPaths = [] } = {}) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api\/bff/, "");
    const method = req.method();
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (hang.some((h) => p.includes(h))) {
      await new Promise((resolve) => setTimeout(resolve, 15000));
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" }).catch(() => {});
    }
    if (failPaths.some((f) => p.includes(f.path) && (!f.method || f.method === method))) {
      return send(typeof f.body === "string" ? f.body : { detail: f.body?.detail || "Service unavailable" }, f.status || 500);
    }

    if (p.endsWith("/workspaces")) return send([{ id: WORKSPACE_ID, name: "Northwind Trading Ltd", type: "business" }]);
    if (p.endsWith("/auth/mfa/factors")) return send({ factors: [], aal: "aal2", step_up_fresh: true });
    if (p.endsWith("/billing/seats")) return send({ included: 5, used: 3, pending: 1, available: 2, unlimited: false, additional_seat_rate: null });
    if (p.endsWith("/billing/subscription")) return send({ plan: "team", usage: { used: 142, limit: 500, remaining: 358, plan: "team", month: "2026-12", limit_reached: false }, subscription: { plan: "team", status: "active", current_period_end: "2027-01-06T00:00:00Z", cancel_at_period_end: false } });
    if (p.endsWith("/billing/plans")) return send([{ id: "team", display_name: "Team", price_monthly: 149, price_annual_monthly: 124, contact_sales: false, seats: 5, monthly_documents: 500, max_batch_upload: 50, max_accounting_integrations: 2, max_matching_ways: 3, max_business_workspaces: 1, export_formats: ["csv", "xlsx"], features: ["AP workflow", "Approvals", "ERP sync"] }]);
    if (p.endsWith("/members")) return send([]);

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
      return send(receiptsByPo[poId] || []);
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
      if (variant === "receipt-fail") return send({ detail: "Receipt storage temporarily unavailable" }, 500);
      const { lines = [], ...header } = body;
      return send({ id: "grn-created", ...header, status: header.status || "confirmed", received_at: header.received_at || new Date().toISOString(), goods_receipt_lines: lines }, 201);
    }
    if (p.includes("/goods-receipts")) return send([]);

    // default safe fallback
    return send([]);
  };
}
