"use client";

import { Suspense } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PurchaseOrderDetailPage } from "@/components/supplier-procurement/PurchaseOrderDetailPage";
import { PurchaseOrderLoadingState } from "@/components/supplier-procurement/PurchaseOrderStates";

export default function PurchaseOrderDetailRoute() {
  return (
    <DashboardLayout>
      <Suspense fallback={<div className="sp-root"><PurchaseOrderLoadingState /></div>}>
        <PurchaseOrderDetailPage />
      </Suspense>
    </DashboardLayout>
  );
}
