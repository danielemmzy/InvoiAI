"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { PageLoading } from "@/components/ui/PageState";
import { SupplierProfilePage } from "@/components/supplier-procurement/SupplierProfilePage";

export default function VendorProfileRoute() {
  const params = useParams<{ vendorId: string }>();
  return (
    <>
      <Suspense fallback={<PageLoading />}>
        <SupplierProfilePage vendorId={String(params.vendorId || "")} />
      </Suspense>
    </>
  );
}
