"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { useUpload, useBatchUpload } from "@/hooks/useUpload";
import { usePlanCatalog } from "@/hooks/useBilling";
import { useVendorsList } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { getErrorMessage } from "@/api/client";
import { describeUploadRejection } from "@/lib/uploadErrors";
import DuplicateUploadDialog from "@/components/documents/DuplicateUploadDialog";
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
import "./intake-ops.css";
import "./document-workbench.css";
import "./invoice-intake.css";

// Supported intake formats come from one place so the UI cannot claim a format
// the dropzone rejects.
const ACCEPTED_TYPES: Record<string, string[]> = { "application/pdf": [".pdf"], "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/webp": [".webp"] };
const MAX_SIZE_BYTES = 10 * 1024 * 1024;

function fileSizeLabel(file: File) {
  const bytes = file.size;
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function InvoiceIntakeHub() {
  const router = useRouter();
  const workspace = useAppStore((s) => s.activeWorkspace);
  const user = useAppStore((s) => s.user);
  const progress = useAppStore((s) => s.uploadProgress);
  const plans = usePlanCatalog();
  const vendors = useVendorsList();
  const planEntries = Array.isArray(plans.data)
    ? plans.data.filter((entry): entry is NonNullable<typeof entry> => Boolean(entry) && typeof entry === "object")
    : [];
  const plan = planEntries.find((entry) => entry.id === (user?.plan || workspace?.plan || "free"));
  const batchLimit = plan?.max_batch_upload ?? 1;

  const [files, setFiles] = useState<File[]>([]);
  const [rejections, setRejections] = useState<FileRejection[]>([]);
  const [purpose, setPurpose] = useState("");
  const [supplierId, setSupplierId] = useState("");

  const single = useUpload({ onUploaded: (document) => router.push(`/dashboard/document/${encodeURIComponent(document.invoice_id)}`) });
  const batch = useBatchUpload({ stayOnPage: true });
  const uploading = single.isUploading || batch.isUploading;

  const dropzone = useDropzone({
    accept: ACCEPTED_TYPES,
    maxFiles: batchLimit,
    maxSize: MAX_SIZE_BYTES,
    disabled: uploading,
    onDrop: (accepted, rejected) => {
      const available = Math.max(0, batchLimit - files.length);
      setRejections([...rejected, ...accepted.slice(available).map((file) => ({ file, errors: [{ code: "too-many-files", message: "Batch limit reached." }] }))]);
      setFiles((current) => [...current, ...accepted.slice(0, available)]);
    },
  });

  const duplicatePrompt = single.duplicate || batch.duplicate;
  const duplicateNames: string[] = single.duplicate ? [single.duplicate.file.name] : batch.duplicate?.duplicateFiles ?? [];
  const acceptedBatchIds = (batch.result?.results || []).filter((item) => item.status === "accepted" && item.document_id).map((item) => item.document_id as string);
  const batchConsoleHref = acceptedBatchIds.length ? `/dashboard/upload/batch?ids=${acceptedBatchIds.map(encodeURIComponent).join(",")}` : "";

  const vendorOptions = useMemo(
    () => (Array.isArray(vendors.data) ? vendors.data : []).filter((vendor) => Boolean(vendor)).map((vendor) => ({ value: vendor.id, label: vendor.name })),
    [vendors.data],
  );

  const send = () => {
    if (!files.length || uploading) return;
    if (files.length === 1) single.upload({ file: files[0], industry: "general", documentType: purpose || "auto" });
    else batch.uploadBatch({ files, industry: "general" });
  };
  const cancelDuplicate = () => single.duplicate ? single.cancelDuplicate() : batch.cancelDuplicate();

  const selectedFileLine = files.length
    ? `${files[0].name} · ${fileSizeLabel(files[0])}${files.length > 1 ? ` · +${files.length - 1} more` : ""}`
    : "No file selected";
  const allowanceLine = plans.isError
    ? `Max ${batchLimit} file${batchLimit === 1 ? "" : "s"}/batch (plan limits unavailable)`
    : "Server reported remaining; unavailable if unknown";

  return (
    <BoardPage
      title="Upload and capture"
      subtitle="Add invoices, deposit requests and other documents."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/history">Cancel</BoardLinkAction>
          <BoardSecondaryAction onClick={() => router.push("/dashboard/upload/capture")}>
            Use camera
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={send} disabled={!files.length || uploading}>
            {uploading ? "Uploading…" : "Upload selected files"}
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: uploading ? "Uploading…" : "Upload selected files", onClick: send, disabled: !files.length || uploading }}
      mobileSecondary={{ label: "Use camera", href: "/dashboard/upload/capture" }}
    >
      <BoardFormGrid>
        <BoardField label="Choose files">
          <div
            {...dropzone.getRootProps({ className: `v3-input hi-upload-drop${dropzone.isDragActive ? " is-dragging" : ""}` })}
            aria-label="Choose files"
          >
            <input {...dropzone.getInputProps({ "aria-label": "Choose files" })} />
            <span>{dropzone.isDragActive ? "Drop files to select them" : "Drop files or browse"}</span>
          </div>
        </BoardField>
        <BoardField label="Document purpose">
          <select
            aria-label="Document purpose"
            className="v3-select"
            value={purpose}
            disabled={uploading}
            onChange={(event) => setPurpose(event.target.value)}
          >
            <option value="">Auto detect / final bill / pro forma / deposit request / credit / statement / receipt</option>
            <option value="final_bill">Final bill</option>
            <option value="pro_forma">Pro forma</option>
            <option value="deposit_request">Deposit request</option>
            <option value="credit">Credit</option>
            <option value="statement">Statement</option>
            <option value="receipt">Receipt</option>
          </select>
        </BoardField>
        <BoardField label="Supplier (optional)">
          <select
            aria-label="Supplier (optional)"
            className="v3-select"
            value={supplierId}
            disabled={uploading}
            onChange={(event) => setSupplierId(event.target.value)}
          >
            <option value="">Detect / choose supplier</option>
            {vendorOptions.map((vendor) => (
              <option key={vendor.value} value={vendor.value}>{vendor.label}</option>
            ))}
          </select>
        </BoardField>
        <BoardField label="Company">
          <input
            aria-label="Company"
            className="v3-input"
            readOnly
            value={workspace?.name || ""}
            placeholder="Current workspace"
          />
        </BoardField>
      </BoardFormGrid>

      {vendors.isError ? (
        <p className="hi-inline-notice" role="status">Supplier options could not be loaded. Detection remains available on upload.</p>
      ) : null}

      <BoardCardGrid>
        <div className="hi-file-card">
          <BoardSummaryCard icon="document" tone="blue" title="Selected file" value={selectedFileLine} />
          {files.length > 0 ? (
            <button
              type="button"
              className="sp-quiet-link hi-file-remove"
              disabled={uploading}
              onClick={() => setFiles([])}
            >
              Remove
            </button>
          ) : null}
        </div>
        <BoardSummaryCard icon="wallet" tone="amber" title="Allowance" value={allowanceLine} />
      </BoardCardGrid>

      {rejections.length > 0 ? (
        <div className="hi-inline-notice hi-inline-notice--error" role="alert">
          {rejections.map((rejection, index) => (
            <p key={index}>{rejection.file.name}: {describeUploadRejection(rejection.errors)}</p>
          ))}
        </div>
      ) : null}

      {Boolean(single.uploadError || batch.error) && !duplicatePrompt ? (
        <div className="hi-inline-notice hi-inline-notice--error" role="alert">
          <p>{getErrorMessage(single.uploadError || batch.error, "Upload failed. Your selected files are preserved for retry.")}</p>
        </div>
      ) : null}

      {uploading ? (
        <progress className="hi-progress" aria-label="Upload progress" value={progress} max={100} />
      ) : null}

      {batch.result ? (
        <section className="hi-result" aria-label="Batch upload results">
          <h2>Batch upload results</h2>
          <p>{batch.result.accepted} accepted · {batch.result.failed} failed · {batch.result.total} submitted. Acceptance does not mean OCR or AP processing is complete.</p>
          {batchConsoleHref ? <Link className="sp-quiet-link" href={batchConsoleHref}>Open ingestion console</Link> : null}
          <ul>
            {batch.result.results.map((result, index) => (
              <li key={index}>
                <span>{result.filename}</span>
                <span>{result.status === "accepted" ? "Received for processing" : result.error || "Upload failed"}</span>
                {result.document_id ? <Link className="sp-quiet-link" href={`/dashboard/document/${encodeURIComponent(result.document_id)}`}>Review document</Link> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <DuplicateUploadDialog
        open={Boolean(duplicatePrompt)}
        fileNames={duplicateNames}
        onCancel={cancelDuplicate}
        onConfirm={() => single.duplicate ? single.confirmDuplicate() : batch.confirmDuplicate()}
        isUploading={uploading}
      />
    </BoardPage>
  );
}
