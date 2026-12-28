"use client";

import { use } from "react";

import { SriCreditCaseBoard } from "@/components/reconciliation/SriCaseBoards";

export default function ReconciliationCreditCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SriCreditCaseBoard caseId={decodeURIComponent(id)} />;
}
