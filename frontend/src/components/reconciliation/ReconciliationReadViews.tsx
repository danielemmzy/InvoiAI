"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Lock, RefreshCw, ShieldCheck } from "lucide-react";

import type { ReconciliationCase, ReconciliationWorkflow } from "@/api/reconciliationRead";
import { RECONCILIATION_WORKFLOW_LABELS } from "@/api/reconciliationRead";
import {
  useReconciliationCaseDetailQuery,
  useReconciliationCaseEvidenceQuery,
  useReconciliationCaseHistoryQuery,
  useReconciliationCasesQuery,
  useValidateReconciliationReviewMutation,
  useValidateReconciliationSourcesMutation,
} from "@/hooks/useReconciliationRead";
import {
  buildCaseReviewRequest,
  buildSourceValidationRequest,
  canValidateCase,
  caseIdOf,
  classifyReconciliationError,
  heldCases,
  openableCases,
  renderAmount,
} from "@/lib/reconciliationRead";
import styles from "./ReconciliationRead.module.css";

const WORKFLOWS: ReconciliationWorkflow[] = [
  "supplier_advances",
  "credits_and_refunds",
  "delivery_vs_invoice",
  "statements_close",
];

function errorMessage(error: unknown): string {
  if (!error) return "";
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim() !== "") return message;
  }
  return "The request could not be completed.";
}

function holdOf(entry: ReconciliationCase): string | null {
  const hold = (entry.details as { hold?: unknown } | undefined)?.hold;
  return typeof hold === "string" && hold.trim() !== "" ? hold : null;
}

function CaseRow({ entry }: { entry: ReconciliationCase }) {
  const id = caseIdOf(entry);
  const hold = holdOf(entry);
  const findings = entry.findings ?? [];
  return (
    <tr>
      <td>
        {id ? (
          <Link href={`/dashboard/ap/reconciliation/cases/${encodeURIComponent(id)}`} className={styles.mono}>
            {entry.case_type}
          </Link>
        ) : (
          <span className={styles.mono}>{entry.case_type}</span>
        )}
        <div className={styles.bucketNote}>{entry.details?.credit_number ? String(entry.details.credit_number) : ""}</div>
      </td>
      <td>{renderAmount(entry.amount, entry.currency)}</td>
      <td>
        <span className={styles.pill}>{entry.amount_state}</span>
      </td>
      <td>
        {hold ? <span className={`${styles.pill} ${styles.pillError}`}>{hold}</span> : null}
        {!hold && findings.length > 0 ? <span className={`${styles.pill} ${styles.pillWarn}`}>{findings.length} finding(s)</span> : null}
        {!hold && findings.length === 0 ? <span className={`${styles.pill} ${styles.pillOk}`}>No findings</span> : null}
      </td>
      <td className={styles.rowAction}>
        {id ? (
          <Link
            href={`/dashboard/ap/reconciliation/cases/${encodeURIComponent(id)}`}
            className={styles.actionPill}
            aria-label={`Review ${entry.case_type}`}
          >
            Review <span aria-hidden="true">›</span>
          </Link>
        ) : (
          <span className={styles.bucketNote}>No case identity</span>
        )}
      </td>
    </tr>
  );
}

