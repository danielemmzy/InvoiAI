"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import toast from "react-hot-toast";
import { authApi } from "@/api/auth";
import type { APRunRequest } from "@/api/ap";
import {
  apActionAccess,
  apActionError,
  apActionMessage,
  canWaiveException,
  createAPActionGate,
  isAPActionQuery,
  type APAction,
} from "@/lib/ap-actions";
import { isPurchaseOrderQuery } from "@/lib/purchaseOrderQueries";
import {
  apApi,
  apDashboardApi,
  integrationsApi,
  type APDashboardInvoiceFilters,
  type APDashboardSummaryFilters,
} from "@/api/ap";
import { reconciliationApi, type ReconciliationLaneName } from "@/api/reconciliation";
import { reconciliationReadApi } from "@/api/reconciliationRead";
import type { ExceptionQueueFilters } from "@/lib/apExceptionQueue";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";

// All AP queries are scoped by workspace id. Switching workspaces never
// clears the cache — it just changes which key each query reads from, so
// data the user already fetched for a workspace stays warm if they switch
// back, and nothing from one workspace can leak into another.
function useWorkspaceKey(...parts: (string | number | undefined | null)[]) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return { key: [...parts, ws] as const, enabled: !!ws, ws };
}

export function useChartOfAccounts() {
  const { key, enabled } = useWorkspaceKey("chart-of-accounts");
  return useQuery({ queryKey: key, queryFn: () => apApi.listChartOfAccounts(), enabled, staleTime: 5 * 60_000 });
}

export function useSyncChartOfAccounts() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: apApi.syncChartOfAccounts,
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["chart-of-accounts", ws] });
      toast.success(`Chart of Accounts synced from ${result?.provider ?? "the active accounting provider"}.`);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Chart of Accounts sync failed.")),
  });
}

export function useAPExceptions() {
  const { key, enabled } = useWorkspaceKey("ap-exceptions");
  return useQuery({ queryKey: key, queryFn: apApi.listExceptions, enabled, staleTime: 20_000 });
}

export function useAPExceptionQueue(filters: ExceptionQueueFilters, enabledQuery = true) {
  const { key, enabled } = useWorkspaceKey("ap-exception-queue", JSON.stringify(filters));
  return useQuery({
    queryKey: key,
    queryFn: () => apApi.listExceptionQueue(filters),
    enabled: enabled && enabledQuery,
    staleTime: 20_000,
  });
}

export function useAPStatus(documentId: string | null) {
  const { key, enabled } = useWorkspaceKey("ap-status", documentId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => apApi.getStatus(documentId!),
    enabled: enabled && !!documentId,
    staleTime: 2_000,
    refetchOnMount: "always",
    refetchIntervalInBackground: false,
    retry: 1,
    refetchInterval: (q) => {
      const status = q.state.data?.ap_status;
      if (q.state.status === "error") return 5000;
      if (!status || ["awaiting_approval", "approved", "rejected", "payment_ready", "paid", "reconciled"].includes(status)) return false;
      return ["match_exception", "coding_exception", "on_hold"].includes(status) ? 7000 : 3500;
    },
  });
}

/**
 * Request origin for one AP status read.
 *
 * Kevin's 25 December finding: the previous panel captured the workspace epoch when the
 * status *data arrived*, so a response from before an A→B→A switch was labelled as
 * current. The origin here is captured when the request is *issued* and travels with the
 * answer, so the caller can prove the answer belongs to the epoch that asked for it.
 */
export interface APStatusOrigin {
  /** Workspace epoch when the request was issued. Immutable for this response. */
  epoch: number;
  /** Workspace the request was issued for. */
  workspaceId: string | null;
  /** Document the request was issued for. */
  documentId: string;
}

export function useAPStatusOrigin(documentId: string | null) {
  const { key, enabled } = useWorkspaceKey("ap-status-origin", documentId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: async () => {
      // Captured before the request leaves: never re-derived from the current render.
      const origin: APStatusOrigin = {
        epoch: useAppStore.getState().workspaceEpoch,
        workspaceId: useAppStore.getState().activeWorkspace?.id ?? null,
        documentId: documentId!,
      };
      const status = await apApi.getStatus(documentId!);
      return { status, origin };
    },
    enabled: enabled && !!documentId,
    staleTime: 2_000,
    refetchOnMount: "always",
    refetchIntervalInBackground: false,
    retry: 1,
  });
}

