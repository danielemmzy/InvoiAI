"use client";

// Invoice intake and email forwarding settings — /dashboard/settings/intake
// Approved Stitch frame: 7a5a84fc (Security Policies & Ingestion).
import { Suspense } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageLoading } from "@/components/ui/PageState";
import IntakeSecuritySettings from "@/components/documents/IntakeSecuritySettings";

export default function IntakeSettingsPage() {
  return (
    <DashboardLayout>
      <Suspense fallback={<PageLoading />}>
        <IntakeSecuritySettings />
      </Suspense>
    </DashboardLayout>
  );
}
