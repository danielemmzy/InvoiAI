"use client";

import StitchShell from "@/components/stitch/StitchShell";
import TeamAccessStitch from "@/components/stitch/team/TeamAccessStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";

/**
 * Team, Access & Approval Groups — /dashboard/settings/organization-access
 * Rendered on the verified Stitch shell. Layout transcribed from the approved
 * frames `3a22831e…`, `9ebbbbb5…`, invite modal `80ded284…` and delegation
 * drawer `f5eb939c…`.
 *
 * Every list, limit and status on the screen is read from the organization and
 * member contracts; the component states plainly where the contract has no
 * answer (approval pools, per-member MFA, access audit log) instead of drawing
 * an enterprise prototype's illustrative values.
 */
export default function OrganizationAccessPage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  return (
    <StitchShell
      rail={288}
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
      <TeamAccessStitch />
    </StitchShell>
  );
}
