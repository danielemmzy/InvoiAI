"use client";

import StitchShell from "@/components/stitch/StitchShell";
import SettingsHubStitch from "@/components/stitch/settings/SettingsHubStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";

/**
 * Settings hub route rendered on the verified Stitch shell.
 * Layout transcribed from the approved Stitch frame `a7cd9d04…`.
 *
 * The hub is navigation only: every tile points at a real, existing surface
 * (account/organization settings form, organization access, AP rules,
 * accounting, integrations, billing). The comprehensive settings form that
 * used to live on this route now lives at `/dashboard/settings/organization`.
 */
export default function SettingsPage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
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
      user={{
        name: displayName(user?.email),
        role: displayRole(workspace?.role),
      }}
    >
      <SettingsHubStitch />
    </StitchShell>
  );
}
