"use client";

import Link from "next/link";
import { useReconciliationOverview } from "@/hooks/useAP";
import {
  buildReconciliationOverview,
  reconciliationBucketAmountText,
} from "@/lib/reconciliationOverview";

/**
 * The Overview's reconciliation summary.
 *
 * Consumes the published read-only reconciliation contract (v1). Only the
 * summary lives here — the case, evidence, statement and close screens belong
 * to FreePi 2's family and are reached through the entry link.
 *
 * The contract never permits a financial action, and every bucket is
 * non-additive: the card renders one line per bucket with its per-currency
 * amounts, never a grand total, and states `Unavailable` where the backend has
 * no authoritative source instead of showing zero.
 */
export default function ReconciliationSummaryCard() {
  const query = useReconciliationOverview();
  const view = query.data === undefined ? null : buildReconciliationOverview(query.data);

  return (
    <section className="sk-card sk-attention-card" aria-label="Reconciliation summary">
      <div className="sk-chart-head">
        <div>
          <div className="sk-chart-title">Reconciliation summary</div>
          <div className="sk-chart-legend">Read-only · per currency, never combined</div>
        </div>
        <Link href="/dashboard/ap/reconciliation" className="sk-btn sk-btn--secondary">
          Open reconciliation
        </Link>
      </div>

      {query.isLoading ? (
        <div className="sk-skeleton" style={{ height: 96 }} />
      ) : query.isError ? (
        <div className="sk-chart-empty">Reconciliation summary could not be loaded.</div>
      ) : !view || !view.ok ? (
        <div className="sk-chart-empty">
          Reconciliation summary is unavailable{view && !view.ok ? ` — ${view.reason}` : ""}.
        </div>
      ) : (
        <>
          {view.buckets.map((bucket) => (
            <div className="sk-attention-row" key={bucket.id} data-bucket={bucket.id} data-state={bucket.state}>
              <div>
                <div className="sk-attention-title">{bucket.label}</div>
                <div className="sk-attention-sub">
                  {bucket.stateLabel}
                  {bucket.caseCount !== null ? ` · ${bucket.caseCount} case${bucket.caseCount === 1 ? "" : "s"}` : ""}
                  {bucket.unavailable && bucket.reason ? ` · ${bucket.reason}` : ""}
                </div>
              </div>
              <strong className="sk-attention-title">{reconciliationBucketAmountText(bucket)}</strong>
            </div>
          ))}
          <div className="sk-attention-sub">
            Estimates and recorded-but-unconfirmed amounts are not accruals. Nothing here applies a
            payment, creates a journal or closes a period; review validation is not a lock.
          </div>
        </>
      )}
    </section>
  );
}
