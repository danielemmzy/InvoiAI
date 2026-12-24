"use client";

import { useQuery } from "@tanstack/react-query";

import { reconciliationCasesApi, type ReconciliationWorkflow } from "@/api/reconciliationCases";
import { useAppStore } from "@/store/useAppStore";

/** Workspace-scoped, bounded poll. Cases change on evidence arriving, not on a clock. */
export function useReconciliationCases(workflow: ReconciliationWorkflow) {
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  return useQuery({
    queryKey: ["reconciliation-cases", workflow, ws],
    queryFn: () => reconciliationCasesApi.list(workflow),
    enabled: !!ws,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
}
