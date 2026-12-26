"use client";

import { Suspense } from "react";
import { SupplierCreatePage } from "@/components/supplier-procurement/SupplierMasterPages";
import { PageLoading } from "@/components/ui/PageState";

export default function NewVendorPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SupplierCreatePage />
    </Suspense>
  );
}
