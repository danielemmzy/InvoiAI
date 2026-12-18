"use client";

import StitchShell from "@/components/stitch/StitchShell";
import WorkQueueStitch from "@/components/stitch/WorkQueueStitch";
import { useAPSummary, useAPExceptionQueue, useIntegrations } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";

/**
 * Work Queue route rendered on the verified Stitch shell.
 *
 * `/dashboard/work-queue?view=exceptions` still resolves to the queue;
 * the tab is selected inside the reference implementation so the approved
 * frame (Invoices) stays the default.
 */
export default function WorkQueuePage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();
  const integrations = useIntegrations();
  const erp = Array.isArray(integrations.data)
    ? integrations.data.find((i) => i.is_active)
    : undefined;

  const workspaceLabel = workspace?.name ?? "Workspace";
  const roleLabel = workspace?.role ? workspace.role.replace(/_/g, " ") : "AP Specialist";

  return (
    <StitchShell
      counts={{
        // The rail badge marks work that needs a human, so Work Queue counts the
        // actionable lanes (exceptions + pending approvals) rather than every
        // invoice ever received — matching the reference's information design.
        invoices:
          (exceptions.data?.page.total ?? 0) + (approvals.data?.length ?? 0) || undefined,
        exceptions: exceptions.data?.page.total,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      erpLabel={erp ? `${erp.provider ?? "ERP"} synced` : undefined}
      workspace={{ name: workspaceLabel, entity: workspace?.type === "personal" ? "Personal workspace" : "AP entity" }}
      user={{
        name: user?.email ? user.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist",
        role: roleLabel,
      }}
    >
      <WorkQueueStitch />
    </StitchShell>
  );
}
