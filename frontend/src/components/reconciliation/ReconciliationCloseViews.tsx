"use client";

import { Lock } from "lucide-react";

import type { ScopeQuery } from "@/api/reconciliationRead";
import {
  useReconciliationOverviewQuery,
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
} from "@/lib/reconciliationRead";
import styles from "./ReconciliationRead.module.css";
import { SriCloseBoard, SriStatementsBoard } from "./SriFamilyBoards";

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
  return <SriStatementsBoard />;
}

export function ReconciliationCloseView() {
  return <SriCloseBoard />;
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