export function useDocumentCodings(documentId: string | null) {
  const { key, enabled } = useWorkspaceKey("ap-codings", documentId ?? undefined);
  return useQuery({ queryKey: key, queryFn: () => apApi.getCodings(documentId!), enabled: enabled && !!documentId, staleTime: 10_000 });
}

/**
 * AP permissions for this workspace, from the AP permission endpoint rather than from
 * navigation/settings access. A failed read disables every gated control instead of
 * assuming authority, and the screens say so.
 */
export function useAPActionAccess(checkMfa = false) {
  const { ws } = useWorkspaceKey();
  const permissions = useQuery({
    queryKey: ["ap-action-access", ws],
    queryFn: apApi.actionAccess,
    enabled: !!ws,
    staleTime: 0,
    gcTime: 60_000,
  });
  const mfa = useQuery({
    queryKey: ["ap-financial-mfa", ws],
    queryFn: authApi.mfaFactors,
    enabled: !!ws && checkMfa && !!permissions.data?.permissions?.includes("approvals:approve"),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: checkMfa ? 30_000 : false,
  });
  return {
    ...apActionAccess(permissions.isError ? undefined : permissions.data?.permissions, !mfa.isError && mfa.data?.step_up_fresh),
    canApprove: !permissions.isError && !!permissions.data?.permissions?.includes("approvals:approve"),
    isLoading: permissions.isLoading,
    isError: permissions.isError,
    workspace: ws,
  };
}

type APActionInput = {
  documentId: string;
  exceptionId?: string;
  exceptionType?: string;
  note?: string;
  request?: APRunRequest;
};

/**
 * One guarded path for every financial workflow action. No optimistic financial state:
 * the authoritative, organization-scoped read models are invalidated instead.
 */
export function useAPWorkflowAction(action: APAction) {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  const access = useAPActionAccess(action === "waive");
  const gate = useRef(createAPActionGate());
  const mutation = useMutation({
    mutationFn: async (input: APActionInput) => {
      if (!ws || (action === "waive" ? !access.canApprove : !access.canManage)) {
        throw new Error("You do not have permission for this action in the current workspace.");
      }
      if (action === "waive") {
        if (!canWaiveException(input.exceptionType ?? "", input.note ?? "")) {
          throw new Error("Add a meaningful waiver reason (at least 10 characters). GL coding exceptions cannot be waived.");
        }
        // Refresh the MFA state immediately before a financial waiver, not only at render time.
        const mfa = await authApi.mfaFactors();
        if (!mfa.step_up_fresh) throw new Error("Verify MFA again before waiving this exception.");
        return apApi.waiveException(input.exceptionId!, input.note);
      }
      if (action === "resolve") return apApi.resolveException(input.exceptionId!, input.note);
      if (action === "coding") return apApi.approveCodings(input.documentId);
      if (action === "submit") return apApi.submitForApproval(input.documentId);
      return apApi.run(input.documentId, input.request!);
    },
    onSuccess: (result) => toast.success(apActionMessage(action, result)),
    onError: (error) => {
      const status = (error as { response?: { status?: number } }).response?.status;
      const fallback = error instanceof Error && !status ? error.message : getErrorMessage(error, "Could not save this AP action.");
      toast.error(apActionError(status, fallback));
    },
    onSettled: (_result, _error, input) => {
      // Purchase orders are refreshed too: matching, coding and approvals move a PO's matched
      // amount, status and outstanding quantity, which the Purchase Order Hub aggregates over.
      void qc.invalidateQueries({
        predicate: (query) =>
          isAPActionQuery(query.queryKey, ws, input.documentId) || isPurchaseOrderQuery(query.queryKey, ws),
      });
    },
  });
  return {
    ...mutation,
    execute: (input: APActionInput) => gate.current.run(`${ws}:${input.documentId}`, () => mutation.mutateAsync(input)),
  };
}

export function useApproveCodings() {
  return useAPWorkflowAction("coding");
}

/**
 * FI-08 — the read-only reconciliation inbox.
 *
 * A partial answer is data, not an error: retrying would only re-ask a source that is
 * down, so the query must not turn an `unavailable` lane into a failure state.
 */
