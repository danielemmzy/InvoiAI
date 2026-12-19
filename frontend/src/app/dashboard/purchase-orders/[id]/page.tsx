"use client";

import { Suspense } from "react";
import StitchShell from "@/components/stitch/StitchShell";
import { PurchaseOrderDetailPage } from "@/components/supplier-procurement/PurchaseOrderDetailPage";
import { PurchaseOrderLoadingState } from "@/components/supplier-procurement/PurchaseOrderStates";
import { useAPSummary, useAPExceptionQueue, useIntegrations } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";

/**
 * Purchase Order Detail — canonical shared-shell integration pilot.
 *
 * The page composes the same StitchShell (Sidebar, TopBar, MobileHeader,
 * MobileNavDrawer, MobileBottomNav) as Work Queue; all supplier/procurement
 * data hooks, permissions and PurchaseOrderDetailPage content stay unchanged.
 * The page owns its 24px reference padding (main p-6), so the shared
 * .sk-canvas wrapper resets its own padding instead of adding a second inset.
 */
function PurchaseOrderShell({ children }: { children: React.ReactNode }) {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();
  const integrations = useIntegrations();
  const erp = Array.isArray(integrations.data) ? integrations.data.find((entry) => entry.is_active) : undefined;
  const workspaceLabel = workspace?.name ?? "Workspace";
  const roleLabel = workspace?.role ? workspace.role.replace(/_/g, " ") : "AP Specialist";

  return (
    <StitchShell
      counts={{
        // Match Work Queue: the Work Queue badge counts actionable lanes.
        invoices: (exceptions.data?.page.total ?? 0) + (approvals.data?.length ?? 0) || undefined,
        exceptions: exceptions.data?.page.total,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      erpLabel={erp ? `${erp.provider ?? "ERP"} synced` : undefined}
      workspace={{
        name: workspaceLabel,
        entity: workspace?.type === "personal" ? "Personal workspace" : "AP entity",
      }}
      user={{
        name: user?.email ? user.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist",
        role: roleLabel,
      }}
    >
      {children}
    </StitchShell>
  );
}

export default function PurchaseOrderDetailRoute() {
  return (
    <PurchaseOrderShell>
      <div className="sk-canvas sp-pilot-canvas">
        <Suspense fallback={<div className="sp-root"><PurchaseOrderLoadingState /></div>}>
          <PurchaseOrderDetailPage />
        </Suspense>
      </div>
    </PurchaseOrderShell>
  );
}
