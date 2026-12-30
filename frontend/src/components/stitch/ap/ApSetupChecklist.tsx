"use client";

import Link from "next/link";
import { useApprovalReadiness } from "@/hooks/useApprovalsInsightsPO";
import { apSetupSteps } from "@/lib/approvalReadiness";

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
export function ApSetupChecklist({ isPaymentWorkspace = true }: { isPaymentWorkspace?: boolean }) {
  const readiness = useApprovalReadiness();
  const steps = apSetupSteps(readiness.data ?? null, { isPaymentWorkspace });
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