export function useReconciliationInbox(lane?: ReconciliationLaneName) {
  const { key, enabled } = useWorkspaceKey("reconciliation-inbox", lane);
  return useQuery({
    queryKey: key,
    queryFn: () => reconciliationApi.inbox(lane),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
}

/**
 * Reconciliation read contract v1 — the summary projection.
 *
 * The contract is read-only and reports `unavailable` for buckets whose source
 * does not exist; that is data, not an error, so the query does not retry.
 */
export function useReconciliationOverview() {
  const { key, enabled } = useWorkspaceKey("reconciliation-overview");
  return useQuery({
    queryKey: key,
    queryFn: () => reconciliationReadApi.overview(),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useIntegrations() {
  const { key, enabled } = useWorkspaceKey("integrations");
  return useQuery({ queryKey: key, queryFn: integrationsApi.list, enabled, staleTime: 30_000 });
}

export function useSyncSuppliers() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: integrationsApi.syncSuppliers,
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["integrations", ws] });
      toast.success(`Suppliers: ${result.imported} added, ${result.updated} updated, ${result.failed} failed.`);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Supplier import failed.")),
  });
}

/* ── AP dashboard: summary, trends, invoices, aging, vendor statements ── */

export function useAPSummary(filters?: APDashboardSummaryFilters, queryEnabled = true) {
  const { key, enabled: workspaceEnabled } = useWorkspaceKey("ap-summary", JSON.stringify(filters ?? {}));
  return useQuery({
    queryKey: key,
    queryFn: () => apDashboardApi.getSummary(filters),
    enabled: workspaceEnabled && queryEnabled,
    staleTime: 30_000,
  });
}

export function useAPInvoices(filters?: APDashboardInvoiceFilters) {
  const { key, enabled } = useWorkspaceKey("ap-invoices", JSON.stringify(filters ?? {}));
  return useQuery({
    queryKey: key,
    queryFn: () => apDashboardApi.listInvoices(filters),
    enabled,
    staleTime: 15_000,
  });
}

export function useAPAging(filters?: APDashboardSummaryFilters, enabled = true) {
  const { key, enabled: workspaceEnabled } = useWorkspaceKey("ap-aging", JSON.stringify(filters ?? {}));
  return useQuery({ queryKey: key, queryFn: () => apDashboardApi.getAging(filters), enabled: workspaceEnabled && enabled, staleTime: 60_000 });
}

export function useTopVendors(filters?: APDashboardSummaryFilters, queryEnabled = true) {
  const { key, enabled: workspaceEnabled } = useWorkspaceKey("ap-top-vendors", JSON.stringify(filters ?? {}));
  return useQuery({ queryKey: key, queryFn: () => apDashboardApi.getTopVendors(filters), enabled: workspaceEnabled && queryEnabled, staleTime: 60_000 });
}

export function useVendorStatement(vendorId: string | null) {
  const { key, enabled } = useWorkspaceKey("vendor-statement", vendorId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => apDashboardApi.getVendorStatement(vendorId!),
    enabled: enabled && !!vendorId,
    staleTime: 30_000,
  });
}

export function useVendorsList(filters?: { search?: string; risk_level?: string }) {
  const { key, enabled } = useWorkspaceKey("vendors-list", JSON.stringify(filters ?? {}));
  return useQuery({ queryKey: key, queryFn: () => apDashboardApi.listVendors(filters), enabled, staleTime: 30_000 });
}

export function useVendorDetail(vendorId: string | null) {
  const { key, enabled } = useWorkspaceKey("vendor-detail", vendorId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => apDashboardApi.getVendor(vendorId!),
    enabled: enabled && !!vendorId,
    staleTime: 30_000,
    retry: false,
  });
}

export function useCreateVendor() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: (body: import("@/api/ap").VendorCreateInput) => apDashboardApi.createVendor(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vendors-list"] });
      void qc.invalidateQueries({ queryKey: ["vendors-list"] });
      void ws;
      toast.success("Supplier master record created.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not create this supplier.")),
  });
}

export function useUpdateVendor(vendorId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: import("@/api/ap").VendorUpdateInput) => apDashboardApi.updateVendor(vendorId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vendor-detail", vendorId] });
      qc.invalidateQueries({ queryKey: ["vendors-list"] });
      toast.success("Supplier record updated.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not update this supplier.")),
  });
}

export function useBlockVendor(vendorId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => apDashboardApi.blockVendor(vendorId, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vendor-detail", vendorId] });
      qc.invalidateQueries({ queryKey: ["vendors-list"] });
      toast.success("Supplier blocked.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not block this supplier.")),
  });
}

