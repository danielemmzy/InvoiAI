"use client";

// Billing & Usage — /dashboard/billing
// Layout transcribed from the approved Stitch frame `3c87f02a…`; the application
// chrome (rail, header, workspace identity) is owned by app/dashboard/layout.tsx.
// Plan cards render from GET /billing/plans (core/plan.py) so the numbers can
// never drift from what checkout actually charges.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import BillingStitch from "@/components/stitch/billing/BillingStitch";
import { useBilling, usePlanCatalog } from "@/hooks/useBilling";
import { settingsApi } from "@/api/settings";
import { useAppStore } from "@/store/useAppStore";
import { PageLoading } from "@/components/ui/PageState";

function BillingContent() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [annual, setAnnual] = useState(false);

  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);

  const {
    billing, isLoading: billingLoading, isError: billingError, error: billingErrorObject,
    refetch: refetchBilling, startCheckout, isCheckingOut, cancelSubscription, isCancelling,
  } = useBilling();
  const { data: plans, isLoading: plansLoading, refetch: refetchPlans } = usePlanCatalog();

  // Checkout is gated on the authoritative permission list, not on a local role
  // guess: until `billing:manage` is confirmed the upgrade control is refused and
  // the handler below refuses again before any request reaches the provider.
  const permissionsQuery = useQuery({
    queryKey: ["organization-settings", workspace?.id],
    queryFn: settingsApi.get,
    enabled: Boolean(workspace?.id),
    staleTime: 60_000,
    retry: false,
  });
  const permissions = Array.isArray(permissionsQuery.data?.permissions)
    ? permissionsQuery.data.permissions
    : null;
  const canManageBilling = Boolean(permissions?.some((p) => p === "billing:manage" || p === "*"));

  const denied = (billingErrorObject as { response?: { status?: number } } | null)?.response?.status === 403;

  const attemptCheckout: typeof startCheckout = (plan, annual) => {
    if (!canManageBilling) {
      toast.error("Your role cannot change the subscription plan.");
      return;
    }
    startCheckout(plan, annual);
  };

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
    isDenied={denied}
    onRetry={() => {
      void refetchBilling();
      void refetchPlans();
    }}
    onUpgrade={attemptCheckout}
    isCheckingOut={isCheckingOut}
    onCancel={cancelSubscription}
    isCancelling={isCancelling}
    annual={annual}
    onAnnualChange={setAnnual}
    // Authority comes from the organization permission list (`billing:manage`),
    // never from a local role guess; the server still authorises every mutation.
    canManageBilling={canManageBilling}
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
