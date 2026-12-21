"use client";

import StitchShell from "@/components/stitch/StitchShell";
import InsightsStitch from "@/components/stitch/reports/InsightsStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";

/**
 * AP Insights route rendered on the verified Stitch shell.
 * Layouts transcribed from the approved Stitch frames:
 *  - AP Insights - Loading & Generating Insights
 *  - AP Insights - Empty & Dismissed State
 *  - AP Insights - Load Failure & Retry State
 *  - Mobile AP Insights
 */
export default function InsightsPage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  return (
    <StitchShell
      rail={240}
      counts={{ invoices: summary.data?.total_invoices, exceptions: exceptions.data?.page.total, approvals: approvals.data?.length }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      workspace={{ name: workspace?.name ?? "Workspace", entity: workspace?.type === "personal" ? "Personal workspace" : "AP entity" }}
      user={{ name: user?.email ? user.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist", role: workspace?.role ? workspace.role.replace(/_/g, " ") : "AP Specialist" }}
    >
      <InsightsStitch />
    </StitchShell>
  );
}
