"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { useUpload, useBatchUpload } from "@/hooks/useUpload";
import { useDocuments } from "@/hooks/useDocuments";
import { usePlanCatalog } from "@/hooks/useBilling";
import { useAppStore } from "@/store/useAppStore";
import { apApi } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { describeUploadRejection } from "@/lib/uploadErrors";
import type { HistoryItem } from "@/types";
import { IntakeSettingsDialog } from "./IntakeSettingsDialog";
import "./intake-ops.css";
import { MaterialIcon } from "./MaterialIcon";
import "./hermes-fonts.css";
import "./document-workbench.css";
import "./invoice-intake.css";

type QueueTab = "all" | "processing" | "review" | "duplicate";

// Supported intake formats come from one place so the UI cannot claim a format
// the dropzone rejects.
const ACCEPTED_TYPES: Record<string, string[]> = { "application/pdf": [".pdf"], "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/webp": [".webp"] };
const MAX_SIZE_BYTES = 10 * 1024 * 1024;
const acceptedFormats = ["PDF", "JPEG", "PNG", "WebP"];

function duplicate(document: HistoryItem) {
  return (document.validation_warnings || []).some((warning) => /duplicate|file hash matches previous/i.test(warning));
}
function accepted(document: HistoryItem) {
  return document.human_review_status === "accepted" || document.human_review_status === "approved";
}
function statusInfo(document: HistoryItem): { key: string; label: string; icon: string; tone: "green" | "blue" | "amber" | "red" | "progress"; action: string } {
  if (duplicate(document)) return { key: "duplicate", label: "Duplicate Detected", icon: "warning", tone: "amber", action: "Inspect" };
  if (document.capture_status === "failed") return { key: "failed", label: "Extraction failed", icon: "error", tone: "red", action: "Inspect" };
  if (document.capture_status === "pending") return { key: "queued", label: "Queued for OCR", icon: "schedule", tone: "blue", action: "Inspect" };
  if (document.capture_status === "processing") return { key: "extracting", label: "Extracting", icon: "progress_activity", tone: "progress", action: "Inspect" };
  if (document.capture_status === "complete") {
    return accepted(document)
      ? { key: "ready", label: "Ready for Match", icon: "rule", tone: "blue", action: "Inspect" }
      : { key: "validation", label: "Validation Complete", icon: "check_circle", tone: "green", action: "Review" };
  }
  return { key: "pending", label: document.status || "Queued", icon: "schedule", tone: "blue", action: "Inspect" };
}
function formatAmount(document: HistoryItem) {
  if (document.total_amount == null || !document.currency) return "—";
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency: document.currency }).format(Number(document.total_amount)); }
  catch { return `${document.total_amount} ${document.currency}`; }
}
function sizeLine(document: HistoryItem) {
  const parts: string[] = [];
  const bytes = Number(document.file_size_bytes);
  if (Number.isFinite(bytes) && bytes > 0) parts.push(bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
  const pages = Number(document.page_count);
  if (Number.isFinite(pages) && pages > 0) parts.push(`${pages} ${pages === 1 ? "pg" : "pgs"}`);
  if (!parts.length) parts.push(String(document.file_type || document.document_type || "document").toUpperCase());
  return parts.join(" · ");
}
function timestampLabel(iso?: string) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `Today, ${time}`;
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}
function fileIcon(document: HistoryItem) {
  return /\.pdf$/i.test(document.file_name || "") || document.file_type === "pdf" ? "picture_as_pdf" : "description";
}
function channelIcon(document: HistoryItem) {
  return /mail|ingest/i.test(document.source_channel || "") ? "mail" : "cloud";
}
function subscribeMobile(listener: () => void) {
  const media = window.matchMedia("(max-width: 760px)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
function fileSizeLabel(file: File) {
  const bytes = file.size;
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function InvoiceIntakeHub() {
  const router = useRouter();
  // The approved mobile frame (bb37b577) is a compact single-column intake
  // surface, not the desktop channel grid at a narrow width.
  const mobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia("(max-width: 760px)").matches, () => false);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const user = useAppStore((s) => s.user);
  const progress = useAppStore((s) => s.uploadProgress);
  const cache = useQueryClient();
  const plans = usePlanCatalog();
  const plan = plans.data?.find((entry) => entry.id === (user?.plan || workspace?.plan || "free"));
  const batchLimit = plan?.max_batch_upload ?? 1;
  const [files, setFiles] = useState<File[]>([]);
  const [rejections, setRejections] = useState<FileRejection[]>([]);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<QueueTab>("all");
  const [settings, setSettings] = useState(false);
  const [copyState, setCopyState] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const single = useUpload({ onUploaded: (document) => router.push(`/dashboard/document/${encodeURIComponent(document.invoice_id)}`) });
  const batch = useBatchUpload({ stayOnPage: true });
  const uploading = single.isUploading || batch.isUploading;
  const documents = useDocuments(undefined, search.trim() || undefined);
  const email = useQuery({ queryKey: ["ap-email-address", workspace?.id], queryFn: apApi.getEmailAddress, enabled: Boolean(workspace?.id) });
  const emailMutation = useMutation({
    mutationFn: () => apApi.createEmailAddress(),
    onSuccess: async () => { await cache.invalidateQueries({ queryKey: ["ap-email-address", workspace?.id] }); },
  });
  // Forwarding-address provisioning is an organization-level mutation. The
  // backend enforces this too; the UI must not offer an action it cannot
  // authorize, and must explain the block instead of failing silently.
  const canManageEmail = workspace?.role === "owner" || workspace?.role === "admin";
  const dropzone = useDropzone({
    accept: ACCEPTED_TYPES,
    maxFiles: batchLimit, maxSize: MAX_SIZE_BYTES, disabled: uploading,
    onDrop: (accepted, rejected) => {
      const available = Math.max(0, batchLimit - files.length);
      setRejections([...rejected, ...accepted.slice(available).map((file) => ({ file, errors: [{ code: "too-many-files", message: "Batch limit reached." }] }))]);
      setFiles((current) => [...current, ...accepted.slice(0, available)]);
    },
  });
  const allDocs = documents.documents;
  const statusCounts = useMemo(() => ({
    processing: allDocs.filter((d) => ["pending", "processing"].includes(d.capture_status || "")).length,
    review: allDocs.filter((d) => !duplicate(d) && (d.capture_status === "complete" ? !accepted(d) : false)).length,
    ready: allDocs.filter((d) => d.capture_status === "complete" && accepted(d) && !duplicate(d)).length,
    duplicate: allDocs.filter((d) => duplicate(d)).length,
    failed: allDocs.filter((d) => d.capture_status === "failed").length,
  }), [allDocs]);
  const rows = allDocs.filter((document) => {
    const info = statusInfo(document);
    if (tab === "processing") return info.key === "extracting" || info.key === "queued";
    if (tab === "review") return info.key === "validation";
    if (tab === "duplicate") return info.key === "duplicate";
    return true;
  });
  const totalDocuments = documents.total || allDocs.length;
  const duplicatePrompt = single.duplicate || batch.duplicate;
  const acceptedBatchIds = (batch.result?.results || []).filter((item) => item.status === "accepted" && item.document_id).map((item) => item.document_id as string);
  const batchConsoleHref = acceptedBatchIds.length ? `/dashboard/upload/batch?ids=${acceptedBatchIds.map(encodeURIComponent).join(",")}` : "";
  const cancelDuplicate = () => single.duplicate ? single.cancelDuplicate() : batch.cancelDuplicate();
  const send = () => {
    if (!files.length || uploading) return;
    if (files.length === 1) single.upload({ file: files[0], industry: "general", documentType: "invoice" });
    else batch.uploadBatch({ files, industry: "general" });
  };
  const copyEmail = async () => {
    if (!email.data?.email_address) return;
    try { await navigator.clipboard.writeText(email.data.email_address); setCopyState("Address copied."); }
    catch { setCopyState("Could not copy. Select the forwarding address to copy it manually."); }
  };
  const toggleSelected = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allVisibleSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const toggleAll = () => setSelected(() => allVisibleSelected ? new Set() : new Set(rows.map((row) => row.id)));
  const emailReady = Boolean(email.data?.email_address);
  const tabItems: { key: QueueTab; label: string; count?: number }[] = [
    { key: "all", label: "All", count: allDocs.length },
    { key: "processing", label: "Processing / OCR", count: statusCounts.processing },
    { key: "review", label: "Ready for Review", count: statusCounts.review },
    { key: "duplicate", label: "Duplicate / Conflict", count: statusCounts.duplicate },
  ];

  // Shared dialogs (forwarding settings and duplicate resolution) are used by
  // both compositions so neither surface drifts from the other.
  const modals = <>
    <IntakeSettingsDialog open={settings} onOpenChange={setSettings} />
    <Dialog.Root open={Boolean(duplicatePrompt)} onOpenChange={(open) => { if (!open && !uploading) cancelDuplicate(); }}><Dialog.Portal><Dialog.Overlay className="hi-overlay" /><Dialog.Content className="hi-dialog hi-duplicate"><Dialog.Title>Duplicate Conflict Resolution</Dialog.Title><Dialog.Description>{single.duplicate?.message || batch.duplicate?.message || "This file may already exist in your workspace. Review it before uploading another copy."}</Dialog.Description><ul>{(single.duplicate ? [single.duplicate.file.name] : batch.duplicate?.duplicateFiles || []).map((name, index) => <li key={index}>{name}</li>)}</ul>{single.duplicate?.existingDocumentId && <Link className="hi-btn hi-btn-secondary" href={`/dashboard/document/${encodeURIComponent(single.duplicate.existingDocumentId)}`}>Review existing document</Link>}<p>Keeping a separate copy is an explicit duplicate override. It does not merge or delete the original invoice.</p><div className="hi-dialog-actions"><button type="button" className="hi-btn hi-btn-secondary" disabled={uploading} onClick={cancelDuplicate}>Cancel upload</button><button type="button" className="hi-btn hi-btn-primary" disabled={uploading} onClick={() => single.duplicate ? single.confirmDuplicate() : batch.confirmDuplicate()}>{uploading ? "Uploading…" : "Upload separate copy"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </>;

  if (mobile) return <div className="hi-hub hi-mobile">
    <main className="hi-m-main">
      <header className="hi-m-head">
        <h1>Invoice Upload &amp; Intake</h1>
        <p>Upload supplier invoices for capture and AP review.</p>
      </header>
      <div {...dropzone.getRootProps({ className: `hi-m-drop${dropzone.isDragActive ? " dragging" : ""}` })} aria-label="Tap to select invoice files">
        <input {...dropzone.getInputProps({ "aria-label": "Choose invoice files to upload" })} />
        <span className="hi-m-drop-icon"><MaterialIcon name="upload_file" size={26} /></span>
        <p className="hi-m-drop-title">Tap to select invoice files</p>
        <button type="button" className="hi-m-choose" disabled={uploading} onClick={(event) => { event.stopPropagation(); dropzone.open(); }}>Choose files</button>
      </div>
      <span className="hi-sr-only" role="status">{dropzone.isDragActive ? "Drop files to select them" : ""}</span>
      {rejections.length > 0 && <div className="hi-notice hi-notice-red" role="alert"><MaterialIcon name="warning" size={18} /><div>{rejections.map((rejection, index) => <p key={index}>{rejection.file.name}: {describeUploadRejection(rejection.errors)}</p>)}</div></div>}
      {files.length > 0 && <ul className="hi-m-files">{files.map((file, index) => <li key={`${file.name}:${index}`}>
        <span className="hi-m-file-icon"><MaterialIcon name={/\.pdf$/i.test(file.name) ? "picture_as_pdf" : "description"} size={20} /></span>
        <div className="hi-m-file-copy"><strong>{file.name}</strong><span>{String(file.name.split(".").pop() || "file").toUpperCase()} &bull; {fileSizeLabel(file)}</span><em>Selected</em></div>
        <button type="button" aria-label={`Remove ${file.name}`} disabled={uploading} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><MaterialIcon name="close" size={18} /></button>
      </li>)}</ul>}
      {Boolean(single.uploadError || batch.error) && !duplicatePrompt && <div className="hi-notice hi-notice-red" role="alert"><MaterialIcon name="warning" size={18} /><p>{getErrorMessage(single.uploadError || batch.error, "Upload failed. Your selected files are preserved for retry.")}</p></div>}
      <button type="button" className="hi-m-primary" disabled={!files.length || uploading} onClick={send} aria-busy={uploading}>{uploading ? "Uploading…" : "Upload invoice"}</button>
      {uploading && <progress className="hi-m-progress" aria-label="Upload progress" value={progress} max={100} />}
      <section className="hi-m-card" aria-label="Email forwarding">
        <div className="hi-m-card-head"><MaterialIcon name="mail" size={20} className="hi-primary-icon" /><h2>Email Forwarding</h2></div>
        <p>Forward supplier invoices to your workspace intake address.</p>
        <button type="button" className="hi-m-secondary" onClick={() => setSettings(true)}>Manage forwarding address</button>
      </section>
      {batch.result && <section className="hi-m-card" aria-label="Batch upload results"><h2>Batch upload results</h2><p>{batch.result.accepted} accepted &middot; {batch.result.failed} failed &middot; {batch.result.total} submitted. Acceptance does not mean OCR or AP processing is complete.</p>{batchConsoleHref && <Link className="hi-m-secondary" href={batchConsoleHref}>Open ingestion console</Link>}<ul>{batch.result.results.map((result, index) => <li key={index}><span>{result.filename}</span><span>{result.status === "accepted" ? "Received for processing" : result.error || "Upload failed"}</span></li>)}</ul></section>}
    </main>
    {modals}
  </div>;

  return <div className="hi-hub">
    <div className="hi-top">
      <div className="hi-crumb-row">
        <nav aria-label="Breadcrumb" className="hi-breadcrumb">
          <Link href="/dashboard/work-queue">Work Queue</Link><span>/</span>
          <Link href="/dashboard/history?view=documents">Invoices</Link><span>/</span>
          <strong className="hi-crumb-current">Upload &amp; Intake</strong>
        </nav>
        <span className={`hi-pipeline-pill${documents.isError ? " warn" : ""}`}><span className="hi-dot" />{documents.isError ? "Ingestion status unavailable" : "Illustrative pipeline status"}</span>
      </div>
      <div className="hi-title-row">
        <div className="hi-title-copy">
          <h1>Invoice Intake Hub</h1>
          <p>Upload single or batch supplier invoices, configure email forwarding intake, and monitor<br />asynchronous extraction status.</p>
        </div>
        <div className="hi-title-actions">
          <button type="button" className="hi-btn hi-btn-secondary" onClick={() => setSettings(true)}><MaterialIcon name="tune" size={18} />Intake Settings</button>
          <Link href="/dashboard/work-queue" className="hi-btn hi-btn-primary"><MaterialIcon name="arrow_back" size={18} />Back to Work Queue</Link>
        </div>
      </div>
    </div>

    <div className="hi-channels-wrap">
      <div className="hi-channel-cards">
        <section className="hi-card hi-channel-card hi-channel-upload" aria-label="Direct document upload">
          <div className="hi-card-head">
            <span className="hi-card-title"><MaterialIcon name="description" size={20} className="hi-primary-icon" />Direct Document Upload</span>
            <span className="hi-channel-chip">Channel 01</span>
          </div>
          <div {...dropzone.getRootProps({ className: `hi-dropbox${dropzone.isDragActive ? " dragging" : ""}`, "aria-label": "Drag and drop invoices or browse local files" })}>
            {/* The file input is the drop zone's real control and is visually thin,
                so it carries its own accessible name instead of relying on the copy
                around it. */}
            <input {...dropzone.getInputProps({ "aria-label": "Choose invoice files to upload" })} />
            <span className="hi-dropbox-icon"><MaterialIcon name="cloud_upload" size={24} /></span>
            <p className="hi-dropbox-title">Drag and drop invoices here, or <button type="button" className="hi-link-inline" disabled={uploading} onClick={(event) => { event.stopPropagation(); dropzone.open(); }}>browse local files</button></p>
            <p className="hi-dropbox-sub">Multi-file batch ingestion enabled. {acceptedFormats.join(", ")} up to {Math.round(MAX_SIZE_BYTES / (1024 * 1024))}MB per document. Automatic OCR queuing on upload.</p>
            <div className="hi-format-chips">{acceptedFormats.map((format) => <span key={format} className="hi-format-chip">{format}</span>)}</div>
            {/* An unreadable plan catalog is not "the plan allows one file". The
                gate still keeps the conservative limit so nothing unsafe is
                accepted, but the chip says the limit is unknown rather than
                presenting a default as the customer's entitlement. */}
            <span className="hi-batch-chip">{plans.isError ? `Max ${batchLimit} file${batchLimit === 1 ? "" : "s"}/batch (plan limits unavailable)` : `Max ${batchLimit} file${batchLimit === 1 ? "" : "s"}/batch`}</span>
          </div>
          <span className="hi-sr-only" role="status">{dropzone.isDragActive ? "Drop files to select them" : ""}</span>
          <div className="hi-channel-foot2">
            <span><MaterialIcon name="encrypted" size={16} />Secure workspace intake</span>
            <span>SHA-256 pre-check enabled</span>
          </div>
          {files.length > 0 && <div className="hi-selected"><h3>Selected documents ({files.length})</h3><ul>{files.map((file, index) => <li key={`${file.name}:${index}`}><MaterialIcon name="description" size={16} /><span>{file.name}</span><button type="button" className="hi-icon-btn" aria-label={`Remove ${file.name}`} disabled={uploading} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><MaterialIcon name="close" size={16} /></button></li>)}</ul><button type="button" className="hi-btn hi-btn-primary" disabled={uploading} onClick={send}>{uploading ? <MaterialIcon name="progress_activity" size={16} className="hi-spin" /> : <MaterialIcon name="cloud_upload" size={16} />} {uploading ? "Uploading…" : `Upload ${files.length} document${files.length === 1 ? "" : "s"}`}</button>{uploading && <progress aria-label="Upload progress" value={progress} max={100} />}</div>}
          {rejections.length > 0 && <div className="hi-notice hi-notice-red" role="alert"><MaterialIcon name="warning" size={18} /><div>{rejections.map((rejection, index) => <p key={index}>{rejection.file.name}: {describeUploadRejection(rejection.errors)}</p>)}</div></div>}
          {Boolean(single.uploadError || batch.error) && !duplicatePrompt && <div className="hi-notice hi-notice-red" role="alert"><MaterialIcon name="warning" size={18} /><p>{getErrorMessage(single.uploadError || batch.error, "Upload failed. Your selected files are preserved for retry.")}</p></div>}
        </section>

        <section className="hi-card hi-channel-card hi-channel-email" aria-label="Email ingestion">
          <div className="hi-card-head">
            <span className="hi-card-title"><MaterialIcon name="forward_to_inbox" size={20} className="hi-primary-icon" />Email Ingestion</span>
            <span className={`hi-pill ${emailReady ? "hi-pill-green" : "hi-pill-amber"}`}>{emailReady ? <><span className="hi-dot" />Online</> : "Not configured"}</span>
          </div>
          <p className="hi-channel-copy">Forward invoices directly from ERP, vendor mailboxes, or shared accounts to auto-ingest attachments.</p>
          <div className="hi-target-box">
            <span className="hi-target-label">Forwarding target</span>
            {email.isPending
              ? <div className="hi-target-value hi-muted-value" role="status">Loading address…</div>
              : email.isError
                ? <div className="hi-target-value hi-muted-value" role="alert">Address unavailable</div>
                : <div className="hi-target-row"><span className="hi-target-value">{email.data?.email_address || "No forwarding address"}</span>{emailReady && <button type="button" className="hi-icon-btn" aria-label="Copy forwarding address" onClick={() => void copyEmail()}><MaterialIcon name="content_copy" size={16} /></button>}</div>}
          </div>
          <dl className="hi-channel-facts">
            <div><dt>Auto-split PDFs</dt><dd>Not available</dd></div>
            <div><dt>Duplicate check</dt><dd>On upload</dd></div>
          </dl>
          <div className="hi-channel-foot2">
            {canManageEmail
              ? <button type="button" className="hi-inline-link" disabled={email.isPending || email.isError || emailMutation.isPending} onClick={() => emailMutation.mutate()}>{emailMutation.isPending ? "Creating address…" : emailReady ? "Reconfigure Address" : "Set up address"}</button>
              : <span className="hi-muted-value" title="Only workspace owners and admins can create a forwarding address.">Ask an admin to enable email intake</span>}
            <span>{workspace ? workspace.name : ""}</span>
          </div>
          <span className="hi-sr-only" role="status">{copyState}</span>
        </section>

        <section className="hi-card hi-channel-card hi-channel-ocr" aria-label="OCR engine">
          <div className="hi-card-head">
            <span className="hi-card-title"><MaterialIcon name="document_scanner" size={20} className="hi-primary-icon" />OCR Engine</span>
            <span className={`hi-pill ${documents.isError ? "hi-pill-amber" : "hi-pill-blue"}`}>{documents.isError ? "Status unavailable" : "Active"}</span>
          </div>
          <div className="hi-ocr-counts">
            <div><span className="hi-ocr-label">Ingesting</span><span className="hi-ocr-value">{documents.isLoading || documents.isError ? "—" : statusCounts.processing}</span></div>
            <div><span className="hi-ocr-label">Ready</span><span className="hi-ocr-value">{documents.isLoading || documents.isError ? "—" : statusCounts.ready}</span></div>
            <div><span className="hi-ocr-label">Failed</span><span className="hi-ocr-value">{documents.isLoading || documents.isError ? "—" : statusCounts.failed}</span></div>
          </div>
          <div className="hi-notice hi-notice-amber"><MaterialIcon name="info" size={18} /><p>AI extraction is advisory. All captured fields require human validation before AP matching and general ledger posting.</p></div>
          <div className="hi-channel-foot2">
            <span>SLA<span className="hi-foot-value">not published</span></span>
            <span className="hi-noshrink"><span className="hi-dot" />{documents.isError ? "Parser unknown" : "Parser live"}</span>
          </div>
        </section>
      </div>
    </div>

    {batch.result && <section className="hi-card hi-batch" aria-label="Batch upload results"><h2>Batch upload results</h2><p>{batch.result.accepted} accepted · {batch.result.failed} failed · {batch.result.total} submitted. Acceptance does not mean OCR or AP processing is complete.</p>{batchConsoleHref && <div className="hi-title-actions" style={{ marginTop: 12 }}><Link className="hi-btn hi-btn-primary" href={batchConsoleHref}>Open ingestion console<MaterialIcon name="arrow_forward" size={16} /></Link></div>}<ul>{batch.result.results.map((result, index) => <li key={index}><span>{result.filename}</span><span>{result.status === "accepted" ? "Received for processing" : result.error || "Upload failed"}</span>{result.document_id && <Link className="hi-inline-link" href={`/dashboard/document/${encodeURIComponent(result.document_id)}`}>Review document <MaterialIcon name="arrow_forward" size={14} /></Link>}</li>)}</ul></section>}

    <section className="hi-card hi-queue" aria-label="Ingestion queue">
      <div className="hi-queue-toolbar">
        <h2 className="hi-queue-title">Recent Uploads &amp;<br />Ingestion Queue</h2>
        <div className="hi-tabs" role="group" aria-label="Filter loaded documents">
          {tabItems.map((item) => <button key={item.key} type="button" aria-pressed={tab === item.key} className={tab === item.key ? "active" : ""} onClick={() => setTab(item.key)}>{item.label}<span className="hi-tab-count">({documents.isLoading || documents.isError ? "—" : item.count})</span></button>)}
        </div>
        <div className="hi-queue-tools">
          <div className="hi-search">
            <MaterialIcon name="search" size={18} className="hi-search-icon" />
            <input aria-label="Filter by file or vendor" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter by file or vendor…" />
          </div>
          <button type="button" className="hi-refresh" onClick={() => void documents.refetch()}><MaterialIcon name="refresh" size={16} />Refresh</button>
        </div>
      </div>
      {documents.isLoading ? <div className="hi-queue-empty" role="status"><MaterialIcon name="progress_activity" size={20} className="hi-spin" />Loading recent documents…</div> : documents.isError ? <div className="hi-queue-empty" role="alert"><MaterialIcon name="warning" size={28} /><h3>Recent uploads could not be loaded</h3><p>This is not an empty queue. Retry to retrieve the latest status.</p><button type="button" className="hi-btn hi-btn-secondary" onClick={() => void documents.refetch()}>Try again</button></div> : rows.length === 0 ? <div className="hi-queue-empty"><MaterialIcon name="inbox" size={32} /><h3>{search || tab !== "all" ? "No matching documents" : "No invoices uploaded yet"}</h3><p>{search || tab !== "all" ? "Try a different search or clear the current filter." : "Upload your first invoice or forward it to your workspace address."}</p>{(search || tab !== "all") && <button type="button" className="hi-btn hi-btn-secondary" onClick={() => { setSearch(""); setTab("all"); }}>Clear filters</button>}</div> : <div className="hi-table-scroll"><table className="hi-table">
        <thead><tr>
          <th className="hi-col-check"><div><input type="checkbox" aria-label="Select all documents" checked={allVisibleSelected} onChange={toggleAll} /></div></th>
          <th>File Name &amp; Size</th>
          <th>Ingestion Channel</th>
          <th>Timestamp &amp; Source</th>
          <th>Detected Supplier &amp; Inv #</th>
          <th>Extraction Status</th>
          <th className="hi-right">Extracted Total</th>
        </tr></thead>
        <tbody>
          {rows.map((document) => {
            const info = statusInfo(document);
            const href = `/dashboard/document/${encodeURIComponent(document.id)}`;
            const progressValue = Number(document.capture_progress ?? document.processing_progress ?? 0);
            return <tr key={document.id}>
              <td className="hi-col-check"><div><input type="checkbox" aria-label={`Select ${document.file_name}`} checked={selected.has(document.id)} onChange={() => toggleSelected(document.id)} /></div></td>
              <td><div className="hi-file-cell"><div className={`hi-file-icon tone-${info.tone}`}><MaterialIcon name={fileIcon(document)} size={18} /></div><div className="hi-file-copy"><Link href={href} className="hi-file-name">{document.file_name}</Link><span className="hi-file-meta">{sizeLine(document)}</span></div></div></td>
              <td><span className="hi-channel-cell"><MaterialIcon name={channelIcon(document)} size={16} />{document.source_channel || "—"}</span></td>
              <td><div className="hi-two-line"><span className="hi-nowrap">{timestampLabel(document.created_at)}</span>{document.uploader_name && <span className="muted hi-nowrap">{document.uploader_name}</span>}</div></td>
              <td><div className="hi-two-line"><span className="strong">{document.vendor_name || <em className="muted">Detecting supplier…</em>}</span><span className="hi-mono-muted">{document.document_number ? `#${document.document_number}` : "Detecting invoice #…"}</span></div></td>
              <td>
                {info.tone === "progress" ? <div className="hi-progress-cell"><div className="hi-progress-head"><span className="hi-pill hi-pill-soft">{info.label}</span><span className="hi-progress-pct">{Math.round(progressValue)}%</span></div><div className="hi-progress-track"><span style={{ width: `${Math.max(0, Math.min(100, progressValue))}%` }} /></div></div> : <span className={`hi-pill hi-pill-${info.tone} hi-status-pill`}><MaterialIcon name={info.icon} size={14} />{info.label}</span>}
              </td>
              <td className="hi-right"><div className="hi-amount-cell"><Link href={href} className="hi-amount">{formatAmount(document)}</Link>{document.currency && document.total_amount != null && <span className="hi-amount-ccy">{document.currency}</span>}</div></td>
            </tr>;
          })}
        </tbody>
      </table></div>}
      <div className="hi-queue-footer">
        <div className="hi-queue-foot-copy"><span>{documents.isError ? "Showing the last successfully loaded documents" : `Showing ${rows.length === 0 ? 0 : documents.offset + 1}–${documents.offset + rows.length} of ${totalDocuments} uploaded document${totalDocuments === 1 ? "" : "s"}`}</span>{statusCounts.processing > 0 && <span className="hi-auto-refresh"><span className="hi-dot" />Auto-refreshing while extraction runs</span>}</div>
        <div className="hi-pager">
          <button type="button" aria-label="Previous documents page" disabled={!documents.hasPrev} onClick={documents.prevPage}><MaterialIcon name="chevron_left" size={18} /></button>
          <span className="hi-page-num">{Math.floor(documents.offset / documents.limit) + 1}</span>
          <button type="button" aria-label="Next documents page" disabled={!documents.hasMore} onClick={documents.nextPage}><MaterialIcon name="chevron_right" size={18} /></button>
        </div>
      </div>
    </section>

    {modals}
  </div>;
}
