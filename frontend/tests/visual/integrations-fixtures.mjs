/**
 * Deterministic ERP integration fixtures.
 *
 * Contract-shaped only: exactly the fields `GET /integrations`,
 * `GET /ap/erp-sync` and `GET /ap/accounting-tax-mappings` return. The approved
 * Stitch frames draw SAP mTLS connectors, per-entity sync counters and sync ids
 * the backend does not produce, so those rows cannot be filled from a fixture
 * without inventing data. Fixture-backed visual evidence, never acceptance.
 */

export function integrationConnections() {
  return [
    {
      id: "int-qbo",
      provider: "quickbooks",
      name: "QuickBooks Online",
      is_active: true,
      status: "connected",
      last_sync_at: "2026-12-20T08:00:00Z",
    },
    {
      id: "int-xero",
      provider: "xero",
      name: "Xero",
      is_active: false,
      status: "available",
      last_sync_at: null,
    },
  ];
}

function attempt(index, overrides) {
  return {
    attempt_id: `att-${1000 + index}`,
    provider: "quickbooks",
    state: "succeeded",
    attempt_number: 1,
    correlation_id: `corr-${index}`,
    document_id: `doc-${index}`,
    external_bill_id: `QBO-${index}`,
    error_code: null,
    message: null,
    retryable: false,
    retry_blocked_reason: null,
    next_attempt_at: null,
    created_at: `2026-12-20T0${index % 9}:12:00Z`,
    started_at: `2026-12-20T0${index % 9}:12:05Z`,
    finished_at: `2026-12-20T0${index % 9}:12:40Z`,
    ...overrides,
  };
}

export function erpSyncAttempts() {
  return [
    attempt(1, { state: "succeeded", external_bill_id: "QBO-88121" }),
    attempt(2, { state: "claimed", finished_at: null, started_at: "2026-12-20T09:40:00Z" }),
    attempt(3, {
      state: "failed",
      external_bill_id: null,
      error_code: "provider_validation_failed",
      message: "The provider rejected the bill: account code is archived.",
      retryable: true,
    }),
    attempt(4, {
      state: "ambiguous",
      external_bill_id: null,
      error_code: "timeout",
      message: "The provider did not confirm the write before the timeout; reconciliation required.",
      retryable: false,
      retry_blocked_reason: "Reconciliation must clear the ambiguous attempt first.",
    }),
  ];
}

export function erpSyncDocument() {
  return {
    document_id: "doc-3",
    invoice_status: "approved",
    external_bill_id: null,
    latest_state: "failed",
    attempt_count: 1,
    retryable: true,
    terminally_failed: false,
    reconciliation_required: false,
  };
}

export function accountingTaxMappings() {
  return [
    {
      id: "map-1",
      provider: "quickbooks",
      source_tax_rate: 20,
      source_tax_code: "VAT20",
      external_tax_code_id: "TAX-20",
      external_tax_code_name: "VAT 20% (Standard)",
      is_active: true,
    },
    {
      id: "map-2",
      provider: "xero",
      source_tax_rate: 5,
      source_tax_code: "VAT5",
      external_tax_code_id: "INPUT2",
      external_tax_code_name: "VAT on Purchases 5%",
      is_active: true,
    },
  ];
}
