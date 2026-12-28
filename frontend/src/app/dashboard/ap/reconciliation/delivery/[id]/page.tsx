"use client";

import { use } from "react";

import { SriDiscrepancyCaseBoard } from "@/components/reconciliation/SriCaseBoards";

export default function ReconciliationDiscrepancyCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SriDiscrepancyCaseBoard caseId={decodeURIComponent(id)} />;
}
