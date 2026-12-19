"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { useUpload, useBatchUpload } from "@/hooks/useUpload";
import { useDocuments } from "@/hooks/useDocuments";
import { usePlanCatalog } from "@/hooks/useBilling";
import { useIntegrations } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { apApi } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { describeUploadRejection } from "@/lib/uploadErrors";
import type { HistoryItem } from "@/types";
import { MaterialIcon } from "./MaterialIcon";
import "./hermes-fonts.css";
import "./document-workbench.css";
import "./invoice-intake.css";

type QueueTab = "all" | "extracting" | "validation" | "ready";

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
function relativeSync(iso?: unknown) {
  if (typeof iso !== "string") return null;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
function providerLabel(value?: string) {
  if (!value) return "";
  return value.split(/[-_]/).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
function fileIcon(document: HistoryItem) {
  return /\.pdf$/i.test(document.file_name || "") || document.file_type === "pdf" ? "picture_as_pdf" : "description";
}

export default function InvoiceIntakeHub() {
  const router = useRouter();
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
  const [rotate, setRotate] = useState(false);
  const [copyState, setCopyState] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const single = useUpload({ onUploaded: (document) => router.push(`/dashboard/document/${encodeURIComponent(document.invoice_id)}`) });
  const batch = useBatchUpload({ stayOnPage: true });
  const uploading = single.isUploading || batch.isUploading;
  const documents = useDocuments(undefined, search.trim() || undefined);
  const integrations = useIntegrations();
  const email = useQuery({ queryKey: ["ap-email-address", workspace?.id], queryFn: apApi.getEmailAddress, enabled: Boolean(workspace?.id) });
  const emailMutation = useMutation({
    mutationFn: (rotation: boolean) => rotation ? apApi.rotateEmailAddress() : apApi.createEmailAddress(),
    onSuccess: async () => { await cache.invalidateQueries({ queryKey: ["ap-email-address", workspace?.id] }); setRotate(false); },
  });
  const canManageEmail = workspace?.role === "owner" || workspace?.role === "admin";
  const dropzone = useDropzone({
    accept: { "application/pdf": [".pdf"], "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/webp": [".webp"] },
    maxFiles: batchLimit, maxSize: 10 * 1024 * 1024, disabled: uploading,
    onDrop: (accepted, rejected) => {
      const available = Math.max(0, batchLimit - files.length);
      setRejections([...rejected, ...accepted.slice(available).map((file) => ({ file, errors: [{ code: "too-many-files", message: "Batch limit reached." }] }))]);
      setFiles((current) => [...current, ...accepted.slice(0, available)]);
    },
  });
  const allDocs = documents.documents;
  const statusCounts = useMemo(() => ({
    extracting: allDocs.filter((d) => ["pending", "processing"].includes(d.capture_status || "")).length,
    validation: allDocs.filter((d) => d.capture_status === "complete" && !accepted(d) && !duplicate(d)).length,
    ready: allDocs.filter((d) => d.capture_status === "complete" && accepted(d) && !duplicate(d)).length,
  }), [allDocs]);
  const rows = allDocs.filter((document) => {
    const info = statusInfo(document);
    if (tab === "extracting") return info.key === "extracting" || info.key === "queued";
    if (tab === "validation") return info.key === "validation";
    if (tab === "ready") return info.key === "ready";
    return true;
  });
  const totalDocuments = documents.total || allDocs.length;
  const duplicatePrompt = single.duplicate || batch.duplicate;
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
  const activeIntegration = integrations.data?.find((entry) => entry.is_active);
  const integrationMeta = activeIntegration?.metadata && typeof activeIntegration.metadata === "object" ? activeIntegration.metadata as Record<string, unknown> : {};
  const integrationLastSync = relativeSync(integrationMeta.last_sync_at);
  const integrationBadge = activeIntegration ? (activeIntegration.account_name || providerLabel(activeIntegration.provider)) : (integrations.isLoading ? "Checking integrations" : "Not connected");
  const emailReady = Boolean(email.data?.email_address);
  const tabItems: { key: QueueTab; label: string; count?: number }[] = [
    { key: "all", label: "All" },
    { key: "extracting", label: `Extracting (${statusCounts.extracting})` },
    { key: "validation", label: `Validation Complete (${statusCounts.validation})` },
    { key: "ready", label: `Ready for Match (${statusCounts.ready})` },
  ];

  return <div className="hi-hub">
    <div className="hi-top">
      <div className="hi-crumb-row">
        <nav aria-label="Breadcrumb" className="hi-breadcrumb">
          <Link href="/dashboard/work-queue">Work Queue</Link><span>/</span>
          <Link href="/dashboard/history?view=documents">Invoices</Link><span>/</span>
          <strong className="hi-crumb-current">Upload &amp; Intake</strong>
        </nav>
        <span className={`hi-pipeline-pill${documents.isError ? " warn" : ""}`}><span className="hi-dot" />{documents.isError ? "Ingestion status unavailable" : "All Ingestion Pipelines Active"}</span>
      </div>
      <div className="hi-title-row">
        <div className="hi-title-copy">
          <h1>Invoice Upload &amp; Intake Hub</h1>
          <p>Central ingestion gateway for multi-channel AP document processing.</p>
        </div>
        <div className="hi-title-actions">
          <button type="button" className="hi-btn hi-btn-secondary" onClick={() => setSettings(true)}><MaterialIcon name="settings" size={18} />Email Intake Settings</button>
          <button type="button" className="hi-btn hi-btn-primary" disabled title="ERP sync is not available from this workspace contract"><MaterialIcon name="sync" size={18} />Sync ERP Invoices</button>
        </div>
      </div>
    </div>

    <div className="hi-channels-wrap">
      <div className="hi-channel-cards">
        <section className="hi-card hi-channel-card" aria-label="Direct document upload">
          <div className="hi-card-head">
            <span className="hi-card-title"><MaterialIcon name="cloud_upload" size={20} className="hi-primary-icon" />Direct Document Upload</span>
            <span className="hi-pill hi-pill-green">{uploading ? "Uploading" : "Ready"}</span>
          </div>
          <div className="hi-channel-value">PDF, JPG, PNG</div>
          <div className="hi-channel-foot"><span>Max 10MB / file</span><span className="hi-mono-link">Batch up to {batchLimit}</span></div>
        </section>
        <section className="hi-card hi-channel-card" aria-label="Email ingestion">
          <div className="hi-card-head">
            <span className="hi-card-title"><MaterialIcon name="forward_to_inbox" size={20} className="hi-primary-icon" />Email Ingestion</span>
            <span className={`hi-pill ${emailReady ? "hi-pill-green" : "hi-pill-amber"}`}>{emailReady ? <><span className="hi-dot" />Online</> : "Not configured"}</span>
          </div>
          {email.isPending ? <div className="hi-channel-value hi-muted-value" role="status">Loading address…</div> : email.isError ? <div className="hi-channel-value hi-muted-value" role="alert">Address unavailable</div> : <div className="hi-channel-value hi-mono-value">{email.data?.email_address || "No forwarding address"}</div>}
          <div className="hi-channel-foot">
            <span>{emailReady ? "Forwarding active" : "Set up a forwarding address"}</span>
            {emailReady ? <button type="button" className="hi-inline-link" onClick={() => void copyEmail()}>Copy Alias</button> : <button type="button" className="hi-inline-link" disabled={email.isPending || email.isError || emailMutation.isPending} onClick={() => emailMutation.mutate(false)}>Set up address</button>}
          </div>
          <span className="hi-sr-only" role="status">{copyState}</span>
        </section>
        <section className="hi-card hi-channel-card" aria-label="ERP and API sync">
          <div className="hi-card-head">
            <span className="hi-card-title"><MaterialIcon name="hub" size={20} className="hi-primary-icon" />ERP &amp; API Sync</span>
            <span className={`hi-pill ${activeIntegration ? "hi-pill-blue" : "hi-pill-muted"}`}>{integrationBadge}</span>
          </div>
          <div className="hi-channel-value hi-mono-value">{integrations.isLoading ? "Checking…" : integrations.isError ? "Unavailable" : activeIntegration ? "Connected" : "Not connected"}</div>
          <div className="hi-channel-foot">
            <span>{activeIntegration ? (integrationLastSync ? `Last sync: ${integrationLastSync}` : "Sync history unavailable") : <Link href="/integrations" className="hi-inline-link">Open Integrations</Link>}</span>
            {activeIntegration && <span className="hi-healthy">{integrationMeta.status === "error" ? "Attention" : typeof integrationMeta.status === "string" && integrationMeta.status ? integrationMeta.status.charAt(0).toUpperCase() + integrationMeta.status.slice(1) : "Active"}</span>}
          </div>
        </section>
      </div>

      <section className="hi-card hi-upload-card">
        <div {...dropzone.getRootProps({ className: `hi-dropzone${dropzone.isDragActive ? " dragging" : ""}`, "aria-label": "Drop or select invoice files" })}>
          <input {...dropzone.getInputProps()} />
          <div className="hi-dropzone-lead">
            <div className="hi-dropzone-icon"><MaterialIcon name="cloud_upload" size={24} /></div>
            <div>
              <div className="hi-dropzone-title">Drop invoice files here, or browse local files</div>
              <div className="hi-dropzone-sub">Supports PDF, JPEG, PNG, WebP up to 10MB per document. SHA-256 duplicate validation and OCR extraction.</div>
            </div>
          </div>
          <button type="button" className="hi-btn hi-btn-primary hi-upload-btn" disabled={uploading} onClick={(event) => { event.stopPropagation(); dropzone.open(); }}>Upload Invoices</button>
        </div>
        <span className="hi-sr-only" role="status">{dropzone.isDragActive ? "Drop files to select them" : ""}</span>
        <div className="hi-upload-meta"><MaterialIcon name="shield" size={16} className="hi-primary-icon" /><span>Secure workspace intake</span><span>Duplicate detection on upload</span></div>
        {files.length > 0 && <div className="hi-selected"><h3>Selected documents ({files.length})</h3><ul>{files.map((file, index) => <li key={`${file.name}:${index}`}><MaterialIcon name="description" size={16} /><span>{file.name}</span><button type="button" className="hi-icon-btn" aria-label={`Remove ${file.name}`} disabled={uploading} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><MaterialIcon name="close" size={16} /></button></li>)}</ul><button type="button" className="hi-btn hi-btn-primary" disabled={uploading} onClick={send}>{uploading ? <MaterialIcon name="progress_activity" size={16} className="hi-spin" /> : <MaterialIcon name="cloud_upload" size={16} />} {uploading ? "Uploading…" : `Upload ${files.length} document${files.length === 1 ? "" : "s"}`}</button>{uploading && <progress aria-label="Upload progress" value={progress} max={100} />}</div>}
        {rejections.length > 0 && <div className="hi-notice hi-notice-red" role="alert"><MaterialIcon name="warning" size={18} /><div>{rejections.map((rejection, index) => <p key={index}>{rejection.file.name}: {describeUploadRejection(rejection.errors)}</p>)}</div></div>}
        {Boolean(single.uploadError || batch.error) && !duplicatePrompt && <div className="hi-notice hi-notice-red" role="alert"><MaterialIcon name="warning" size={18} /><p>{getErrorMessage(single.uploadError || batch.error, "Upload failed. Your selected files are preserved for retry.")}</p></div>}
      </section>
    </div>

    {batch.result && <section className="hi-card hi-batch" aria-label="Batch upload results"><h2>Batch upload results</h2><p>{batch.result.accepted} accepted · {batch.result.failed} failed · {batch.result.total} submitted. Acceptance does not mean OCR or AP processing is complete.</p><ul>{batch.result.results.map((result, index) => <li key={index}><span>{result.filename}</span><span>{result.status === "accepted" ? "Received for processing" : result.error || "Upload failed"}</span>{result.document_id && <Link className="hi-inline-link" href={`/dashboard/document/${encodeURIComponent(result.document_id)}`}>Review document <MaterialIcon name="arrow_forward" size={14} /></Link>}</li>)}</ul></section>}

    <section className="hi-card hi-queue" aria-label="Ingestion queue">
      <div className="hi-queue-toolbar">
        <div className="hi-queue-toolbar-left">
          <div className="hi-queue-title-wrap">
            <h2>Active Ingestion Batches &amp; Recent Uploads</h2>
            <span className="hi-count-pill">{documents.isLoading || documents.isError ? "—" : totalDocuments} items</span>
          </div>
          <div className="hi-tabs" role="group" aria-label="Filter loaded documents">
            {tabItems.map((item) => <button key={item.key} type="button" aria-pressed={tab === item.key} className={tab === item.key ? "active" : ""} onClick={() => setTab(item.key)}>{item.label}</button>)}
          </div>
        </div>
        <div className="hi-queue-tools">
          <div className="hi-search">
            <MaterialIcon name="search" size={18} className="hi-search-icon" />
            <input aria-label="Filter by file or vendor" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter file, vendor, PO..." />
          </div>
          <button type="button" className="hi-refresh" onClick={() => void documents.refetch()}><MaterialIcon name="refresh" size={16} />Refresh</button>
        </div>
      </div>
      {documents.isLoading ? <div className="hi-queue-empty" role="status"><MaterialIcon name="progress_activity" size={20} className="hi-spin" />Loading recent documents…</div> : documents.isError ? <div className="hi-queue-empty" role="alert"><MaterialIcon name="warning" size={28} /><h3>Recent uploads could not be loaded</h3><p>This is not an empty queue. Retry to retrieve the latest status.</p><button type="button" className="hi-btn hi-btn-secondary" onClick={() => void documents.refetch()}>Try again</button></div> : rows.length === 0 ? <div className="hi-queue-empty"><MaterialIcon name="inbox" size={32} /><h3>{search || tab !== "all" ? "No matching documents" : "No invoices uploaded yet"}</h3><p>{search || tab !== "all" ? "Try a different search or clear the current filter." : "Upload your first invoice or forward it to your workspace address."}</p>{(search || tab !== "all") && <button type="button" className="hi-btn hi-btn-secondary" onClick={() => { setSearch(""); setTab("all"); }}>Clear filters</button>}</div> : <div className="hi-table-scroll"><table className="hi-table">
        <thead><tr>
          <th className="hi-col-check"><div><input type="checkbox" aria-label="Select all documents" checked={allVisibleSelected} onChange={toggleAll} /></div></th>
          <th>File Name &amp; Size</th>
          <th>Channel</th>
          <th>Timestamp</th>
          <th>Detected Supplier &amp; Inv #</th>
          <th>Status</th>
          <th className="hi-right">Extracted Amount</th>
          <th className="hi-right hi-col-action">Action</th>
        </tr></thead>
        <tbody>
          {rows.map((document) => {
            const info = statusInfo(document);
            const href = `/dashboard/document/${encodeURIComponent(document.id)}`;
            const progressValue = Number(document.capture_progress ?? document.processing_progress ?? 0);
            return <tr key={document.id}>
              <td className="hi-col-check"><div><input type="checkbox" aria-label={`Select ${document.file_name}`} checked={selected.has(document.id)} onChange={() => toggleSelected(document.id)} /></div></td>
              <td><div className="hi-file-cell"><div className="hi-file-icon"><MaterialIcon name={fileIcon(document)} size={18} /></div><div className="hi-file-copy"><Link href={href} className="hi-file-name">{document.file_name}</Link><span className="hi-file-meta">{sizeLine(document)}</span></div></div></td>
              <td><span className="hi-channel-text">{document.source_channel || "—"}</span></td>
              <td><div className="hi-two-line"><span>{timestampLabel(document.created_at)}</span>{document.uploader_name && <span className="muted">{document.uploader_name}</span>}</div></td>
              <td><div className="hi-two-line"><span className="strong">{document.vendor_name || "Detecting supplier…"}</span><span className="hi-mono-muted">{document.document_number ? `#${document.document_number}` : "Invoice number unavailable"}</span></div></td>
              <td>
                {info.tone === "progress" ? <div className="hi-progress-cell"><div className="hi-progress-head"><span className="hi-pill hi-pill-soft">{info.label}</span><span className="hi-progress-pct">{Math.round(progressValue)}%</span></div><div className="hi-progress-track"><span style={{ width: `${Math.max(0, Math.min(100, progressValue))}%` }} /></div></div> : <span className={`hi-pill hi-pill-${info.tone} hi-status-pill`}><MaterialIcon name={info.icon} size={14} />{info.label}</span>}
              </td>
              <td className="hi-right"><span className="hi-amount">{formatAmount(document)}</span></td>
              <td className="hi-right hi-col-action"><Link href={href} className={`hi-action ${info.action === "Review" ? "primary" : "secondary"}`}>{info.action}</Link></td>
            </tr>;
          })}
        </tbody>
      </table></div>}
      <div className="hi-queue-footer">
        <div className="hi-queue-foot-copy"><span>Showing {rows.length} of {documents.isError ? "—" : totalDocuments} active ingestion batches</span></div>
        <div className="hi-pager">
          <button type="button" aria-label="Previous documents page" disabled={!documents.hasPrev} onClick={documents.prevPage}><MaterialIcon name="chevron_left" size={18} /></button>
          <span className="hi-page-num">{Math.floor(documents.offset / documents.limit) + 1}</span>
          <button type="button" aria-label="Next documents page" disabled={!documents.hasMore} onClick={documents.nextPage}><MaterialIcon name="chevron_right" size={18} /></button>
        </div>
      </div>
    </section>

    <Dialog.Root open={settings} onOpenChange={setSettings}><Dialog.Portal><Dialog.Overlay className="hi-overlay" /><Dialog.Content className="hi-dialog"><Dialog.Title>Email Forwarding &amp; Security</Dialog.Title><Dialog.Description>Forward supplier invoices to your workspace address. Sender-policy administration is not supported by the published API.</Dialog.Description><code>{email.data?.email_address || "No forwarding address configured"}</code><div className="hi-notice hi-notice-amber"><MaterialIcon name="shield" size={18} /><p>Domain allowlist editing, SPF enforcement settings, quarantine release, worker pause/resume and DLQ replay are unavailable here. No simulated settings are saved.</p></div><div className="hi-dialog-actions"><Dialog.Close className="hi-btn hi-btn-secondary">Close</Dialog.Close></div></Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={rotate} onOpenChange={(open) => { if (!emailMutation.isPending) setRotate(open); }}><Dialog.Portal><Dialog.Overlay className="hi-overlay" /><Dialog.Content className="hi-dialog"><Dialog.Title>Rotate forwarding email address?</Dialog.Title><Dialog.Description>The current forwarding address will stop accepting invoices immediately. Update all forwarding rules and supplier contacts after rotating. This cannot be undone.</Dialog.Description><code>{email.data?.email_address}</code>{emailMutation.isError && <p role="alert">{getErrorMessage(emailMutation.error, "Could not rotate the address.")}</p>}<div className="hi-dialog-actions"><Dialog.Close className="hi-btn hi-btn-secondary" disabled={emailMutation.isPending}>Cancel</Dialog.Close><button type="button" className="hi-btn hi-btn-primary" disabled={emailMutation.isPending} onClick={() => emailMutation.mutate(true)}>{emailMutation.isPending ? "Rotating…" : "Confirm rotation"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={Boolean(duplicatePrompt)} onOpenChange={(open) => { if (!open && !uploading) cancelDuplicate(); }}><Dialog.Portal><Dialog.Overlay className="hi-overlay" /><Dialog.Content className="hi-dialog hi-duplicate"><Dialog.Title>Duplicate Conflict Resolution</Dialog.Title><Dialog.Description>{single.duplicate?.message || batch.duplicate?.message || "This file may already exist in your workspace. Review it before uploading another copy."}</Dialog.Description><ul>{(single.duplicate ? [single.duplicate.file.name] : batch.duplicate?.duplicateFiles || []).map((name, index) => <li key={index}>{name}</li>)}</ul>{single.duplicate?.existingDocumentId && <Link className="hi-btn hi-btn-secondary" href={`/dashboard/document/${encodeURIComponent(single.duplicate.existingDocumentId)}`}>Review existing document</Link>}<p>Keeping a separate copy is an explicit duplicate override. It does not merge or delete the original invoice.</p><div className="hi-dialog-actions"><button type="button" className="hi-btn hi-btn-secondary" disabled={uploading} onClick={cancelDuplicate}>Cancel upload</button><button type="button" className="hi-btn hi-btn-primary" disabled={uploading} onClick={() => single.duplicate ? single.confirmDuplicate() : batch.confirmDuplicate()}>{uploading ? "Uploading…" : "Upload separate copy"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </div>;
}
