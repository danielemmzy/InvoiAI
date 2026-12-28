"use client";
// FI-08 — financial reconciliation inbox — /dashboard/ap/reconciliation/inbox
//
// Read-only by design. Each row is evidence, not an action: it says what is verified, what evidence is
// missing, what conflicts and what is unresolved, and it carries a persistent discrepancy key a reviewer
// can cite. There is deliberately no resolve, retry or execute control here — resolution belongs to the
// authenticated evidence paths, and a button on a read-only inbox is how a reconciliation becomes a
// shortcut to closing a finding that was never examined.
//
// Composition: Kevin's Consistent Customer Desktop p15 — eyebrow, title, note, the header controls, two
// authoritative count cards, the Breakdown card that carries every lane's own counts, and the evidence
// table. The frame's "Review"/"Retry" pills are rendered here as the supported lane filter and the read
// refresh; nothing on this page settles, releases, retries or executes a payment.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CircleSlash, Loader2, RefreshCw } from "lucide-react";
import { useReconciliationInbox } from "@/hooks/useAP";
import type {
  DiscrepancyKind,
  ReconciliationItem,
  ReconciliationLane,
  ReconciliationLaneName,
} from "@/api/reconciliation";
import PageHeading from "@/components/stitch/PageHeading";
import { money as formatMoney } from "@/lib/money";
import styles from "../ReconciliationPage.module.css";

const LANE_LABEL: Record<ReconciliationLaneName, string> = {
  stripe_billing: "Stripe billing",
  erp: "QuickBooks / Xero",
  ap_payments: "AP payments",
};

const KIND_META: Record<DiscrepancyKind, { label: string; tone: string }> = {
  verified: { label: "Verified", tone: "ok" },
  missing_evidence: { label: "Missing evidence", tone: "warn" },
  conflicting: { label: "Conflicting", tone: "error" },
  unresolved_effect: { label: "Unresolved effect", tone: "error" },
  held_reservation: { label: "Held reservation", tone: "warn" },
};

const KIND_ORDER: DiscrepancyKind[] = [
  "unresolved_effect",
  "conflicting",
  "missing_evidence",
  "held_reservation",
  "verified",
];

/** The kinds that mean "not finished" — verified rows are evidence, not a finding. */
const OPEN_KINDS: DiscrepancyKind[] = ["unresolved_effect", "conflicting", "missing_evidence", "held_reservation"];

function money(amount: string | number | null | undefined, currency?: string | null) {
  return formatMoney(amount, currency);
}

