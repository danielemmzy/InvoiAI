"use client";

import { use } from "react";

import { SriDepositRequestBoard } from "@/components/reconciliation/SriCaseBoards";

export default function ReconciliationDepositRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SriDepositRequestBoard caseId={decodeURIComponent(id)} />;
}
