"use client";

import { useParams } from "next/navigation";

import { ReconciliationSupplierSummaryView } from "@/components/reconciliation/ReconciliationCloseViews";

export default function ReconciliationSupplierSummaryPage() {
  const params = useParams<{ supplierId: string }>();
  const supplierId = typeof params?.supplierId === "string" ? decodeURIComponent(params.supplierId) : "";
  if (!supplierId) {
    return (
      <div className="p-8 text-sm text-[color:var(--ink-secondary)]">
        No supplier was selected.
      </div>
    );
  }
  return <ReconciliationSupplierSummaryView supplierId={supplierId} />;
}
