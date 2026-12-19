"use client";

import StitchShell from "@/components/stitch/StitchShell";
import AgingStitch from "@/components/stitch/reports/AgingStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";

/**
 * AP Reports & Aging route rendered on the verified Stitch shell.
 * Layouts transcribed from the approved Stitch frames:
 *  - AP Reports & Aging Insights
 *  - AP Reports – Empty Filtered Zero-State & Recovery
 *  - AP Reports – Export Aging Report & Audit Snapshot
 *  - AP Reports – Delinquency Risk & Overdue Stratification Deep-Dive
 *  - Mobile AP Aging – Outstanding Balance
 */
export default function AgingPage() {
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
      <AgingStitch />
    </StitchShell>
  );
}
