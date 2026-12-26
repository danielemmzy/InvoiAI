/**
 * Deterministic fixtures for the Batch 1 procurement boards.
 *
 * These answers are handed to the *real* application components through the
 * browser network layer only (Playwright `page.route`). Nothing in the app is
 * stubbed, no authentication is bypassed and no production route changes: the
 * same BFF paths, the same component tree, a fixed answer set.
 *
 * Every fixture is labelled in the evidence as FIXTURE, never as runtime.
 */

export const WORKSPACE = { id: "ws-cedarline", name: "Cedarline Consulting", type: "business" };

const VENDOR_ATLAS = {
  id: "ven-101",
  name: "Atlas Electronics",
  email: "billing@atlas.example",
  phone: "+44 20 7946 0101",
  website: "https://atlas.example",
  tax_id: "GB123456789",
  registration_number: "REG-ATLAS-01",
  address_line1: "12 Finsbury Square",
  address_line2: "",
  city: "London",
  state: "",
  postal_code: "EC2A 1AS",
  country: "GB",
  currency: "GBP",
  typical_currency: "GBP",
  category: "Components",
  industry: "Electronics",
  risk_level: "low",
  is_active: true,
  is_blocked: false,
  is_preferred: true,
  payment_hold: false,
  total_spend: 9000,
  open_balance: 9000,
  metadata: { supplier_code: "VEN-101" },
};

const VENDOR_MERIDIAN = {
  id: "ven-102",
  name: "Meridian Supplies",
  email: "ap@meridian.example",
  phone: "+1 415 555 0142",
  website: "https://meridian.example",
  tax_id: "US987654321",
  city: "San Francisco",
  country: "US",
  currency: "USD",
  typical_currency: "USD",
  risk_level: "medium",
  is_active: true,
  is_blocked: false,
  is_preferred: false,
  payment_hold: false,
  total_spend: 4200,
  open_balance: 1200,
  metadata: {},
};

const VENDOR_VERTEX = {
  id: "ven-103",
  name: "Vertex Distribution",
  email: "accounts@vertex.example",
  phone: "+44 161 496 0155",
  website: "https://vertex.example",
  tax_id: null,
  city: "Manchester",
  country: "GB",
  currency: null,
  typical_currency: null,
  risk_level: "high",
  is_active: true,
  is_blocked: true,
  is_preferred: false,
  payment_hold: false,
  total_spend: 1850,
  open_balance: 1850,
  metadata: {},
};

export const VENDORS = [VENDOR_ATLAS, VENDOR_MERIDIAN, VENDOR_VERTEX];

export const PO_100 = {
  id: "po-100",
  po_number: "PO-100",
  vendor_id: "ven-101",
  vendor_name: "Atlas Electronics",
  description: "Laptop",
  amount: 20000,
  matched_amount: 0,
  currency: "GBP",
  is_open: true,
  issued_date: "2026-12-01",
  expiry_date: "2026-12-20",
  status: "partially_matched",
  lines: [
    {
      id: "pol-1",
      line_number: 1,
      description: "Laptop",
      quantity: 100,
      unit_price: 200,
      tax_amount: null,
      line_total: 20000,
      received_quantity: 60,
    },
  ],
};

export const PO_101 = {
  id: "po-101",
  po_number: "PO-101",
  vendor_id: "ven-102",
  vendor_name: "Meridian Supplies",
  description: "Monitor stands",
  amount: 2400,
  matched_amount: 1200,
  currency: "USD",
  is_open: true,
  issued_date: "2026-12-02",
  expiry_date: "2026-12-22",
  status: "partially_matched",
  lines: [],
};

/** Goods-receipt evidence for PO-100, in the shape the receipt API returns. */
export const RECEIPT_GRN_01 = {
  id: "grn-01",
  grn_number: "GRN-01",
  receipt_number: "GRN-01",
  purchase_order_id: "po-100",
  po_id: "po-100",
  po_number: "PO-100",
  received_date: "2026-12-05",
  status: "confirmed",
  is_confirmed: true,
  received_by: "Dana Ellis",
  received_quantity: 60,
  accepted_quantity: 60,
  rejected_quantity: 0,
  evidence_document_name: "Delivery-note.pdf",
  evidence_document_id: "doc-grn-01",
  allocation_status: "allocated",
  allocated_quantity: 60,
  remaining_quantity: 0,
  allocated_to: "INV-1001",
  lines: [
    {
      id: "grnl-1",
      line_number: 1,
      description: "Laptop",
      quantity_received: 60,
      quantity_accepted: 60,
      quantity_rejected: 0,
      unit: "units",
    },
  ],
};

