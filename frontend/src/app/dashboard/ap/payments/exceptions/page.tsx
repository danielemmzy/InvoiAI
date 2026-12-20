"use client";

import StitchShell from "@/components/stitch/StitchShell";
import PaymentExceptionsStitch from "@/components/stitch/payments/PaymentExceptionsStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";

/**
 * Banking Exceptions & Blocked Beneficiaries — approved Stitch frame
 * `505a9bcd…`. Kept as its own route because the frame is a distinct screen
 * (export-halt banner, triage cards, diagnostic table), not a tab of the
 * payment instruction queue.
 */
export default function PaymentExceptionsPage() {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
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
      user={{
        name: displayName(user?.email),
        role: displayRole(workspace?.role),
      }}
    >
      <PaymentExceptionsStitch />
    </StitchShell>
  );
}