export function ReconciliationRegisterView() {
  const [workflow, setWorkflow] = useState<ReconciliationWorkflow | undefined>(undefined);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [currency, setCurrency] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 50;

  const query = useMemo(() => {
    const out: Record<string, unknown> = { limit, offset };
    if (workflow) out.workflow = workflow;
    if (search.trim()) out.search = search.trim();
    if (status.trim()) out.status = status.trim();
    if (currency.trim()) out.currency = currency.trim().toUpperCase();
    return out as Parameters<typeof useReconciliationCasesQuery>[0];
  }, [workflow, search, status, currency, offset]);

  const casesQuery = useReconciliationCasesQuery(query);
  const page = casesQuery.data;
  const entries = openableCases(page?.cases ?? []);
  const held = heldCases(entries);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>AP · Reconciliation</p>
          <h1>Reconciliation cases</h1>
          <p>
            Read-only case projections from the canonical reconciliation contract. A case is evidence for review — it
            is not an allocation, an accrual, a journal or a period close.
          </p>
        </div>
        <span className={styles.readOnlyBadge}>
          <Lock size={13} aria-hidden /> Read only · can_apply=false · can_close=false
        </span>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="Reconciliation workflow">
        <button
          type="button"
          role="tab"
          aria-selected={workflow === undefined}
          className={styles.tab}
          onClick={() => { setWorkflow(undefined); setOffset(0); }}
        >
          All workflows
        </button>
        {WORKFLOWS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={workflow === id}
            className={styles.tab}
            onClick={() => { setWorkflow(id); setOffset(0); }}
          >
            {RECONCILIATION_WORKFLOW_LABELS[id]}
          </button>
        ))}
      </div>

      <div className={styles.filters}>
        <label className={styles.field}>
          <span>Search</span>
          <input
            type="search"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setOffset(0); }}
            placeholder="Case type, credit number, reference"
          />
        </label>
        <label className={styles.field}>
          <span>Status</span>
          <input value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }} placeholder="awaiting_evidence" />
        </label>
        <label className={styles.field}>
          <span>Currency</span>
          <input value={currency} onChange={(event) => { setCurrency(event.target.value); setOffset(0); }} placeholder="GBP" maxLength={3} />
        </label>
        <button
          type="button"
          className={styles.button}
          onClick={() => void casesQuery.refetch()}
          disabled={casesQuery.isFetching}
        >
          <RefreshCw size={14} aria-hidden className={casesQuery.isFetching ? "sp-spin" : undefined} />
          Refresh
        </button>
      </div>

      {casesQuery.isError ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          The reconciliation cases could not be read: {errorMessage(casesQuery.error)}
        </div>
      ) : null}

      {casesQuery.isLoading ? <p className={styles.loading}>Loading reconciliation cases…</p> : null}

      {page ? (
        <div className={`${styles.notice} ${page.page_complete === false ? styles.noticeWarn : ""}`} role="status">
          {page.page_complete === false
            ? "This page is not the complete set. Narrow the filters before treating these as all cases."
            : `${entries.length} case${entries.length === 1 ? "" : "s"} on this page.`}
          {held.length > 0 ? ` ${held.length} case${held.length === 1 ? " carries" : "s carry"} a hold and are excluded from totals.` : ""}
        </div>
      ) : null}

      {page && entries.length === 0 && !casesQuery.isLoading ? (
        <div className={styles.notice}>
          No reconciliation cases matched. An empty page is not a proven zero balance — the service reported
          {page.page_complete === false ? " a partial page." : " no matching records."}
        </div>
      ) : null}

      {entries.length > 0 ? (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Amount</th>
                <th scope="col">Amount state</th>
                <th scope="col">Findings</th>
                <th scope="col" className={styles.rowAction}>&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <CaseRow key={caseIdOf(entry) ?? `row-${index}`} entry={entry} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className={styles.pager}>
        <span>Offset {offset}</span>
        <button
          type="button"
          className={styles.button}
          onClick={() => setOffset(Math.max(0, offset - limit))}
          disabled={offset === 0}
        >
          Previous
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={() => setOffset(offset + limit)}
          disabled={!page || (page.cases?.length ?? 0) < limit}
        >
          Next
        </button>
      </div>
    </div>
  );
}

