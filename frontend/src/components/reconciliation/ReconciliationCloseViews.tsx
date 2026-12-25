"use client";

import { useState } from "react";
import { Lock, RefreshCw } from "lucide-react";

import { reconciliationReadApi, type ScopeQuery } from "@/api/reconciliationRead";
import {
  useReconciliationCloseChecklistQuery,
  useReconciliationOverviewQuery,
  useReconciliationStatementsQuery,
  useReconciliationSupplierSummaryQuery,
} from "@/hooks/useReconciliationRead";
import {
  SCOPED_AMOUNTS_WITHHELD,
  bucketAmountsForScope,
  bucketState,
  bucketStateForScope,
  exposureCategories,
  renderAmount,
  scopeAmountsAuthoritative,
  statementAvailability,
  statementDiscrepancyState,
} from "@/lib/reconciliationRead";
import styles from "./ReconciliationRead.module.css";

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim() !== "") return message;
  }
  return "The request could not be completed.";
}

function AmountList({ amounts }: { amounts: { amount: string | null; currency: string | null; state: string }[] }) {
  if (amounts.length === 0) return <span className={styles.bucketNote}>No amount was stated by the service.</span>;
  return (
    <>
      {amounts.map((row, index) => (
        <div key={`${row.currency ?? "none"}-${index}`} className={styles.bucketAmount}>
          {renderAmount(row.amount, row.currency)}
        </div>
      ))}
    </>
  );
}

function ExposurePanel({ query }: { query: ScopeQuery }) {
  const overview = useReconciliationOverviewQuery(query);
  const categories = exposureCategories(overview.data);
  // A scoped request has no authoritative monetary total: the published service
  // computes some totals at organization scope. The categories stay, the money does not.
  const amountsAuthoritative = scopeAmountsAuthoritative(query);

  if (overview.isError) {
    return (
      <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
        The reconciliation overview could not be read: {errorMessage(overview.error)}
      </div>
    );
  }

  return (
    <section className={styles.card} aria-label="Delivery versus invoice exposure">
      <h2>Delivery versus invoice exposure</h2>
      <p>
        Received not invoiced, invoiced not received and open purchase commitments are separate non-additive exposure
        categories. They describe overlapping purchase-order value and are never added together. Estimated accepted
        delivery value is an estimate, not an accrual — existing accrual authority is unknown.
      </p>
      {!amountsAuthoritative ? (
        <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
          {SCOPED_AMOUNTS_WITHHELD}
        </div>
      ) : null}
      <div className={styles.buckets}>
        {categories.map((category) => (
          <article key={category.key} className={styles.bucket}>
            <span className={styles.bucketLabel}>{category.label}</span>
            <span className={styles.bucketState}>
              {amountsAuthoritative ? category.state : "amount_unavailable_for_scope"}
            </span>
            {amountsAuthoritative ? (
              <AmountList amounts={category.amounts} />
            ) : (
              <span className={styles.bucketNote}>
                Amount withheld for this scope — this is not a known zero.
              </span>
            )}
            {category.note ? <p className={styles.bucketNote}>{category.note}</p> : null}
            {category.reason ? <p className={styles.bucketNote}>{category.reason}</p> : null}
          </article>
        ))}
      </div>
    </section>
  );
}

