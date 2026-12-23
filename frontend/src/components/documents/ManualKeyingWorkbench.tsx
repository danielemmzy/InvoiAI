"use client";

/**
 * Manual key-from-image extraction workbench.
 * Approved frames: 9820ddc5 (workbench) and e4bf45b7 (compact variant).
 * Route: /dashboard/document/[id]/manual
 *
 * The viewport is the authorized signed source preview for the document; fields
 * are keyed by the operator and written through `PATCH /documents/{id}/capture`
 * (the same contract DocumentCaptureEditor uses). Commit also records the human
 * review decision, so downstream AP steps see verified data, not OCR guesses.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { documentsApi } from "@/api/documents";
import { getErrorMessage } from "@/api/client";
import { useDocumentIntelligence } from "@/hooks/useDocuments";
import { canRenderPdfInline, useDocumentPreview } from "@/hooks/useDocumentPreview";
import { useAppStore } from "@/store/useAppStore";
import { MaterialIcon } from "@/components/documents/MaterialIcon";
import { keyingCurrency, numberOrNull } from "@/lib/financialValues";
import "@/components/documents/intake-ops.css";

type Line = { description: string; quantity: string; unit_price: string; amount: string };

const emptyLine: Line = { description: "", quantity: "1", unit_price: "", amount: "" };

export default function ManualKeyingWorkbench({ documentId }: { documentId: string }) {
  const query = useDocumentIntelligence(documentId);
  const cache = useQueryClient();
  const router = useRouter();
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const data = query.data;
  const document = data?.document;
  const source = data?.source_document;
  // Financial correctness gate: an unknown currency is never USD. The document's own code is used
  // when there is one; the field decides when the user keys it; otherwise the payload carries null.
  const documentCurrency = typeof document?.currency === "string" ? document.currency.trim().toUpperCase() : "";

  const [values, setValues] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const [remarks, setRemarks] = useState("");
  const [attested, setAttested] = useState(false);
  const [saving, setSaving] = useState<"draft" | "commit" | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState(100);
  const [invert, setInvert] = useState(false);
  // The same canonical preview the review composition uses: the signed link is read
  // once and only a real document is handed to the viewer.
  const preview = useDocumentPreview({ documentId, source, revision: query.dataUpdatedAt });

  const merged = useMemo(() => {
    const base = {
      vendor_name: String((document as { vendor_name?: string } | undefined)?.vendor_name || ""),
      document_number: String((document as { document_number?: string } | undefined)?.document_number || ""),
      vat_number: String((document as { vat_number?: string } | undefined)?.vat_number || ""),
      document_date: String((document as { document_date?: string } | undefined)?.document_date || ""),
      due_date: String((document as { due_date?: string } | undefined)?.due_date || ""),
      subtotal: String((document as { subtotal?: string | number } | undefined)?.subtotal ?? ""),
      tax_amount: String((document as { tax_amount?: string | number } | undefined)?.tax_amount ?? ""),
      total_amount: String((document as { total_amount?: string | number } | undefined)?.total_amount ?? ""),
      currency: String(document?.currency || ""),
    };
    return { ...base, ...values };
  }, [document, values]);

  // One validated authority for the currency: the unit shown on the line-item table and the
  // currency sent in the payload are the same value, or both are absent.
  const keying = keyingCurrency(merged.currency, documentCurrency);

  const lineItems = lines.length > 0 ? lines : (data?.line_items || []).map((line) => ({
    description: String(line.description || ""),
    quantity: String(line.quantity ?? ""),
    unit_price: String(line.unit_price ?? ""),
    amount: String(line.amount ?? ""),
  }));

  const confidence = useMemo(() => {
    const raw = data?.ocr?.confidence ?? (data?.ocr as { confidence_score?: number | string } | null)?.confidence_score;
    const numeric = raw == null ? null : Number(raw);
    if (numeric == null || Number.isNaN(numeric)) return null;
    return numeric <= 1 ? numeric * 100 : numeric;
  }, [data]);

  const setValue = (field: string, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => { const next = { ...current }; delete next[field]; return next; });
  };
  const updateLine = (index: number, field: keyof Line, value: string) => {
    const current = lineItems.map((line) => ({ ...line }));
    current[index] = { ...current[index], [field]: value };
    setLines(current);
  };
  const removeLine = (index: number) => setLines(lineItems.filter((_, position) => position !== index));
  const addLine = () => setLines([...lineItems, { ...emptyLine }]);

  const validate = () => {
    const next: Record<string, string> = {};
    if (!merged.vendor_name.trim()) next.vendor_name = "Vendor is required before dispatch.";
    if (!merged.document_number.trim()) next.document_number = "Invoice number is required.";
    if (!merged.total_amount.trim()) next.total_amount = "Total amount is required for financial posting.";
    if (merged.total_amount && Number.isNaN(Number(merged.total_amount))) next.total_amount = "Total amount must be a number.";
    if (!merged.currency.trim()) next.currency = "Currency is required before dispatch.";
    else if (!/^[A-Za-z]{3}$/.test(merged.currency.trim())) next.currency = "Use a three-letter ISO currency code.";
    if (!attested) next.attestation = "Confirm the attestation before dispatching to the work queue.";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const persist = async (mode: "draft" | "commit") => {
    if (mode === "commit" && !validate()) return;
    setSaving(mode);
    try {
      const overrides: Record<string, unknown> = {
        vat_number: merged.vat_number || null,
        manual_keying: true,
        manual_keying_remarks: remarks || null,
        manual_keying_at: new Date().toISOString(),
      };
      await documentsApi.updateCapture(documentId, {
        document_type: document?.document_type || "invoice",
        vendor_name: merged.vendor_name || null,
        document_number: merged.document_number || null,
        document_date: merged.document_date || null,
        due_date: merged.due_date || null,
        currency: keying.payload,
        subtotal: merged.subtotal === "" ? null : merged.subtotal,
        tax_amount: merged.tax_amount === "" ? null : merged.tax_amount,
        total_amount: merged.total_amount === "" ? null : merged.total_amount,
        overrides,
        // Financial correctness gate: a line value that was not keyed or not readable is sent
        // as null, never as 0. A genuine "0" is sent as 0.
        lines: lineItems.map((line) => ({
          description: line.description || "",
          quantity: numberOrNull(line.quantity),
          unit_price: numberOrNull(line.unit_price),
          amount: numberOrNull(line.amount),
        })),
      });
      await cache.invalidateQueries({ queryKey: ["document-intelligence", workspaceId, documentId] });
      if (mode === "commit") {
        await documentsApi.review(documentId, "approve");
        toast.success("Extraction committed and dispatched to the work queue.");
        router.push(`/dashboard/document/${encodeURIComponent(documentId)}`);
        return;
      }
      toast.success("Keyed values saved as a draft. The document is not dispatched yet.");
    } catch (error) {
      toast.error(getErrorMessage(error, mode === "commit" ? "Commit was rejected." : "Draft could not be saved."));
    } finally {
      setSaving(null);
    }
  };

  if (query.isLoading) return <div className="ix" style={{ padding: 24 }}><div className="ix-notice ix-notice--blue" role="status"><MaterialIcon name="progress_activity" size={18} /><p>Loading document for manual keying…</p></div></div>;
  if (query.isError) return <div className="ix" style={{ padding: 24 }}>
    <div className="ix-section">
      <h2>Document could not be loaded</h2>
      <p className="ix-panel-sub">The workbench needs the authorized document record. Nothing was changed.</p>
      <div className="ix-mfoot-actions"><button type="button" className="ix-btn ix-btn--secondary" onClick={() => void query.refetch()}>Retry</button><Link href="/dashboard/upload" className="ix-btn ix-btn--white">Back to intake</Link></div>
    </div>
  </div>;

  const lastError = document?.capture_error || document?.error_message || null;

  return <div className="ix">
    <div className="ix-batch">
      <header className="ix-batch-head">
        <nav className="ix-crumb" aria-label="Breadcrumb">
          <Link href="/dashboard/upload">Upload &amp; Intake</Link>
          <MaterialIcon name="chevron_right" size={14} />
          <Link href={`/dashboard/document/${encodeURIComponent(documentId)}`}>{document?.file_name || documentId}</Link>
          <MaterialIcon name="chevron_right" size={14} />
          <strong>Manual keying</strong>
        </nav>
        <div className="ix-batch-title-row">
          <h1>Manual Key-From-Image Extraction Workbench</h1>
          <span className="ix-badge ix-badge--muted">{document?.file_name || documentId}</span>
        </div>
        <div className="ix-batch-actions">
          <button type="button" className="ix-btn ix-btn--white" disabled title="Keying standard operating procedure is documented outside this surface."><MaterialIcon name="help_outline" size={16} />Keying SOP</button>
        </div>
      </header>

      <div className="ix-notice ix-notice--red" role="alert">
        <MaterialIcon name="warning" size={20} />
        <div>
          <strong>Manual intervention required.</strong> {lastError || "Automated extraction did not produce trustworthy values for this document, so every financial field must be keyed from the source image."}
          {confidence != null && <span className="ix-mono" style={{ marginLeft: 8 }}>OCR confidence {(confidence).toFixed(1)}%</span>}
        </div>
      </div>

      <div className="ix-keying-grid">
        <section className="ix-panel" aria-label="Scan viewport">
          <div className="ix-viewport-head">
            <span className="ix-card-title"><MaterialIcon name="document_scanner" size={18} />Scan viewport</span>
            <div className="ix-mfoot-actions">
              <div className="ix-zoom">
                <button type="button" aria-label="Zoom out" onClick={() => setZoom((current) => Math.max(50, current - 25))}><MaterialIcon name="zoom_out" size={18} /></button>
                <span>{zoom}%</span>
                <button type="button" aria-label="Zoom in" onClick={() => setZoom((current) => Math.min(200, current + 25))}><MaterialIcon name="zoom_in" size={18} /></button>
              </div>
              <button type="button" className={`ix-icon-btn ix-icon-btn--lg${invert ? " active" : ""}`} aria-pressed={invert} aria-label="Invert colours for legibility" onClick={() => setInvert((current) => !current)}><MaterialIcon name="invert_colors" size={18} /></button>
              <button type="button" className="ix-icon-btn ix-icon-btn--lg" aria-label="Rotate view" disabled title="Rotation is applied by the OCR preprocessor, not the viewer."><MaterialIcon name="rotate_right" size={18} /></button>
            </div>
          </div>
          <div className={`ix-scan${invert ? " is-inverted" : ""}`} data-preview-status={preview.state.status}>
            {preview.state.status === "ready" && preview.state.kind === "pdf" && !canRenderPdfInline()
              ? <div className="ix-scan-empty" data-preview-status="external-viewer">
                <MaterialIcon name="open_in_new" size={40} />
                <strong>Open the invoice document</strong>
                <p>This browser cannot display PDFs inline. The authorized source has been read and is ready to open while you key the fields.</p>
                {/* The scan viewport is a dark surface, so the action carries its own
                    on-surface colours instead of the light-page secondary button. */}
                <a className="ix-btn" href={preview.state.url} target="_blank" rel="noopener noreferrer" style={{ background: "#ffffff", color: "#151A32", fontWeight: 600 }}>Open invoice PDF</a>
              </div>
              : preview.state.status === "ready"
              ? (preview.state.kind === "pdf"
                ? <iframe key={preview.state.url} src={preview.state.url} title="Authorized source document" data-preview-kind="pdf" data-preview-bytes={preview.state.byteLength} style={{ width: `${zoom}%`, height: "100%", border: 0, background: "#fff" }} />
                : <img src={preview.state.url} alt={document?.file_name || "Authorized source document"} data-preview-kind="image" style={{ width: `${zoom}%`, objectFit: "contain" }} />)
              : <div className="ix-scan-empty">
                <MaterialIcon name={preview.state.status === "loading" ? "progress_activity" : "image_not_supported"} size={40} />
                <strong>{preview.state.status === "loading" ? "Loading source document…" : preview.state.status === "invalid" ? "Preview is not a document" : "Authorized preview unavailable"}</strong>
                <p>{preview.state.status === "loading" ? "Reading the authorized source for this invoice." : preview.state.status === "invalid" ? "The workspace answered the preview request with something that is not a document, so nothing is shown rather than an unreadable page." : preview.state.status === "expired" ? "The signed source link has expired. Request a new link to verify against the image; keying still writes to the document record." : "The signed source link is missing. Keying still writes to the document record; request a new link to verify against the image."}</p>
                {preview.state.status !== "loading" && <button type="button" className="ix-btn ix-btn--secondary" onClick={() => { preview.retry(); void query.refetch(); }} disabled={query.isFetching}><MaterialIcon name="refresh" size={18} />{query.isFetching ? "Requesting…" : "Retry preview"}</button>}
              </div>}
          </div>
        </section>

        <form className="ix-keying-form" onSubmit={(event) => event.preventDefault()}>
          <section className="ix-section" aria-label="Header and vendor verification">
            <h2>Header &amp; Vendor Verification</h2>
            <div className="ix-field-grid">
              <label className="ix-field"><span className="ix-label">Vendor / Supplier Entity <span className="ix-label-req">*</span></span><input className="ix-input" value={merged.vendor_name} onChange={(event) => setValue("vendor_name", event.target.value)} aria-invalid={Boolean(errors.vendor_name)} />{errors.vendor_name && <span className="ix-hint" style={{ color: "var(--ix-error-text)" }}>{errors.vendor_name}</span>}</label>
              <label className="ix-field"><span className="ix-label">Invoice Number <span className="ix-label-req">*</span></span><input className="ix-input" value={merged.document_number} onChange={(event) => setValue("document_number", event.target.value)} aria-invalid={Boolean(errors.document_number)} />{errors.document_number && <span className="ix-hint" style={{ color: "var(--ix-error-text)" }}>{errors.document_number}</span>}</label>
              <label className="ix-field"><span className="ix-label">Supplier Tax ID / VAT</span><input className="ix-input ix-mono" value={merged.vat_number} onChange={(event) => setValue("vat_number", event.target.value)} /></label>
              <label className="ix-field"><span className="ix-label">Invoice Issue Date</span><input className="ix-input" type="date" value={merged.document_date} onChange={(event) => setValue("document_date", event.target.value)} /></label>
              <label className="ix-field"><span className="ix-label">Payment Due Date</span><input className="ix-input" type="date" value={merged.due_date} onChange={(event) => setValue("due_date", event.target.value)} /></label>
              <label className="ix-field"><span className="ix-label">Currency <span className="ix-label-req">*</span></span><input className="ix-input ix-mono" value={merged.currency} maxLength={3} onChange={(event) => setValue("currency", event.target.value.toUpperCase())} aria-invalid={Boolean(errors.currency)} />{errors.currency && <span className="ix-hint" style={{ color: "var(--ix-error-text)" }}>{errors.currency}</span>}</label>
            </div>
          </section>

          <section className="ix-section" aria-label="Line items and coding">
            <div className="ix-section-head"><h2>Line Items &amp; GL Coding</h2><button type="button" className="ix-btn ix-btn--white" style={{ minHeight: 36 }} onClick={addLine}><MaterialIcon name="add_circle" size={16} />Add Line Item</button></div>
            <div className="ix-itable-wrap">
              <table className="ix-itable">
                <thead><tr><th>Description</th><th>Qty</th><th>Unit Rate ({keying.display})</th><th>Amount ({keying.display})</th><th /></tr></thead>
                <tbody>
                  {lineItems.length === 0 && <tr><td colSpan={5} style={{ height: 64, textAlign: "center", color: "var(--ix-muted)" }}>No line item captured. Add the lines printed on the voucher.</td></tr>}
                  {lineItems.map((line, index) => <tr key={index}>
                    <td><input className="ix-input" style={{ height: 36 }} value={line.description} onChange={(event) => updateLine(index, "description", event.target.value)} aria-label={`Line ${index + 1} description`} /></td>
                    <td><input className="ix-input" style={{ height: 36, width: 72 }} value={line.quantity} onChange={(event) => updateLine(index, "quantity", event.target.value)} aria-label={`Line ${index + 1} quantity`} /></td>
                    <td><input className="ix-input" style={{ height: 36, width: 110 }} value={line.unit_price} onChange={(event) => updateLine(index, "unit_price", event.target.value)} aria-label={`Line ${index + 1} unit rate`} /></td>
                    <td><input className="ix-input" style={{ height: 36, width: 110 }} value={line.amount} onChange={(event) => updateLine(index, "amount", event.target.value)} aria-label={`Line ${index + 1} amount`} /></td>
                    <td><button type="button" className="ix-icon-btn" aria-label={`Remove line ${index + 1}`} onClick={() => removeLine(index)}><MaterialIcon name="delete" size={16} /></button></td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            <div className="ix-totals">
              <label className="ix-field"><span className="ix-label">Subtotal</span><input className="ix-input" value={merged.subtotal} onChange={(event) => setValue("subtotal", event.target.value)} /></label>
              <label className="ix-field"><span className="ix-label">Tax</span><input className="ix-input" value={merged.tax_amount} onChange={(event) => setValue("tax_amount", event.target.value)} /></label>
              <label className="ix-field"><span className="ix-label">Total <span className="ix-label-req">*</span></span><input className="ix-input" value={merged.total_amount} onChange={(event) => setValue("total_amount", event.target.value)} aria-invalid={Boolean(errors.total_amount)} />{errors.total_amount && <span className="ix-hint" style={{ color: "var(--ix-error-text)" }}>{errors.total_amount}</span>}</label>
            </div>
          </section>

          <section className="ix-section" aria-label="Audit attestation">
            <h2>Audit Trail &amp; Compliance Attestation</h2>
            <label className="ix-checkrow">
              <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" checked={attested} onChange={(event) => setAttested(event.target.checked)} aria-invalid={Boolean(errors.attestation)} /></span>
              <span className="ix-checkrow-copy"><span>I certify that the financial values above reflect the physical scanned voucher with zero discrepancy. The operator and timestamp are recorded with the capture.</span></span>
            </label>
            {errors.attestation && <span className="ix-hint" style={{ color: "var(--ix-error-text)" }}>{errors.attestation}</span>}
            <label className="ix-field"><span className="ix-label">Operational remarks &amp; routing notes</span><textarea className="ix-input" style={{ height: 84, padding: 12 }} value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Optional context for the AP reviewer" /></label>
          </section>

          <div className="ix-mfoot" style={{ borderRadius: 12, border: "1px solid var(--ix-line)" }}>
            <Link href={`/dashboard/document/${encodeURIComponent(documentId)}`} className="ix-btn ix-btn--secondary"><MaterialIcon name="assignment_late" size={18} />Back to document</Link>
            <div className="ix-mfoot-actions">
              <button type="button" className="ix-btn ix-btn--white" disabled={saving !== null} onClick={() => void persist("draft")} aria-busy={saving === "draft"}><MaterialIcon name="save" size={18} />{saving === "draft" ? "Saving draft…" : "Save Draft"}</button>
              <button type="button" className="ix-btn ix-btn--primary" disabled={saving !== null} onClick={() => void persist("commit")} aria-busy={saving === "commit"}><MaterialIcon name="send_and_archive" size={18} />{saving === "commit" ? "Committing…" : "Commit Extraction & Dispatch to Work Queue"}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </div>;
}
