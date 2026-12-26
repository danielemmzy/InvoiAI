"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { SupplierEditPage } from "@/components/supplier-procurement/SupplierMasterPages";
import { PageLoading } from "@/components/ui/PageState";

export default function EditVendorPage() {
  const params = useParams<{ vendorId: string }>();
  return (
    <Suspense fallback={<PageLoading />}>
      <SupplierEditPage vendorId={String(params.vendorId || "")} />
    </Suspense>
  );
}
