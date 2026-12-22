import { UnreadablePayloadError, asList, asPagedList, asRecord } from "@/lib/apiShape";
import client from "./client";
import { createAPActions } from "./apActions";
import type { APRunRequest } from "./apActions";
import { buildExceptionQueueQuery, type ExceptionQueueFilters } from "@/lib/apExceptionQueue";

export type { APMatchMode, APRunRequest } from "./apActions";

export interface ChartOfAccount {
  id: string;
  account_code: string;
  account_name: string;
  account_type?: string;
  account_subtype?: string | null;
  external_id?: string | null;
  is_active: boolean;
  is_postable: boolean;
  source?: string;
  parent_id?: string | null;
}

export interface APException {
  id: string;
  document_id: string;
  exception_type: string;
  severity?: string;
  status: string;
  message?: string;
  title?: string;
  description?: string | null;
  resolution_note?: string | null;
  created_at?: string;
  updated_at?: string;
  expected_value?: string | null;
  actual_value?: string | null;
  variance?: string | null;
  details?: Record<string, unknown>;
  document?: { id: string; document_number?: string | null; vendor_name?: string | null; file_name?: string | null; total_amount?: number | string | null; currency?: string | null; ap_status?: string | null } | null;
}

export interface APExceptionQueueResponse {
  items: APException[];
  page: { limit: number; total: number; next_cursor: string | null; has_more: boolean };
}

export interface MatchingPurchaseOrder {
  id: string;
  po_number?: string;
  vendor_id?: string | null;
  vendor_name?: string | null;
  amount?: number;
  currency?: string;
  is_open?: boolean;
}

export interface MatchingReceipt {
  id: string;
  receipt_number?: string | null;
  purchase_order_id?: string;
  /** Workspace that owns the receipt; returned by the org-scoped receipts read. */
  org_id?: string | null;
  /** Idempotency key this receipt was created under, when the row carries one. */
  external_id?: string | null;
  status?: string;
  received_at?: string;
  source?: string | null;
  notes?: string | null;
  lines?: Array<{
    id: string;
    purchase_order_line_id?: string | null;
    description?: string | null;
    sku?: string | null;
    quantity_ordered?: number | string | null;
    quantity_received: number | string;
    quantity_accepted?: number | string | null;
    quantity_rejected?: number | string;
    unit_of_measure?: string | null;
    unit_price?: number | string | null;
    notes?: string | null;
  }>;
}

export interface APStatus {
  id: string;
  ap_enabled?: boolean;
  ap_status?: string | null;
  ap_match_mode?: "auto" | "non_po" | "two_way" | "three_way" | null;
  match_status?: string | null;
  two_way_match_passed?: boolean | null;
  three_way_match_passed?: boolean | null;
  purchase_order_id?: string | null;
  goods_receipt_id?: string | null;
  gl_coding_status?: string | null;
  erp_bill_id?: string | null;
  payment_ready_at?: string | null;
  processing_step?: string | null;
  processing_message?: string | null;
  processing_progress?: number | null;
  error_message?: string | null;
  updated_at?: string | null;
}

export interface APReferenceUploadResponse {
  document_id: string;
  reference_type: "purchase_order" | "goods_receipt";
  status: string;
}

export interface APEmailAddress {
  id?: string;
  email_address?: string;
  is_active?: boolean;
  configured?: boolean;
}

export interface InvoiceCoding {
  id: string;
  document_id: string;
  line_item_id?: string | null;
  gl_account_id?: string | null;
  account_code?: string | null;
  account_name?: string | null;
  confidence?: number | null;
  status?: string;
  source?: string;
  reasoning?: string | null;
}

export interface APLineCodingSaveResponse {
  saved: boolean;
  gl_account: ChartOfAccount | null;
}

