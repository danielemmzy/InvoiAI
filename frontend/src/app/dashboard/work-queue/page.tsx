"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import StitchShell from "@/components/stitch/StitchShell";
import WorkQueueStitch from "@/components/stitch/WorkQueueStitch";
import { useAPSummary, useAPExceptionQueue, useIntegrations } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";

/**
 * Work Queue — reference screen on the verified Stitch shell.
 *
 * Deep links preserved: `?view=invoices|exceptions|approvals` selects the tab
 * and `?q=` seeds the search, so existing Work Queue entry points keep working.
 * The view parameters are read inside a Suspense boundary so the route can be
 * statically prerendered in a production build.
 */
function WorkQueueRoute() {
  const params = useSearchParams();
  return (
    <WorkQueueStitch
      initialView={params.get("view") ?? undefined}
      initialSearch={params.get("q") ?? undefined}
    />
  );
}

export default function WorkQueuePage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();
  const integrations = useIntegrations();
  const erp = Array.isArray(integrations.data) ? integrations.data.find((i) => i.is_active) : undefined;

  const workspaceLabel = workspace?.name ?? "Workspace";
  const roleLabel = workspace?.role ? workspace.role.replace(/_/g, " ") : "AP Specialist";

  return (
    <StitchShell
      counts={{
        // The rail badge marks work that needs a human, so Work Queue counts the
        // actionable lanes (exceptions + pending approvals) rather than every
        // invoice ever received — matching the reference's information design.
        invoices: (exceptions.data?.page.total ?? 0) + (approvals.data?.length ?? 0) || undefined,
        exceptions: exceptions.data?.page.total,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      // Mobile header pill, worded exactly as the approved frame (`b82bcae9…`).
      // It renders only when the workspace reports an active ERP connection —
      // the integrations contract carries `is_active` and no last-sync status,
      // so the pill states the connection, never a completed sync result.
      erpLabel={erp ? "ERP Synced" : undefined}
      workspace={{ name: workspaceLabel, entity: workspace?.type === "personal" ? "Personal workspace" : "AP entity" }}
      user={{
        name: user?.email ? user.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist",
        role: roleLabel,
      }}
    >
      <Suspense fallback={<div className="sk-canvas"><div className="sk-skeleton" style={{ height: 240 }} /></div>}>
        <WorkQueueRoute />
      </Suspense>
    </StitchShell>
  );
}
