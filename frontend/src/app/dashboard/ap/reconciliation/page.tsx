"use client";
// FI-08 — financial reconciliation inbox — /dashboard/ap/reconciliation
//
// Read-only by design. Each row is evidence, not an action: it says what is verified, what evidence is
// missing, what conflicts and what is unresolved, and it carries a persistent discrepancy key a reviewer
// can cite. There is deliberately no resolve, retry or execute control here — resolution belongs to the
// authenticated evidence paths, and a button on a read-only inbox is how a reconciliation becomes a
// shortcut to closing a finding that was never examined.

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Clock3,
  FileQuestion,
  Info,
  Lock,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useReconciliationInbox } from "@/hooks/useAP";
import type {
  DiscrepancyKind,
  ReconciliationItem,
  ReconciliationLane,
  ReconciliationLaneName,
} from "@/api/reconciliation";
import PageHeading from "@/components/stitch/PageHeading";
import { money as formatMoney } from "@/lib/money";
import styles from "./ReconciliationPage.module.css";

const LANE_LABEL: Record<ReconciliationLaneName, string> = {
  stripe_billing: "Stripe billing",
  erp: "QuickBooks / Xero",
  ap_payments: "AP payments",
};

const KIND_META: Record<DiscrepancyKind, { label: string; tone: string; icon: typeof CheckCircle2 }> = {
  verified: { label: "Verified", tone: styles.pillGood, icon: CheckCircle2 },
  missing_evidence: { label: "Missing evidence", tone: styles.pillWarn, icon: FileQuestion },
  conflicting: { label: "Conflicting", tone: styles.pillDanger, icon: AlertTriangle },
  unresolved_effect: { label: "Unresolved effect", tone: styles.pillDanger, icon: ShieldAlert },
  held_reservation: { label: "Held reservation", tone: styles.pillWarn, icon: Lock },
};

const KIND_ORDER: DiscrepancyKind[] = [
  "unresolved_effect",
  "conflicting",
  "missing_evidence",
  "held_reservation",
  "verified",
];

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
  const Icon = meta.icon;
  return (
    <span className={`${styles.pill} ${meta.tone}`}>
      <Icon size={13} aria-hidden="true" /> {meta.label}
    </span>
  );
}

function LaneCard({ lane, now }: { lane: ReconciliationLane; now: number | null }) {
  const unavailable = lane.status === "unavailable";
  return (
    <article className={styles.lane} aria-labelledby={`reconciliation-lane-${lane.lane}`}>
      <div className={styles.laneHead}>
        <div>
          <div className={styles.eyebrow}>{LANE_LABEL[lane.lane] ?? lane.lane}</div>
          <h2 id={`reconciliation-lane-${lane.lane}`}>
            {unavailable ? "Could not be read" : `${lane.items} item${lane.items === 1 ? "" : "s"}`}
          </h2>
        </div>
        {unavailable ? (
          <span className={`${styles.pill} ${styles.pillDanger}`}>
            <CircleSlash size={13} aria-hidden="true" /> Unavailable
          </span>
        ) : (
          <span className={styles.pill}>
            <Clock3 size={13} aria-hidden="true" /> {freshness(lane.observed_at, now)}
          </span>
        )}
      </div>
      {unavailable ? (
        <p className={styles.laneNote}>
          This lane&rsquo;s source could not be read ({lane.reason ?? "unknown reason"}). It is reported as
          unavailable rather than empty: no evidence was observed, which is not the same as no evidence existing.
        </p>
      ) : lane.counts_status === "unavailable" ? (
        <p className={styles.laneNote}>
          The aggregate counts could not be obtained inside the deadline, so they are reported as unavailable
          rather than as zeros.
        </p>
      ) : (
        <dl className={styles.laneCounts}>
          {KIND_ORDER.map((kind) => (
            <div key={kind}>
              <dt>{KIND_META[kind].label}</dt>
              <dd>{lane.counts?.[kind] ?? "—"}</dd>
            </div>
          ))}
        </dl>
      )}
      {!unavailable && lane.has_more ? (
        <p className={styles.laneNote} role="status">
          More matching records exist than this page shows. An item absent from the list is not therefore
          reconciled.
        </p>
      ) : null}
    </article>
  );
}

