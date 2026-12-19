"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageLoading } from "@/components/ui/PageState";
import { SupplierProfilePage } from "@/components/supplier-procurement/SupplierProfilePage";

export default function VendorProfileRoute() {
  const params = useParams<{ vendorId: string }>();
  return (
    <DashboardLayout>
      <Suspense fallback={<PageLoading />}>
        <SupplierProfilePage vendorId={String(params.vendorId || "")} />
      </Suspense>
    </DashboardLayout>
  );
}
