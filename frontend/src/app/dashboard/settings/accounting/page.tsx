"use client";

import StitchShell from "@/components/stitch/StitchShell";
import ChartOfAccountsStitch from "@/components/stitch/settings/ChartOfAccountsStitch";
import { useAPExceptionQueue, useAPSummary } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";

/**
 * General Settings → Chart of Accounts — /dashboard/settings/accounting
 * Rendered on the canonical Stitch shell; content transcribed from the approved
 * frame `291d30c7…`. The chart read/write contracts are unchanged from the
 * pre-Stitch page.
 */
export default function ChartOfAccountsSettingsPage() {
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  return (
    <StitchShell
      rail={240}
      counts={{
        invoices: summary.data?.total_invoices,
        exceptions: exceptions.data?.page.total,
        approvals: approvals.data?.length,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      workspace={{ name: workspace?.name ?? "Workspace", entity: displayEntity(workspace?.type) }}
      user={{ name: displayName(user?.email), role: displayRole(workspace?.role) }}
    >
      <ChartOfAccountsStitch />
    </StitchShell>
  );
}