function EvidenceTable({ evidence }: { evidence: ReconciliationCase["evidence"] }) {
  if (!evidence || evidence.length === 0) {
    return <p className={styles.empty}>The service returned no evidence snapshots for this case.</p>;
  }
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Source</th>
            <th scope="col">Reference</th>
            <th scope="col">Amount</th>
            <th scope="col">Observed</th>
            <th scope="col">Content digest</th>
          </tr>
        </thead>
        <tbody>
          {evidence.map((item, index) => (
            <tr key={`${item.source_kind}-${item.source_id}-${index}`}>
              <td>{item.source_kind}</td>
              <td className={styles.mono}>{item.reference ?? item.source_id}</td>
              <td>{renderAmount(item.amount, item.currency)}</td>
              <td>{item.observed_at ?? "Not stated"}</td>
              <td className={styles.mono}>{item.content_sha256 ?? "Not stated"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReconciliationCaseDetailView({ caseId }: { caseId: string }) {
  const detail = useReconciliationCaseDetailQuery(caseId);
  const evidence = useReconciliationCaseEvidenceQuery(caseId);
  const history = useReconciliationCaseHistoryQuery(caseId);

  const validateReview = useValidateReconciliationReviewMutation();
  const validateSources = useValidateReconciliationSourcesMutation();
  const [note, setNote] = useState("");
  const [reviewOutcome, setReviewOutcome] = useState<string | null>(null);
  const [reviewConflict, setReviewConflict] = useState<string | null>(null);
  const [sourceOutcome, setSourceOutcome] = useState<string | null>(null);
  const [sourceConflict, setSourceConflict] = useState<string | null>(null);

  const record = detail.data?.case ?? null;
  const evidenceVersion = evidence.data?.evidence_version ?? record?.evidence_version ?? null;
  const canValidate = canValidateCase(record);

  async function submitReviewValidation() {
    setReviewOutcome(null);
    setReviewConflict(null);
    if (!record) return;
    const built = buildCaseReviewRequest({
      expectedVersion: evidenceVersion,
      reviewAction: "acknowledge_review_only",
      note: note.trim() || null,
    });
    if (!built.ok) {
      setReviewConflict("The case evidence version is not available, so a review cannot be validated.");
      return;
    }
    try {
      const response = await validateReview.mutateAsync({ caseId, body: built.request });
      setReviewOutcome(
        `${response.message} persisted=${String(response.persisted)} · is_lock=${String(response.is_lock)} · can_apply=${String(response.can_apply)}`,
      );
    } catch (error) {
      const kind = classifyReconciliationError(error);
      if (kind === "version_conflict") {
        setReviewConflict("The evidence changed since this case was read (HTTP 409). Refresh the case before validating again — nothing was persisted.");
      } else {
        setReviewConflict(`The review validation did not complete: ${errorMessage(error)}`);
      }
    }
  }

  async function submitSourceValidation() {
    setSourceOutcome(null);
    setSourceConflict(null);
    if (!record) return;
    const sources = (evidence.data?.evidence ?? record.evidence ?? []).map((item) => ({
      source_kind: item.source_kind as Parameters<typeof buildSourceValidationRequest>[0]["sources"][number]["source_kind"],
      source_id: item.source_id,
    }));
    const built = buildSourceValidationRequest({
      supplierId: record.supplier_id ?? null,
      purchaseOrderId: record.purchase_order_id ?? null,
      expectedVersion: evidenceVersion,
      sources,
    });
    if (!built.ok) {
      setSourceConflict(
        built.reason === "missing_expected_version"
          ? "This case has no evidence version to validate against, so source validation is unavailable."
          : built.reason === "no_sources"
            ? "There are no source records to validate for this case."
            : "The case has no supplier identity, so its sources cannot be validated.",
      );
      return;
    }
    try {
      const response = await validateSources.mutateAsync(built.request);
      setSourceOutcome(
        `${response.sources.length} source${response.sources.length === 1 ? "" : "s"} validated at ${response.validated_at}. This is a read-back check, not a lock or a review decision.`,
      );
    } catch (error) {
      const kind = classifyReconciliationError(error);
      if (kind === "version_conflict") {
        setSourceConflict("The source evidence is stale (HTTP 409). Refresh the case and re-read the evidence before validating again.");
      } else {
        setSourceConflict(`Source validation did not complete: ${errorMessage(error)}`);
      }
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>
            <Link href="/dashboard/ap/reconciliation/cases" className="inline-flex items-center gap-1">
              <ArrowLeft size={13} aria-hidden /> Reconciliation cases
            </Link>
          </p>
          <h1>{record ? record.case_type : "Reconciliation case"}</h1>
          <p className={styles.mono}>{caseId}</p>
        </div>
        <span className={styles.readOnlyBadge}>
          <Lock size={13} aria-hidden /> Read only
        </span>
      </header>

      {detail.isError ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          The case could not be read: {errorMessage(detail.error)}
        </div>
      ) : null}
      {detail.isLoading ? <p className={styles.loading}>Loading case…</p> : null}

      {record ? (
        <>
          <div className={styles.split}>
            <section className={styles.card} aria-label="Case summary">
              <h2>Case summary</h2>
              <dl className={styles.kv}>
                <dt>Amount</dt>
                <dd>{renderAmount(record.amount, record.currency)}</dd>
                <dt>Amount state</dt>
                <dd>
                  <span className={styles.pill}>{record.amount_state}</span>
                </dd>
                <dt>Supplier</dt>
                <dd>{record.supplier_name ?? record.supplier_id ?? "Not stated"}</dd>
                <dt>Allowed actions</dt>
                <dd>{record.allowed_actions?.join(", ") || "None"}</dd>
                <dt>Write authority</dt>
                <dd>
                  can_apply={String(record.can_apply)} · can_close={String(record.can_close)}
                </dd>
                {holdOf(record) ? (
                  <>
                    <dt>Hold</dt>
                    <dd>
                      <span className={`${styles.pill} ${styles.pillError}`}>{holdOf(record)}</span>
                    </dd>
                  </>
                ) : null}
              </dl>
            </section>

            <section className={styles.card} aria-label="Findings">
              <h2>Findings</h2>
              {(record.findings ?? []).length === 0 ? (
                <p className={styles.empty}>The service reported no findings for this case.</p>
              ) : (
                <ul className={styles.checklist}>
                  {(record.findings ?? []).map((finding) => (
                    <li key={finding.code}>
                      <span className={`${styles.pill} ${styles.pillWarn}`}>{finding.code}</span>
                      <p className={styles.bucketNote}>{finding.message}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className={styles.card} aria-label="Evidence">
            <h2>Evidence</h2>
            <EvidenceTable evidence={evidence.data?.evidence ?? record.evidence ?? []} />
            {(evidence.data?.unresolved_items ?? []).length > 0 ? (
              <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
                <strong>Unresolved evidence:</strong> {(evidence.data?.unresolved_items ?? []).join(", ")}
              </div>
            ) : null}
            {evidenceVersion ? (
              <p className={styles.mono}>evidence_version {evidenceVersion}</p>
            ) : (
              <p className={styles.bucketNote}>No evidence version was returned, so validation is unavailable.</p>
            )}
          </section>

          <div className={styles.split}>
            <section className={styles.card} aria-label="Validate review">
              <h2>Validate review (read-only)</h2>
              <p>
                A review validation confirms the request against current evidence. It is not persisted, not a lock and
                grants no accounting authority.
              </p>
              {canValidate ? (
                <>
                  <label className={styles.field}>
                    <span>Review note</span>
                    <textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      rows={3}
                      placeholder="Why this case is being acknowledged"
                      className={styles.textarea}
                    />
                  </label>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonPrimary}`}
                    onClick={() => void submitReviewValidation()}
                    disabled={validateReview.isPending}
                  >
                    <ShieldCheck size={14} aria-hidden />
                    {validateReview.isPending ? "Validating…" : "Validate review"}
                  </button>
                </>
              ) : (
                <p className={styles.bucketNote}>
                  Review validation is not offered for this case: the service did not list <code>validate_review</code> among
                  its allowed actions.
                </p>
              )}
              {reviewOutcome ? (
                <div className={styles.notice} role="status">
                  {reviewOutcome}
                </div>
              ) : null}
              {reviewConflict ? (
                <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                  <AlertTriangle size={14} aria-hidden /> {reviewConflict}
                </div>
              ) : null}
            </section>

            <section className={styles.card} aria-label="Validate source evidence">
              <h2>Validate source evidence</h2>
              <p>
                Re-reads the exact source records for this case and compares them with the evidence version. A stale
                source is reported as a conflict, never quietly accepted.
              </p>
              <button
                type="button"
                className={styles.button}
                onClick={() => void submitSourceValidation()}
                disabled={validateSources.isPending || !evidenceVersion}
              >
                <RefreshCw size={14} aria-hidden />
                {validateSources.isPending ? "Checking sources…" : "Validate sources"}
              </button>
              {sourceOutcome ? (
                <div className={styles.notice} role="status">
                  {sourceOutcome}
                </div>
              ) : null}
              {sourceConflict ? (
                <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                  <AlertTriangle size={14} aria-hidden /> {sourceConflict}
                </div>
              ) : null}
            </section>
          </div>

          <section className={styles.card} aria-label="History">
            <h2>History</h2>
            <p className={styles.bucketNote}>
              {history.data?.persisted_case_history === false
                ? "Case history is assembled from existing audit logs and current source timestamps. No durable case history is stored."
                : "Case history from the service."}
            </p>
            {history.isError ? (
              <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                The case history could not be read: {errorMessage(history.error)}
              </div>
            ) : null}
            {(history.data?.events ?? []).length === 0 ? (
              <p className={styles.empty}>No history events were returned for this case.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Observed</th>
                      <th scope="col">Kind</th>
                      <th scope="col">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(history.data?.events ?? []).map((event, index) => (
                      <tr key={`${event.kind}-${event.id ?? event.source_id ?? index}`}>
                        <td>{event.observed_at ?? "Not stated"}</td>
                        <td>{event.kind}</td>
                        <td>
                          {event.action ?? event.note ?? event.source_kind ?? "—"}
                          {event.content_sha256 ? <div className={styles.mono}>{event.content_sha256}</div> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
