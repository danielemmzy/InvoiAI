"use client";

import { SriCasesBoard } from "@/components/reconciliation/SriFamilyBoards";

/**
 * SRI-01Q — All reconciliation cases.
 *
 * One case list across the four areas, with the contextual area filter. The
 * computed case detail read lives at `/dashboard/ap/reconciliation/cases/[caseId]`.
 */
export default function ReconciliationCasesPage() {
  return <SriCasesBoard />;
}
