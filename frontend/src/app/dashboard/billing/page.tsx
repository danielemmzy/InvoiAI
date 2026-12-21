"use client";

// Billing & Usage — /dashboard/billing
// Layout transcribed from the approved Stitch frame `3c87f02a…`; the application
// chrome (rail, header, workspace identity) is owned by app/dashboard/layout.tsx.
// Plan cards render from GET /billing/plans (core/plan.py) so the numbers can
// never drift from what checkout actually charges.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import BillingStitch from "@/components/stitch/billing/BillingStitch";
import { useBilling, usePlanCatalog } from "@/hooks/useBilling";
import { useAppStore } from "@/store/useAppStore";
import { PageLoading } from "@/components/ui/PageState";

function BillingContent() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [annual, setAnnual] = useState(false);

  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);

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
  );
}

export default function BillingPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <BillingContent />
    </Suspense>
  );
}
