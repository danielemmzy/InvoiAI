"use client";

import { useParams } from "next/navigation";

import { ReconciliationCaseDetailView } from "@/components/reconciliation/ReconciliationReadViews";

export default function ReconciliationCaseDetailPage() {
  const params = useParams<{ caseId: string }>();
  const caseId = typeof params?.caseId === "string" ? decodeURIComponent(params.caseId) : "";
  if (!caseId) {
    return (
      <div className="p-8 text-sm text-[color:var(--ink-secondary)]">
        No reconciliation case was selected.
      </div>
    );
  }
  return <ReconciliationCaseDetailView caseId={caseId} />;
}
