/** Transport seam shared by the AP API and dependency-free contract tests. */
export type APMatchMode = "auto" | "non_po" | "two_way" | "three_way";
export interface APRunRequest {
  match_mode: APMatchMode;
  purchase_order_id?: string | null;
  goods_receipt_id?: string | null;
  idempotency_key?: string;
}
export interface APSubmitResponse {
  submitted: boolean;
  ap_status: string;
  workflow_id: string;
  already_submitted?: boolean;
}
export interface APCodingApprovalResponse {
  approved: boolean;
  gl_coding_status: string;
  ap_status: string;
}
export interface APExceptionActionResponse {
  resolved?: boolean;
  waived?: boolean;
  status: string;
  queued?: boolean;
  request_id?: string;
}
export interface APRunResponse {
  queued?: boolean;
  in_progress?: boolean;
  request_id?: string;
  ap_status?: string;
  document_id: string;
}
interface APTransport {
  post<T>(url: string, body?: unknown): Promise<{ data: T }>;
}
export function createAPActions(client: APTransport) {
  return {
    submitForApproval: async (id: string) =>
      (await client.post<APSubmitResponse>(`/ap/documents/${id}/submit-for-approval`)).data,
    approveCodings: async (id: string) =>
      (await client.post<APCodingApprovalResponse>(`/ap/codings/${id}/approve`)).data,
    resolveException: async (id: string, note = "") =>
      (await client.post<APExceptionActionResponse>(`/ap/exceptions/${id}/resolve`, { note: note.trim() })).data,
    waiveException: async (id: string, note = "") => {
      if (note.trim().length < 10) throw new Error("Add a meaningful waiver reason (at least 10 characters).");
      return (await client.post<APExceptionActionResponse>(`/ap/exceptions/${id}/waive`, { note: note.trim() })).data;
    },
    run: async (id: string, body: APRunRequest) => {
      const { match_mode, purchase_order_id, goods_receipt_id, idempotency_key } = body;
      return (await client.post<APRunResponse>(`/ap/documents/${id}/run`, {
        match_mode,
        ...(purchase_order_id !== undefined ? { purchase_order_id } : {}),
        ...(goods_receipt_id !== undefined ? { goods_receipt_id } : {}),
        ...(idempotency_key !== undefined ? { idempotency_key } : {}),
      })).data;
    },
  };
}
