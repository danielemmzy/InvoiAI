"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Clock3, FileQuestion, Loader2, Lock, RefreshCw, ShieldAlert } from "lucide-react";

import type { ReconciliationWorkflow, ReconciliationCase, CaseAmount } from "@/api/reconciliationCases";
import { useReconciliationCases } from "@/hooks/useReconciliationCases";
import {
  describeAmount,
  freshnessLabel,
  isBookedState,
  isCashState,
  isClaimState,
  mixedCurrencyBlocks,
} from "@/lib/reconciliationCases";
import styles from "./ReconciliationCases.module.css";

const WORKFLOWS: { id: ReconciliationWorkflow; label: string }[] = [
  { id: "supplier_advances", label: "Supplier advances" },
  { id: "credits_and_refunds", label: "Credits & refunds" },
  { id: "delivery_vs_invoice", label: "Delivery vs invoice" },
  { id: "statements_close", label: "Statements & close" },
];

const STATE_LABEL: Record<string, string> = {
  proposed: "proposed",
  expected: "expected",
  reviewed: "reviewed",
  allocated: "allocated",
  booked: "booked",
  settled: "settled",
  unknown: "unknown",
};

function AmountValue({ amount }: { amount: CaseAmount | null | undefined }) {
  const described = describeAmount(amount);
  const stateClass = isCashState(described.state)
    ? styles.cashState
    : isBookedState(described.state)
      ? styles.bookedState
      : isClaimState(described.state)
        ? styles.claimState
        : "";
  return (
    <span className={styles.amountValue}>
      {described.text}
      <span className={`${styles.stateTag} ${stateClass}`}>{STATE_LABEL[described.state] ?? described.state}</span>
    </span>
  );
}