export function useUnblockVendor(vendorId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apDashboardApi.unblockVendor(vendorId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vendor-detail", vendorId] });
      qc.invalidateQueries({ queryKey: ["vendors-list"] });
      toast.success("Supplier block removed.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not unblock this supplier.")),
  });
}

/* ════════════════════════════════════════════════════════════
   AP Workflow Engine — routing rules, approval groups, payment
   queue/authorization, payment instructions, invoice comments,
   vendor W-9/bank-change controls, member approval limits.
   ════════════════════════════════════════════════════════════ */

import {
  apRulesApi, apGroupsApi, paymentAuthorizationApi, invoiceCommentsApi,
  memberApprovalLimitsApi, paymentInstructionsApi, vendorControlsApi,
  type ApprovalRuleScope, type ApprovalRuleCreate, type ApprovalRuleUpdate,
  type MemberApprovalLimits, type VendorDocumentRequestType,
} from "@/api/ap";
import { membersApi } from "@/api/members";

export function useOrgMembers() {
  const { key, enabled } = useWorkspaceKey("org-members");
  return useQuery({ queryKey: key, queryFn: membersApi.list, enabled, staleTime: 30_000 });
}

export function useApprovalRules(scope?: ApprovalRuleScope) {
  const { key, enabled } = useWorkspaceKey("ap-rules", scope);
  return useQuery({ queryKey: key, queryFn: () => apRulesApi.list(scope), enabled, staleTime: 30_000 });
}

export function useCreateApprovalRule() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: (payload: ApprovalRuleCreate) => apRulesApi.create(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ap-rules", undefined, ws] });
      qc.invalidateQueries({ queryKey: ["ap-rules", "bill", ws] });
      qc.invalidateQueries({ queryKey: ["ap-rules", "payment", ws] });
      toast.success("Approval rule created.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to create approval rule.")),
  });
}

export function useUpdateApprovalRule() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ ruleId, payload }: { ruleId: string; payload: ApprovalRuleUpdate }) => apRulesApi.update(ruleId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ap-rules", undefined, ws] });
      toast.success("Approval rule updated.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to update approval rule.")),
  });
}

export function useDeleteApprovalRule() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: (ruleId: string) => apRulesApi.remove(ruleId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ap-rules", undefined, ws] });
      toast.success("Approval rule deleted.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to delete approval rule.")),
  });
}

export function useApprovalGroups() {
  const { key, enabled } = useWorkspaceKey("ap-groups");
  return useQuery({ queryKey: key, queryFn: apGroupsApi.list, enabled, staleTime: 30_000 });
}

export function useCreateApprovalGroup() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ name, description }: { name: string; description?: string }) => apGroupsApi.create(name, description),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ap-groups", ws] }); toast.success("Group created."); },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to create group.")),
  });
}

export function useGroupMembers(groupId: string | null) {
  const { key, enabled } = useWorkspaceKey("ap-group-members", groupId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => apGroupsApi.listMembers(groupId!),
    enabled: enabled && !!groupId,
    staleTime: 30_000,
  });
}

export function useAddGroupMember() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ groupId, userId }: { groupId: string; userId: string }) => apGroupsApi.addMember(groupId, userId),
    onSuccess: (_r, { groupId }) => {
      qc.invalidateQueries({ queryKey: ["ap-group-members", groupId, ws] });
      toast.success("Member added.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to add member.")),
  });
}

export function useRemoveGroupMember() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ groupId, userId }: { groupId: string; userId: string }) => apGroupsApi.removeMember(groupId, userId),
    onSuccess: (_r, { groupId }) => {
      qc.invalidateQueries({ queryKey: ["ap-group-members", groupId, ws] });
      toast.success("Member removed.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to remove member.")),
  });
}

export function useClaimApprovalStep() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: (stepId: string) => apGroupsApi.claimStep(stepId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["approvals-queue", ws] });
      qc.invalidateQueries({ queryKey: ["approvals-pending", ws] });
      qc.invalidateQueries({ queryKey: ["approvals-overdue", ws] });
      toast.success("Task claimed — it's yours to decide.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to claim this task — someone may have already claimed it.")),
  });
}

export function usePaymentQueue() {
  const { key, enabled } = useWorkspaceKey("payment-queue");
  return useQuery({ queryKey: key, queryFn: paymentAuthorizationApi.getQueue, enabled, staleTime: 15_000 });
}

