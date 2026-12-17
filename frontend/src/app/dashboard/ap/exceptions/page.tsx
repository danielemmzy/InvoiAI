"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { useAPActionAccess, useAPExceptions, useAPWorkflowAction } from "@/hooks/useAP";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, FileText, Loader2, ShieldCheck } from "lucide-react";
import type { APException } from "@/api/ap";
import { apActionMessage, canWaiveException, createAPActionGate } from "@/lib/ap-actions";

import { buildExceptionProcessingHref } from "@/lib/apExceptionNavigation";
import styles from "./ExceptionsPage.module.css";

function money(value?: number | string | null, currency?: string | null) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (!currency) return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(n); }
  catch { return `${currency} ${n.toLocaleString()}`; }
}

function dateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function ExceptionsPage() {
  const q = useAPExceptions();
  const access = useAPActionAccess(true);
  const resolve = useAPWorkflowAction("resolve");
  const waiver = useAPWorkflowAction("waive");
  const gate = useRef(createAPActionGate());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, "resolve" | "waive" | undefined>>({});
  const [feedback, setFeedback] = useState<{ workspace?: string; text: string } | null>(null);

  async function act(exception: APException, waive = false) {
    const key = `${access.workspace}:${exception.id}`;
    const note = (notes[key] || "").trim();
    // A denied permission is not a validation error: refuse silently, the notice explains why.
    if (waive ? !access.canWaive : !access.canManage) return;
    if (waive && !canWaiveException(exception.exception_type, note, exception.severity)) return;
    await gate.current.run(key, async () => {
      setBusy((state) => ({ ...state, [key]: waive ? "waive" : "resolve" }));
      try {
        const result = await (waive ? waiver : resolve).execute({
          documentId: exception.document_id,
          exceptionId: exception.id,
          exceptionType: exception.exception_type,
          note,
        });
        if (result) setFeedback({ workspace: access.workspace, text: apActionMessage(waive ? "waive" : "resolve", result) });
      } catch {
        // The mutation already reports the failure; keep the note so it can be retried.
      } finally {
        setBusy((state) => ({ ...state, [key]: undefined }));
      }
    });
  }

  function invoiceHref(exception: APException) {
    const returnTo = typeof window === "undefined" ? "/dashboard/ap/exceptions" : `${window.location.pathname}${window.location.search}`;
    return buildExceptionProcessingHref(exception.document_id, exception.id, returnTo);
  }

  return (
    <DashboardLayout>
      <main className={styles.page}>
      <div className={styles.header}>
        <div><div className={styles.eyebrow}>Accounts payable</div><h1>Exceptions</h1><p>Resolve corrected issues or waive with a reason.</p></div>
      </div>
      {feedback && feedback.workspace === access.workspace && <div className={styles.feedback} role="status">{feedback.text}</div>}
      {access.isError && <div className={styles.feedback} role="alert">Workspace AP permissions could not be loaded, so actions are disabled. Refresh to try again.</div>}
      {!access.isLoading && !access.canManage && <div className={styles.feedback}>Finance management permission is required to resolve exceptions.</div>}
      {access.canApprove && !access.canWaive && <div className={styles.feedback}>A fresh financial MFA check is required to waive an exception. <Link href="/mfa?step_up=1">Verify MFA</Link></div>}
      {q.isLoading ? <div className={styles.state}><Loader2 className="spin" />Loading exceptions…</div> : q.isError ? <div className={styles.error} role="alert"><AlertTriangle size={17} /><span>Couldn’t load exceptions.</span><button type="button" onClick={() => void q.refetch()}>Retry</button></div> : (q.data ?? []).length === 0 ? <div className={styles.empty}><CheckCircle2 size={24} /><h2>No active exceptions</h2><p>New issues will appear here when an invoice needs attention.</p></div> : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th scope="col">Invoice &amp; vendor</th><th scope="col">Exception</th><th scope="col">Severity</th><th scope="col">Status</th><th scope="col" className={styles.amountHead}>Invoice amount</th><th scope="col">Variance / details</th><th scope="col">Created</th><th scope="col">Actions</th></tr></thead>
            <tbody>{(q.data ?? []).map((exception) => {
              const doc = exception.document;
              const actionKey = `${access.workspace}:${exception.id}`;
              const isBusy = !!busy[actionKey];
              const closed = ["resolved", "waived"].includes(exception.status);
              const canWaive = access.canWaive && canWaiveException(exception.exception_type, notes[actionKey] ?? "", exception.severity);
              const title = exception.title || exception.exception_type.replaceAll("_", " ");
              const description = exception.description || exception.message;
              const isCoding = exception.exception_type === "gl_coding_required";
              const noteId = `exception-note-${exception.id}`;
              return <tr key={exception.id}>
                <td data-label="Invoice &amp; vendor"><div className={styles.invoiceCell}><FileText size={16} aria-hidden="true" /><div><strong>{doc?.document_number || doc?.file_name || `Invoice ${exception.document_id.slice(0, 8)}`}</strong><span>{doc?.vendor_name || "Vendor unavailable"}</span></div></div></td>
                <td data-label="Exception"><strong className={styles.exceptionTitle}>{title}</strong>{description && <span className={styles.description}>{description}</span>}</td>
                <td data-label="Severity"><span className={`${styles.badge} ${styles[`severity_${(exception.severity || "review").toLowerCase()}`] || ""}`}>{exception.severity || "Review"}</span></td>
                <td data-label="Status"><span className={`${styles.badge} ${styles.status}`}>{exception.status.replaceAll("_", " ")}</span></td>
                <td data-label="Invoice amount" className={styles.amount}>{money(doc?.total_amount, doc?.currency)}</td>
                <td data-label="Variance / details"><div className={styles.variance}>{exception.expected_value != null && <span>Expected <strong>{exception.expected_value}</strong></span>}{exception.actual_value != null && <span>Actual <strong>{exception.actual_value}</strong></span>}{exception.variance != null && <span>Variance <strong>{exception.variance}</strong></span>}{exception.expected_value == null && exception.actual_value == null && exception.variance == null && <span>{description || "—"}</span>}</div></td>
                <td data-label="Created" className={styles.timestamp}>{dateTime(exception.created_at)}</td>
                <td data-label="Actions"><div className={styles.actions}>
                  <Link className={styles.reviewLink} href={invoiceHref(exception)}>Review invoice <ArrowRight size={14} aria-hidden="true" /></Link>
                  <details className={styles.actionDetails}>
                    <summary aria-label={`Resolve or waive ${title}`}><span>Resolve / waive</span><ChevronDown size={14} aria-hidden="true" /></summary>
                    <div className={styles.actionPanel}>
                      <label htmlFor={noteId}>{isCoding ? "Resolution note" : "Reason or resolution note"}</label>
                      <textarea id={noteId} rows={2} value={notes[actionKey] ?? ""} onChange={(e) => setNotes((state) => ({ ...state, [actionKey]: e.target.value }))} placeholder={isCoding ? "Describe the coding correction…" : "Required when waiving (at least 10 characters)"} disabled={isBusy || closed || (!access.canManage && !access.canApprove)} />
                      {exception.resolution_note && <p className={styles.previousNote}>Previous note: {exception.resolution_note}</p>}
                      {isCoding && <p className={styles.codingNote}>GL coding exceptions must be corrected with valid account coding; they cannot be waived.</p>}
                      <div className={styles.actionButtons}>
                        <button type="button" className={styles.resolveButton} disabled={isBusy || closed || !access.canManage} onClick={() => void act(exception, false)}>{busy[actionKey] === "resolve" ? <Loader2 size={14} className="spin" /> : <Check size={14} aria-hidden="true" />}Resolve after correction</button>
                        {!isCoding && <button type="button" className={styles.waiveButton} disabled={isBusy || closed || !canWaive} onClick={() => void act(exception, true)}>{busy[actionKey] === "waive" ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} aria-hidden="true" />}Waive with reason</button>}
                      </div>
                    </div>
                  </details>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
      </main>
    </DashboardLayout>
  );
}