export const apApi = {
  // The five workflow actions live in apActions so their contracts can be tested without React or axios.
  ...createAPActions(client),
  /** Server-derived AP permissions for this workspace; the UI never infers them from navigation access. */
  actionAccess: async () => (await client.get<{ permissions: string[] }>("/ap/action-access")).data,
  listChartOfAccounts: async (includeInactive = false) =>
    (await client.get<ChartOfAccount[]>("/ap/chart-of-accounts", { params: includeInactive ? { include_inactive: true } : undefined })).data,
  syncChartOfAccounts: async () => (await client.post("/ap/chart-of-accounts/sync")).data,
  seedChartOfAccounts: async () => (await client.post<{ created: number; skipped: number }>("/ap/chart-of-accounts/seed")).data,
  createChartOfAccount: async (body: Partial<ChartOfAccount> & { account_code: string; account_name: string }) =>
    (await client.post<ChartOfAccount>("/ap/chart-of-accounts", body)).data,
  updateChartOfAccount: async (id: string, body: Partial<ChartOfAccount>) =>
    (await client.patch<ChartOfAccount>(`/ap/chart-of-accounts/${id}`, body)).data,
  deactivateChartOfAccount: async (id: string) => (await client.delete<{ id: string; is_active: boolean }>(`/ap/chart-of-accounts/${id}`)).data,
  listExceptions: async () => (await client.get<APException[]>("/ap/exceptions")).data,
  listExceptionQueue: async (filters: ExceptionQueueFilters = {}) => {
    const query = buildExceptionQueueQuery(filters);
    return (await client.get<APExceptionQueueResponse>(`/ap/exceptions/queue${query ? `?${query}` : ""}`)).data;
  },
  getExceptions: async (documentId: string) => asList<APException>((await client.get(`/ap/exceptions/${documentId}`)).data),
  getCodings: async (documentId: string) => (await client.get<InvoiceCoding[]>(`/ap/codings/${documentId}`)).data,
  saveLineCoding: async (documentId: string, lineItemId: string, body: { gl_account_id: string; amount?: number }) =>
    (await client.put<APLineCodingSaveResponse>(`/ap/codings/${documentId}/line/${lineItemId}`, body)).data,
  createCodingRule: async (body: {
    name: string;
    description?: string;
    vendor_id?: string;
    description_pattern?: string;
    sku_pattern?: string;
    gl_account_id: string;
    department_id?: string;
    cost_center_id?: string;
    project_id?: string;
    tax_code_id?: string;
    priority?: number;
  }) => (await client.post("/ap/coding-rules", body)).data,
  getStatus: async (documentId: string) => (await client.get<APStatus>(`/ap/documents/${documentId}/status`)).data,
  selectInvoice: async (documentId: string) => (await client.post(`/ap/documents/${documentId}/select`)).data,
  listMatchingPurchaseOrders: async (vendorId?: string) => (await client.get<MatchingPurchaseOrder[]>(`/ap/matching/purchase-orders${vendorId ? `?vendor_id=${encodeURIComponent(vendorId)}` : ""}`)).data,
  listMatchingReceipts: async (purchaseOrderId: string) => asList<MatchingReceipt>((await client.get(`/ap/matching/receipts/${purchaseOrderId}`)).data),
  uploadReferenceDocument: async (file: File, referenceType: "purchase_order" | "goods_receipt") => {
    const form = new FormData();
    form.append("file", file);
    form.append("reference_type", referenceType);
    return (await client.post<APReferenceUploadResponse>("/ap/reference-documents/upload", form, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  convertReferenceDocument: async (sourceDocumentId: string, purchaseOrderId?: string) => (await client.post(`/ap/reference-documents/${sourceDocumentId}/convert`, purchaseOrderId ? { purchase_order_id: purchaseOrderId } : {})).data,
  getEmailAddress: async () => (await client.get<APEmailAddress>("/ap/email-address")).data,
  createEmailAddress: async () => (await client.post<APEmailAddress>("/ap/email-address")).data,
  rotateEmailAddress: async () => (await client.post<APEmailAddress>("/ap/email-address/rotate")).data,
};

/**
 * Compatibility facade for older AP automation hooks.
 * The canonical AP API remains `apApi`; this facade prevents duplicate
 * API implementations while keeping legacy automation screens working.
 */
export type APAutomationRunRequest = APRunRequest;

export const apAutomationApi = {
  prepare: async (documentId: string) =>
    (await client.post(`/ap/documents/${documentId}/prepare`)).data,

  run: async (documentId: string, payload: APAutomationRunRequest) =>
    apApi.run(documentId, payload),

  listGoodsReceipts: async (purchaseOrderId: string) =>
    apApi.listMatchingReceipts(purchaseOrderId),
};

export const integrationsApi = {
  // The shared shell reads this on every authenticated route (`entries.find(e =>
  // e.is_active)`), so a list containing nulls used to null-dereference and blank
  // the whole application. An unreadable answer now reaches the shell as an error.
  list: async () => asList<IntegrationConnection>((await client.get("/integrations")).data),
  syncSuppliers: async (provider: IntegrationProvider) =>
    (await client.post<SupplierImportResult>(`/integrations/${provider}/sync/vendors`)).data,
  connectQuickBooks: () => "/api/bff/integrations/quickbooks/connect",
  disconnect: async (id: string) => { await client.delete(`/integrations/${id}`); },
};

export type ErpSyncState = "pending" | "claimed" | "succeeded" | "failed" | "ambiguous" | "abandoned";
export interface ErpSyncAttempt {
  attempt_id: string;
  provider: "xero" | "quickbooks";
  state: ErpSyncState;
  attempt_number: number;
  correlation_id: string | null;
  document_id: string;
  external_bill_id: string | null;
  error_code: string | null;
  message: string | null;
  retryable: boolean;
  retry_blocked_reason: string | null;
  next_attempt_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}
export interface ErpSyncHistory {
  items: ErpSyncAttempt[];
  next_cursor: string | null;
  total: number | null;
}
export interface ErpSyncDocumentStatus {
  document_id: string;
  invoice_status: string;
  external_bill_id: string | null;
  latest_state: string;
  attempt_count: number;
  retryable: boolean;
  terminally_failed: boolean;
  reconciliation_required: boolean;
}
export interface ErpSyncRetryResult {
  document_id: string;
  requested: boolean;
  reason: string | null;
  attempt_id: string | null;
}
export const erpSyncApi = {
  list: async (params: { document_id?: string; provider?: "xero" | "quickbooks"; state?: ErpSyncState; limit?: number; cursor?: string }) =>
    (await client.get<ErpSyncHistory>("/ap/erp-sync", { params })).data,
  get: async (attemptId: string) => (await client.get<ErpSyncAttempt>(`/ap/erp-sync/${encodeURIComponent(attemptId)}`)).data,
  forDocument: async (documentId: string) => (await client.get<ErpSyncDocumentStatus>(`/ap/erp-sync/documents/${encodeURIComponent(documentId)}`)).data,
  retry: async (documentId: string) => (await client.post<ErpSyncRetryResult>(`/ap/erp-sync/documents/${encodeURIComponent(documentId)}/retry`)).data,
};

export type IntegrationProvider = "quickbooks" | "xero" | "sage";
export interface SupplierImportResult {
  total: number;
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
  errors?: { resource: string; external_id: string | null; error: string }[];
  completed_at?: string;
}
export interface IntegrationConnection {
  id: string;
  provider: IntegrationProvider;
  is_active: boolean;
  account_name?: string | null;
  metadata?: Record<string, unknown>;
}

/* ════════════════════════════════════════════════════════════
   AP Dashboard — backed by app/routers/ap.py and the
   APDashboardService read model.
   ════════════════════════════════════════════════════════════ */

export type InvoiceStatusFilter =
  | "open" | "overdue" | "partially_paid" | "paid" | "rejected" | "match_exception"
  | "coding_exception" | "awaiting_approval" | "approved" | "payment_ready";

export type APWorkflowStage =
  | "received" | "extracting" | "validating" | "matching" | "coding"
  | "awaiting_approval" | "approved" | "syncing_to_erp" | "payment_ready"
  | "paid" | "reconciled" | "match_exception" | "coding_exception" | "rejected" | "on_hold";

export interface APDashboardFilters {
  date_from?: string;
  date_to?: string;
  vendor_id?: string;
  status?: InvoiceStatusFilter;
  priority?: "low" | "medium" | "high" | "urgent";
  // Filters invoices by their original transaction currency.
  currency?: string;
  // Converts dashboard aggregates into this reporting currency without changing invoice currency.
  reporting_currency?: string;
  search?: string;
}

export interface APDashboardInvoiceFilters extends APDashboardFilters {
  ap_status?: APWorkflowStage;
  limit?: number;
  offset?: number;
  sort_by?: "issue_date" | "created_at" | "due_date" | "amount";
  sort_order?: "asc" | "desc";
}

export interface APSummary {
  total_vendors: number;
  open_vendors: number;
  total_invoices: number;
  open_invoices: number;
  total_amount: number;
  total_paid: number;
  open_amount: number;
  overdue_amount: number;
  currency: string;
  payables_by_month: { month: string; billed: number; paid: number }[];
  payable_turnover_days: number;
  payable_turnover_trend: { month: string; days: number }[];
  by_currency: { currency: string; amount: number }[];
}

export interface APInvoiceRow {
  id: string;
  vendor_id: string;
  vendor_name: string;
  invoice_number: string | null;
  amount: number;
  currency: string;
  status: InvoiceStatusFilter | string;
  ap_status?: APWorkflowStage | null;
  priority: "low" | "medium" | "high" | "urgent";
  tags: string[];
  issue_date: string | null;
  due_date: string | null;
  health_score?: number | null;
  risk_level?: "low" | "medium" | "high" | null;
  document_id: string;
  reporting_amount?: number | null;
  reporting_currency?: string | null;
  fx_rate?: number | null;
  fx_rate_date?: string | null;
}

export interface APInvoiceList {
  items: APInvoiceRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface TopVendor {
  vendor_id: string;
  vendor_name: string;
  current_balance: number;
  overdue_balance: number;
  currency: string;
  risk_score: number;
  risk_level: "low" | "medium" | "high";
}

export interface AgingBucket {
  bucket: "current" | "1_30" | "31_60" | "61_90" | "90_plus";
  label: string;
  amount: number;
  invoice_count: number;
}

export interface AgingRow {
  vendor_id: string;
  vendor_name: string;
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  total: number;
}

export interface AgingResponse {
  buckets: AgingBucket[];
  rows: AgingRow[];
  currency: string;
}

export interface VendorStatement {
  vendor_id: string;
  vendor_name: string;
  currency: string;
  credit_limit: number | null;
  total_purchases: number;
  total_payments: number;
  total_balance: number;
  open_invoices: number;
  avg_overdue_days: number;
  risk_score: number;
  risk_level: "low" | "medium" | "high";
  fraud_flags: number;
  trend: { month: string; billed: number; paid: number }[];
  balance_by_status: { status: string; amount: number }[];
  recent_invoices: APInvoiceRow[];
}

/**
 * A statement has to identify the supplier it belongs to. Without that, the
 * profile falls back to neutral placeholders and renders "Supplier / ACTIVE"
 * out of an answer that never said so — a fabricated record rather than an
 * unreadable one. Figures are allowed to be absent (they render as “—”).
 */
function asVendorStatement(value: unknown): VendorStatement {
  const record = asRecord<VendorStatement>(value);
  if (typeof record.vendor_name !== "string" && typeof record.vendor_id !== "string") {
    throw new UnreadablePayloadError("a supplier statement that identifies its supplier");
  }
  const recent = (record as { recent_invoices?: unknown }).recent_invoices;
  if (recent !== undefined && recent !== null) asList(recent);
  return record;
}

export interface VendorListRow {
  id: string;
  name: string;
  total_spend: number;
  open_balance?: number;
  currency?: string;
  risk_score: number;
  risk_level: "low" | "medium" | "high" | "critical" | string;
  fraud_flags: number;
  is_preferred: boolean;
  is_blocked: boolean;
  // Additional fields returned by GET /vendors (VendorResponse) and used by the Stitch directory.
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  tax_id?: string | null;
  registration_number?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  category?: string | null;
  industry?: string | null;
  invoice_count?: number;
  po_count?: number;
  receipt_count?: number;
  total_document_count?: number;
  is_active?: boolean;
  is_verified?: boolean;
  blocked_reason?: string | null;
  payment_hold?: boolean;
  payment_hold_reason?: string | null;
  requires_w9?: boolean;
  w9_on_file?: boolean;
  typical_currency?: string | null;
  aliases?: string[];
  tags?: string[];
  notes?: string | null;
  metadata?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
}

export interface VendorDetail extends VendorListRow {
  org_id?: string;
  provider?: string | null;
  external_id?: string | null;
  synced_at?: string | null;
  bank_name?: string | null;
  bank_country?: string | null;
  average_spend?: number;
  median_spend?: number;
  largest_amount?: number;
  smallest_amount?: number;
  average_payment_days?: number | null;
  currencies_used?: string[];
  anomaly_count?: number;
  rejection_count?: number;
  duplicate_count?: number;
  is_verified?: boolean;
  verified_at?: string | null;
  blocked_at?: string | null;
  blocked_by?: string | null;
  ai_summary?: string | null;
  ai_risk_explanation?: string | null;
  po_required?: boolean;
  receipt_required?: boolean;
  approval_threshold?: number | null;
  w9_document_url?: string | null;
}

export interface VendorCreateInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  tax_id?: string | null;
  registration_number?: string | null;
  industry?: string | null;
  category?: string | null;
  is_active?: boolean;
}

export interface VendorUpdateInput extends Partial<VendorCreateInput> {
  is_preferred?: boolean;
  is_blocked?: boolean;
  is_active?: boolean;
  notes?: string | null;
  payment_hold?: boolean;
  payment_hold_reason?: string | null;
}

export interface GoodsReceiptLineInput {
  purchase_order_line_id?: string | null;
  description?: string | null;
  sku?: string | null;
  quantity_ordered?: number | string | null;
  quantity_received: number | string;
  quantity_accepted?: number | string | null;
  quantity_rejected?: number | string | null;
  unit_of_measure?: string | null;
  unit_price?: number | string | null;
  warehouse_location?: string | null;
  notes?: string | null;
}

export interface GoodsReceiptCreateInput {
  purchase_order_id: string;
  vendor_id?: string | null;
  receipt_number?: string | null;
  received_at?: string | null;
  location_id?: string | null;
  status?: "draft" | "confirmed" | "complete";
  source?: string;
  external_id?: string | null;
  notes?: string | null;
  lines: GoodsReceiptLineInput[];
}

export interface GoodsReceiptRecord {
  id: string;
  org_id?: string;
  purchase_order_id?: string | null;
  vendor_id?: string | null;
  receipt_number?: string | null;
  received_at?: string | null;
  received_by?: string | null;
  status?: string;
  source?: string;
  external_id?: string | null;
  notes?: string | null;
  goods_receipt_lines?: Array<Record<string, unknown>>;
  lines?: Array<Record<string, unknown>>;
}

function toQuery<T extends object>(filters?: T) {
  if (!filters) return "";

  const params = new URLSearchParams();

  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") {
      params.set(k, String(v));
    }
  });

  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface VendorCreditApplication { id: string; document_id: string; amount: string | number; currency: string; created_at: string; }
export interface VendorCredit { id: string; vendor_id: string; credit_number?: string | null; reason?: string | null; amount: string | number; remaining_amount: string | number; currency: string; issued_at: string; expires_at?: string | null; status: "open" | "partially_applied" | "applied" | "expired" | "cancelled"; notes?: string | null; created_at: string; applications?: VendorCreditApplication[]; events?: { id: string; actor_id?: string | null; event_type: string; details?: Record<string, unknown>; created_at: string }[]; }
export interface VendorCreditCreate { amount: number; currency: string; credit_number?: string; reason?: string; issued_at?: string; expires_at?: string; notes?: string; }

export const apDashboardApi = {
  getSummary: async (filters?: APDashboardFilters) =>
    (await client.get<APSummary>(`/ap/dashboard/summary${toQuery(filters)}`)).data,

  // A register read must be a paged record of invoice rows. `null`, a bare
  // string or `{ items: "nope" }` is an unreadable answer, not an empty
  // workspace: the screens render their unreadable state instead of claiming
  // "no invoices" or throwing into the error boundary.
  listInvoices: async (filters?: APDashboardInvoiceFilters) =>
    asPagedList<APInvoiceRow>((await client.get(`/ap/dashboard/invoices${toQuery(filters)}`)).data) as APInvoiceList,

  getTopVendors: async (filters?: APDashboardFilters) =>
    (await client.get<TopVendor[]>(`/ap/dashboard/top-vendors${toQuery(filters)}`)).data,

  getAging: async (filters?: APDashboardFilters) =>
    (await client.get<AgingResponse>(`/ap/dashboard/aging${toQuery(filters)}`)).data,

  getVendorStatement: async (vendorId: string) =>
    asVendorStatement((await client.get(`/vendors/${vendorId}/statement`)).data),
  listVendorCredits: async (vendorId: string) =>
    asList<VendorCredit>((await client.get(`/vendors/${vendorId}/credits`)).data),
  createVendorCredit: async (vendorId: string, body: VendorCreditCreate) => (await client.post<VendorCredit>(`/vendors/${vendorId}/credits`, body)).data,
  applyVendorCredit: async (creditId: string, body: { document_id: string; amount: number }) => (await client.post(`/vendors/credits/${creditId}/apply`, body)).data,
  cancelVendorCredit: async (creditId: string, reason: string) => (await client.post(`/vendors/credits/${creditId}/cancel`, { reason })).data,
  getVendorCreditEvents: async (creditId: string) =>
    asList<Record<string, unknown>>((await client.get(`/vendors/credits/${creditId}/events`)).data),

  listVendors: async (filters?: { search?: string; risk_level?: string }) => {
    const params = new URLSearchParams();
    if (filters?.search) params.set("query", filters.search);
    if (filters?.risk_level) params.set("risk_level", filters.risk_level);
    const query = params.toString();
    return asList<VendorListRow>((await client.get(`/vendors${query ? `?${query}` : ""}`)).data);
  },
  getVendor: async (vendorId: string) =>
    asRecord<VendorDetail>((await client.get(`/vendors/${encodeURIComponent(vendorId)}`)).data),
  createVendor: async (body: VendorCreateInput) =>
    (await client.post<VendorDetail>("/vendors", body)).data,
  updateVendor: async (vendorId: string, body: VendorUpdateInput) =>
    (await client.patch<VendorDetail>(`/vendors/${encodeURIComponent(vendorId)}`, body)).data,
  blockVendor: async (vendorId: string, reason: string) =>
    (await client.post<VendorDetail>(`/vendors/${encodeURIComponent(vendorId)}/block`, null, { params: { reason } })).data,
  unblockVendor: async (vendorId: string) =>
    (await client.delete<VendorDetail>(`/vendors/${encodeURIComponent(vendorId)}/block`)).data,
  createGoodsReceipt: async (body: GoodsReceiptCreateInput) =>
    (await client.post<GoodsReceiptRecord>("/goods-receipts", body)).data,
};

export type APDashboardSummaryFilters = APDashboardFilters;

/* ════════════════════════════════════════════════════════════
   AP Workflow Engine — routing rules, approval groups (pooled
   approvers), payment authorization queue, and invoice tagging.
   Backed by app/routers/ap_workflow.py.
   ════════════════════════════════════════════════════════════ */

export type ApprovalRuleScope = "bill" | "payment";
export type ApproverType = "user" | "role" | "group";
export type ApprovalExecutionMode = "sequential" | "parallel" | "any_one" | "group";
export type PaymentAuthorizationStatus =
  | "authorized" | "blocked" | "needs_review" | "override_required";
export type PaymentInstructionStatus =
  | "requested" | "scheduled" | "pending_approval" | "approved_for_payment"
  | "pending_authorization" | "authorized" | "blocked" | "processing"
  | "paid" | "returned" | "failed" | "cancelled" | "reconciled";
export type VendorDocumentRequestType = "w9" | "bank_verification";
export type VendorDocumentRequestStatus = "pending" | "submitted" | "verified" | "rejected" | "expired";

export interface ApprovalRule {
  id: string;
  org_id: string;
  name: string;
  description?: string | null;
  is_active: boolean;
  priority: number;
  scope: ApprovalRuleScope;
  min_amount?: number | null;
  max_amount?: number | null;
  vendor_id?: string | null;
  department?: string | null;
  cost_center?: string | null;
  location?: string | null;
  document_type?: string | null;
  risk_level?: string | null;
  requires_po?: boolean | null;
  step_number: number;
  step_name: string;
  execution_mode: ApprovalExecutionMode;
  approver_type: ApproverType;
  approver_id?: string | null;
  approver_role?: string | null;
  approver_group_id?: string | null;
  conditions?: Record<string, unknown> | null;
  actions?: Record<string, unknown>[] | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type ApprovalRuleCreate = Omit<
  ApprovalRule,
  "id" | "org_id" | "created_by" | "created_at" | "updated_at"
>;

export type ApprovalRuleUpdate = Partial<
  Omit<ApprovalRuleCreate, "scope">
>;

export interface ApprovalGroup {
  id: string;
  org_id: string;
  name: string;
  description?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApprovalGroupMember {
  id: string;
  group_id: string;
  user_id: string;
  added_at: string;
}

export interface ApprovalStep {
  id: string;
  workflow_id: string;
  org_id: string;
  step_number: number;
  step_name: string;
  approver_id?: string | null;
  approver_role: string;
  approver_group_id?: string | null;
  claimed_by?: string | null;
  claimed_at?: string | null;
  auto_escalated: boolean;
  spending_limit?: number | null;
  decision?: string | null;
  decided_at?: string | null;
  comment?: string | null;
}

export interface PaymentQueueRow {
  document_id: string;
  vendor_name: string | null;
  amount: number | null;
  currency: string | null;
  document_number: string | null;
  due_date: string | null;
  erp_bill_id: string | null;
  authorization_status: PaymentAuthorizationStatus;
  blocked_reasons: string[];
}

export interface PaymentAuthorization {
  id: string;
  org_id: string;
  document_id: string;
  status: PaymentAuthorizationStatus;
  blocked_reasons: string[];
  checks: Record<string, boolean>;
  authorized_by?: string | null;
  authorized_at?: string | null;
  override_by?: string | null;
  override_at?: string | null;
  override_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceComment {
  id: string;
  org_id: string;
  document_id: string;
  author_id: string;
  body: string;
  mentioned_user_ids: string[];
  created_at: string;
}

export const apRulesApi = {
  list: async (scope?: ApprovalRuleScope) =>
    (await client.get<ApprovalRule[]>(`/ap/rules${toQuery(scope ? { scope } : undefined)}`)).data,
  create: async (payload: ApprovalRuleCreate) =>
    (await client.post<ApprovalRule>("/ap/rules", payload)).data,
  update: async (ruleId: string, payload: ApprovalRuleUpdate) =>
    (await client.patch<ApprovalRule>(`/ap/rules/${ruleId}`, payload)).data,
  remove: async (ruleId: string) => { await client.delete(`/ap/rules/${ruleId}`); },
};

export const apGroupsApi = {
  list: async () => (await client.get<ApprovalGroup[]>("/ap/groups")).data,
  create: async (name: string, description?: string) =>
    (await client.post<ApprovalGroup>("/ap/groups", { name, description })).data,
  remove: async (groupId: string) => { await client.delete(`/ap/groups/${groupId}`); },
  listMembers: async (groupId: string) =>
    (await client.get<ApprovalGroupMember[]>(`/ap/groups/${groupId}/members`)).data,
  addMember: async (groupId: string, userId: string) =>
    (await client.post(`/ap/groups/${groupId}/members`, { user_id: userId })).data,
  removeMember: async (groupId: string, userId: string) => {
    await client.delete(`/ap/groups/${groupId}/members/${userId}`);
  },
  claimStep: async (stepId: string) =>
    (await client.post<ApprovalStep>(`/ap/steps/${stepId}/claim`)).data,
};

export const paymentAuthorizationApi = {
  getQueue: async () => (await client.get<PaymentQueueRow[]>("/ap/payments/queue")).data,
  evaluate: async (documentId: string) =>
    (await client.post<PaymentAuthorization>(`/ap/payments/${documentId}/evaluate`)).data,
  override: async (documentId: string, reason: string) =>
    (await client.post<PaymentAuthorization>(`/ap/payments/${documentId}/override`, { reason })).data,
};

export const invoiceCommentsApi = {
  list: async (documentId: string) =>
    (await client.get<InvoiceComment[]>(`/ap/documents/${documentId}/comments`)).data,
  add: async (documentId: string, body: string, mentionedUserIds: string[] = []) =>
    (await client.post<InvoiceComment>(`/ap/documents/${documentId}/comments`, {
      body,
      mentioned_user_ids: mentionedUserIds,
    })).data,
};

export interface MemberApprovalLimits {
  spending_limit?: number | null;
  payment_approval_limit?: number | null;
  supervisor_id?: string | null;
}

export const memberApprovalLimitsApi = {
  set: async (membershipId: string, payload: MemberApprovalLimits) =>
    (await client.patch(`/members/${membershipId}/approval-limits`, payload)).data,
};

/* ════════════════════════════════════════════════════════════
   Payment instructions — the actual payment record (separate
   from the payment_authorizations compliance gate above), and
   vendor W-9 / bank-change control workflows.
   ════════════════════════════════════════════════════════════ */

export interface PaymentInstruction {
  id: string;
  org_id: string;
  document_id: string;
  vendor_id?: string | null;
  amount: number;
  currency: string;
  payment_method?: string | null;
  scheduled_date?: string | null;
  requested_by?: string | null;
  approved_by?: string | null;
  authorized_by?: string | null;
  approval_workflow_id?: string | null;
  provider?: string | null;
  provider_payment_id?: string | null;
  idempotency_key: string;
  status: PaymentInstructionStatus;
  failure_reason?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface VendorDocumentRequest {
  id: string;
  org_id: string;
  vendor_id: string;
  request_type: VendorDocumentRequestType;
  status: VendorDocumentRequestStatus;
  token: string;
  requested_by?: string | null;
  requested_at: string;
  submitted_at?: string | null;
  document_url?: string | null;
  submitted_data: Record<string, unknown>;
  verified_by?: string | null;
  verified_at?: string | null;
  rejection_reason?: string | null;
  expires_at: string;
  updated_at: string;
}

export interface PaymentInstructionEvent {
  id: string;
  org_id: string;
  payment_instruction_id: string;
  from_status?: PaymentInstructionStatus | null;
  to_status: PaymentInstructionStatus;
  reason?: string | null;
  actor_id?: string | null;
  created_at: string;
}

export interface PaymentInstructionCreateInput {
  payment_method?: string | null;
  scheduled_date?: string | null;
  idempotency_key?: string | null;
}

export const paymentInstructionsApi = {
  listForDocument: async (documentId: string) =>
    (await client.get<PaymentInstruction[]>(`/ap/payments/${documentId}/instructions`)).data,
  create: async (documentId: string, input: PaymentInstructionCreateInput = {}) =>
    (await client.post<PaymentInstruction>(`/ap/payments/${documentId}/instructions`, input)).data,
  listEvents: async (instructionId: string) =>
    (await client.get<PaymentInstructionEvent[]>(`/ap/payments/instructions/${instructionId}/events`)).data,
  cancel: async (instructionId: string, reason: string) =>
    (await client.post<PaymentInstruction>(`/ap/payments/instructions/${instructionId}/cancel`, { reason })).data,
  reconcile: async (instructionId: string) =>
    (await client.post<PaymentInstruction>(`/ap/payments/instructions/${instructionId}/reconcile`)).data,
};

export const vendorControlsApi = {
  listRequests: async (vendorId: string) =>
    asList<VendorDocumentRequest>((await client.get(`/ap/vendors/${vendorId}/document-requests`)).data),
  requestDocument: async (vendorId: string, requestType: VendorDocumentRequestType) =>
    (await client.post<VendorDocumentRequest>(`/ap/vendors/${vendorId}/document-requests`, { request_type: requestType })).data,
  verifyBankChange: async (requestId: string, approve: boolean, reason?: string) =>
    (await client.post<VendorDocumentRequest>(`/ap/vendors/document-requests/${requestId}/verify-bank-change`, { approve, reason })).data,
};

/* Public, token-gated vendor portal — no BFF/session auth applies.
   These use the Next.js same-origin public proxy, which forwards to
   FastAPI /api/public/vendor-portal/* without requiring a session. */

const VENDOR_PORTAL_BASE = "/api/public/vendor-portal";

export const vendorPortalApi = {
  get: async (token: string) => {
    const res = await fetch(`${VENDOR_PORTAL_BASE}/${token}`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail ?? "This link is invalid.");
    return res.json() as Promise<{ request_type: VendorDocumentRequestType; vendor_name: string | null }>;
  },
  submitW9: async (token: string, documentUrl: string) => {
    const res = await fetch(`${VENDOR_PORTAL_BASE}/${token}/submit-w9`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ document_url: documentUrl }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail ?? "Submission failed.");
    return res.json() as Promise<{ status: VendorDocumentRequestStatus }>;
  },
  submitBankVerification: async (
    token: string,
    payload: { account_holder_name: string; bank_name: string; account_number_last4: string; routing_number: string },
  ) => {
    const res = await fetch(`${VENDOR_PORTAL_BASE}/${token}/submit-bank-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail ?? "Submission failed.");
    return res.json() as Promise<{ status: VendorDocumentRequestStatus }>;
  },
};

export interface AccountingTaxMapping {
  id: string;
  provider: "quickbooks" | "xero";
  source_tax_rate: number | string;
  source_tax_code?: string | null;
  external_tax_code_id: string;
  external_tax_code_name?: string | null;
  is_active: boolean;
}
export const accountingTaxMappingsApi = {
  list: async (provider?: "quickbooks" | "xero") => (await client.get<AccountingTaxMapping[]>(`/ap/accounting-tax-mappings${provider ? `?provider=${provider}` : ""}`)).data,
  save: async (mapping: Omit<AccountingTaxMapping, "id" | "is_active">) => (await client.post<AccountingTaxMapping>("/ap/accounting-tax-mappings", mapping)).data,
  deactivate: async (id: string) => (await client.delete(`/ap/accounting-tax-mappings/${id}`)).data,
};