export function useEvaluatePaymentAuthorization() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: (documentId: string) => paymentAuthorizationApi.evaluate(documentId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payment-queue", ws] }),
    onError: (e) => toast.error(getErrorMessage(e, "Failed to re-evaluate payment authorization.")),
  });
}

export function useOverridePaymentBlock() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ documentId, reason }: { documentId: string; reason: string }) => paymentAuthorizationApi.override(documentId, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payment-queue", ws] });
      toast.success("Payment override recorded — the payment has been released.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Override failed.")),
  });
}

/** The identity a payment-instruction read was *issued* under. */
export interface PaymentInstructionsOrigin {
  principalId: string | null;
  workspaceId: string | null;
  workspaceEpoch: number;
  documentId: string;
  /** Monotonic counter; a new value means a new request actually left. */
  requestId: number;
  /** Epoch milliseconds at query initiation. */
  requestedAt: number;
}

interface PaymentInstructionsResult {
  rows: unknown;
  origin: PaymentInstructionsOrigin;
}

let paymentInstructionsRequestSeq = 0;

/**
 * Payment instructions for one document.
 *
 * The query captures the principal, workspace, epoch and document when the
 * request is *issued*, not when the answer arrives, and returns them with the
 * answer. A cached entry therefore keeps the identity of the request that
 * produced it: a delayed response or a cache hit from an earlier epoch can
 * never be stamped with whatever the screen shows now.
 */
export function usePaymentInstructions(documentId: string | null) {
  const { key, enabled } = useWorkspaceKey("payment-instructions", documentId ?? undefined);
  const query = useQuery<PaymentInstructionsResult>({
    queryKey: [...key, "origin"],
    queryFn: async () => {
      // Captured BEFORE the request leaves: this is the request origin.
      const state = useAppStore.getState();
      const origin: PaymentInstructionsOrigin = {
        principalId: state.user?.user_id ?? null,
        workspaceId: state.activeWorkspace?.id ?? null,
        workspaceEpoch: state.workspaceEpoch,
        documentId: documentId ?? "",
        requestId: ++paymentInstructionsRequestSeq,
        requestedAt: Date.now(),
      };
      const rows = await paymentInstructionsApi.listForDocument(documentId!);
      return { rows, origin };
    },
    enabled: enabled && !!documentId,
    staleTime: 15_000,
  });
  return {
    ...query,
    data: query.data?.rows as Awaited<ReturnType<typeof paymentInstructionsApi.listForDocument>> | undefined,
    /** The identity this exact answer was issued under, or null when there is none. */
    origin: query.data?.origin ?? null,
  };
}

export function usePaymentInstructionEvents(instructionId: string | null) {
  const { key, enabled } = useWorkspaceKey("payment-instruction-events", instructionId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => paymentInstructionsApi.listEvents(instructionId!),
    enabled: enabled && !!instructionId,
    staleTime: 10_000,
  });
}

export function useScheduleDocumentPayment() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({
      documentId,
      ...input
    }: {
      documentId: string;
      payment_method?: string | null;
      scheduled_date?: string | null;
      idempotency_key?: string | null;
    }) => paymentInstructionsApi.create(documentId, input),
    onSuccess: (_r, { documentId }) => {
      qc.invalidateQueries({ queryKey: ["payment-instructions", documentId, ws] });
      qc.invalidateQueries({ queryKey: ["payment-queue", ws] });
      toast.success("Payment approval workflow started.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to schedule payment.")),
  });
}

export function useCancelPaymentInstruction(documentId: string) {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ instructionId, reason }: { instructionId: string; reason: string }) =>
      paymentInstructionsApi.cancel(instructionId, reason),
    onSuccess: (_r, { instructionId }) => {
      qc.invalidateQueries({ queryKey: ["payment-instructions", documentId, ws] });
      qc.invalidateQueries({ queryKey: ["payment-instruction-events", instructionId, ws] });
      qc.invalidateQueries({ queryKey: ["payment-queue", ws] });
      toast.success("Payment instruction cancelled.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not cancel the payment instruction.")),
  });
}

export function useReconcilePaymentInstruction(documentId: string) {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: (instructionId: string) => paymentInstructionsApi.reconcile(instructionId),
    onSuccess: (_r, instructionId) => {
      qc.invalidateQueries({ queryKey: ["payment-instructions", documentId, ws] });
      qc.invalidateQueries({ queryKey: ["payment-instruction-events", instructionId, ws] });
      qc.invalidateQueries({ queryKey: ["payment-queue", ws] });
      toast.success("Provider status checked and reconciled.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not reconcile the payment instruction.")),
  });
}

