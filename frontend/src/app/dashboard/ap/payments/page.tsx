"use client";

import StitchShell from "@/components/stitch/StitchShell";
import PaymentsStitch from "@/components/stitch/payments/PaymentsStitch";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";

/**
 * Payments route rendered on the verified Stitch shell.
 * Layouts transcribed from the approved Stitch frames:
 *  - Payment Instructions & Manual Status Handoff
 *  - SEPA XML Export & Batch Modal / SEPA Compiling / SEPA Sanctions Exception
 *  - Record Banking Status Handoff
 *  - Import Remittance CSV Modal
 *  - Generated Batches Management
 *  - Banking Exceptions & Blocked Beneficiaries
 */
export default function PaymentsPage() {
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
      <PaymentsStitch />
    </StitchShell>
  );
}
