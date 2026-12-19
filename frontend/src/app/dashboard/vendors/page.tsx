"use client";

import { Suspense } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { SupplierDirectoryPage } from "@/components/supplier-procurement/SupplierDirectoryPage";

export default function VendorsPage() {
  return (
    <DashboardLayout>
      <Suspense fallback={<div className="sp-root"><main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)] p-10 text-center sp-body-md text-[#5D6886]">Loading suppliers…</main></div>}>
        <SupplierDirectoryPage />
      </Suspense>
    </DashboardLayout>
  );
}
