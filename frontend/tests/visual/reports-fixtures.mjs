/**
 * Deterministic AP reporting fixtures (aging, top vendors, insights).
 *
 * Contract-shaped: only the fields `GET /ap/dashboard/aging`,
 * `GET /ap/dashboard/top-vendors` and `GET /insights` return. Bucket totals are
 * internally consistent so percentages and the delinquency split are derived,
 * never invented per element.
 */

const ROWS = [
  ["Acme Components GmbH", 122500, 41200],
  ["Nordic Freight Solutions", 0, 88900],
  ["Continental Cloud AG", 42150, 0],
  ["Apex Industrial Robotics", 24000, 24400],
  ["Meridian Health Partners", 14920, 0],
  ["Vertex BioTech", 0, 62100],
];

export function agingBuckets() {
  const amounts = ROWS.reduce(
    (acc, [, current, overdue]) => {
      acc.current += current;
      acc.d1_30 += overdue * 0.55;
      acc.d31_60 += overdue * 0.3;
      acc.d61_90 += overdue * 0.15;
      return acc;
    },
    { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 12400 },
  );
  return [
    { bucket: "current", label: "Current", amount: Math.round(amounts.current), invoice_count: 3 },
    { bucket: "1_30", label: "1–30 days", amount: Math.round(amounts.d1_30), invoice_count: 2 },
    { bucket: "31_60", label: "31–60 days", amount: Math.round(amounts.d31_60), invoice_count: 2 },
    { bucket: "61_90", label: "61–90 days", amount: Math.round(amounts.d61_90), invoice_count: 1 },
    { bucket: "90_plus", label: "90+ days", amount: Math.round(amounts.d90_plus), invoice_count: 1 },
  ];
}

export function agingResponse({ zero = false } = {}) {
  if (zero) {
    // A filtered result set with no open balances: the buckets exist and are all
    // zero, so the screen's derived zero-state wording is what the API returns.
    return {
      buckets: [
        { bucket: "current", label: "Current", amount: 0, invoice_count: 0 },
        { bucket: "1_30", label: "1–30 days", amount: 0, invoice_count: 0 },
        { bucket: "31_60", label: "31–60 days", amount: 0, invoice_count: 0 },
        { bucket: "61_90", label: "61–90 days", amount: 0, invoice_count: 0 },
        { bucket: "90_plus", label: "90+ days", amount: 0, invoice_count: 0 },
      ],
      rows: [],
      currency: "EUR",
    };
  }
  return {
    buckets: agingBuckets(),
    rows: ROWS.map(([name, current, overdue], index) => ({
      vendor_id: `vendor-${index + 1}`,
      vendor_name: name,
      current: current,
      d1_30: Math.round((overdue) * 0.55),
      d31_60: Math.round((overdue) * 0.3),
      d61_90: Math.round((overdue) * 0.15),
      d90_plus: 0,
      total: (current) + (overdue),
    })),
    currency: "EUR",
  };
}

export function topVendors() {
  return ROWS.map(([name, current, overdue], index) => ({
    vendor_id: `vendor-${index + 1}`,
    vendor_name: name,
    current_balance: current,
    overdue_balance: overdue,
    currency: "EUR",
    risk_score: index % 3 === 0 ? 72 : 24,
    risk_level: index % 3 === 0 ? "high" : "low",
  }));
}

export function insightRows() {
  return [
    {
      id: "ins-1",
      insight_type: "payment_risk",
      severity: "high",
      title: "Three vouchers are approaching their discount deadline",
      description: "Settlement before the discount date avoids 2 % late-interest exposure on the current cycle.",
      data: { voucher_count: 3 },
      affected_resource_type: "payment_instruction",
      affected_resource_id: "doc-pay-1",
      recommended_action: "Review the payment instruction queue before the discount date.",
      is_read: false,
      is_dismissed: false,
      expires_at: null,
    },
    {
      id: "ins-2",
      insight_type: "duplicate_invoice",
      severity: "medium",
      title: "Possible duplicate voucher detected",
      description: "Two vouchers share the same supplier, amount and invoice number suffix.",
      data: { candidate_count: 2 },
      affected_resource_type: "invoice",
      affected_resource_id: "doc-3",
      recommended_action: "Open the exception queue and confirm which voucher is valid.",
      is_read: false,
      is_dismissed: false,
      expires_at: null,
    },
    {
      id: "ins-3",
      insight_type: "aging_trend",
      severity: "low",
      title: "Overdue balance concentrated in one supplier",
      description: "One supplier holds most of the 31–60 day exposure for this workspace.",
      data: { share: 0.62 },
      affected_resource_type: "vendor",
      affected_resource_id: "vendor-1",
      recommended_action: "Request a supplier statement and reconcile the open items.",
      is_read: true,
      is_dismissed: false,
      expires_at: null,
    },
  ];
}
