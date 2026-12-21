/**
 * Deterministic Payments fixtures.
 *
 * Values mirror the approved Stitch frame's drawn rows so a comparison is made
 * against equivalent data. They are installed by intercepting `/api/bff/**`
 * inside the Playwright context only — never imported by production code.
 *
 * Contract boundary: the payment queue contract returns document_id,
 * vendor_name, amount, currency, document_number, due_date, erp_bill_id,
 * authorization_status and blocked_reasons. It returns no IBAN, BIC, rail,
 * approval date or batch id, so those reference columns cannot be filled.
 */

export const PAYMENT_ROWS = [
  { vendor: "Continental Cloud AG", inv: "INV-EU-9481", due: "2026-11-24", amount: 42150.0, currency: "EUR", erp: "ERP-9481-EU", status: "authorized", reasons: [] },
  { vendor: "Zeiss Optronics GmbH", inv: "INV-2026-7712", due: "2026-11-25", amount: 89200.0, currency: "EUR", erp: "ERP-7712-DE", status: "authorized", reasons: [] },
  { vendor: "Nordic Freight Solutions", inv: "INV-SE-8821", due: "2026-11-23", amount: 50097.6, currency: "EUR", erp: "ERP-8821-SE", status: "authorized", reasons: [] },
  { vendor: "CoolTech Infra Corp", inv: "INV-US-6602", due: "2026-11-22", amount: 34200.0, currency: "USD", erp: "ERP-6602-US", status: "authorized", reasons: [] },
  { vendor: "Apex Industrial Robotics", inv: "INV-ROB-4409", due: "2026-11-20", amount: 24400.0, currency: "EUR", erp: "ERP-4409-EU", status: "needs_review", reasons: [] },
  { vendor: "Meridian Health Partners", inv: "INV-2026-8831", due: "2026-11-27", amount: 14920.0, currency: "EUR", erp: "ERP-8831-EU", status: "authorized", reasons: [] },
  { vendor: "Vertex BioTech", inv: "INV-2026-7729", due: "2026-11-28", amount: 32100.5, currency: "EUR", erp: "ERP-7729-DE", status: "authorized", reasons: [] },
  { vendor: "Global Fleet Maint", inv: "INV-2026-5510", due: "2026-11-29", amount: 8450.0, currency: "EUR", erp: "ERP-5510-EU", status: "authorized", reasons: [] },
  { vendor: "NexTech Facilities SA", inv: "INV-2026-3199", due: "2026-11-30", amount: 22900.0, currency: "EUR", erp: "ERP-3199-FR", status: "authorized", reasons: [] },
  { vendor: "Starlight Communications", inv: "INV-2026-4402", due: "2026-12-01", amount: 12430.75, currency: "EUR", erp: "ERP-4402-IE", status: "authorized", reasons: [] },
  { vendor: "DataFlow Systems GmbH", inv: "INV-EU-9482", due: "2026-12-02", amount: 9840.0, currency: "EUR", erp: "ERP-9482-EU", status: "authorized", reasons: [] },
  { vendor: "CloudScale Infrastructure", inv: "INV-2026-1049", due: "2026-12-03", amount: 22450.0, currency: "EUR", erp: "ERP-1049-NL", status: "authorized", reasons: [] },
  { vendor: "Apex Logistics Corp", inv: "INV-2026-9042", due: "2026-12-04", amount: 18420.0, currency: "EUR", erp: "ERP-9042-EU", status: "authorized", reasons: [] },
  { vendor: "Bergen Marine Supply", inv: "INV-NO-2210", due: "2026-12-05", amount: 6120.0, currency: "EUR", erp: "ERP-2210-NO", status: "authorized", reasons: [] },
  { vendor: "Helios Energy Trading", inv: "INV-2026-6611", due: "2026-12-06", amount: 41100.0, currency: "EUR", erp: "ERP-6611-EU", status: "authorized", reasons: [] },
  { vendor: "Baltic Port Services", inv: "INV-PL-3312", due: "2026-12-07", amount: 9310.25, currency: "EUR", erp: "ERP-3312-PL", status: "authorized", reasons: [] },
  { vendor: "Iberia Logistics SL", inv: "INV-ES-7788", due: "2026-12-08", amount: 27440.0, currency: "EUR", erp: "ERP-7788-ES", status: "authorized", reasons: [] },
  { vendor: "Rheinland Chemie AG", inv: "INV-2026-9922", due: "2026-12-09", amount: 51300.0, currency: "EUR", erp: "ERP-9922-DE", status: "needs_review", reasons: [] },
  { vendor: "Zenith Watchlist Holdings", inv: "INV-2026-7001", due: "2026-11-26", amount: 89200.0, currency: "EUR", erp: "ERP-7001-EU", status: "blocked", reasons: ["Beneficiary matched a sanctions watchlist screening result"] },
  { vendor: "Caspian Trade Partners", inv: "INV-2026-7002", due: "2026-11-26", amount: 3147.6, currency: "EUR", erp: "ERP-7002-EU", status: "override_required", reasons: ["Beneficiary bank country does not match the supplier master record"] },
];

/**
 * Queue rows for one capture.
 *
 * `frame` returns the approved frame's own mixed-currency rows (EUR with one USD
 * voucher), `single` returns the same queue settled into one currency, and
 * `empty` returns a queue with no approved vouchers.
 */
export function paymentQueueRows(mode = "frame") {
  const source = mode === "empty" ? [] : mode === "single" ? PAYMENT_ROWS.map((row) => ({ ...row, currency: "EUR" })) : PAYMENT_ROWS;
  return source.map((row, index) => ({
    document_id: `doc-pay-${index + 1}`,
    vendor_name: row.vendor,
    amount: row.amount,
    currency: row.currency,
    document_number: row.inv,
    due_date: row.due,
    erp_bill_id: row.erp,
    authorization_status: row.status,
    blocked_reasons: row.reasons,
  }));
}

/** Instruction + audit events for the selected voucher (doc-pay-1). */
export function paymentInstructions() {
  return [
    {
      id: "ins-4f2a91c7",
      document_id: "doc-pay-1",
      org_id: "org-local",
      amount: 42150.0,
      currency: "EUR",
      status: "authorized",
      payment_method: "sepa_credit_transfer",
      scheduled_date: "2026-11-26",
      provider: null,
      provider_payment_id: null,
      failure_reason: null,
      created_at: "2026-11-24T09:15:00Z",
    },
  ];
}

export function paymentInstructionEvents() {
  return [
    { id: "ev-1", payment_instruction_id: "ins-4f2a91c7", from_status: null, to_status: "requested", reason: "Customer reported upload to bank", created_at: "2026-11-24T09:15:00Z" },
    { id: "ev-2", payment_instruction_id: "ins-4f2a91c7", from_status: "requested", to_status: "pending_authorization", reason: null, created_at: "2026-11-24T09:16:00Z" },
    { id: "ev-3", payment_instruction_id: "ins-4f2a91c7", from_status: "pending_authorization", to_status: "authorized", reason: "Compliance checks passed", created_at: "2026-11-24T09:20:00Z" },
  ];
}

/** Permissions the payments screen reads before enabling any manual mutation. */
export const PAYMENT_PERMISSIONS = ["ap:approve", "ap:pay", "payments:authorize"];
