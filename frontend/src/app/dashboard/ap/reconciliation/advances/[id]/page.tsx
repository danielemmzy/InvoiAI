"use client";

import { use } from "react";

import { SriAdvanceCaseBoard } from "@/components/reconciliation/SriCaseBoards";

export default function ReconciliationAdvanceCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SriAdvanceCaseBoard caseId={decodeURIComponent(id)} />;
}
