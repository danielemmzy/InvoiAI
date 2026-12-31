"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { apApi } from "@/api/ap";
import { useApprovalReadiness } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { apSetupSteps, readApprovalReadiness } from "@/lib/approvalReadiness";

/**
 * AP setup checklist — shown after a business workspace is created and whenever
 * the workspace still needs approval setup. It is driven only by the
 * authoritative `GET /api/v2/approvals/readiness` read: nothing is inferred from
 * a 403, and it disappears the moment the workspace is ready.
 *
 * A caller who can manage approval setup gets the exact rules area to open; a
 * caller who cannot is told who has to act instead of being handed a dead
 * control.
 */
export function ApSetupChecklist() {
  const readiness = useApprovalReadiness();
  // Payment setup is offered only where the workspace has an authoritative
  // payments capability — the caller's own `payments:authorize` grant — never
  // from an assumption that every workspace takes payments.
  const ws = useAppStore((s) => s.activeWorkspace?.id);
  const access = useQuery({
    queryKey: ["ap-action-access", ws],
    queryFn: apApi.actionAccess,
    enabled: !!ws,
    staleTime: 30_000,
    retry: false,
  });
  const paymentsEnabled = Array.isArray(access.data?.permissions)
    && access.data.permissions.includes("payments:authorize");
  // The same published-shape check the decision screen uses: a body that is
  // not the readiness contract is "not known", never "no rules configured".
  const parsedReadiness = readApprovalReadiness(readiness.data);
  const unreadable = !readiness.isLoading && !readiness.isError
    && readiness.data !== undefined && parsedReadiness === null;
  const steps = apSetupSteps(parsedReadiness, { paymentsEnabled });
  if (readiness.isLoading) {
    return (
      <section className="v3-section-card" aria-label="Accounts Payable setup">
        <h2 className="v3-chart-title">Checking Accounts Payable setup…</h2>
      </section>
    );
  }
  if (readiness.isError || unreadable) {
    return (
      <section className="v3-section-card" aria-label="Accounts Payable setup">
        <h2 className="v3-chart-title">Accounts Payable setup could not be checked</h2>
        <p className="sk-attention-sub">
          Ask a workspace owner or admin to confirm your access to approval settings.
        </p>
      </section>
    );
  }
  if (steps.length === 0) return null;

  return (
    <section className="v3-section-card" aria-label="Accounts Payable setup">
      <h2 className="v3-chart-title">Finish setting up Accounts Payable</h2>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
        {steps.map((step) => (
          <li key={step.key} className="sk-attention-row" data-setup-step={step.key}>
            <div>
              <div className="sk-attention-title">{step.title}</div>
              <div className="sk-attention-sub">{step.body}</div>
            </div>
            {step.href && step.actionLabel ? (
              <Link href={step.href} className="v3-btn v3-btn--primary">
                {step.actionLabel}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default ApSetupChecklist;