export function ReconciliationStatementsView() {
  const statements = useReconciliationStatementsQuery({});
  const availability = statementAvailability(statements.data);
  const discrepancyState = statementDiscrepancyState(statements.data);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>AP · Reconciliation · Statements</p>
          <h1>Supplier statements</h1>
          <p>
            Statement comparison against an authoritative supplier statement line source. When no such source exists the
            report is unavailable — an unavailable statement is not an empty statement.
          </p>
        </div>
        <span className={styles.readOnlyBadge}>
          <Lock size={13} aria-hidden /> Read only
        </span>
      </header>

      {statements.isError ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          The statement report could not be read: {errorMessage(statements.error)}
        </div>
      ) : null}
      {statements.isLoading ? <p className={styles.loading}>Loading statement availability…</p> : null}

      {statements.data ? (
        <>
          {availability === "unavailable" ? (
            <div className={`${styles.notice} ${styles.noticeWarn}`} role="alert">
              <strong>Statements are unavailable.</strong> The service reported{" "}
              <code>{statements.data.reason ?? "no authoritative statement source"}</code>. No statement records are
              fabricated and internal invoice or payment totals are not substituted for a supplier statement.
            </div>
          ) : availability === "empty" ? (
            <div className={styles.notice} role="status">
              No supplier statements were returned for this scope. Discrepancy state: <code>{discrepancyState}</code>.
            </div>
          ) : null}

          <section className={styles.card} aria-label="Statement discrepancies">
            <h2>Discrepancies</h2>
            <dl className={styles.kv}>
              <dt>State</dt>
              <dd>
                <span className={styles.pill}>{discrepancyState}</span>
              </dd>
              <dt>Case count</dt>
              <dd>{statements.data.discrepancies?.case_count ?? "Not stated"}</dd>
              <dt>FX conversion</dt>
              <dd>{statements.data.discrepancies?.no_fx_conversion ? "Not applied" : "Not stated"}</dd>
              <dt>USD fallback</dt>
              <dd>{statements.data.discrepancies?.no_usd_fallback ? "Not applied" : "Not stated"}</dd>
            </dl>
          </section>

          <section className={styles.card} aria-label="This period">
            <h2>This period</h2>
            <div className={styles.buckets}>
              {Object.entries(statements.data.this_period ?? {}).map(([key, bucket]) => (
                <article key={key} className={styles.bucket}>
                  <span className={styles.bucketLabel}>{key.replace(/_/g, " ")}</span>
                  <span className={styles.bucketState}>{bucket?.state ?? "unknown"}</span>
                  {bucket?.state === "unavailable" ? (
                    <p className={styles.bucketNote}>No authoritative source — not a zero balance.</p>
                  ) : (
                    <AmountList amounts={bucket?.by_currency ?? []} />
                  )}
                </article>
              ))}
            </div>
          </section>

          {(statements.data.warnings ?? []).length > 0 ? (
            <div className={styles.notice} role="status">
              {(statements.data.warnings ?? []).join(" · ")}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function ReconciliationCloseView() {
  const [exporting, setExporting] = useState<"json" | "csv" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const checklist = useReconciliationCloseChecklistQuery({});

  async function exportPack(format: "json" | "csv") {
    setExportError(null);
    setExporting(format);
    try {
      if (format === "csv") {
        const csv = await reconciliationReadApi.closeExportCsv({});
        const blob = new Blob([csv], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "reconciliation-close-evidence.csv";
        link.click();
        URL.revokeObjectURL(url);
      } else {
        const data = await reconciliationReadApi.closeExport({ format: "json" });
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "reconciliation-close-evidence.json";
        link.click();
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      setExportError(errorMessage(error));
    } finally {
      setExporting(null);
    }
  }

  const data = checklist.data;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>AP · Reconciliation · Close</p>
          <h1>Close checklist</h1>
          <p>
            A report-only close review. The checklist and its export are evidence aids: this is not a completed
            accounting close, not a period lock, and it writes nothing.
          </p>
        </div>
        <span className={styles.readOnlyBadge}>
          <Lock size={13} aria-hidden /> accounting_period_lock=false
        </span>
      </header>

      {checklist.isError ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          The close checklist could not be read: {errorMessage(checklist.error)}
        </div>
      ) : null}
      {checklist.isLoading ? <p className={styles.loading}>Loading close checklist…</p> : null}

      {data ? (
        <>
          {data.close_readiness_is_checklist_not_period_lock ? (
            <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
              Close readiness is a checklist, not a period lock. No accounting period was closed by this report.
            </div>
          ) : null}

          <section className={styles.card} aria-label="Checklist">
            <h2>Review items</h2>
            <div className={styles.buckets}>
              {Object.entries(data.checklist ?? {}).map(([key, entry]) => {
                const state = typeof entry?.state === "string" ? entry.state : "unknown";
                const unresolved = entry?.unresolved_count;
                const amounts = Array.isArray(entry?.amount_by_currency)
                  ? (entry.amount_by_currency as { amount: string | null; currency: string | null; state: string }[])
                  : [];
                const reason = typeof entry?.reason === "string" ? entry.reason : null;
                return (
                  <article key={key} className={styles.bucket}>
                    <span className={styles.bucketLabel}>{key.replace(/_/g, " ")}</span>
                    <span className={styles.bucketState}>{state}</span>
                    <div className={styles.bucketNote}>
                      Unresolved: {unresolved === null || unresolved === undefined ? "Not stated" : String(unresolved)}
                    </div>
                    {amounts.length > 0 ? <AmountList amounts={amounts} /> : null}
                    {reason ? <p className={styles.bucketNote}>{reason}</p> : null}
                  </article>
                );
              })}
            </div>
          </section>

          <section className={styles.card} aria-label="Evidence export">
            <h2>Evidence export</h2>
            <p>
              An as-of evidence pack of the current sources. It is not a period close or a lock.
            </p>
            <div className={styles.filters}>
              <button type="button" className={styles.button} onClick={() => void exportPack("json")} disabled={exporting !== null}>
                {exporting === "json" ? "Exporting…" : "Export JSON"}
              </button>
              <button type="button" className={styles.button} onClick={() => void exportPack("csv")} disabled={exporting !== null}>
                {exporting === "csv" ? "Exporting…" : "Export CSV"}
              </button>
              <button type="button" className={styles.button} onClick={() => void checklist.refetch()} disabled={checklist.isFetching}>
                <RefreshCw size={14} aria-hidden /> Refresh
              </button>
            </div>
            {exportError ? (
              <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                The evidence pack could not be exported: {exportError}
              </div>
            ) : null}
          </section>

          {(data.warnings ?? []).length > 0 ? (
            <div className={styles.notice} role="status">
              {(data.warnings ?? []).join(" · ")}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function ReconciliationSupplierSummaryView({ supplierId }: { supplierId: string }) {
  const summary = useReconciliationSupplierSummaryQuery(supplierId, {});
  const data = summary.data;
  const scope = { supplier_id: supplierId };
  const amountsAuthoritative = scopeAmountsAuthoritative(scope);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>AP · Reconciliation · Supplier</p>
          <h1>{data?.supplier_name ?? "Supplier reconciliation"}</h1>
          <p className={styles.mono}>{supplierId}</p>
        </div>
        <span className={styles.readOnlyBadge}>
          <Lock size={13} aria-hidden /> Read only
        </span>
      </header>

      {summary.isError ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          The supplier reconciliation summary could not be read: {errorMessage(summary.error)}
        </div>
      ) : null}
      {summary.isLoading ? <p className={styles.loading}>Loading supplier summary…</p> : null}

      {data ? (
        <>
          {!amountsAuthoritative ? (
            <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
              {SCOPED_AMOUNTS_WITHHELD}
            </div>
          ) : null}

          <section className={styles.card} aria-label="Supplier buckets">
            <h2>Reconciliation buckets</h2>
            <div className={styles.buckets}>
              {Object.entries(data.buckets ?? {}).map(([key, bucket]) => (
                <article key={key} className={styles.bucket}>
                  <span className={styles.bucketLabel}>{key.replace(/_/g, " ")}</span>
                  <span className={styles.bucketState}>{bucketStateForScope(bucket, scope)}</span>
                  {!amountsAuthoritative ? (
                    <p className={styles.bucketNote}>
                      Amount withheld for this scope — this is not a known zero.
                    </p>
                  ) : bucketState(bucket) === "unavailable" || bucketState(bucket) === "unknown" ? (
                    <p className={styles.bucketNote}>Not stated by the service — never shown as zero.</p>
                  ) : (
                    <AmountList amounts={bucketAmountsForScope(bucket, scope)} />
                  )}
                  {bucket?.note ? <p className={styles.bucketNote}>{bucket.note}</p> : null}
                  {bucket?.reason ? <p className={styles.bucketNote}>{bucket.reason}</p> : null}
                </article>
              ))}
            </div>
          </section>

          <section className={styles.card} aria-label="Known vs unknown">
            <h2>Known and unknown evidence</h2>
            <dl className={styles.kv}>
              <dt>Cases requiring review</dt>
              <dd>{data.cases_requiring_review ?? "Not stated"}</dd>
              <dt>Awaiting evidence</dt>
              <dd>{data.awaiting_evidence ?? "Not stated"}</dd>
              <dt>Accounting period lock</dt>
              <dd>{String(data.accounting_period_lock)}</dd>
            </dl>
          </section>

          <ExposurePanel query={{ supplier_id: supplierId }} />
        </>
      ) : null}
    </div>
  );
}
