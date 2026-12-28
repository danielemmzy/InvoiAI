"use client";

import { use } from "react";

import { SriComparisonCaseBoard } from "@/components/reconciliation/SriCaseBoards";

export default function ReconciliationStatementComparisonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SriComparisonCaseBoard caseId={decodeURIComponent(id)} />;
}