export default function ReconciliationInboxPage() {
  const [lane, setLane] = useState<ReconciliationLaneName | undefined>(undefined);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  const { data, isLoading, isError, error, isFetching, refetch } = useReconciliationInbox(lane);

  const sorted = useMemo(
    () => [...(data?.items ?? [])].sort((a: ReconciliationItem, b: ReconciliationItem) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)),
    [data?.items],
  );

  return (
    <>
      <main className={styles.page}>
        <div className={styles.header}>
          <div>
            <PageHeading
              eyebrow="FINANCIAL INTEGRITY"
              title="Reconciliation inbox"
              note="Read-only. Every row is evidence about money that may have moved. Nothing on this page settles, releases, retries or executes a payment."
            />
          </div>
          <div className={styles.controls}>
            <label htmlFor="reconciliation-lane-filter">
              Lane
              <select
                id="reconciliation-lane-filter"
                value={lane ?? ""}
                onChange={(event) => setLane((event.target.value || undefined) as ReconciliationLaneName | undefined)}
              >
                <option value="">All lanes</option>
                <option value="stripe_billing">Stripe billing</option>
                <option value="erp">QuickBooks / Xero</option>
                <option value="ap_payments">AP payments</option>
              </select>
            </label>
            <button type="button" onClick={() => void refetch()} disabled={isFetching}>
              {isFetching ? <Loader2 className="spin" size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
              {isFetching ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className={styles.state} role="status">
            <Loader2 className="spin" size={18} aria-hidden="true" /> Reading reconciliation evidence…
          </div>
        ) : null}

        {isError ? (
          <div className={styles.error} role="alert">
            <p>
              <strong>The inbox could not be read.</strong>{" "}
              {error instanceof Error ? `${error.message} ` : ""}
              No evidence was observed. This is not a report that everything reconciles.
            </p>
            <button type="button" onClick={() => void refetch()}>Try again</button>
          </div>
        ) : null}

        {data && !Array.isArray(data.lanes) ? (
          // A 200 answer without a lanes array is not an empty inbox and not a
          // reconciled inbox: the shape the contract defines is missing, so the
          // read is reported as unreadable rather than mapped over.
          <div className={styles.error} role="alert">
            <p>
              <strong>The inbox answer could not be read.</strong> The response did not contain the lane
              evidence this page requires. No evidence was observed, and nothing here says anything reconciles.
            </p>
            <button type="button" onClick={() => void refetch()}>Try again</button>
          </div>
        ) : null}

        {data && Array.isArray(data.lanes) ? (
          <>
            {data.status !== "ok" ? (
              <div className={styles.notice} role="status">
                <CircleSlash size={16} aria-hidden="true" />
                <div>
                  <strong>Coverage is incomplete.</strong> At least one lane could not be read, so this view is
                  partial. Absence of a discrepancy in this list is not proof that the lane reconciles.
                </div>
              </div>
            ) : null}
            {data.provider_coverage === "unknown" ? (
              <div className={styles.notice} role="status">
                <Info size={16} aria-hidden="true" />
                <div>
                  <strong>Provider coverage is unknown.</strong> These lanes are built from the platform&rsquo;s own
                  persisted evidence; the providers were not read back, so nothing here establishes that their
                  records agree.
                </div>
              </div>
            ) : null}

            <div className={styles.lanes}>
              {data.lanes.map((entry) => <LaneCard key={entry.lane} lane={entry} now={now} />)}
            </div>

            {sorted.length === 0 ? (
              <div className={styles.state} role="status">
                {data.status === "ok"
                  ? "Every lane answered and reported no open discrepancy."
                  : "The lanes that could be read reported no discrepancy. The unavailable lanes were not observed."}
              </div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table} aria-label="Reconciliation discrepancies">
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
                        <td data-label="Lane">{LANE_LABEL[item.lane] ?? item.lane}</td>
                        <td data-label="Item" className={styles.mono}>{item.item_id}</td>
                        <td data-label="Finding">
                          <KindPill kind={item.kind} />
                          {item.status ? <span className={styles.sub}>{item.status.replaceAll("_", " ")}</span> : null}
                        </td>
                        <td data-label="Amount" className={styles.amount}>{money(item.amount, item.currency)}</td>
                        <td data-label="Account" className={styles.mono}>{item.provider_account || "—"}</td>
                        <td data-label="Evidence" className={styles.mono} title={item.evidence_digest ?? undefined}>
                          {item.evidence_digest ? `${item.evidence_digest.slice(0, 12)}…` : "no evidence"}
                        </td>
                        <td data-label="Freshness" className={styles.mono}>{freshness(item.observed_at, now)}</td>
                        <td data-label="Discrepancy key" className={styles.mono} title={item.discrepancy_key}>
                          {item.discrepancy_key.slice(0, 10)}…
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {data.coverage_complete === false && sorted.length > 0 ? (
              <p className={styles.laneNote} role="status">
                This page is bounded: some lanes returned more records than are shown here, or a lane could not be
                read. Observed at {now != null ? new Date(data.observed_at).toLocaleString() : "unknown"}.
              </p>
            ) : null}
          </>
        ) : null}
      </main>
    </>
  );
}
