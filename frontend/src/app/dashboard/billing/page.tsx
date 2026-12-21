"use client";

// Billing & Usage — /dashboard/billing
// Layout transcribed from the approved Stitch frame `3c87f02a…`.
// Plan cards render from GET /billing/plans (core/plan.py) so the numbers can
// never drift from what checkout actually charges.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import StitchShell from "@/components/stitch/StitchShell";
import BillingStitch from "@/components/stitch/billing/BillingStitch";
import { useBilling, usePlanCatalog } from "@/hooks/useBilling";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";
import { PageLoading } from "@/components/ui/PageState";

function BillingContent() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [annual, setAnnual] = useState(false);

  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);

  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  const {
    billing, isLoading: billingLoading, isError: billingError, refetch: refetchBilling,
    startCheckout, isCheckingOut, cancelSubscription, isCancelling,
  } = useBilling();
  const { data: plans, isLoading: plansLoading, refetch: refetchPlans } = usePlanCatalog();

  // Stripe returns here after a hosted checkout. The redirect is the only
  // signal we get: invalidate the authoritative reads instead of assuming the
  // upgrade landed from the query string alone.
  useEffect(() => {
    if (searchParams?.get("success") === "true") {
      const timer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["me"] });
        queryClient.invalidateQueries({ queryKey: ["billing"] });
      }, 2000);
      toast.success("Checkout completed. Refreshing your subscription…");
      return () => clearTimeout(timer);
    }
    if (searchParams?.get("cancelled") === "true") {
      toast.error("Checkout was cancelled. Nothing was charged.");
    }
  }, [searchParams, queryClient]);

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
      <BillingStitch
        billing={billing ?? null}
        plans={plans ?? []}
        workspaceId={workspace?.id}
        isLoading={billingLoading || plansLoading}
        isError={Boolean(billingError)}
        onRetry={() => {
          void refetchBilling();
          void refetchPlans();
        }}
        onUpgrade={startCheckout}
        isCheckingOut={isCheckingOut}
        onCancel={cancelSubscription}
        isCancelling={isCancelling}
        annual={annual}
        onAnnualChange={setAnnual}
        // The signed-in role comes from the workspace membership summary; the
        // backend's `billing:manage` grant is owned by "owner" only, so any
        // other role gets the read-only plan view (server still authoritative).
        canManageBilling={workspace?.role === "owner"}
      />
    </StitchShell>
  );
}

export default function BillingPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <BillingContent />
    </Suspense>
  );
}