function freshness(observedAt?: string | null, now?: number | null) {
  if (!observedAt || now == null) return "unknown";
  const observed = new Date(observedAt).getTime();
  if (Number.isNaN(observed)) return "unknown";
  const seconds = Math.max(0, Math.round((now - observed) / 1000));
  if (seconds < 120) return `${seconds}s ago`;
  if (seconds < 7200) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function KindPill({ kind }: { kind: DiscrepancyKind }) {
  const meta = KIND_META[kind] ?? KIND_META.missing_evidence;
  return (
    <span className={`sk-badge sk-badge--${meta.tone}`}>
      {meta.label}
    </span>
  );
}

/**
 * Sums one set of kinds across the lanes that actually answered.
 *
 * A lane that could not be read contributes nothing, so the total is reported
 * as partial rather than as a complete workspace count: an unavailable lane is
 * not a zero. With no readable lane at all the answer is "unknown", never 0.
 */
function sumKinds(
  lanes: ReconciliationLane[],
  kinds: DiscrepancyKind[],
): { value: number | null; partial: boolean } {
  const readable = lanes.filter((lane) => lane.status !== "unavailable");
  if (readable.length === 0) return { value: null, partial: true };
  let partial = readable.length !== lanes.length;
  let value = 0;
  for (const lane of readable) {
    if (lane.counts_status === "unavailable" || !lane.counts) {
      partial = true;
      continue;
    }
    for (const kind of kinds) {
      const entry = lane.counts[kind];
      if (typeof entry === "number" && Number.isFinite(entry)) value += entry;
      else partial = true;
    }
  }
  return { value, partial };
}

export default function ReconciliationInboxPage() {
  const [lane, setLane] = useState<ReconciliationLaneName | undefined>(undefined);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  const { data, isLoading, isError, error, isFetching, refetch } = useReconciliationInbox(lane);

  const laneList = Array.isArray(data?.lanes) ? data!.lanes : [];
  const sorted = useMemo(
    () =>
      [...(data?.items ?? [])].sort(
        (a: ReconciliationItem, b: ReconciliationItem) =>
          KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
      ),
    [data?.items],
  );

  const openFindings = sumKinds(laneList, OPEN_KINDS);
  const against = sumKinds(laneList, ["conflicting", "unresolved_effect"]);
  const unavailableLanes = laneList.filter((entry) => entry.status === "unavailable").length;

  return (
    <div className="sk-canvas sk-canvas--wq">
      {/* One shared alert for an answer that is a 200 but not the contract: it is
          neither an empty inbox nor a reconciled one. Rendered once so the alert
          role is not duplicated across the desktop and phone compositions. */}
      {data !== undefined && !Array.isArray(data?.lanes) ? (
        <div className="sk-card" role="alert">
          <div className="sk-state">
            <div className="sk-state-icon sk-state-icon--error">
              <CircleSlash size={20} aria-hidden="true" />
            </div>
            <div className="sk-state-title">The inbox answer could not be read.</div>
            <div className="sk-state-body">
              The response did not contain the lane evidence this page requires. No evidence was observed,
              and nothing here says anything reconciles.
            </div>
            <button type="button" className="sk-btn sk-btn--primary" onClick={() => void refetch()}>
              <span className="sk-i sk-i-16">refresh</span>
              Try again
            </button>
          </div>
        </div>
      ) : null}

      {/* ── Desktop composition ─────────────────────────────── */}
      <div className="sk-desktop-only">
        <PageHeading
          eyebrow="ACCOUNTS PAYABLE"
          title="AP reconciliation"
          note="Distinguish opportunities to reconcile from errors reading reconciliation data."
          actions={
            <div className={styles.controls}>
              <Link href="/dashboard/ap/reconciliation/cases" className="sk-btn sk-btn--secondary">
                Supplier cases
              </Link>
              <Link href="/dashboard/ap/reconciliation/statements" className="sk-btn sk-btn--secondary">
                Statements
              </Link>
              <Link href="/dashboard/ap/reconciliation/close" className="sk-btn sk-btn--secondary">
                Close checklist
              </Link>
              <div className="sk-field sk-field--select">
                <select
                  id="reconciliation-lane-filter-desktop"
                  aria-label="Lane"
                  value={lane ?? ""}
                  onChange={(event) =>
                    setLane((event.target.value || undefined) as ReconciliationLaneName | undefined)
                  }
                >
                  <option value="">All lanes</option>
                  <option value="stripe_billing">Stripe billing</option>
                  <option value="erp">QuickBooks / Xero</option>
                  <option value="ap_payments">AP payments</option>
                </select>
                <span className="sk-i sk-select-caret">expand_more</span>
              </div>
              <button
                type="button"
                className="sk-btn sk-btn--primary"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                {isFetching ? (
                  <Loader2 className="spin" size={14} aria-hidden="true" />
                ) : (
                  <RefreshCw size={14} aria-hidden="true" />
                )}
                {isFetching ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          }
        />

        <div className="sk-kpis" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Open findings</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{openFindings.value == null ? "—" : openFindings.value}</span>
                </div>
              </div>
              <div className="sk-kpi-icon">
                <span className="sk-i">rule</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>
                {openFindings.partial ? "Partial — a lane could not be read" : "Current workspace"}
              </span>
            </div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Conflicting or unresolved</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{against.value == null ? "—" : against.value}</span>
                </div>
              </div>
              <div
                className="sk-kpi-icon"
                style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}
              >
                <span className="sk-i">report</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>{against.partial ? "Partial — a lane could not be read" : "Not ready for approval"}</span>
            </div>
          </div>
        </div>

        <div className="sk-wq-row">
          <section className="sk-card" aria-label="Breakdown">
            <div className="sk-chart-head">
              <div className="sk-chart-title">Breakdown</div>
            </div>
            {isLoading ? (
              <div className="sk-skeleton" style={{ height: 96, marginTop: 10 }} />
            ) : isError ? (
              <div className="sk-chart-empty">Lane evidence could not be read.</div>
            ) : laneList.length === 0 ? (
              <div className="sk-chart-empty">No lane evidence was returned.</div>
            ) : (
              <div>
                {laneList.map((entry) => {
                  const unavailable = entry.status === "unavailable";
                  const countsUnavailable = !unavailable && entry.counts_status === "unavailable";
                  return (
                    <div key={entry.lane} className={styles.breakdownRow}>
                      <div className={styles.breakdownText}>
                        <div className={styles.breakdownTitle}>
                          {LANE_LABEL[entry.lane] ?? entry.lane}
                          {unavailable ? (
                            <>
                              {" "}
                              <span className="sk-badge sk-badge--error">Unavailable</span>
                            </>
                          ) : null}
                        </div>
                        {unavailable ? (
                          <div className={styles.breakdownSub}>
                            Could not be read ({entry.reason ?? "unknown reason"}), so it is reported as
                            unavailable rather than empty: no evidence was observed, which is not the same as
                            no evidence existing.
                          </div>
                        ) : countsUnavailable ? (
                          <div className={styles.breakdownSub}>
                            The aggregate counts could not be obtained inside the deadline, so they are reported
                            as unavailable rather than as zeros.
                          </div>
                        ) : (
                          <>
                            <div className={styles.breakdownSub}>
                              {entry.items} item{entry.items === 1 ? "" : "s"} · observed{" "}
                              {freshness(entry.observed_at, now)}
                            </div>
                            <dl className={styles.laneCounts}>
                              {KIND_ORDER.map((kind) => (
                                <div key={kind}>
                                  <dt>{KIND_META[kind].label}</dt>
                                  <dd>{entry.counts?.[kind] ?? "—"}</dd>
                                </div>
                              ))}
                            </dl>
                            {entry.has_more ? (
                              <div className={styles.breakdownSub} role="status">
                                More matching records exist than this page shows. An item absent from the list
                                is not therefore reconciled.
                              </div>
                            ) : null}
                          </>
                        )}
                      </div>
                      {unavailable ? (
                        <button
                          type="button"
                          className="sk-btn sk-btn--secondary"
                          onClick={() => void refetch()}
                          disabled={isFetching}
                        >
                          Refresh
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="sk-btn sk-btn--secondary"
                          onClick={() => setLane(entry.lane)}
                          disabled={lane === entry.lane}
                        >
                          Review
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="sk-card" aria-label="Coverage">
            <div className="sk-chart-head">
              <div className="sk-chart-title">Coverage</div>
            </div>
            <div className={styles.coverageBody}>
              {isError ? (
                <p className={styles.coverageLine}>
                  No lane evidence is available because the read failed. No lane is reported as reconciled.
                </p>
              ) : data && !Array.isArray(data.lanes) ? (
                <p className={styles.coverageLine}>
                  The response did not contain the lane evidence this page requires, so no lane is reported as
                  reconciled.
                </p>
              ) : (
                <>
                  <p className={styles.coverageLine}>
                    <strong>{data?.status === "ok" ? "Every lane answered." : "Coverage is incomplete."}</strong>{" "}
                    {data?.status === "ok"
                      ? "Each lane this page depends on was read inside the deadline."
                      : "At least one lane could not be read, so this view is partial. Absence of a discrepancy in this list is not proof that the lane reconciles."}
                  </p>
                  {data?.provider_coverage === "unknown" ? (
                    <p className={styles.coverageLine}>
                      <strong>Provider coverage is unknown.</strong> These lanes are built from the
                      platform&rsquo;s own persisted evidence; the providers were not read back, so nothing here
                      establishes that their records agree.
                    </p>
                  ) : null}
                  <p className={styles.coverageLine}>
                    {unavailableLanes === 0
                      ? "Every reported lane returned its own counts."
                      : `${unavailableLanes} lane${unavailableLanes === 1 ? "" : "s"} could not be read and ${unavailableLanes === 1 ? "is" : "are"} excluded from the counts above.`}{" "}
                    Observed{" "}
                    {data?.observed_at && now != null
                      ? new Date(data.observed_at).toLocaleString()
                      : "unknown"}
                    . Read-only: nothing on this page settles, releases, retries or executes a payment.
                  </p>
                </>
              )}
            </div>
          </section>
        </div>

        {data && Array.isArray(data.lanes) && sorted.length > 0 ? (
          <section className="sk-panel sk-table-card" aria-label="Reconciliation discrepancies">
            <div className="sk-worklist-head">
              <span className="sk-worklist-title">Discrepancy records</span>
              <span className="sk-result-count">{sorted.length} shown</span>
            </div>
            <div className="sk-table-scroll">
              <table className="sk-table">
                <colgroup>
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "13%" }} />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "13%" }} />
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "10%" }} />
                  <col style={{ width: "14%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Lane</th>
                    <th scope="col">Item</th>
                    <th scope="col">Finding</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Account</th>
                    <th scope="col">Evidence</th>
                    <th scope="col">Freshness</th>
                    <th scope="col">Discrepancy key</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((item) => (
                    <tr key={item.discrepancy_key}>
                      <td className={styles.wrapCell}>{LANE_LABEL[item.lane] ?? item.lane}</td>
                      <td className={`${styles.wrapCell} ${styles.mono}`}>{item.item_id}</td>
                      <td className={styles.wrapCell}>
                        <KindPill kind={item.kind} />
                        {item.status ? <span className={styles.sub}>{item.status.replaceAll("_", " ")}</span> : null}
                      </td>
                      <td className={`${styles.wrapCell} ${styles.amount}`}>{money(item.amount, item.currency)}</td>
                      <td className={`${styles.wrapCell} ${styles.mono}`}>{item.provider_account || "—"}</td>
                      <td
                        className={`${styles.wrapCell} ${styles.mono}`}
                        title={item.evidence_digest ?? undefined}
                      >
                        {item.evidence_digest ? `${item.evidence_digest.slice(0, 12)}…` : "no evidence"}
                      </td>
                      <td className={`${styles.wrapCell} ${styles.mono}`}>{freshness(item.observed_at, now)}</td>
                      <td className={`${styles.wrapCell} ${styles.mono}`} title={item.discrepancy_key}>
                        {item.discrepancy_key.slice(0, 10)}…
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="sk-table-foot">
              <div className="sk-foot-left">
                <span>
                  {data.coverage_complete === false
                    ? "This page is bounded: some lanes returned more records than are shown here, or a lane could not be read."
                    : "Every reported lane returned its records for this page."}
                </span>
              </div>
            </div>
          </section>
        ) : null}

        {data && Array.isArray(data.lanes) && sorted.length === 0 ? (
          <div className="sk-card">
            <div className="sk-state" role="status">
              <div className="sk-state-icon">
                <span className="sk-i">fact_check</span>
              </div>
              <div className="sk-state-title">No open discrepancy on the lanes that answered</div>
              <div className="sk-state-body">
                {data.status === "ok"
                  ? "Every lane answered and reported no open discrepancy."
                  : "The lanes that could be read reported no discrepancy. The unavailable lanes were not observed."}
              </div>
            </div>
          </div>
        ) : null}

        {isLoading ? (
          <div className="sk-card" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} style={{ padding: "14px 0" }}>
                <div className="sk-skeleton" style={{ height: 14, width: `${48 + i * 8}%` }} />
                <div className="sk-skeleton" style={{ height: 12, width: "30%", marginTop: 8 }} />
              </div>
            ))}
          </div>
        ) : null}

        {isError ? (
          <div className="sk-card">
            <div className="sk-state" role="alert">
              <div className="sk-state-icon sk-state-icon--error">
                <CircleSlash size={20} aria-hidden="true" />
              </div>
              <div className="sk-state-title">The inbox could not be read.</div>
              <div className="sk-state-body">
                {error instanceof Error ? `${error.message} ` : ""}
                No evidence was observed. This is not a report that everything reconciles.
              </div>
              <button type="button" className="sk-btn sk-btn--primary" onClick={() => void refetch()}>
                <span className="sk-i sk-i-16">refresh</span>
                Try again
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* ── Mobile composition ──────────────────────────────── */}
      <div className="sk-mobile-only">
        <div className="sk-mobile-head">
          <h1 className="sk-headline-md">AP reconciliation</h1>
        </div>

        <div className={styles.mobileControls}>
          <div className="sk-field sk-field--select">
            <select
              value={lane ?? ""}
              onChange={(event) =>
                setLane((event.target.value || undefined) as ReconciliationLaneName | undefined)
              }
              aria-label="Lane"
            >
              <option value="">All lanes</option>
              <option value="stripe_billing">Stripe billing</option>
              <option value="erp">QuickBooks / Xero</option>
              <option value="ap_payments">AP payments</option>
            </select>
            <span className="sk-i sk-select-caret">expand_more</span>
          </div>
          <button
            type="button"
            className="sk-btn sk-btn--primary"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            {isFetching ? <Loader2 className="spin" size={14} aria-hidden="true" /> : null}
            {isFetching ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <div className="sk-mobile-kpi-pair">
          <section aria-label="Open findings" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Open findings</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{openFindings.value == null ? "—" : openFindings.value}</span>
            </div>
            <div className="sk-kpi-foot">
              <span>{openFindings.partial ? "Partial" : "Current workspace"}</span>
            </div>
          </section>
          <section aria-label="Conflicting or unresolved" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Conflicting or unresolved</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{against.value == null ? "—" : against.value}</span>
            </div>
            <div className="sk-kpi-foot">
              <span>{against.partial ? "Partial" : "Not ready for approval"}</span>
            </div>
          </section>
        </div>

        <section className="sk-card" aria-label="Breakdown">
          <div className="sk-chart-head">
            <div className="sk-chart-title">Breakdown</div>
          </div>
          {isLoading ? (
            <div className="sk-skeleton" style={{ height: 96, marginTop: 10 }} />
          ) : isError ? (
            <div className="sk-chart-empty">Lane evidence could not be read.</div>
          ) : laneList.length === 0 ? (
            <div className="sk-chart-empty">No lane evidence was returned.</div>
          ) : (
            <div>
              {laneList.map((entry) => {
                const unavailable = entry.status === "unavailable";
                const countsUnavailable = !unavailable && entry.counts_status === "unavailable";
                return (
                  <div key={entry.lane} className={styles.breakdownRow}>
                    <div className={styles.breakdownText}>
                      <div className={styles.breakdownTitle}>
                        {LANE_LABEL[entry.lane] ?? entry.lane}
                        {unavailable ? (
                          <>
                            {" "}
                            <span className="sk-badge sk-badge--error">Unavailable</span>
                          </>
                        ) : null}
                      </div>
                      {unavailable ? (
                        <div className={styles.breakdownSub}>
                          Could not be read ({entry.reason ?? "unknown reason"}), so it is reported as
                          unavailable rather than empty.
                        </div>
                      ) : countsUnavailable ? (
                        <div className={styles.breakdownSub}>
                          Counts unavailable — reported as unavailable rather than as zeros.
                        </div>
                      ) : (
                        <>
                          <div className={styles.breakdownSub}>
                            {entry.items} item{entry.items === 1 ? "" : "s"} · observed{" "}
                            {freshness(entry.observed_at, now)}
                          </div>
                          <dl className={styles.laneCounts}>
                            {KIND_ORDER.map((kind) => (
                              <div key={kind}>
                                <dt>{KIND_META[kind].label}</dt>
                                <dd>{entry.counts?.[kind] ?? "—"}</dd>
                              </div>
                            ))}
                          </dl>
                          {entry.has_more ? (
                            <div className={styles.breakdownSub} role="status">
                              More matching records exist than this page shows.
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                    {unavailable ? (
                      <button
                        type="button"
                        className="sk-btn sk-btn--secondary"
                        onClick={() => void refetch()}
                        disabled={isFetching}
                      >
                        Refresh
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="sk-btn sk-btn--secondary"
                        onClick={() => setLane(entry.lane)}
                        disabled={lane === entry.lane}
                      >
                        Review
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="sk-card" aria-label="Coverage">
          <div className="sk-chart-head">
            <div className="sk-chart-title">Coverage</div>
          </div>
          <div className={styles.coverageBody}>
            {isError ? (
              <p className={styles.coverageLine}>
                No lane evidence is available because the read failed. No lane is reported as reconciled.
              </p>
            ) : data && !Array.isArray(data.lanes) ? (
              <p className={styles.coverageLine}>
                The response did not contain the lane evidence this page requires.
              </p>
            ) : (
              <>
                <p className={styles.coverageLine}>
                  <strong>{data?.status === "ok" ? "Every lane answered." : "Coverage is incomplete."}</strong>{" "}
                  {data?.status === "ok"
                    ? "Each lane this page depends on was read inside the deadline."
                    : "At least one lane could not be read, so this view is partial. Absence of a discrepancy in this list is not proof that the lane reconciles."}
                </p>
                {data?.provider_coverage === "unknown" ? (
                  <p className={styles.coverageLine}>
                    <strong>Provider coverage is unknown.</strong> These lanes are built from the
                    platform&rsquo;s own persisted evidence; the providers were not read back, so nothing here
                    establishes that their records agree.
                  </p>
                ) : null}
                <p className={styles.coverageLine}>
                  Read-only: nothing on this page settles, releases, retries or executes a payment.
                </p>
              </>
            )}
          </div>
        </section>

        {data && Array.isArray(data.lanes) && sorted.length > 0 ? (
          <div className="sk-mobile-list">
            {sorted.map((item) => (
              <article key={item.discrepancy_key} className="sk-mobile-card">
                <div className="sk-mobile-card-top">
                  <span className="sk-mobile-vendor">{LANE_LABEL[item.lane] ?? item.lane}</span>
                  <span className="sk-mobile-amount">{money(item.amount, item.currency)}</span>
                </div>
                <div className="sk-mobile-card-meta">
                  <span>{item.item_id}</span>
                  <span>{item.provider_account || "—"}</span>
                </div>
                <div className="sk-mobile-card-foot">
                  <div className="sk-mobile-badges">
                    <span className={`sk-badge sk-badge--${KIND_META[item.kind]?.tone ?? "warn"}`}>
                      {KIND_META[item.kind]?.label ?? item.kind}
                    </span>
                    <span className="sk-mobile-badge sk-mobile-badge--stage">
                      {freshness(item.observed_at, now)}
                    </span>
                  </div>
                </div>
                <div className={styles.mobileKey}>
                  <span className={styles.mono}>{item.discrepancy_key}</span>
                </div>
              </article>
            ))}
          </div>
        ) : null}

        {data && Array.isArray(data.lanes) && sorted.length === 0 ? (
          <div className="sk-card">
            <div className="sk-state" role="status">
              <div className="sk-state-title">No open discrepancy on the lanes that answered</div>
              <div className="sk-state-body">
                {data.status === "ok"
                  ? "Every lane answered and reported no open discrepancy."
                  : "The lanes that could be read reported no discrepancy. The unavailable lanes were not observed."}
              </div>
            </div>
          </div>
        ) : null}

        {isError ? (
          <div className="sk-card">
            <div className="sk-state" role="alert">
              <div className="sk-state-title">The inbox could not be read.</div>
              <div className="sk-state-body">
                No evidence was observed. This is not a report that everything reconciles.
              </div>
              <button type="button" className="sk-btn sk-btn--primary" onClick={() => void refetch()}>
                Try again
              </button>
            </div>
          </div>
        ) : null}

      </div>
    </div>
  );
}
