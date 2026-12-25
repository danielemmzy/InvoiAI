"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import {
  reconciliationReadApi,
  type CaseQuery,
  type CaseReviewRequest,
  type ReconciliationWorkflow,
  type ScopeQuery,
  type SourceValidationRequest,
} from "@/api/reconciliationRead";
import { useAppStore } from "@/store/useAppStore";

/**
 * Workspace-scoped reads against the canonical reconciliation contract.
 *
 * Reconciliation cases change when evidence arrives, not on a clock, so the poll
 * interval is bounded and slow. Every query is keyed by the active workspace so a
 * switch cannot render another organization's cases.
 */

const STALE_MS = 30_000;
const POLL_MS = 60_000;

export function useReconciliationCasesQuery(query: CaseQuery = {}) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "cases", ws, query],
    queryFn: () => reconciliationReadApi.cases(query),
    enabled: !!ws,
    staleTime: STALE_MS,
    refetchInterval: POLL_MS,
    retry: false,
  });
}

export function useReconciliationOverviewQuery(query: ScopeQuery = {}) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "overview", ws, query],
    queryFn: () => reconciliationReadApi.overview(query),
    enabled: !!ws,
    staleTime: STALE_MS,
    refetchInterval: POLL_MS,
    retry: false,
  });
}

export function useReconciliationCaseDetailQuery(caseId: string | null) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "case", ws, caseId],
    queryFn: () => reconciliationReadApi.caseDetail(caseId as string),
    enabled: !!ws && !!caseId,
    staleTime: STALE_MS,
    refetchInterval: POLL_MS,
    retry: false,
  });
}

export function useReconciliationCaseEvidenceQuery(caseId: string | null) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "case-evidence", ws, caseId],
    queryFn: () => reconciliationReadApi.caseEvidence(caseId as string),
    enabled: !!ws && !!caseId,
    staleTime: STALE_MS,
    retry: false,
  });
}

export function useReconciliationCaseHistoryQuery(caseId: string | null) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "case-history", ws, caseId],
    queryFn: () => reconciliationReadApi.caseHistory(caseId as string),
    enabled: !!ws && !!caseId,
    staleTime: STALE_MS,
    retry: false,
  });
}

export function useReconciliationSupplierSummaryQuery(supplierId: string | null, query: ScopeQuery = {}) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "supplier-summary", ws, supplierId, query],
    queryFn: () => reconciliationReadApi.supplierSummary(supplierId as string, query),
    enabled: !!ws && !!supplierId,
    staleTime: STALE_MS,
    retry: false,
  });
}

export function useReconciliationStatementsQuery(query: ScopeQuery = {}) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "statements", ws, query],
    queryFn: () => reconciliationReadApi.statements(query),
    enabled: !!ws,
    staleTime: STALE_MS,
    retry: false,
  });
}

export function useReconciliationCloseChecklistQuery(query: ScopeQuery = {}) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-v1", "close-checklist", ws, query],
    queryFn: () => reconciliationReadApi.closeChecklist(query),
    enabled: !!ws,
    staleTime: STALE_MS,
    retry: false,
  });
}

/**
 * Review validation is a read-only check: it is not persisted, not a lock and
 * grants no accounting authority. The mutation exists so the payload is sent
 * with an explicit `expected_version`; nothing on success is cached as a decision.
 */
export function useValidateReconciliationReviewMutation() {
  return useMutation({
    mutationFn: ({ caseId, body }: { caseId: string; body: CaseReviewRequest }) =>
      reconciliationReadApi.validateReview(caseId, body),
  });
}

export function useValidateReconciliationSourcesMutation() {
  return useMutation({
    mutationFn: (body: SourceValidationRequest) => reconciliationReadApi.validateSources(body),
  });
}

export const RECONCILIATION_WORKFLOW_IDS: ReconciliationWorkflow[] = [
  "supplier_advances",
  "credits_and_refunds",
  "delivery_vs_invoice",
  "statements_close",
];
