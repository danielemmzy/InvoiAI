"use client";

import { Suspense } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PurchaseOrderHubPage } from "@/components/supplier-procurement/PurchaseOrderHubPage";

export default function PurchaseOrdersPage() {
  return (
    <DashboardLayout>
      <Suspense fallback={<div className="sp-root"><main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)] p-10 text-center sp-body-md text-[#5D6886]">Loading purchase orders…</main></div>}>
        <PurchaseOrderHubPage />
      </Suspense>
    </DashboardLayout>
  );
}
