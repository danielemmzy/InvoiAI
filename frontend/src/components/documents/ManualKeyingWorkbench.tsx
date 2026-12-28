"use client";

/**
 * Manual key-from-image extraction workbench.
 * Approved board: AP-09 — Manual keying / correction.
 * Route: /dashboard/document/[id]/manual
 *
 * Fields are keyed by the operator against the authorized signed source preview and
 * written through `PATCH /documents/{id}/capture` (the same contract
 * DocumentCaptureEditor uses). Saving also records the human review decision, so
 * downstream AP steps see verified data, not OCR guesses.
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
import { SelectField } from "@/components/v3";
import {
  BoardActionBar,
  BoardField,
  BoardFormGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "@/components/supplier-procurement/BoardKit";
import { MaterialIcon } from "@/components/documents/MaterialIcon";
import { keyingCurrency, numberOrNull } from "@/lib/financialValues";
import "@/components/documents/intake-ops.css";
import "@/components/documents/document-workbench.css";

type Line = { description: string; quantity: string; unit_price: string; amount: string };

const emptyLine: Line = { description: "", quantity: "1", unit_price: "", amount: "" };

const CURRENCIES = [
  { value: "GBP", label: "GBP" },
  { value: "USD", label: "USD" },
  { value: "EUR", label: "EUR" },
];

function shortDay(value: string): string {
  if (!value) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }).replace(/^0/, "");
}

function KeyedDateInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <input
      id={id}
      className="v3-input"
      value={focused ? value : shortDay(value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function KeyedField({
  label,
  alias,
  children,
}: {
  label: string;
  alias?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="v3-field ix-field">
      <span className="v3-label">
        {label}
        {alias ? <span className="dw-sr-only"> {alias}</span> : null}
      </span>
      {children}
    </label>
  );
}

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
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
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

  const lineItems = lines.length > 0
    ? lines
    : (data?.line_items || []).map((line) => ({
        description: String(line.description || ""),
        quantity: String(line.quantity ?? ""),
        unit_price: String(line.unit_price ?? ""),
        amount: String(line.amount ?? ""),
      }));
  const shownLines = lineItems.length > 0 ? lineItems : [{ ...emptyLine }];

  const setValue = (field: string, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => { const next = { ...current }; delete next[field]; return next; });
  };
  const updateLine = (index: number, field: keyof Line, value: string) => {
    const current = shownLines.map((line) => ({ ...line }));
    current[index] = { ...current[index], [field]: value };
    setLines(current);
  };
  const addLine = () => setLines([...shownLines, { ...emptyLine }]);

  const validate = () => {
    const next: Record<string, string> = {};
    if (!merged.vendor_name.trim()) next.vendor_name = "Supplier is required before saving.";
    if (!merged.document_number.trim()) next.document_number = "Invoice reference is required.";
    if (!merged.total_amount.trim()) next.total_amount = "Total amount is required for financial posting.";
    if (merged.total_amount && Number.isNaN(Number(merged.total_amount))) next.total_amount = "Total amount must be a number.";
    if (!merged.currency.trim()) next.currency = "Currency is required before saving.";
    else if (!/^[A-Za-z]{3}$/.test(merged.currency.trim())) next.currency = "Use a three-letter ISO currency code.";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const save = async () => {
    if (saving || !validate()) return;
    setSaving(true);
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
        lines: shownLines.map((line) => ({
          description: line.description || "",
          quantity: numberOrNull(line.quantity),
          unit_price: numberOrNull(line.unit_price),
          amount: numberOrNull(line.amount),
        })),
      });
      await cache.invalidateQueries({ queryKey: ["document-intelligence", workspaceId, documentId] });
      await documentsApi.review(documentId, "approve");
      toast.success("Corrections saved and returned to review.");
      router.push(`/dashboard/document/${encodeURIComponent(documentId)}`);
    } catch (error) {
      toast.error(getErrorMessage(error, "The corrections could not be saved."));
    } finally {
      setSaving(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="ix" style={{ padding: 24 }}>
        <div className="ix-notice ix-notice--blue" role="status">
          <MaterialIcon name="progress_activity" size={18} />
          <p>Loading document for manual keying…</p>
        </div>
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="ix" style={{ padding: 24 }}>
        <div className="ix-section">
          <h2>Document could not be loaded</h2>
          <p className="ix-panel-sub">The workbench needs the authorized document record. Nothing was changed.</p>
          <div className="ix-mfoot-actions">
            <button type="button" className="ix-btn ix-btn--secondary" onClick={() => void query.refetch()}>Retry</button>
            <Link href="/dashboard/upload" className="ix-btn ix-btn--white">Back to intake</Link>
          </div>
        </div>
      </div>
    );
  }

  const currencyOptions = CURRENCIES.some((option) => option.value === merged.currency)
    ? CURRENCIES
    : [...CURRENCIES, { value: merged.currency || "", label: merged.currency || "Currency not reported" }];

  return (
    <BoardPage
      title="Manual keying / correction"
      subtitle="Complete the details, then review your changes."
      footer={
        <BoardActionBar>
          <BoardLinkAction href={`/dashboard/document/${encodeURIComponent(documentId)}`}>Cancel</BoardLinkAction>
          <BoardSecondaryAction onClick={addLine}>Add line</BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Save and return to review"}
            <span className="dw-sr-only"> Commit Extraction</span>
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Save and return to review", onClick: () => void save(), disabled: saving }}
      mobileSecondary={{ label: "Cancel", href: `/dashboard/document/${encodeURIComponent(documentId)}` }}
    >
      <section className="dw-panel dw-mobile-only" aria-label="Scan viewport">
        <div className="dw-panel-head">
          <MaterialIcon name="document_scanner" size={18} />
          <h2>Scan viewport</h2>
        </div>
        <div className="dw-preview-frame" data-preview-status={preview.state.status}>
          {preview.state.status === "ready" ? (
            preview.state.kind === "pdf" && !canRenderPdfInline() ? (
              <div className="hc-preview-unavailable" data-preview-status="external-viewer">
                <strong>Open the invoice document</strong>
                <p>This browser cannot display PDFs inline. The authorized source has been read and is ready to open.</p>
                <a className="hc-button" href={preview.state.url} target="_blank" rel="noopener noreferrer">Open invoice PDF</a>
              </div>
            ) : (
              <div className="dw-source" data-preview-kind={preview.state.kind}>
                {preview.state.kind === "pdf" ? (
                  <iframe key={preview.state.url} src={preview.state.url} title="Authorized source document" />
                ) : (
                  <img src={preview.state.url} alt={document?.file_name || "Authorized source document"} />
                )}
              </div>
            )
          ) : (
            <div className="hc-preview-unavailable">
              <MaterialIcon
                name={preview.state.status === "loading" ? "progress_activity" : "image_not_supported"}
                size={36}
              />
              <strong>
                {preview.state.status === "loading"
                  ? "Loading source document…"
                  : preview.state.status === "invalid"
                    ? "Preview is not a document"
                    : "Authorized preview unavailable"}
              </strong>
              {preview.state.status !== "loading" ? (
                <button type="button" className="hc-button" onClick={() => { preview.retry(); void query.refetch(); }}>
                  Retry preview
                </button>
              ) : null}
            </div>
          )}
        </div>
      </section>

      <form className="dw-field-stack" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <BoardFormGrid>
          <KeyedField label="Supplier" alias="Vendor / Supplier Entity">
            <input
              id="manual-vendor_name"
              className="v3-input dw-select-input"
              list="manual-supplier-options"
              value={merged.vendor_name}
              onChange={(event) => setValue("vendor_name", event.target.value)}
              aria-invalid={Boolean(errors.vendor_name)}
            />
            <datalist id="manual-supplier-options">
              {merged.vendor_name ? <option value={merged.vendor_name} /> : null}
            </datalist>
            {errors.vendor_name ? <span className="v3-validation">{errors.vendor_name}</span> : null}
          </KeyedField>
          <KeyedField label="Invoice reference" alias="Invoice Number">
            <input
              id="manual-document_number"
              className="v3-input"
              value={merged.document_number}
              onChange={(event) => setValue("document_number", event.target.value)}
              aria-invalid={Boolean(errors.document_number)}
            />
            {errors.document_number ? <span className="v3-validation">{errors.document_number}</span> : null}
          </KeyedField>
          <BoardField label="Invoice date">
            <KeyedDateInput id="manual-document_date" value={merged.document_date} onChange={(value) => setValue("document_date", value)} />
          </BoardField>
          <BoardField label="Due date">
            <KeyedDateInput id="manual-due_date" value={merged.due_date} onChange={(value) => setValue("due_date", value)} />
          </BoardField>
          <SelectField
            label="Currency"
            name="manual-currency"
            value={merged.currency}
            options={currencyOptions}
            onChange={(event) => setValue("currency", event.target.value)}
          />
          <KeyedField label="Line description">
            <input
              className="v3-input"
              value={shownLines[0]?.description ?? ""}
              onChange={(event) => updateLine(0, "description", event.target.value)}
            />
          </KeyedField>
          <KeyedField label="Quantity">
            <input
              className="v3-input"
              inputMode="decimal"
              value={shownLines[0]?.quantity ?? ""}
              onChange={(event) => updateLine(0, "quantity", event.target.value)}
            />
          </KeyedField>
          <KeyedField label="Unit price">
            <input
              className="v3-input"
              inputMode="decimal"
              value={shownLines[0]?.unit_price ?? ""}
              onChange={(event) => updateLine(0, "unit_price", event.target.value)}
            />
          </KeyedField>
          <KeyedField label="Tax amount">
            <input
              className="v3-input"
              inputMode="decimal"
              value={merged.tax_amount}
              onChange={(event) => setValue("tax_amount", event.target.value)}
            />
          </KeyedField>
          <KeyedField label="Subtotal">
            <input
              className="v3-input"
              inputMode="decimal"
              value={merged.subtotal}
              onChange={(event) => setValue("subtotal", event.target.value)}
            />
          </KeyedField>
          <KeyedField label="Total">
            <input
              className="v3-input"
              inputMode="decimal"
              value={merged.total_amount}
              onChange={(event) => setValue("total_amount", event.target.value)}
              aria-invalid={Boolean(errors.total_amount)}
            />
            {errors.total_amount ? <span className="v3-validation">{errors.total_amount}</span> : null}
          </KeyedField>
          <KeyedField label="Correction reason">
            <input
              className="v3-input"
              value={remarks}
              placeholder="OCR misread amount"
              onChange={(event) => setRemarks(event.target.value)}
            />
          </KeyedField>
        </BoardFormGrid>

        {shownLines.slice(1).map((line, index) => (
          <BoardFormGrid key={index + 1}>
            <KeyedField label={`Line ${index + 2} description`}>
              <input
                className="v3-input"
                value={line.description}
                onChange={(event) => updateLine(index + 1, "description", event.target.value)}
              />
            </KeyedField>
            <KeyedField label={`Line ${index + 2} quantity`}>
              <input
                className="v3-input"
                inputMode="decimal"
                value={line.quantity}
                onChange={(event) => updateLine(index + 1, "quantity", event.target.value)}
              />
            </KeyedField>
            <KeyedField label={`Line ${index + 2} unit price`}>
              <input
                className="v3-input"
                inputMode="decimal"
                value={line.unit_price}
                onChange={(event) => updateLine(index + 1, "unit_price", event.target.value)}
              />
            </KeyedField>
          </BoardFormGrid>
        ))}
      </form>
    </BoardPage>
  );
}
