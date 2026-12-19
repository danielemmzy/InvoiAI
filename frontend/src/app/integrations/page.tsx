"use client";

import "@/app/stitch-features.css";
import StitchShell from "@/components/stitch/StitchShell";
import IntegrationsStitch from "@/components/stitch/integrations/IntegrationsStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";

/**
 * Integrations & ERP Sync Hub rendered on the verified Stitch shell.
 * Layouts transcribed from the approved Stitch frames:
 *  - Accounting Integrations & ERP Sync Hub
 *  - Connect Provider Modal
 *  - Sync Error & Bill Recovery
 *  - Sync In Progress & Live Logs
 */
export default function IntegrationsPage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  return (
    <StitchShell
      counts={{ invoices: summary.data?.total_invoices, exceptions: exceptions.data?.page.total, approvals: approvals.data?.length }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      workspace={{ name: workspace?.name ?? "Workspace", entity: workspace?.type === "personal" ? "Personal workspace" : "AP entity" }}
      user={{ name: user?.email ? user.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist", role: workspace?.role ? workspace.role.replace(/_/g, " ") : "AP Specialist" }}
    >
      <IntegrationsStitch />
    </StitchShell>
  );
}
