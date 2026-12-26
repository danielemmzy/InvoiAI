"use client";

import { Suspense } from "react";
import { PurchaseOrderCreatePage } from "@/components/supplier-procurement/PurchaseOrderCreatePage";
import { PageLoading } from "@/components/ui/PageState";

export default function NewPurchaseOrderRoute() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PurchaseOrderCreatePage />
    </Suspense>
  );
}
