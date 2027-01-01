"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { approvalsApi } from "@/api/approvals";
import { apApi, apDashboardApi } from "@/api/ap";
import { insightsApi } from "@/api/insights";
import { purchaseOrdersApi, type PurchaseOrderFilters, type PurchaseOrderRow } from "@/api/purchase-orders";
import { getErrorMessage } from "@/api/client";
import { collectPurchaseOrderPages } from "@/lib/purchaseOrderPages";
import { isPurchaseOrderQuery } from "@/lib/purchaseOrderQueries";
import { useAppStore } from "@/store/useAppStore";

/**
 * Refreshes every purchase-order cache in the active workspace. Any mutation that can move a PO
 * amount, receipt status, received/outstanding quantity or PO status must call this so the
 * workspace aggregates in the Purchase Order Hub cannot go stale.
 */
function invalidatePurchaseOrders(qc: ReturnType<typeof useQueryClient>, workspace: string | undefined) {
  void qc.invalidateQueries({ predicate: (query) => isPurchaseOrderQuery(query.queryKey, workspace) });
}

/* ── Approvals ─────────────────────────────────────────────── */

/**
 * AP approval readiness. Read-only and advisory: it shapes what the screen may
 * say and offer, and never decides that a particular invoice can be approved.
 */
export function useApprovalReadiness(enabled = true) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["approval-readiness", ws],
    queryFn: approvalsApi.readiness,
    enabled: !!ws && enabled,
    staleTime: 10_000,
    retry: false,
  });
}

export function usePendingApprovals(enabled = true) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["approvals-pending", ws],
    queryFn: approvalsApi.listPending,
    enabled: !!ws && enabled,
    staleTime: 15_000,
  });
}

export function useOverdueApprovals(enabled = true) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["approvals-overdue", ws],
    queryFn: approvalsApi.listOverdue,
    enabled: !!ws && enabled,
    staleTime: 30_000,
  });
}

export function useDecideApproval() {
  const qc = useQueryClient();
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useMutation({
    mutationFn: ({ stepId, decision, comment, attemptId }: { stepId: string; documentId: string; decision: "approved" | "rejected"; comment?: string; attemptId?: string }) =>
      approvalsApi.decide(stepId, decision, comment, attemptId),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["approvals-pending", ws] });
      qc.invalidateQueries({ queryKey: ["approvals-overdue", ws] });
      qc.invalidateQueries({ queryKey: ["approval-readiness", ws] });
      qc.invalidateQueries({ queryKey: ["approval-history", vars.documentId, ws] });
      qc.invalidateQueries({ queryKey: ["ap-status", vars.documentId, ws] });
      qc.invalidateQueries({ queryKey: ["ap-invoices", ws] });
      qc.invalidateQueries({ queryKey: ["ap-summary", ws] });
      toast.success(vars.decision === "approved" ? "Approved." : "Rejected.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not record that decision.")),
  });
}

export function useApprovalHistory(documentId: string | null) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["approval-history", documentId, ws],
    queryFn: () => approvalsApi.getHistory(documentId!),
    enabled: !!ws && !!documentId,
    staleTime: 15_000,
  });
}

/* ── Insights ──────────────────────────────────────────────── */

export function useInsights() {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["insights", ws],
    queryFn: insightsApi.list,
    enabled: !!ws,
    staleTime: 60_000,
  });
}

export function useGenerateInsights() {
  const qc = useQueryClient();
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useMutation({
    mutationFn: insightsApi.generate,
    onSuccess: (fresh) => {
      qc.setQueryData(["insights", ws], fresh);
      toast.success(fresh.length ? `${fresh.length} new insight${fresh.length > 1 ? "s" : ""} found.` : "Nothing new to flag right now.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not run the insight scan.")),
  });
}

export function useDismissInsight() {
  const qc = useQueryClient();
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useMutation({
    mutationFn: insightsApi.dismiss,
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ["insights", ws] });
      const prev = qc.getQueryData(["insights", ws]);
      qc.setQueryData(["insights", ws], (old: { id: string }[] | undefined) => old?.filter((i) => i.id !== id));
      return { prev };
    },
    onError: (e, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(["insights", ws], ctx.prev);
      toast.error(getErrorMessage(e, "Could not dismiss that insight."));
    },
  });
}

