"use client";

import { useState } from "react";
import Link from "next/link";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { useAPExceptions } from "@/hooks/useAP";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, FileText, Loader2, ShieldCheck } from "lucide-react";
import { apApi, APException } from "@/api/ap";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/api/client";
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
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, "resolve" | "waive" | undefined>>({});

  async function act(exception: APException, waive = false) {
    const note = (notes[exception.id] || "").trim();
    if (waive && !note) { toast.error("Add a reason before waiving an exception."); return; }
    setBusy((state) => ({ ...state, [exception.id]: waive ? "waive" : "resolve" }));
    try {
      if (waive) await apApi.waiveException(exception.id, note);
      else await apApi.resolveException(exception.id, note);
      await qc.invalidateQueries({ queryKey: ["ap-exceptions"] });
      await qc.invalidateQueries({ queryKey: ["ap-status"] });
      toast.success(waive ? "Exception waived with a recorded reason." : "Exception resolved. The invoice workflow is rechecking the affected step.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not update this exception."));
    } finally {
      setBusy((state) => ({ ...state, [exception.id]: undefined }));
    }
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
      {q.isLoading ? <div className={styles.state}><Loader2 className="spin" />Loading exceptions…</div> : q.isError ? <div className={styles.error} role="alert"><AlertTriangle size={17} /><span>Couldn’t load exceptions.</span><button type="button" onClick={() => void q.refetch()}>Retry</button></div> : (q.data ?? []).length === 0 ? <div className={styles.empty}><CheckCircle2 size={24} /><h2>No active exceptions</h2><p>New issues will appear here when an invoice needs attention.</p></div> : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th scope="col">Invoice &amp; vendor</th><th scope="col">Exception</th><th scope="col">Severity</th><th scope="col">Status</th><th scope="col" className={styles.amountHead}>Invoice amount</th><th scope="col">Variance / details</th><th scope="col">Created</th><th scope="col">Actions</th></tr></thead>
            <tbody>{(q.data ?? []).map((exception) => {
              const doc = exception.document;
              const isBusy = !!busy[exception.id];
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
                      <textarea id={noteId} rows={2} value={notes[exception.id] ?? ""} onChange={(e) => setNotes((state) => ({ ...state, [exception.id]: e.target.value }))} placeholder={isCoding ? "Describe the coding correction…" : "Required when waiving"} />
                      {exception.resolution_note && <p className={styles.previousNote}>Previous note: {exception.resolution_note}</p>}
                      {isCoding && <p className={styles.codingNote}>GL coding exceptions must be corrected with valid account coding; they cannot be waived.</p>}
                      <div className={styles.actionButtons}>
                        <button type="button" className={styles.resolveButton} disabled={isBusy} onClick={() => void act(exception, false)}>{busy[exception.id] === "resolve" ? <Loader2 size={14} className="spin" /> : <Check size={14} aria-hidden="true" />}Resolve after correction</button>
                        {!isCoding && <button type="button" className={styles.waiveButton} disabled={isBusy || !(notes[exception.id] || "").trim()} onClick={() => void act(exception, true)}>{busy[exception.id] === "waive" ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} aria-hidden="true" />}Waive with reason</button>}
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
