"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Download, FileSearch, FileText, Loader2, Pencil, RefreshCw, Sparkles, ZoomIn, ZoomOut } from "lucide-react";
import { documentsApi, type DocumentIntelligence } from "@/api/documents";
import { getErrorMessage } from "@/api/client";
import { useDocumentIntelligence } from "@/hooks/useDocuments";
import { useAppStore } from "@/store/useAppStore";
import { canReviewIntakeDocument, getIntakeReviewStatus, type IntakeReviewDecision } from "@/lib/intake-review";
import { isAPActionQuery } from "@/lib/ap-actions";
import DashboardLayout from "@/components/layout/DashboardLayout";
import "./document-workbench.css";

const fields = [
  ["vendor_name", "Supplier"], ["document_number", "Invoice Number"],
  ["document_date", "Issue Date"], ["due_date", "Due Date"], ["currency", "Currency"],
  ["subtotal", "Subtotal"], ["tax_amount", "Tax"], ["total_amount", "Total"],
] as const;
type Field = typeof fields[number][0];
type Values = Record<Field, string>;
const amounts = new Set<Field>(["subtotal", "tax_amount", "total_amount"]);
const required = new Set<Field>(["vendor_name", "document_number", "document_date", "currency", "total_amount"]);
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function valuesFrom(data: DocumentIntelligence): Values {
  const extracted = record(data.structured_data?.sections?.document);
  const totals = data.structured_data?.raw_totals ?? {};
  const document = record(data.document);
  return Object.fromEntries(fields.map(([key]) => [key, String(document[key] ?? extracted[key] ?? totals[key] ?? "")])) as Values;
}
function validate(values: Values): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  for (const [key, label] of fields) {
    if (required.has(key) && !values[key].trim()) errors[key] = `${label} is required.`;
    if (amounts.has(key) && values[key] && !/^\d+(?:\.\d+)?$/.test(values[key])) errors[key] = "Enter a non-negative amount without currency symbols or separators.";
    if ((key === "document_date" || key === "due_date") && values[key] && (!/^\d{4}-\d{2}-\d{2}$/.test(values[key]) || Number.isNaN(Date.parse(values[key])))) errors[key] = "Enter a valid date (YYYY-MM-DD).";
    if (key === "currency" && values[key] && !/^[A-Z]{3}$/.test(values[key])) errors[key] = "Use a three-letter ISO currency code.";
  }
  return errors;
}
function money(value: string, currency: string) {
  if (!value) return "";
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(value)); }
  catch { return `${value} ${currency}`.trim(); }
}
function httpStatus(error: unknown): number | undefined { return record(record(error).response).status as number | undefined; }
function normalizedField(key: Field, value: string): string {
  // Compare decimal representations without converting money to a binary float.
  return amounts.has(key) ? value.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : value;
}
function subscribeMobile(listener: () => void) {
  const media = window.matchMedia("(max-width: 600px)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const mobileLabels: Partial<Record<Field, string>> = { document_number: "Invoice number", document_date: "Invoice date", due_date: "Due date" };

export default function DocumentWorkbench({ documentId }: { documentId: string }) {
  const mobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia("(max-width: 600px)").matches, () => false);
  const query = useDocumentIntelligence(documentId);
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const router = useRouter();
  const cache = useQueryClient();
  const [draft, setDraft] = useState<Values | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const reviewInFlight = useRef(false);
  const [reviewState, setReviewState] = useState<IntakeReviewDecision | null>(null);
  const [reviewError, setReviewError] = useState("");
  const [previewError, setPreviewError] = useState(false);
  const [previewExpired, setPreviewExpired] = useState(false);
  const [zoom, setZoom] = useState(100);
  const data = query.data;
  const source = data?.source_document;
  const sameWorkspace = () => useAppStore.getState().activeWorkspace?.id === workspaceId;

  useEffect(() => {
    if (!source?.url || !source.expires_in) return;
    const remaining = Math.max(0, query.dataUpdatedAt + source.expires_in * 1000 - Date.now());
    const timer = window.setTimeout(() => setPreviewExpired(true), remaining);
    return () => window.clearTimeout(timer);
  }, [source?.url, source?.expires_in, query.dataUpdatedAt]);

  const refreshPreview = async () => {
    const result = await query.refetch();
    if (sameWorkspace() && !result.error) { setPreviewError(false); setPreviewExpired(false); }
  };

  if (query.isPending) return <DashboardLayout><div className="hc-workbench hc-loading" role="status"><Loader2 className="hc-spin" size={28}/><h1>Loading document</h1><p>Retrieving the document and its extraction results…</p></div></DashboardLayout>;
  if (query.isError || !data) {
    const status = httpStatus(query.error);
    if (status === 404) return <main className="hc-workbench hc-notfound-shell"><div className="hc-notfound-content"><section className="hc-notfound-card" role="alert"><div className="hc-notfound-icon"><FileText size={32}/></div><div className="hc-notfound-pill"><AlertTriangle size={12}/><span>ERROR 404 • {documentId.toUpperCase()}</span></div><h1>Document not found</h1><p>This invoice may have been removed or you may not have access to it.</p><Link className="hc-button hc-primary" href="/dashboard/history"><ArrowLeft size={16}/>Return to Invoices</Link></section><footer><strong>InvoiAI</strong><span>•</span><span>Document Intelligence Workbench</span></footer></div></main>;
    return <DashboardLayout><div className="hc-workbench hc-error-page" role="alert"><FileSearch size={40}/><h1>{status === 403 ? "Permission denied" : "Document retrieval failed"}</h1><p>{getErrorMessage(query.error, "We couldn't retrieve this document. Your changes have not been submitted.")}</p><div className="hc-actions"><Link className="hc-button" href="/dashboard/history">Back to invoices</Link>{status !== 403 && <button className="hc-button hc-primary" onClick={() => void query.refetch()}><RefreshCw size={16}/>Try again</button>}</div></div></DashboardLayout>;
  }

  const document = data.document;
  const values = draft ?? valuesFrom(data);
  const captureReady = document.capture_status === "complete";
  const processing = document.capture_status === "pending" || document.capture_status === "processing";
  const failed = document.capture_status === "failed";
  const status = getIntakeReviewStatus(document.human_review_status, reviewState);
  const warnings = document.validation_warnings ?? [];
  const duplicate = Boolean(data.analysis?.is_duplicate) || warnings.some((warning) => /duplicate|same file hash|file hash matches previous document/i.test(warning));
  const missing = Object.keys(validate(values)).length > 0;
  const confidence = Number(data.ocr?.confidence_score ?? data.ocr?.confidence);
  const hasConfidence = Number.isFinite(confidence) && (data.ocr?.confidence_score != null || data.ocr?.confidence != null);
  const confidenceLabel = hasConfidence ? `${(confidence <= 1 ? confidence * 100 : confidence).toFixed(1)}%` : "Not available";
  const lowConfidence = data.structured_data?.extraction_confidence === "low" || (hasConfidence && confidence < 0.85);
  const populated = fields.filter(([key]) => values[key] !== "").length;
  const progress = document.capture_progress;
  const canHandoff = captureReady && !draft && !missing && !duplicate && status === "accepted" && data.actions?.includes("run_ap");
  const sourceMime = source?.mime_type || (source?.file_type === "pdf" ? "application/pdf" : "");
  const isPdf = sourceMime.includes("pdf") || /\.pdf$/i.test(source?.file_name ?? "");
  const canPreview = Boolean(source?.url) && !previewError && !previewExpired;

  const save = async () => {
    if (!draft || inFlight.current || !sameWorkspace()) return;
    const validation = validate(draft);
    setErrors(validation);
    if (Object.keys(validation).length) return;
    inFlight.current = true; setSaving(true); setSaveError(""); setSaved(false);
    try {
      // Only edited header/amount values are sent. Never replace line items,
      // GL coding, matching allocations or capture overrides as a side effect.
      const original = valuesFrom(data);
      const payload = Object.fromEntries(fields.filter(([key]) => draft[key] !== original[key]).map(([key]) => [key, draft[key] === "" ? null : draft[key]]));
      if (Object.keys(payload).length) await documentsApi.updateCapture(documentId, payload);
      if (!sameWorkspace()) return;
      const refreshed = await query.refetch();
      if (!sameWorkspace()) return;
      if (refreshed.error) { setSaveError("Corrections were submitted, but the latest document could not be retrieved. Retry retrieval before continuing."); return; }
      const persisted = refreshed.data ? valuesFrom(refreshed.data) : null;
      if (!persisted || fields.some(([key]) => Object.hasOwn(payload, key) && normalizedField(key, persisted[key]) !== normalizedField(key, draft[key]))) {
        setSaveError("The server did not confirm these corrections. Your edits have been preserved. Reload or contact your workspace administrator before continuing.");
        return;
      }
      await cache.invalidateQueries({ queryKey: ["documents", workspaceId] });
      await cache.invalidateQueries({ queryKey: ["document", workspaceId, documentId] });
      await cache.invalidateQueries({ predicate: (entry) => isAPActionQuery(entry.queryKey, workspaceId, documentId) && !["document", "documents", "document-intelligence"].includes(String(entry.queryKey[0])) });
      setDraft(null); setSaved(true);
    } catch (error) {
      if (sameWorkspace()) setSaveError(getErrorMessage(error, "Could not save corrections. Your edits have been preserved."));
    } finally { inFlight.current = false; if (sameWorkspace()) setSaving(false); }
  };
  const review = async (decision: "approve" | "reject") => {
    if (reviewInFlight.current || !canReviewIntakeDocument(status, captureReady, reviewing) || !sameWorkspace()) return;
    reviewInFlight.current = true; setReviewing(true); setReviewError("");
    try {
      await documentsApi.review(documentId, decision);
      if (!sameWorkspace()) return;
      if (decision === "reject") { router.replace("/dashboard/history"); return; }
      setReviewState("accepted"); await query.refetch();
    } catch (error) { if (sameWorkspace()) setReviewError(getErrorMessage(error, "Intake review could not be saved.")); }
    finally { reviewInFlight.current = false; if (sameWorkspace()) setReviewing(false); }
  };

  return <DashboardLayout><div className={`hc-workbench${draft ? " hc-editing" : ""}`}>
    <div className="hc-mobile-context"><FileText size={18}/><span>Status from document record</span><strong>{documentId}</strong></div>
    <header className="hc-heading">
      <div className="hc-title-group"><Link className="hc-icon-button hc-back" href="/dashboard/history" aria-label="Back to invoices"><ArrowLeft size={20}/></Link><div><div className="hc-breadcrumb">Invoices <span>/</span> <strong>{documentId}</strong></div><div className="hc-title-row"><h1>Document Intelligence Workbench</h1><span className={`hc-badge ${processing ? "hc-blue" : failed ? "hc-red" : "hc-green"}`}>{processing ? <Loader2 size={14} className="hc-spin"/> : <CheckCircle2 size={14}/>} {processing ? "Extraction in progress" : failed ? "Extraction failed" : draft ? "Manual correction mode" : "Extraction Completed"}</span></div></div></div>
      <div className="hc-meta"><span><Sparkles size={16}/> Overall Confidence: <strong>{confidenceLabel}</strong></span>{typeof record(document).created_at === "string" && <><i/><span>Uploaded {new Date(String(record(document).created_at)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</span></>}{data.ocr?.page_count != null && <><i/><span>{String(data.ocr.page_count)} Pages</span></>}</div>
    </header>
    {processing && <section className="hc-notice hc-blue" role="status"><Loader2 className="hc-spin" size={20}/><div><h2>{document.capture_status === "pending" ? "Document uploaded — waiting for extraction" : "Extraction in progress"}</h2><p>{document.processing_message || "Your document is being read. The fields below will update as extraction completes."}</p>{progress != null && <progress aria-label="Extraction progress" max={100} value={progress}/>}</div></section>}
    {failed && <div className="hc-notice hc-red" role="alert"><AlertTriangle size={20}/><div><strong>OCR extraction failed</strong><p>{document.capture_error || document.error_message || "The original document is preserved. Return to intake to review recovery options."}</p><Link href="/dashboard/upload">Return to intake</Link></div></div>}
    {duplicate && <div className="hc-notice hc-amber" role="alert"><AlertTriangle size={20}/><div><strong>Possible duplicate document detected</strong><p>Review the duplicate evidence before AP handoff. No invoice has been deleted or automatically approved.</p></div></div>}
    {lowConfidence && !processing && <div className="hc-notice hc-amber" role="status"><AlertTriangle size={20}/><div><strong>Review extracted fields</strong><p>Extraction confidence is low. Check the original document and correct any inaccurate values. Per-field confidence is not supplied by this API.</p></div></div>}
    {warnings.length > 0 && <div className="hc-notice hc-amber"><AlertTriangle size={20}/><div><strong>Validation requires attention</strong><ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div></div>}
    {saved && <div className="hc-notice hc-green" role="status"><CheckCircle2 size={20}/><div><strong>Corrections saved successfully</strong><p>The latest document has been retrieved. Financial changes may require reapproval.</p></div></div>}
    {saveError && <div className="hc-notice hc-red" role="alert"><AlertTriangle size={20}/><div><strong>Correction save failed</strong><p>{saveError}</p><button className="hc-button" onClick={() => void save()} disabled={saving}>Retry save</button></div></div>}
    <div className="hc-columns">
      <section className="hc-panel hc-preview" aria-label="Original document">
        <div className="hc-mobile-preview-heading"><h2>Source document</h2>{data.ocr?.page_count != null && <span>{String(data.ocr.page_count)} pages</span>}</div>
        <div className="hc-preview-toolbar"><div><button className="hc-icon-button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(50, z - 10))} disabled={!canPreview || zoom <= 50}><ZoomOut size={20}/></button><span>{zoom}%</span><button className="hc-icon-button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(200, z + 10))} disabled={!canPreview || zoom >= 200}><ZoomIn size={20}/></button></div><span className="hc-preview-name" title={document.file_name}>{document.file_name || "Source document"}</span><div><button className="hc-icon-button" aria-label="Refresh source document" onClick={() => void refreshPreview()} disabled={query.isFetching}><RefreshCw size={18}/></button>{canPreview && <a className="hc-icon-button" href={source!.url} target="_blank" rel="noopener noreferrer" aria-label="Open or download original document"><Download size={20}/></a>}</div></div>
        <div className="hc-preview-canvas">{canPreview ? <div className="hc-source" style={{ width: `${zoom}%` }}>{isPdf ? <iframe key={source!.url} src={source!.url} title="Original invoice document"/> : <img src={source!.url} alt={source?.file_name || "Original invoice document"} onError={() => setPreviewError(true)}/>}</div> : <div className="hc-preview-unavailable"><FileText size={40}/><h2>{previewExpired ? "Document preview link expired" : "Document preview unavailable"}</h2><p>{previewExpired ? "For your security, document links expire. Request a new signed link to view the source." : "The original file has not been replaced. You can retry the authorized preview without losing your edits."}</p><button className="hc-button" onClick={() => void refreshPreview()} disabled={query.isFetching}><RefreshCw size={16}/>{query.isFetching ? "Requesting preview…" : "Retry preview"}</button></div>}</div>
      </section>
      <section className="hc-panel hc-fields" aria-labelledby="hc-fields-heading">
        <div className="hc-fields-heading"><div><h2 id="hc-fields-heading">{mobile ? "Captured details" : "Extracted Invoice Fields"}</h2><p>{draft ? "Edit extracted values. Original OCR is preserved." : "Verify AI-extracted values before routing to AP processing."}</p></div><span className="hc-badge hc-blue">{populated} / {fields.length} Populated</span></div>
        <form className="hc-field-grid" id="hc-correction-form" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          {fields.filter(([key]) => !mobile || !["subtotal", "tax_amount"].includes(key)).map(([key, label]) => <div className={`hc-field hc-field-${key}${key === "total_amount" ? " hc-total" : ""}${errors[key] ? " hc-invalid" : ""}`} key={key}>
            <div className="hc-field-label"><label htmlFor={`hc-${key}`}>{mobile ? mobileLabels[key] ?? label : label}</label>{draft && values[key] !== valuesFrom(data)[key] && <span className="hc-modified">Edited</span>}</div>
            <input id={`hc-${key}`} name={key} type={(draft || mobile) && (key === "document_date" || key === "due_date") ? "date" : "text"} inputMode={amounts.has(key) && (draft || mobile) ? "decimal" : undefined} value={!draft && !mobile && amounts.has(key) ? money(values[key], values.currency) : values[key]} readOnly={(!draft && !mobile) || saving || !captureReady} required={required.has(key)} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `hc-${key}-error` : undefined} onChange={(event) => { setDraft((current) => ({ ...(current ?? values), [key]: event.target.value })); setSaved(false); }}/>
            {errors[key] && <p className="hc-field-error" id={`hc-${key}-error`}>{errors[key]}</p>}
          </div>)}
        </form>
        {mobile ? <div className="hc-mobile-actions"><button type="submit" form="hc-correction-form" className="hc-button hc-primary" disabled={saving || !draft || !captureReady} aria-busy={saving}>{saving ? "Saving changes…" : "Save changes"}</button>{canHandoff ? <Link className="hc-button" href={`/dashboard/document/${encodeURIComponent(documentId)}/ap-processing`}>Continue to AP <ArrowRight size={16}/></Link> : <button className="hc-button" disabled>Continue to AP <ArrowRight size={16}/></button>}</div> : <div className="hc-field-actions">{draft ? <><button className="hc-button" disabled={saving} onClick={() => { setDraft(null); setSaveError(""); setErrors({}); }}>Cancel</button><button type="submit" form="hc-correction-form" className="hc-button hc-primary" disabled={saving} aria-busy={saving}>{saving ? <Loader2 size={16} className="hc-spin"/> : <Check size={16}/>} {saving ? "Saving corrections…" : "Save corrections"}</button></> : <><button className="hc-button" disabled={!captureReady} onClick={() => { setDraft(valuesFrom(data)); setSaved(false); setSaveError(""); }}><Pencil size={16}/> Edit / Correct fields</button>{canHandoff ? <Link className="hc-button hc-primary" href={`/dashboard/document/${encodeURIComponent(documentId)}/ap-processing`}>Continue to AP Processing <ArrowRight size={16}/></Link> : <button className="hc-button hc-primary" disabled>Continue to AP Processing <ArrowRight size={16}/></button>}</>}</div>}
        {!draft && !canHandoff && captureReady && <p className="hc-handoff-note">{missing ? "Complete the required fields before continuing." : duplicate ? "Resolve the suspected duplicate before continuing." : status !== "accepted" ? "Accept the document for intake before continuing. This is not financial approval." : "AP handoff is not available for this document."}</p>}
      </section>
    </div>
    {captureReady && <section className="hc-panel hc-intake" aria-label="Document intake review"><div><h2>Intake review</h2><p>{status === "accepted" ? "Accepted for intake. Financial approval remains a separate AP workflow." : "Accept the captured document or decline and archive it. Neither action approves an invoice."}</p></div>{status === "pending" && <div className="hc-actions"><button className="hc-button" disabled={reviewing || Boolean(draft)} onClick={() => void review("reject")}>Decline &amp; archive</button><button className="hc-button hc-primary" disabled={reviewing || Boolean(draft)} onClick={() => void review("approve")}>{reviewing ? "Saving…" : "Accept document"}</button></div>}{reviewError && <p role="alert">{reviewError}</p>}</section>}
    <div className="hc-legacy-links"><Link href={`/dashboard/document/${encodeURIComponent(documentId)}?view=analysis`}>Analysis, exports and detailed capture editor</Link></div>
  </div></DashboardLayout>;
}