/* ── Purchase orders ───────────────────────────────────────── */

export function usePurchaseOrders(filters?: PurchaseOrderFilters) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["purchase-orders", ws, JSON.stringify(filters ?? {})],
    queryFn: () => purchaseOrdersApi.list(filters),
    enabled: !!ws,
    staleTime: 30_000,
  });
}

const PO_PAGE_SIZE = 200;
/** Backend caps `limit` at 200; workspace totals need every page, bounded to avoid runaway loops. */
const PO_MAX_PAGES = 10;

export interface WorkspacePurchaseOrders {
  /** Unique purchase orders, de-duplicated by authoritative id. */
  items: PurchaseOrderRow[];
  /** Workspace total last reported by the backend. */
  total: number;
  /** Rows returned across all requests, before de-duplication. */
  rawRows: number;
  /** True only when one unchanged total was reported and that many unique POs were loaded. */
  complete: boolean;
  /** Why coverage is not complete; `null` when it is. */
  incompleteReason: string | null;
}

export function useWorkspacePurchaseOrders() {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["purchase-orders-all", ws],
    // The key is workspace scoped, and `signal` cancels outstanding pages when this query is
    // cancelled or the workspace changes, so a delayed answer cannot land in another workspace.
    queryFn: ({ signal }): Promise<WorkspacePurchaseOrders> =>
      collectPurchaseOrderPages(
        async (offset, limit) => {
          const page = await purchaseOrdersApi.list({ limit, offset }, signal);
          return { items: page.items, total: page.total };
        },
        { pageSize: PO_PAGE_SIZE, maxPages: PO_MAX_PAGES },
      ),
    enabled: !!ws,
    staleTime: 30_000,
  });
}

export function usePurchaseOrder(purchaseOrderId: string | null) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["purchase-order-detail", purchaseOrderId, ws],
    queryFn: () => purchaseOrdersApi.get(purchaseOrderId!),
    enabled: !!ws && !!purchaseOrderId,
    staleTime: 30_000,
  });
}

export function usePurchaseOrderReceipts(purchaseOrderId: string | null, enabled = true) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["purchase-order-receipts", purchaseOrderId, ws],
    queryFn: () => apApi.listMatchingReceipts(purchaseOrderId!),
    enabled: !!ws && !!purchaseOrderId && enabled,
    staleTime: 30_000,
  });
}

/**
 * Purchase-order detail and receipt evidence for a list of orders, so a register can state
 * received progress from goods-receipt evidence instead of from invoice matching. The keys
 * match `usePurchaseOrder` and `usePurchaseOrderReceipts`, so the two share cache entries.
 */
export function usePurchaseOrderDetails(ids: string[]) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ["purchase-order-detail", id, ws],
      queryFn: () => purchaseOrdersApi.get(id),
      enabled: !!ws && !!id,
      staleTime: 30_000,
    })),
  });
}

export function usePurchaseOrderReceiptLists(ids: string[]) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ["purchase-order-receipts", id, ws],
      queryFn: () => apApi.listMatchingReceipts(id),
      enabled: !!ws && !!id,
      staleTime: 30_000,
    })),
  });
}

/**
 * Creates a purchase order through the existing `POST /purchase-orders` contract.
 * Nothing is optimistic: the registers only move after the mutation resolves.
 */
export function useCreatePurchaseOrder() {
  const qc = useQueryClient();
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useMutation({
    mutationFn: (input: {
      po_number: string;
      vendor_id?: string | null;
      amount: number;
      currency: string;
      description?: string | null;
      issued_date?: string | null;
      expiry_date?: string | null;
    }) => purchaseOrdersApi.create(input),
    onSuccess: () => {
      invalidatePurchaseOrders(qc, ws);
      toast.success("Purchase order created.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not create this purchase order.")),
  });
}

export function useCreateGoodsReceipt() {
  const qc = useQueryClient();
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useMutation({
    mutationFn: (body: import("@/api/ap").GoodsReceiptCreateInput) => apDashboardApi.createGoodsReceipt(body),
    // Only after the mutation actually resolved: a failed or uncertain receipt must not move a
    // financial figure, so nothing here is optimistic.
    onSuccess: () => {
      invalidatePurchaseOrders(qc, ws);
      toast.success("Goods receipt recorded.");
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not record this goods receipt.")),
  });
}