function CaseDetail({ record }: { record: ReconciliationCase }) {
  const blockers = mixedCurrencyBlocks(record);
  const amounts = Object.entries(record.amounts ?? {});
  return (
    <aside className={styles.detail} aria-label={`Case ${record.id}`}>
      <div className={styles.detailHead}>
        <h2>{record.title}</h2>
        <p>
          {record.supplier_name ?? record.supplier_id} · version {record.record_version} ·{" "}
          {freshnessLabel(record.freshness_seconds)}
        </p>
      </div>

      {record.hold ? (
        <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
          <Lock size={16} aria-hidden="true" />
          <div>
            <strong>On hold.</strong> {record.hold}
          </div>
        </div>
      ) : null}

      {blockers.length > 0 ? (
        <div className={`${styles.notice} ${styles.noticeDanger}`} role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>Mixed currencies.</strong> This case carries amounts in more than one currency, so no
            combined total is shown.
          </div>
        </div>
      ) : null}

      {amounts.length > 0 ? (
        <div>
          <div className={styles.sectionLabel}>Recorded amounts</div>
          <div className={styles.amounts}>
            {amounts.map(([key, amount]) => (
              <div key={key} className={styles.amountRow}>
                <span>{key.replaceAll("_", " ")}</span>
                <AmountValue amount={amount} />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <div className={styles.sectionLabel}>Source evidence</div>
        {record.evidence.length === 0 ? (
          <p className={styles.rowMeta}>
            <FileQuestion size={13} aria-hidden="true" /> No evidence attached to this case.
          </p>
        ) : (
          <div className={styles.evidence}>
            {record.evidence.map((item) => (
              <div key={item.id} className={styles.evidenceItem}>
                <span>{item.label}</span>
                <span className={styles.evidenceRef}>{item.reference ?? "—"}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {record.recommendation ? (
        <div className={styles.recommendation}>
          <div className={styles.sectionLabel}>Reviewed recommendation</div>
          <strong>{record.recommendation.summary}</strong>
          <div>
            Impact: <AmountValue amount={record.recommendation.impact} />
          </div>
          <p>{record.recommendation.explanation}</p>
          <p>
            <strong>Human review action:</strong> {record.recommendation.review_action}
          </p>
          <p className={styles.rowMeta}>
            Confidence: {record.recommendation.confidence} · no automatic write-back
          </p>
        </div>
      ) : null}
    </aside>
  );
}

export function ReconciliationCasesView() {
  const [workflow, setWorkflow] = useState<ReconciliationWorkflow>("supplier_advances");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { data, isLoading, isError, error, isFetching, refetch } = useReconciliationCases(workflow);

  const cases = useMemo(() => data?.cases ?? [], [data?.cases]);
  const selected = useMemo(
    () => cases.find((c) => c.id === selectedId) ?? cases[0] ?? null,
    [cases, selectedId],
  );
  const unavailable = isError;

  return (
    <main className={styles.page}>
      <div className={styles.header}>
        <div>
          <div className={styles.eyebrow}>Supplier reconciliation intelligence</div>
          <h1>Reconciliation cases</h1>
          <p>
            One shared case model for the four reconciliation workflows. Every recommendation shows its source
            evidence, state and freshness, and requires a human review action — nothing here writes back to
            the ledger.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className={styles.tab}
          aria-label="Refresh reconciliation cases"
        >
          {isFetching ? <Loader2 size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}{" "}
          {isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Reconciliation workflows">
        {WORKFLOWS.map((w) => (
          <button
            key={w.id}
            type="button"
            role="tab"
            aria-selected={workflow === w.id}
            className={`${styles.tab} ${workflow === w.id ? styles.tabActive : ""}`}
            onClick={() => {
              setWorkflow(w.id);
              setSelectedId(null);
            }}
          >
            {w.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className={styles.state} role="status">
          <Loader2 size={18} aria-hidden="true" /> Loading reconciliation cases…
        </div>
      ) : null}

      {unavailable ? (
        <div className={`${styles.notice} ${styles.noticeDanger}`} role="alert">
          <ShieldAlert size={16} aria-hidden="true" />
          <div>
            <strong>Reconciliation cases are not available.</strong> The case service could not be read
            {error instanceof Error ? `: ${error.message}` : ""}. No cases are shown, which is not the same as
            no cases existing.
          </div>
        </div>
      ) : null}

      {data && data.status !== "ok" ? (
        <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
          <Clock3 size={16} aria-hidden="true" />
          <div>
            <strong>Coverage is partial.</strong> {data.reason ?? "Some evidence could not be read, so absence of a case is not proof of reconciliation."}
          </div>
        </div>
      ) : null}

      {data && cases.length === 0 && !unavailable ? (
        <div className={styles.state} role="status">
          <strong>No open cases in this workflow.</strong>
          {data.page_complete
            ? "The backend reported no open cases for this workflow."
            : "This page is not the whole set — more records exist than are shown."}
        </div>
      ) : null}

      {cases.length > 0 ? (
        <div className={styles.layout}>
          <div className={styles.list} role="listbox" aria-label="Reconciliation cases">
            {cases.map((c) => {
              const headline = describeAmount(c.recommendation?.impact);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={selected?.id === c.id}
                  className={styles.row}
                  onClick={() => setSelectedId(c.id)}
                >
                  <div>
                    <div className={styles.rowTitle}>{c.title}</div>
                    <div className={styles.rowMeta}>
                      <span>{c.supplier_name ?? c.supplier_id}</span>
                      <span>{c.status}</span>
                      <span>{freshnessLabel(c.freshness_seconds)}</span>
                    </div>
                  </div>
                  {c.recommendation ? (
                    <div className={styles.rowAmount}>
                      {headline.text}
                      <div className={styles.rowMeta}>{STATE_LABEL[headline.state] ?? headline.state}</div>
                    </div>
                  ) : null}
                </button>
              );
            })}
            {data && !data.page_complete ? (
              <div className={`${styles.notice}`} role="status">
                <AlertTriangle size={16} aria-hidden="true" />
                <div>This is a bounded page. More cases exist than are shown.</div>
              </div>
            ) : null}
          </div>
          {selected ? <CaseDetail record={selected} /> : null}
        </div>
      ) : null}
    </main>
  );
}
