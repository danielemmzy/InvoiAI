"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Check, FileSearch, FileText, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { documentsApi, type DocumentIntelligence } from "@/api/documents";
import { getErrorMessage } from "@/api/client";
import { useDocumentIntelligence } from "@/hooks/useDocuments";
import { canRenderPdfInline, useDocumentPreview } from "@/hooks/useDocumentPreview";
import { useAppStore } from "@/store/useAppStore";
import { canReviewIntakeDocument, getIntakeReviewStatus, type IntakeReviewDecision } from "@/lib/intake-review";
import { isAPActionQuery } from "@/lib/ap-actions";
import { numberOrNull } from "@/lib/financialValues";
import { SelectField } from "@/components/v3";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardField,
  BoardFormGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
  BoardSummaryCard,
} from "@/components/supplier-procurement/BoardKit";
import { SriNote } from "@/components/reconciliation/SriBoards";
import { MaterialIcon } from "./MaterialIcon";
import "./hermes-fonts.css";
import "./document-workbench.css";

const fields = [
  ["vendor_name", "Supplier"], ["document_number", "Invoice number"],
  ["document_date", "Invoice date"], ["due_date", "Due date"], ["currency", "Currency"],
  ["subtotal", "Subtotal"], ["tax_amount", "Tax amount"], ["total_amount", "Total"],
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
  const cents = (value: string) => Math.round(Number(value) * 100);
  if (values.subtotal && values.tax_amount && values.total_amount && !errors.subtotal && !errors.tax_amount && !errors.total_amount) {
    // Financial accuracy: the stated total must reconcile with its own breakdown.
    const sum = cents(values.subtotal) + cents(values.tax_amount);
    const reconciled = `${(sum / 100).toFixed(2)} ${values.currency || ""}`.trim();
    if (Number.isFinite(sum) && sum !== cents(values.total_amount)) errors.total_amount = `Total does not match subtotal + tax (${reconciled}).`;
  }
  if (values.document_date && values.due_date && !errors.document_date && !errors.due_date && values.due_date < values.document_date) errors.due_date = "Due date cannot be earlier than the issue date.";
  return errors;
}
function httpStatus(error: unknown): number | undefined { return record(record(error).response).status as number | undefined; }
function normalizedField(key: Field, value: string): string {
  // Compare decimal representations without converting money to a binary float.
  return amounts.has(key) ? value.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : value;
}
function formattedAmount(value: string): string {
  if (!value.trim()) return "";
  const numeric = Number(value.replace(/,/g, ""));
  if (!Number.isFinite(numeric)) return value;
  return numeric.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function subscribeMobile(listener: () => void) {
  const media = window.matchMedia("(max-width: 600px)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

const DOCUMENT_TYPES = [
  { value: "final_bill", label: "Final bill" },
  { value: "pro_forma", label: "Pro forma / deposit request" },
  { value: "credit_note", label: "Credit note" },
  { value: "statement", label: "Supplier statement" },
  { value: "receipt", label: "Receipt" },
  { value: "other", label: "Other" },
];

const CURRENCIES = [
  { value: "GBP", label: "GBP" },
  { value: "USD", label: "USD" },
  { value: "EUR", label: "EUR" },
];

function normalizeDocumentType(value: string): string {
  if (value === "invoice") return "final_bill";
  return DOCUMENT_TYPES.some((option) => option.value === value) ? value : "other";
}

function documentTypeLabel(value: string): string {
  const normalized = normalizeDocumentType(value);
  if (value === "invoice" || normalized === "final_bill") return "Final bill (suggested)";
  return DOCUMENT_TYPES.find((option) => option.value === normalized)?.label ?? "Other";
}

function shortDay(value: string): string {
  if (!value) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }).replace(/^0/, "");
}

function DateInput({
  id,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <input
      id={id}
      className="v3-input"
      value={focused ? value : shortDay(value)}
      readOnly={readOnly}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function AmountInput({
  id,
  value,
  onChange,
  readOnly,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const display = focused || !value.trim() ? value : formattedAmount(value);
  return (
    <input
      id={id}
      className="v3-input"
      inputMode="decimal"
      value={display}
      readOnly={readOnly}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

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
  const [previewOpen, setPreviewOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [mobileFocus, setMobileFocus] = useState<string | null>(null);
  const [documentType, setDocumentType] = useState<string | null>(null);
  const [lineDraft, setLineDraft] = useState<{ description: string; quantity: string; unit_price: string } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const data = query.data;
  const source = data?.source_document;
  const sameWorkspace = () => useAppStore.getState().activeWorkspace?.id === workspaceId;

  // The source preview is read once through the shared preview hook: a signed link
  // that answers with JSON (or anything that is not a document) becomes an explicit
  // unavailable state instead of being rendered into the viewer.
  const preview = useDocumentPreview({ documentId, source, revision: query.dataUpdatedAt });
  // The signed link expires on the server's clock; re-requesting it at that point is a
  // read, not a mutation, and it is the only thing the timer does.
  useEffect(() => {
    if (!source?.url || !source.expires_in) return;
    const remaining = Math.max(0, query.dataUpdatedAt + source.expires_in * 1000 - Date.now());
    const timer = window.setTimeout(() => { preview.retry(); void query.refetch(); }, remaining);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.url, source?.expires_in, query.dataUpdatedAt]);

  useEffect(() => {
    if (!previewOpen && !reviewOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setPreviewOpen(false); setReviewOpen(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen, reviewOpen]);

  const refreshPreview = async () => {
    const result = await query.refetch();
    if (sameWorkspace() && !result.error) preview.retry();
  };

  if (query.isPending) return <><div className="hc-workbench hc-loading" role="status"><Loader2 className="hc-spin" size={28}/><h1>Loading document</h1><p>Retrieving the document and its extraction results…</p></div></>;
  if (!query.isError && data && !data.document) {
    // A 200 answer that carries no document is not a document. Report the read
    // as unreadable instead of dereferencing a shape the contract does not
    // allow (that dereference used to take the whole page down).
    return <><div className="hc-workbench hc-error-page" role="alert"><FileSearch size={40}/><h1>Document answer could not be read</h1><p>The server answered, but the response did not contain the document this page needs. Nothing was changed.</p><div className="hc-actions"><Link className="hc-button" href="/dashboard/history">Back to invoices</Link><button className="hc-button hc-primary" onClick={() => void query.refetch()}><RefreshCw size={16}/>Try again</button></div></div></>;
  }
  if (query.isError || !data) {
    const status = httpStatus(query.error);
    if (status === 404) return <><main className="hc-workbench hc-notfound-shell"><div className="hc-notfound-content"><section className="hc-notfound-card" role="alert"><div className="hc-notfound-icon"><FileText size={32}/></div><div className="hc-notfound-pill"><AlertTriangle size={12}/><span>ERROR 404 • {documentId.toUpperCase()}</span></div><h1>Document not found</h1><p>This invoice may have been removed or you may not have access to it.</p><Link className="hc-button hc-primary" href="/dashboard/history"><ArrowLeft size={16}/>Return to Invoices</Link></section><footer><strong>InvoiAI</strong><span>•</span><span>Document Intelligence Workbench</span></footer></div></main></>;
    return <><div className="hc-workbench hc-error-page" role="alert"><FileSearch size={40}/><h1>{status === 403 ? "Permission denied" : "Document retrieval failed"}</h1><p>{getErrorMessage(query.error, "We couldn't retrieve this document. Your changes have not been submitted.")}</p><div className="hc-actions"><Link className="hc-button" href="/dashboard/history">Back to invoices</Link>{status !== 403 && <button className="hc-button hc-primary" onClick={() => void query.refetch()}><RefreshCw size={16}/>Try again</button>}</div></div></>;
  }

  const document = data.document;
  const values = draft ?? valuesFrom(data);
  const captureReady = document.capture_status === "complete";
  const processing = document.capture_status === "pending" || document.capture_status === "processing";
  const failed = document.capture_status === "failed";
  const status = getIntakeReviewStatus(document.human_review_status, reviewState);
  const warnings = document.validation_warnings ?? [];
  const duplicate = Boolean(data.analysis?.is_duplicate) || warnings.some((warning) => /duplicate|same file hash|file hash matches previous document/i.test(warning));
  const validationErrors = validate(values);
  const missing = Object.keys(validationErrors).length > 0;
  const missingRequired = Array.from(required).some((key) => !values[key].trim());
  const blockedNote = missingRequired ? "Complete the required fields before continuing." : "Resolve the field validation errors before continuing.";
  const errorEntries = Object.entries(errors).filter(([, message]) => message) as Array<[Field, string]>;
  const confidence = Number(data.ocr?.confidence_score ?? data.ocr?.confidence);
  const hasConfidence = Number.isFinite(confidence) && (data.ocr?.confidence_score != null || data.ocr?.confidence != null);
  const confidenceLabel = hasConfidence ? `${(confidence <= 1 ? confidence * 100 : confidence).toFixed(1)}%` : "Not available";
  const lowConfidence = data.structured_data?.extraction_confidence === "low" || (hasConfidence && confidence < 0.85);
  const canHandoff = captureReady && !draft && !missing && !duplicate && status === "accepted" && data.actions?.includes("run_ap");
  const previewState = preview.state;
  const canPreview = previewState.status === "ready";
  // A browser without an inline PDF viewer would show a white box, so the document is
  // offered as a file instead of pretending to display it.
  const pdfNeedsExternalViewer = previewState.status === "ready" && previewState.kind === "pdf" && !canRenderPdfInline();
  const previewExpired = previewState.status === "expired";
  const previewInvalid = previewState.status === "invalid";
  const previewLoading = previewState.status === "loading";

  const save = async (): Promise<boolean> => {
    if (inFlight.current || !sameWorkspace()) return false;
    const current = draft ?? valuesFrom(data);
    const validation = validate(current);
    setErrors(validation);
    if (Object.keys(validation).length) return false;
    inFlight.current = true; setSaving(true); setSaveError(""); setSaved(false);
    try {
      // Only edited header/amount values are sent. Never replace GL coding,
      // matching allocations or capture overrides as a side effect.
      const original = valuesFrom(data);
      const payload: Record<string, unknown> = Object.fromEntries(
        fields.filter(([key]) => current[key] !== original[key]).map(([key]) => [key, current[key] === "" ? null : current[key]]),
      );
      const nextType = documentType ?? normalizeDocumentType(String(document.document_type ?? ""));
      const originalType = normalizeDocumentType(String(document.document_type ?? ""));
      if (nextType !== originalType) payload.document_type = nextType;
      const rawLines = Array.isArray(data.line_items) ? data.line_items : [];
      const firstLine = rawLines[0] && typeof rawLines[0] === "object" ? (rawLines[0] as Record<string, unknown>) : null;
      const currentLine = lineDraft ?? {
        description: String(firstLine?.description ?? ""),
        quantity: String(firstLine?.quantity ?? ""),
        unit_price: String(firstLine?.unit_price ?? ""),
      };
      const originalLine = {
        description: String(firstLine?.description ?? ""),
        quantity: String(firstLine?.quantity ?? ""),
        unit_price: String(firstLine?.unit_price ?? ""),
      };
      const lineChanged =
        currentLine.description !== originalLine.description ||
        currentLine.quantity !== originalLine.quantity ||
        currentLine.unit_price !== originalLine.unit_price;
      if (lineChanged && rawLines.length > 0) {
        payload.lines = rawLines.map((line, index) => {
          const item = line && typeof line === "object" ? (line as Record<string, unknown>) : {};
          if (index !== 0) {
            return {
              description: String(item.description ?? ""),
              quantity: numberOrNull(item.quantity),
              unit_price: numberOrNull(item.unit_price),
              amount: numberOrNull(item.amount),
            };
          }
          return {
            description: currentLine.description,
            quantity: numberOrNull(currentLine.quantity),
            unit_price: numberOrNull(currentLine.unit_price),
            amount: numberOrNull(item.amount),
          };
        });
      }
      if (Object.keys(payload).length) await documentsApi.updateCapture(documentId, payload);
      if (!sameWorkspace()) return false;
      const refreshed = await query.refetch();
      if (!sameWorkspace()) return false;
      if (refreshed.error) { setSaveError("Corrections were submitted, but the latest document could not be retrieved. Retry retrieval before continuing."); return false; }
      const persisted = refreshed.data ? valuesFrom(refreshed.data) : null;
      if (!persisted || fields.some(([key]) => Object.hasOwn(payload, key) && normalizedField(key, persisted[key]) !== normalizedField(key, current[key]))) {
        setSaveError("The server did not confirm these corrections. Your edits have been preserved. Reload or contact your workspace administrator before continuing.");
        return false;
      }
      await cache.invalidateQueries({ queryKey: ["documents", workspaceId] });
      await cache.invalidateQueries({ queryKey: ["document", workspaceId, documentId] });
      await cache.invalidateQueries({ predicate: (entry) => isAPActionQuery(entry.queryKey, workspaceId, documentId) && !["document", "documents", "document-intelligence"].includes(String(entry.queryKey[0])) });
      setDraft(null); setErrors({}); setDocumentType(null); setLineDraft(null); setSaved(true);
      return true;
    } catch (error) {
      if (sameWorkspace()) setSaveError(getErrorMessage(error, "Could not save corrections. Your edits have been preserved."));
      return false;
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

  const retryExtraction = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await documentsApi.retryProcessing(documentId);
      await query.refetch();
    } catch (error) {
      setSaveError(getErrorMessage(error, "The extraction retry could not be started."));
    } finally {
      setRetrying(false);
    }
  };

  const confirmAndContinue = async () => {
    const current = draft ?? valuesFrom(data);
    if (duplicate || Object.keys(validate(current)).length > 0) {
      setErrors(validate(current));
      return;
    }
    const ok = await save();
    if (!ok) return;
    if (status === "pending") {
      try {
        setReviewing(true);
        await documentsApi.review(documentId, "approve");
        setReviewState("accepted");
      } catch (error) {
        setReviewError(getErrorMessage(error, "Intake review could not be saved."));
        return;
      } finally {
        setReviewing(false);
      }
    }
    router.push(`/dashboard/document/${encodeURIComponent(documentId)}/ap-processing`);
  };

  if (mobile) {
    const pageCount = Number(data.ocr?.page_count ?? data.ocr?.pages?.length ?? 0) > 0 ? Number(data.ocr?.page_count ?? data.ocr?.pages?.length) : 1;
    const fieldValue = (key: Field) => values[key] ?? "";
    const setMobileField = (key: Field, value: string) => {
      setDraft((current) => ({ ...(current ?? values), [key]: value }));
      setSaved(false);
      if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
    };
    const mobileNotice = <>
      {processing && <div className="hc-m-notice blue" role="status"><MaterialIcon name="progress_activity" size={18} className="hc-spin" /><div><strong>{document.capture_status === "pending" ? "Document uploaded — waiting for extraction" : "Extraction in progress"}</strong><p>{document.processing_message || "The fields below update as extraction completes."}</p></div></div>}
      {failed && <div className="hc-m-notice red" role="alert"><MaterialIcon name="error" size={18} /><div><strong>OCR extraction failed</strong><p>{document.capture_error || document.error_message || "The original document is preserved."}</p></div></div>}
      {duplicate && <div className="hc-m-notice amber" role="alert"><MaterialIcon name="warning" size={18} /><div><strong>Possible duplicate document detected</strong><p>Review duplicate evidence before AP handoff.</p></div></div>}
      {lowConfidence && !processing && <div className="hc-m-notice amber" role="status"><MaterialIcon name="warning" size={18} /><div><strong>Review extracted fields</strong><p>Extraction confidence is low. Per-field confidence is not supplied by this API.</p></div></div>}
      {warnings.length > 0 && <div className="hc-m-notice amber"><MaterialIcon name="warning" size={18} /><div><strong>Validation requires attention</strong>{warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div></div>}
      {saved && <div className="hc-m-notice green" role="status"><MaterialIcon name="check_circle" size={18} /><div><strong>Corrections saved successfully</strong><p>The latest document has been retrieved. Financial changes may require reapproval.</p></div></div>}
      {saveError && <div className="hc-m-notice red" role="alert"><MaterialIcon name="warning" size={18} /><div><strong>Correction save failed</strong><p>{saveError}</p><button type="button" className="hc-m-inline-btn" onClick={() => void save()} disabled={saving}>Retry save</button></div></div>}
    </>;
    return <><div className={`hc-mobile-capture${draft ? " editing" : ""}`}>
        <main className="hc-m-main">
          <h1 className="hc-sr-only">{documentId} capture review</h1>
          <button type="button" className="hc-m-status-row" onClick={() => setReviewOpen(true)} aria-haspopup="dialog" aria-controls="intake-review-sheet" title="Open intake review">
            <div><MaterialIcon name="description" size={18} /><span>Status from document record</span></div>
            <span className="hc-sr-only">{processing ? "Extraction in progress" : failed ? "Extraction failed" : status === "accepted" ? "Accepted for intake" : "Ready for review"}</span>
          </button>
          <section className="hc-m-card hc-m-preview-card" aria-labelledby="hc-m-preview-heading">
            <div className="hc-m-card-head">
              <h2 id="hc-m-preview-heading">Illustrative invoice preview</h2>
              <span>Page 1 of {pageCount}</span>
            </div>
            <div className="hc-m-skeleton" aria-hidden="true">
              <div className="hc-m-skel-top">
                <div className="hc-m-skel-brand"><div className="b1" /><div className="b2" /></div>
                <div className="hc-m-skel-pill"><span /></div>
              </div>
              <div className="hc-m-skel-divider" />
              <div className="hc-m-skel-grid">
                <div className="hc-m-skel-col"><div className="l1" /><div className="l2" /></div>
                <div className="hc-m-skel-col right"><div className="l1" /><div className="l2" /></div>
              </div>
              <div className="hc-m-skel-box">
                <div className="hc-m-skel-row"><div className="r1l" /><div className="r1r" /></div>
                <div className="hc-m-skel-row"><div className="r2l" /><div className="r2r" /></div>
              </div>
            </div>
            <button id="open-preview-btn" type="button" className="hc-m-outline-btn" onClick={() => setPreviewOpen(true)}>
              <MaterialIcon name="visibility" size={18} /><span>View source document</span>
            </button>
          </section>
          {mobileNotice}
          <section className="hc-m-card hc-m-details" aria-labelledby="captured-details-heading">
            <h2 id="captured-details-heading">Captured details</h2>
            <form id="hc-mobile-form" className="hc-m-form" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
              <div className="hc-m-field">
                <label htmlFor="hc-m-vendor_name">Supplier</label>
                <input id="hc-m-vendor_name" name="vendor_name" type="text" value={fieldValue("vendor_name")} readOnly={saving || !captureReady} aria-invalid={Boolean(errors.vendor_name)} onChange={(event) => setMobileField("vendor_name", event.target.value)} />
                {errors.vendor_name && <p className="hc-m-field-error" role="alert">{errors.vendor_name}</p>}
              </div>
              <div className="hc-m-field">
                <label htmlFor="hc-m-document_number">Invoice number</label>
                <input id="hc-m-document_number" name="document_number" type="text" className="tnum" value={fieldValue("document_number")} readOnly={saving || !captureReady} aria-invalid={Boolean(errors.document_number)} onChange={(event) => setMobileField("document_number", event.target.value)} />
                {errors.document_number && <p className="hc-m-field-error" role="alert">{errors.document_number}</p>}
              </div>
              <div className="hc-m-grid-2">
                <div className="hc-m-field">
                  <label htmlFor="hc-m-document_date">Invoice date</label>
                  <input id="hc-m-document_date" name="document_date" type="text" inputMode="numeric" className="tnum" value={fieldValue("document_date")} readOnly={saving || !captureReady} aria-invalid={Boolean(errors.document_date)} onChange={(event) => setMobileField("document_date", event.target.value)} />
                  {errors.document_date && <p className="hc-m-field-error" role="alert">{errors.document_date}</p>}
                </div>
                <div className="hc-m-field">
                  <label htmlFor="hc-m-due_date">Due date</label>
                  <input id="hc-m-due_date" name="due_date" type="text" inputMode="numeric" className="tnum" placeholder="Not provided" value={fieldValue("due_date")} readOnly={saving || !captureReady} aria-invalid={Boolean(errors.due_date)} onChange={(event) => setMobileField("due_date", event.target.value)} />
                  {errors.due_date && <p className="hc-m-field-error" role="alert">{errors.due_date}</p>}
                </div>
              </div>
              <div className="hc-m-grid-3">
                <div className="hc-m-field">
                  <label htmlFor="hc-m-currency">Currency</label>
                  <input id="hc-m-currency" name="currency" type="text" value={fieldValue("currency")} readOnly={saving || !captureReady} aria-invalid={Boolean(errors.currency)} onChange={(event) => setMobileField("currency", event.target.value)} />
                  {errors.currency && <p className="hc-m-field-error" role="alert">{errors.currency}</p>}
                </div>
                <div className="hc-m-field span-2">
                  <label htmlFor="hc-m-total_amount">Total</label>
                  <input id="hc-m-total_amount" name="total_amount" type="text" inputMode="decimal" className="tnum hc-m-total-input" value={mobileFocus === "total_amount" ? fieldValue("total_amount") : formattedAmount(fieldValue("total_amount"))} readOnly={saving || !captureReady} aria-invalid={Boolean(errors.total_amount)} onFocus={() => setMobileFocus("total_amount")} onBlur={() => setMobileFocus(null)} onChange={(event) => setMobileField("total_amount", event.target.value)} />
                  {errors.total_amount && <p className="hc-m-field-error" role="alert">{errors.total_amount}</p>}
                </div>
              </div>
            </form>
          </section>
        </main>
        <div className="hc-m-actions">
          <button type="submit" form="hc-mobile-form" className="hc-m-primary" disabled={saving || !captureReady} aria-busy={saving}>{saving ? "Saving changes…" : "Save changes"}</button>
          {canHandoff
            ? <Link className="hc-m-secondary" href={`/dashboard/document/${encodeURIComponent(documentId)}/ap-processing`}><span>Continue to AP</span><MaterialIcon name="arrow_forward" size={18} /></Link>
            : <button type="button" className="hc-m-secondary" disabled title={missing ? blockedNote : duplicate ? "Resolve the suspected duplicate before continuing." : status !== "accepted" ? "Accept the document for intake before continuing." : "AP handoff is not available for this document."}><span>Continue to AP</span><MaterialIcon name="arrow_forward" size={18} /></button>}
        </div>
        <div className={`hc-m-sheet-backdrop${previewOpen || reviewOpen ? " open" : ""}`} aria-hidden="true" onClick={() => { setPreviewOpen(false); setReviewOpen(false); }} />
        <div id="preview-sheet" role="dialog" aria-modal="true" aria-labelledby="hc-m-sheet-title" aria-hidden={!previewOpen} className={`hc-m-sheet${previewOpen ? " open" : ""}`}>
          <div className="hc-m-sheet-head">
            <div>
              <h3 id="hc-m-sheet-title">Source document</h3>
              <span>{documentId} · {document.file_name || "Original source document"}</span>
            </div>
            <button type="button" className="hc-m-sheet-close" aria-label="Close source document preview" onClick={() => setPreviewOpen(false)}><MaterialIcon name="close" size={22} /></button>
          </div>
          <div className="hc-m-sheet-body">
            {canPreview && pdfNeedsExternalViewer ? (
              <div className="hc-m-sheet-empty" data-preview-status="external-viewer">
                <MaterialIcon name="open_in_new" size={32} />
                <h4>Open the invoice document</h4>
                <p>This browser cannot display PDFs inline. The authorized source has been read and is ready to open.</p>
                <a className="hc-m-inline-btn" href={previewState.url} target="_blank" rel="noopener noreferrer">Open invoice PDF</a>
              </div>
            ) : canPreview ? (
              <div className="hc-m-sheet-doc" data-preview-kind={previewState.kind} data-preview-bytes={previewState.byteLength}>
                {previewState.kind === "pdf"
                  ? <iframe key={previewState.url} src={previewState.url} title="Original invoice document" />
                  : <img src={previewState.url} alt={source?.file_name || "Original invoice document"} />}
              </div>
            ) : <div className="hc-m-sheet-empty" data-preview-status={previewState.status}>
              <MaterialIcon name={previewLoading ? "progress_activity" : "description"} size={32} />
              <h4>{previewLoading ? "Loading source document…" : previewExpired ? "Document preview link expired" : previewInvalid ? "Preview is not a document" : "Source preview unavailable"}</h4>
              <p>{previewLoading ? "Reading the authorized source for this invoice." : previewExpired ? "For your security, document links expire. Request a new signed link to view the source." : previewInvalid ? "The workspace answered the preview request with something that is not a document, so nothing is shown rather than an unreadable page." : source?.url ? "The original file has not been replaced. Retry the authorized preview." : "No authorized source preview is available for this document."}</p>
              {!previewLoading && (previewExpired || previewInvalid || source?.url) && <button type="button" className="hc-m-inline-btn" onClick={() => void refreshPreview()} disabled={query.isFetching}>{query.isFetching ? "Requesting preview…" : "Retry preview"}</button>}
            </div>}
          </div>
        </div>
        <div id="intake-review-sheet" role="dialog" aria-modal="true" aria-labelledby="hc-m-review-title" aria-hidden={!reviewOpen} className={`hc-m-sheet${reviewOpen ? " open" : ""}`}>
          <div className="hc-m-sheet-head">
            <div>
              <h3 id="hc-m-review-title">Intake review</h3>
              <span>{documentId} · {status === "accepted" ? "Accepted for intake" : "Review required"}</span>
            </div>
            <button type="button" className="hc-m-sheet-close" aria-label="Close intake review" onClick={() => setReviewOpen(false)}><MaterialIcon name="close" size={22} /></button>
          </div>
          <div className="hc-m-sheet-body">
            <section className="hc-m-review-body">
              <p>{status === "accepted" ? "Accepted for intake. Financial approval remains a separate AP workflow." : "Accept the captured document or decline and archive it. Neither action approves an invoice."}</p>
              {!captureReady && <p>Intake decisions become available after extraction completes.</p>}
              {reviewError && <div className="hc-m-notice red" role="alert"><MaterialIcon name="warning" size={18} /><div><strong>Intake review could not be saved</strong><p>{reviewError}</p></div></div>}
              {captureReady && status === "pending" && <div className="hc-m-intake-actions">
                <button type="button" className="hc-m-outline-btn" disabled={reviewing || Boolean(draft) || saving} onClick={() => void review("reject")}>Decline &amp; archive</button>
                <button type="button" className="hc-m-outline-btn" disabled={reviewing || Boolean(draft) || saving} onClick={() => void review("approve")}>{reviewing ? "Saving…" : "Accept document"}</button>
              </div>}
              {draft && <p>Save or cancel your field edits before accepting or declining.</p>}
              <Link className="hc-m-legacy-link" href={`/dashboard/document/${encodeURIComponent(documentId)}?view=analysis`}>Analysis, exports and detailed capture editor</Link>
            </section>
          </div>
        </div>
    </div></>;
  }

  const pageCount = Number(data.ocr?.page_count ?? data.ocr?.pages?.length ?? 0) > 0 ? Number(data.ocr?.page_count ?? data.ocr?.pages?.length) : 1;

  if (!captureReady) {
    return (
      <BoardPage
        title="Processing / OCR wait"
        subtitle="Review the record, related evidence and available actions."
        footer={
          <BoardActionBar>
            <BoardPrimaryAction onClick={() => void retryExtraction()} disabled={retrying}>
              {retrying ? "Retrying extraction…" : "Retry extraction"}
            </BoardPrimaryAction>
            <BoardSecondaryAction onClick={() => router.push("/dashboard/history")}>
              View document list
            </BoardSecondaryAction>
          </BoardActionBar>
        }
        mobileAction={{ label: "Retry extraction", onClick: () => void retryExtraction(), disabled: retrying }}
        mobileSecondary={{ label: "View document list", href: "/dashboard/history" }}
      >
        <BoardCardGrid>
          <BoardSummaryCard
            icon="document"
            tone="blue"
            title="Document PDF"
            value={`${document.file_name || "File name"} • page 1 / ${pageCount}`}
          />
          <BoardSummaryCard
            icon="clock"
            tone="lilac"
            title="Processing status"
            value={
              failed
                ? `${document.capture_error || document.error_message || "Extraction failed"} • last updated`
                : `${document.processing_message || "Extracting supplier and amounts"} • last updated`
            }
          />
          <BoardSummaryCard
            icon="document"
            tone="green"
            title="Job progress"
            value={
              failed
                ? "Queued → OCR → Review ready (actual state)"
                : document.capture_status === "processing"
                  ? "Queued → OCR → Extracting (actual state)"
                  : "Queued → OCR → Review ready (actual state)"
            }
          />
        </BoardCardGrid>
        {processing ? <SriNote>The extraction is still running. This screen re-reads the document as processing completes.</SriNote> : null}
        {saveError ? <SriNote tone="error">{saveError}</SriNote> : null}
      </BoardPage>
    );
  }

  const originalType = normalizeDocumentType(String(document.document_type ?? ""));
  const currentType = documentType ?? originalType;
  const rawLines = Array.isArray(data.line_items) ? data.line_items : [];
  const firstLine = rawLines[0] && typeof rawLines[0] === "object" ? (rawLines[0] as Record<string, unknown>) : null;
  const currentLine = lineDraft ?? {
    description: String(firstLine?.description ?? ""),
    quantity: String(firstLine?.quantity ?? ""),
    unit_price: String(firstLine?.unit_price ?? ""),
  };
  const updateValue = (key: Field, value: string) => {
    setDraft((current) => ({ ...(current ?? values), [key]: value }));
    setSaved(false);
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const updateLine = (key: "description" | "quantity" | "unit_price", value: string) => {
    setLineDraft((current) => ({ ...(current ?? currentLine), [key]: value }));
    setSaved(false);
  };
  const currencyOptions = CURRENCIES.some((option) => option.value === values.currency)
    ? CURRENCIES
    : [...CURRENCIES, { value: values.currency || "", label: values.currency || "Currency not reported" }];
  const typeOptions = DOCUMENT_TYPES.map((option) => ({
    ...option,
    label: option.value === originalType ? documentTypeLabel(String(document.document_type ?? "")) : option.label,
  }));

  return (
    <BoardPage
      title="Document workbench · review"
      subtitle="Review extracted data alongside the source document."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/work-queue">Back to queue</BoardLinkAction>
          <BoardLinkAction href={`/dashboard/document/${encodeURIComponent(documentId)}/manual`}>
            Manual entry
          </BoardLinkAction>
          <BoardSecondaryAction onClick={() => void save()} disabled={saving}>
            {saving ? "Saving draft…" : "Save draft"}
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => void confirmAndContinue()} disabled={saving || reviewing}>
            {reviewing ? "Saving…" : "Confirm extraction and continue"}
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Confirm extraction and continue", onClick: () => void confirmAndContinue(), disabled: saving || reviewing }}
      mobileSecondary={{ label: "Back to queue", href: "/dashboard/work-queue" }}
    >
      {duplicate ? (
        <SriNote tone="warning">
          <strong>Possible duplicate document detected.</strong> Review the duplicate evidence before continuing.
        </SriNote>
      ) : null}
      {lowConfidence ? (
        <SriNote tone="warning">
          <strong>Review extracted fields.</strong> Extraction confidence is low. Per-field confidence is not supplied by
          this API.
        </SriNote>
      ) : null}
      {warnings.length > 0 ? <SriNote tone="warning">{warnings.join(" · ")}</SriNote> : null}
      {errorEntries.length > 0 ? (
        <SriNote tone="error">{errorEntries.map(([, message]) => message).join(" · ")}</SriNote>
      ) : null}
      {saved ? <SriNote>Extraction values saved. The document has been re-read.</SriNote> : null}
      {saveError ? <SriNote tone="error">{saveError}</SriNote> : null}
      {reviewError ? <SriNote tone="error">{reviewError}</SriNote> : null}

      <ol className="dw-stepper" aria-label="Document workflow steps">
        {[
          { id: 1, label: "Upload", state: "done" },
          { id: 2, label: "Review", state: "active" },
          { id: 3, label: "Match", state: "todo" },
          { id: 4, label: "GL coding", state: "todo" },
          { id: 5, label: "Exceptions", state: "todo" },
          { id: 6, label: "Approval", state: "todo" },
          { id: 7, label: "Payment", state: "todo" },
        ].map((step) => (
          <li key={step.id} className={`dw-step dw-step--${step.state}`} aria-current={step.state === "active" ? "step" : undefined}>
            <span className="dw-step-number">{step.state === "done" ? <Check size={13} /> : step.id}</span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>

      <div className="dw-review-grid">
        <div className="dw-review-left">
          <section className="dw-panel" aria-label="Authorized PDF preview">
            <div className="dw-panel-head">
              <FileText size={18} aria-hidden="true" />
              <h2>Authorized PDF preview</h2>
            </div>
            <p className="dw-panel-note">Page 1 / {pageCount} • zoom controls • signed read</p>
            <div className="dw-preview-frame" data-preview-status={previewState.status}>
              {canPreview && pdfNeedsExternalViewer ? (
                <div className="hc-preview-unavailable" data-preview-status="external-viewer">
                  <FileText size={40} />
                  <h2>Open the invoice document</h2>
                  <p>This browser cannot display PDFs inline. The authorized source has been read and is ready to open.</p>
                  <a className="hc-button" href={previewState.url} target="_blank" rel="noopener noreferrer">Open invoice PDF</a>
                </div>
              ) : canPreview ? (
                <div className="dw-source" data-preview-kind={previewState.kind}>
                  {previewState.kind === "pdf" ? (
                    <iframe key={previewState.url} src={previewState.url} title="Original invoice document" />
                  ) : (
                    <img src={previewState.url} alt={source?.file_name || "Original invoice document"} />
                  )}
                </div>
              ) : (
                <div className="hc-preview-unavailable">
                  <FileText size={40} />
                  <h2>
                    {previewLoading
                      ? "Loading source document"
                      : previewExpired
                        ? "Document preview link expired"
                        : previewInvalid
                          ? "Preview is not a document"
                          : "Document preview unavailable"}
                  </h2>
                  <p>
                    {previewLoading
                      ? "Reading the authorized source for this invoice."
                      : previewExpired
                        ? "For your security, document links expire. Request a new signed link to view the source."
                        : previewInvalid
                          ? "The workspace answered the preview request with something that is not a document, so nothing is shown rather than an unreadable page."
                          : "The original file has not been replaced. You can retry the authorized preview without losing your edits."}
                  </p>
                  {!previewLoading ? (
                    <button className="hc-button" onClick={() => void refreshPreview()} disabled={query.isFetching}>
                      <RefreshCw size={16} />{query.isFetching ? "Requesting preview…" : "Retry preview"}
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </section>
          <section className="dw-panel" aria-label="AI evidence">
            <div className="dw-panel-head">
              <Sparkles size={18} aria-hidden="true" />
              <h2>AI evidence</h2>
            </div>
            <p className="dw-panel-note">
              Source field highlight; confidence only where returned{hasConfidence ? ` · ${confidenceLabel}` : ""}
            </p>
          </section>
        </div>

        <form className="dw-review-form" id="hc-correction-form" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <BoardFormGrid>
            <SelectField
              label="Document type"
              name="document_type"
              value={currentType}
              options={typeOptions}
              onChange={(event) => setDocumentType(event.target.value)}
            />
            <BoardField label="Supplier">
              <input
                id="hc-vendor_name"
                name="vendor_name"
                className="v3-input dw-select-input"
                list="dw-supplier-options"
                value={values.vendor_name}
                onChange={(event) => updateValue("vendor_name", event.target.value)}
                aria-invalid={Boolean(errors.vendor_name)}
              />
              <datalist id="dw-supplier-options">
                {values.vendor_name ? <option value={values.vendor_name} /> : null}
              </datalist>
            </BoardField>
            <BoardField label="Invoice number">
              <input
                id="hc-document_number"
                className="v3-input"
                value={values.document_number}
                onChange={(event) => updateValue("document_number", event.target.value)}
                aria-invalid={Boolean(errors.document_number)}
              />
            </BoardField>
            <BoardField label="Invoice date">
              <DateInput id="hc-document_date" value={values.document_date} onChange={(value) => updateValue("document_date", value)} />
            </BoardField>
            <BoardField label="Due date">
              <DateInput id="hc-due_date" value={values.due_date} onChange={(value) => updateValue("due_date", value)} />
            </BoardField>
            <SelectField
              label="Currency"
              name="currency"
              value={values.currency}
              options={currencyOptions}
              onChange={(event) => updateValue("currency", event.target.value)}
            />
            <BoardField label="Subtotal">
              <AmountInput id="hc-subtotal" value={values.subtotal} onChange={(value) => updateValue("subtotal", value)} />
            </BoardField>
            <BoardField label="Tax amount">
              <AmountInput id="hc-tax_amount" value={values.tax_amount} onChange={(value) => updateValue("tax_amount", value)} />
            </BoardField>
            <BoardField label="Total">
              <AmountInput id="hc-total_amount" value={values.total_amount} onChange={(value) => updateValue("total_amount", value)} />
            </BoardField>
            <BoardField label="Line item description">
              <input
                id="dw-line-description"
                className="v3-input"
                value={currentLine.description}
                onChange={(event) => updateLine("description", event.target.value)}
              />
            </BoardField>
            <BoardField label="Quantity">
              <input
                id="dw-line-quantity"
                className="v3-input"
                inputMode="decimal"
                value={currentLine.quantity}
                onChange={(event) => updateLine("quantity", event.target.value)}
              />
            </BoardField>
            <BoardField label="Unit price">
              <input
                id="dw-line-unit-price"
                className="v3-input"
                inputMode="decimal"
                value={currentLine.unit_price}
                onChange={(event) => updateLine("unit_price", event.target.value)}
              />
            </BoardField>
          </BoardFormGrid>
        </form>
      </div>
    </BoardPage>
  );
}
