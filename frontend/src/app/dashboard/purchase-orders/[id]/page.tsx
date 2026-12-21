"use client";

import { Suspense } from "react";
import { PurchaseOrderDetailPage } from "@/components/supplier-procurement/PurchaseOrderDetailPage";
import { PurchaseOrderLoadingState } from "@/components/supplier-procurement/PurchaseOrderStates";

export default function PurchaseOrderDetailRoute() {
  return (
    <>
      <Suspense fallback={<div className="sp-root"><PurchaseOrderLoadingState /></div>}>
        <PurchaseOrderDetailPage />
      </Suspense>
    </>
  );
}
