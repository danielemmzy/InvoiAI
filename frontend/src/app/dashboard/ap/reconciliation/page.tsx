"use client";

import { SriOverviewBoard } from "@/components/reconciliation/SriFamilyBoards";

/**
 * SRI-01 — Supplier reconciliation overview.
 *
 * The four reconciliation areas are read from the mounted read contract and are
 * never summed into one balance. The legacy FI-08 lane inbox that used to live
 * here is preserved at `/dashboard/ap/reconciliation/inbox`.
 */
export default function ReconciliationOverviewPage() {
  return <SriOverviewBoard />;
}