export function useInvoiceComments(documentId: string | null) {
  const { key, enabled } = useWorkspaceKey("invoice-comments", documentId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => invoiceCommentsApi.list(documentId!),
    enabled: enabled && !!documentId,
    staleTime: 10_000,
  });
}

export function useAddInvoiceComment() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ documentId, body, mentionedUserIds }: { documentId: string; body: string; mentionedUserIds?: string[] }) =>
      invoiceCommentsApi.add(documentId, body, mentionedUserIds),
    onSuccess: (_r, { documentId }) => qc.invalidateQueries({ queryKey: ["invoice-comments", documentId, ws] }),
    onError: (e) => toast.error(getErrorMessage(e, "Failed to post comment.")),
  });
}

export function useVendorDocumentRequests(vendorId: string | null) {
  const { key, enabled } = useWorkspaceKey("vendor-document-requests", vendorId ?? undefined);
  return useQuery({
    queryKey: key,
    queryFn: () => vendorControlsApi.listRequests(vendorId!),
    enabled: enabled && !!vendorId,
    staleTime: 20_000,
  });
}

export function useRequestVendorDocument() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ vendorId, requestType }: { vendorId: string; requestType: VendorDocumentRequestType }) =>
      vendorControlsApi.requestDocument(vendorId, requestType),
    onSuccess: (_r, { vendorId }) => {
      qc.invalidateQueries({ queryKey: ["vendor-document-requests", vendorId, ws] });
      toast.success("Request sent to vendor.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to send request.")),
  });
}

export function useVerifyBankChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, approve, reason }: { requestId: string; approve: boolean; reason?: string }) =>
      vendorControlsApi.verifyBankChange(requestId, approve, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vendor-document-requests"] });
      toast.success("Bank-change decision recorded.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to record decision.")),
  });
}

export function useSetMemberApprovalLimits() {
  const qc = useQueryClient();
  const { ws } = useWorkspaceKey();
  return useMutation({
    mutationFn: ({ membershipId, payload }: { membershipId: string; payload: MemberApprovalLimits }) =>
      memberApprovalLimitsApi.set(membershipId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org-members", ws] });
      toast.success("Approval limits updated.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Failed to update approval limits.")),
  });
}


export function useVendorCredits(vendorId: string | null) {
  const { key, enabled } = useWorkspaceKey("vendor-credits", vendorId ?? undefined);
  return useQuery({ queryKey: key, queryFn: () => apDashboardApi.listVendorCredits(vendorId!), enabled: enabled && !!vendorId, staleTime: 20_000 });
}
export function useCreateVendorCredit(vendorId: string) {
  const qc = useQueryClient(); const { ws } = useWorkspaceKey();
  return useMutation({ mutationFn: (body: import("@/api/ap").VendorCreditCreate) => apDashboardApi.createVendorCredit(vendorId, body), onSuccess: () => { qc.invalidateQueries({ queryKey: ["vendor-credits", vendorId, ws] }); toast.success("Vendor credit created."); }, onError: (e) => toast.error(getErrorMessage(e, "Could not create vendor credit.")) });
}
export function useApplyVendorCredit(vendorId: string) {
  const qc = useQueryClient(); const { ws } = useWorkspaceKey();
  return useMutation({ mutationFn: (v: { creditId: string; document_id: string; amount: number }) => apDashboardApi.applyVendorCredit(v.creditId, { document_id: v.document_id, amount: v.amount }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["vendor-credits", vendorId, ws] }); qc.invalidateQueries({ queryKey: ["vendor-statement", vendorId, ws] }); toast.success("Credit applied to bill."); }, onError: (e) => toast.error(getErrorMessage(e, "Could not apply vendor credit.")) });
}
export function useCancelVendorCredit(vendorId: string) {
  const qc = useQueryClient(); const { ws } = useWorkspaceKey();
  return useMutation({ mutationFn: (v: { creditId: string; reason: string }) => apDashboardApi.cancelVendorCredit(v.creditId, v.reason), onSuccess: () => { qc.invalidateQueries({ queryKey: ["vendor-credits", vendorId, ws] }); toast.success("Vendor credit cancelled."); }, onError: (e) => toast.error(getErrorMessage(e, "Could not cancel vendor credit.")) });
}