export const RECEIPT_GRN_02 = {
  id: "grn-02",
  grn_number: "GRN-02",
  receipt_number: "GRN-02",
  purchase_order_id: "po-101",
  po_id: "po-101",
  po_number: "PO-101",
  received_date: null,
  status: "draft",
  is_confirmed: false,
  received_by: null,
  received_quantity: 0,
  accepted_quantity: 0,
  rejected_quantity: 0,
  evidence_document_name: null,
  lines: [],
};

const ACTION_ACCESS = {
  permissions: ["vendors:view", "vendors:manage", "finance:view", "finance:manage", "purchase_orders:view", "purchase_orders:manage"],
  role: "owner",
};

/**
 * Path → handler table. `pathname` is the BFF path after `/api/bff`.
 * Unknown paths answer 404 so a missing fixture is visible, not silently empty.
 */
export function bffResolver(seen) {
  return async (pathname, url) => {
    seen.push(pathname + url.search);

    if (pathname === "/workspaces") return { status: 200, body: [WORKSPACE] };
    if (pathname === "/organizations/current") return { status: 200, body: { id: "org-1", name: "Cedarline Consulting", role: "owner" } };
    if (pathname === "/ap/action-access") return { status: 200, body: ACTION_ACCESS };
    if (pathname === "/auth/me") return { status: 200, body: { id: "user-1", email: "owner@cedarline.example", name: "Dana Ellis" } };

    if (pathname === "/vendors") return { status: 200, body: VENDORS };
    if (pathname === "/vendors/ven-101") return { status: 200, body: VENDOR_ATLAS };
    if (pathname === "/vendors/ven-102") return { status: 200, body: VENDOR_MERIDIAN };
    if (pathname === "/vendors/ven-103") return { status: 200, body: VENDOR_VERTEX };
    if (pathname === "/vendors/ven-101/statement") {
      return {
        status: 200,
        body: {
          vendor_id: "ven-101",
          vendor_name: "Atlas Electronics",
          currency: "GBP",
          opening_balance: 0,
          closing_balance: 9000,
          as_of: "2026-12-12",
          lines: [
            { id: "sl-1", date: "2026-12-02", reference: "INV-1001", description: "Laptop order", debit: 9000, credit: 0, balance: 9000 },
          ],
        },
      };
    }
    if (pathname === "/vendors/ven-101/credits") {
      return {
        status: 200,
        body: [
          {
            id: "cr-1",
            vendor_id: "ven-101",
            amount: 800,
            currency: "GBP",
            status: "available",
            issued_date: "2026-12-08",
            reference: "CR-800",
            reason: "Overbilling on INV-0998",
          },
        ],
      };
    }
    if (pathname === "/ap/vendors/ven-101/document-requests") return { status: 200, body: [] };

    if (pathname === "/purchase-orders") {
      return { status: 200, body: { items: [PO_100, PO_101], total: 2, limit: 200, offset: 0 } };
    }
    if (pathname === "/purchase-orders/po-100") return { status: 200, body: PO_100 };
    if (pathname === "/purchase-orders/po-101") return { status: 200, body: PO_101 };
    if (pathname === "/ap/matching/receipts/po-100") return { status: 200, body: [RECEIPT_GRN_01] };
    if (pathname === "/ap/matching/receipts/po-101") return { status: 200, body: [RECEIPT_GRN_02] };
    if (pathname.startsWith("/goods-receipts/po/")) return { status: 200, body: [] };
    if (pathname === "/goods-receipts") return { status: 200, body: [RECEIPT_GRN_01, RECEIPT_GRN_02] };
    if (pathname === "/ap/dashboard/invoices") return { status: 200, body: { items: [], total: 0, limit: 25, offset: 0 } };
    if (pathname === "/documents") return { status: 200, body: { items: [], total: 0 } };

    return { status: 404, body: { detail: `no fixture for ${pathname}` } };
  };
}
