export type APAction = "submit" | "coding" | "resolve" | "waive" | "run";

export function apActionAccess(permissions: readonly string[] | undefined, freshMfa = false) {
  return {
    canManage: permissions?.includes("finance:manage") ?? false,
    canWaive: Boolean(permissions?.includes("approvals:approve") && freshMfa),
  };
}
export function canSubmitAP(status?: { ap_status?: string | null; gl_coding_status?: string | null; match_status?: string | null } | null) {
  return status?.ap_status === "coding" && ["approved", "auto_coded"].includes(status.gl_coding_status ?? "")
    && (!status.match_status || ["matched", "not_required"].includes(status.match_status));
}
/** A missing server response is not a new workflow at zero percent. */
export function apWorkflowDisplay(status?: { ap_status?: unknown; processing_progress?: unknown } | null) {
  const state = typeof status?.ap_status === "string" && status.ap_status.trim() ? status.ap_status : null;
  const progress = status?.processing_progress;
  return { state, progress: typeof progress === "number" && Number.isFinite(progress) && progress >= 0 && progress <= 100 ? progress : null };
}
export function canWaiveException(type: string, note: string, severity?: string) {
  return severity !== "critical" && ["price_mismatch", "quantity_mismatch", "amount_exceeds_po"].includes(type)
    && note.trim().length >= 10 && note.trim().length <= 1000 && (note.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 5;
}
export function apActionMessage(action: APAction, result: { queued?: boolean; in_progress?: boolean; already_submitted?: boolean; approved?: boolean }) {
  if (action === "coding") return "Line coding approved. Submit for approval separately when the invoice is ready.";
  if (action === "submit") return result.already_submitted ? "Invoice already submitted to the approval workflow." : "Invoice submitted to the approval workflow. No payment is initiated.";
  if (action === "run") return result.in_progress ? "AP processing is already in progress. Track the saved request on the processing page." : result.queued ? "AP processing queued. Matching and coding have not finished yet." : "AP request recorded. Check the processing page for its latest state.";
  const decision = action === "waive" ? "Exception waived with a recorded reason" : "Exception resolution recorded";
  return result.queued ? `${decision}; workflow recheck queued. Wait for the invoice status to update.` : `${decision}. Check the latest invoice status before continuing.`;
}
export function apActionError(status: number | undefined, fallback: string) {
  if (status === 409) return `${fallback} Refresh the invoice status before trying again.`;
  if (status === 503) return "This action is temporarily unavailable. Required workflow setup may not be deployed. Refresh or contact your workspace administrator.";
  return fallback;
}

/** A synchronous gate closes the interval before React renders pending state. */
export function createAPActionGate() {
  const active = new Set<string>();
  return {
    async run<T>(key: string, action: () => Promise<T>): Promise<T | undefined> {
      if (active.has(key)) return undefined;
      active.add(key);
      try { return await action(); }
      finally { active.delete(key); }
    },
  };
}

/** AP list keys put workspace last; document query keys put it second. */
export function isAPActionQuery(key: readonly unknown[], workspace: string | undefined, documentId?: string) {
  if (!workspace) return false;
  const kind = key[0];
  if (["documents", "document", "document-intelligence"].includes(String(kind))) {
    return key[1] === workspace && (kind === "documents" || !documentId || key[2] === documentId);
  }
  if (["ap-status", "ap-codings"].includes(String(kind))) {
    return key[2] === workspace && (!documentId || key[1] === documentId);
  }
  return ["ap-exceptions", "ap-summary", "ap-invoices", "ap-aging", "ap-top-vendors", "approvals-queue", "approvals-pending", "approvals-overdue"].includes(String(kind)) && key[key.length - 1] === workspace;
}
