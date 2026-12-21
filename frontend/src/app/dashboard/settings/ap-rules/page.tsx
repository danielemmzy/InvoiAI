"use client";

import StitchShell from "@/components/stitch/StitchShell";
import APRulesStitch from "@/components/stitch/settings/APRulesStitch";
import { useAPExceptionQueue, useAPSummary } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";

/**
 * AP rules and approval limits — /dashboard/settings/ap-rules
 * Rendered on the verified Stitch shell; layout transcribed from the approved
 * frame `58dc1bc1…`.
 */
export default function ApRulesSettingsPage() {
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  return (
    <StitchShell
      counts={{
        invoices: summary.data?.total_invoices,
        exceptions: exceptions.data?.page.total,
        approvals: approvals.data?.length,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      workspace={{ name: workspace?.name ?? "Workspace", entity: displayEntity(workspace?.type) }}
      user={{ name: displayName(user?.email), role: displayRole(workspace?.role) }}
    >
      <APRulesStitch />
    </StitchShell>
  );
}
