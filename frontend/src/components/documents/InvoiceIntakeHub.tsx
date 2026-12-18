"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Copy, FileText, Inbox, Loader2, Mail, RefreshCw, Search, Settings2, ShieldCheck, UploadCloud, X } from "lucide-react";
import { useUpload, useBatchUpload } from "@/hooks/useUpload";
import { useDocuments } from "@/hooks/useDocuments";
import { usePlanCatalog } from "@/hooks/useBilling";
import { useAppStore } from "@/store/useAppStore";
import { apApi } from "@/api/ap";
import { getErrorMessage } from "@/api/client";
import { describeUploadRejection } from "@/lib/uploadErrors";
import type { HistoryItem } from "@/types";
import "./document-workbench.css";
import "./invoice-intake.css";

function duplicate(document: HistoryItem) { return document.validation_warnings.some((warning) => /duplicate|file hash matches previous/i.test(warning)); }
function stage(document: HistoryItem) {
  if (duplicate(document)) return "Duplicate / Conflict";
  if (document.capture_status === "failed") return "Extraction failed";
  if (document.capture_status === "complete") return "Ready for Review";
  if (document.capture_status === "processing") return "Extracting";
  if (document.capture_status === "pending") return "Queued for OCR";
  return document.capture_status || document.status || "Status unavailable";
}
function displayAmount(document: HistoryItem) {
  if (document.total_amount == null || !document.currency) return "—";
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency: document.currency }).format(Number(document.total_amount)); }
  catch { return `${document.total_amount} ${document.currency}`; }
}

export default function InvoiceIntakeHub() {
  const router = useRouter();
  const workspace = useAppStore((s) => s.activeWorkspace);
  const user = useAppStore((s) => s.user);
  const progress = useAppStore((s) => s.uploadProgress);
  const cache = useQueryClient();
  const plans = usePlanCatalog();
  const plan = plans.data?.find((entry) => entry.id === user?.plan);
  const batchLimit = plan?.max_batch_upload ?? 1;
  const [files, setFiles] = useState<File[]>([]);
  const [rejections, setRejections] = useState<FileRejection[]>([]);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("All");
  const [settings, setSettings] = useState(false);
  const [rotate, setRotate] = useState(false);
  const [copyState, setCopyState] = useState("");
  const single = useUpload({ onUploaded: (document) => router.push(`/dashboard/document/${encodeURIComponent(document.invoice_id)}`) });
  const batch = useBatchUpload({ stayOnPage: true });
  const uploading = single.isUploading || batch.isUploading;
  const documents = useDocuments(undefined, search.trim() || undefined);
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
  const rows = documents.documents.filter((document) => tab === "All" || (tab === "Processing / OCR" ? ["pending", "processing"].includes(document.capture_status || "") : tab === "Ready for Review" ? document.capture_status === "complete" && !duplicate(document) : duplicate(document)));
  const counts = { processing: documents.documents.filter((document) => ["pending", "processing"].includes(document.capture_status || "")).length, ready: documents.documents.filter((document) => document.capture_status === "complete").length, failed: documents.documents.filter((document) => document.capture_status === "failed").length };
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

  return <div className="hc-workbench hi-hub">
    <header className="hi-heading"><nav aria-label="Breadcrumb">Work Queue <span>/</span> Invoices <span>/</span> <strong>Upload &amp; Intake</strong></nav><div><div><h1>Invoice Intake Hub</h1><p>Upload single or batch supplier invoices, configure email forwarding intake, and monitor asynchronous extraction status.</p></div><div className="hc-actions"><button className="hc-button" onClick={() => setSettings(true)}><Settings2 size={16}/>Intake Settings</button><Link className="hc-button" href="/dashboard/work-queue"><ArrowLeft size={16}/>Back to Work Queue</Link></div></div></header>
    <div className="hi-channels">
      <section className="hc-panel hi-upload"><div className="hi-card-title"><h2><UploadCloud size={19}/>Direct Document Upload</h2><span className="hi-channel">Channel 01</span></div>
        <div {...dropzone.getRootProps({ className: `hi-dropzone${dropzone.isDragActive ? " hi-dragging" : ""}`, "aria-label": "Select invoice files" })}>
          <input {...dropzone.getInputProps()}/><div className="hi-upload-symbol"><UploadCloud size={24}/></div><p><strong>Drag and drop invoices here, or <span>browse local files</span></strong></p><p>Multi-file batch ingestion. Automatic OCR queuing on upload.</p><div className="hi-types"><span>PDF (.pdf)</span><span>JPEG (.jpg)</span><span>PNG (.png)</span><span>WebP (.webp)</span></div><code>Max {batchLimit} files/batch · 10 MB per file</code>
        </div>
        <div className="hi-upload-footer"><ShieldCheck size={16}/><span>Secure workspace intake</span><span>Duplicate detection on upload</span></div>
        {files.length > 0 && <div className="hi-selected"><h3>Selected documents ({files.length})</h3><ul>{files.map((file, index) => <li key={`${file.name}:${index}`}><FileText size={16}/><span>{file.name}</span><button className="hc-icon-button" aria-label={`Remove ${file.name}`} disabled={uploading} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><X size={16}/></button></li>)}</ul><button className="hc-button hc-primary" disabled={uploading} onClick={send}>{uploading ? <Loader2 className="hc-spin" size={16}/> : <UploadCloud size={16}/>} {uploading ? "Uploading…" : `Upload ${files.length} document${files.length === 1 ? "" : "s"}`}</button>{uploading && <progress aria-label="Upload progress" value={progress} max={100}/>}</div>}
        {rejections.length > 0 && <div className="hc-notice hc-red" role="alert"><AlertTriangle size={18}/><div>{rejections.map((rejection, index) => <p key={index}>{rejection.file.name}: {describeUploadRejection(rejection.errors)}</p>)}</div></div>}
        {Boolean(single.uploadError || batch.error) && !duplicatePrompt && <div className="hc-notice hc-red" role="alert"><AlertTriangle size={18}/><p>{getErrorMessage(single.uploadError || batch.error, "Upload failed. Your selected files are preserved for retry.")}</p></div>}
      </section>
      <section className="hc-panel hi-email"><div className="hi-card-title"><h2><Mail size={19}/>Email Ingestion</h2>{email.data?.email_address && <span className="hc-badge hc-green">Configured</span>}</div><p>Forward invoices directly from ERP, vendor mailboxes, or shared accounts to your workspace intake address.</p><div className="hi-email-target"><label>Forwarding target</label>{email.isPending ? <p role="status">Loading address…</p> : email.isError ? <div role="alert"><p>{getErrorMessage(email.error, "Could not load the forwarding address.")}</p><button className="hc-button" onClick={() => void email.refetch()}>Retry</button></div> : email.data?.email_address ? <div><code>{email.data.email_address}</code><button className="hc-icon-button" aria-label="Copy forwarding address" onClick={() => void copyEmail()}><Copy size={16}/></button></div> : <p>No forwarding address configured.</p>}</div><p role="status">{copyState}</p><div className="hi-email-details"><span>Duplicate detection</span><strong>Same intake workflow</strong><span>Sender security controls</span><strong>Not available here</strong></div><div className="hi-email-actions">{canManageEmail && (email.data?.email_address ? <button className="hi-text-button" onClick={() => setRotate(true)}><RefreshCw size={13}/>Rotate Address</button> : <button className="hc-button" disabled={email.isPending || email.isError || emailMutation.isPending} onClick={() => emailMutation.mutate(false)}>Set up address</button>)}</div></section>
      <section className="hc-panel hi-engine"><div className="hi-card-title"><h2><FileText size={19}/>Document Processing</h2></div><div className="hi-metrics">{[["Processing", counts.processing], ["Ready", counts.ready], ["Failed", counts.failed]].map(([label, count]) => <div key={label}><span>{label}</span><strong>{documents.isLoading || documents.isError ? "—" : count}</strong></div>)}</div><div className="hi-advisory"><AlertTriangle size={16}/><p>AI extraction is advisory. All captured fields require human validation before AP matching and ledger posting.</p></div><p className="hi-engine-note">Counts reflect the currently loaded documents, not global worker telemetry. Worker control and parser-health APIs are unavailable.</p></section>
    </div>
    {batch.result && <section className="hc-panel hi-batch" aria-label="Batch upload results"><h2>Batch upload results</h2><p>{batch.result.accepted} accepted · {batch.result.failed} failed · {batch.result.total} submitted. Acceptance does not mean OCR or AP processing is complete.</p><ul>{batch.result.results.map((result, index) => <li key={index}><span>{result.filename}</span><span>{result.status === "accepted" ? "Received for processing" : result.error || "Upload failed"}</span>{result.document_id && <Link className="hi-text-button" href={`/dashboard/document/${encodeURIComponent(result.document_id)}`}>Review document <ArrowRight size={14}/></Link>}</li>)}</ul></section>}
    <section className="hc-panel hi-queue"><div className="hi-queue-toolbar"><h2>Recent Uploads &amp;<br/>Ingestion Queue</h2><div className="hi-tabs" role="group" aria-label="Filter loaded documents">{["All", "Processing / OCR", "Ready for Review", "Duplicate / Conflict"].map((name) => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div><label className="hi-search"><Search size={16}/><input aria-label="Filter by file or vendor" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter by file or vendor…"/></label><button className="hc-button" onClick={() => void documents.refetch()}><RefreshCw size={16}/>Refresh</button></div>
      {documents.isLoading ? <div className="hi-queue-empty" role="status"><Loader2 className="hc-spin"/>Loading recent documents…</div> : documents.isError ? <div className="hi-queue-empty" role="alert"><AlertTriangle/><h2>Recent uploads could not be loaded</h2><p>This is not an empty queue. Retry to retrieve the latest status.</p><button className="hc-button" onClick={() => void documents.refetch()}>Try again</button></div> : rows.length === 0 ? <div className="hi-queue-empty"><Inbox size={32}/><h2>{search || tab !== "All" ? "No matching documents" : "No invoices uploaded yet"}</h2><p>{search || tab !== "All" ? "Try a different search or clear the current filter." : "Upload your first invoice or forward it to your workspace address."}</p>{(search || tab !== "All") && <button className="hc-button" onClick={() => { setSearch(""); setTab("All"); }}>Clear filters</button>}</div> : <div className="hi-table-scroll"><table><thead><tr><th>File name &amp; type</th><th>Document ID</th><th>Timestamp</th><th>Detected supplier &amp; inv #</th><th>Extraction status</th><th>Extracted total</th></tr></thead><tbody>{rows.map((document) => <tr key={document.id}><td><Link href={`/dashboard/document/${encodeURIComponent(document.id)}`}><FileText size={18}/><span><strong>{document.file_name}</strong><small>{document.file_type || "Document"}</small></span></Link></td><td><code>{document.id}</code></td><td>{document.created_at ? new Date(document.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}</td><td><strong>{document.vendor_name || "Detecting supplier…"}</strong><small>{document.document_number || "Invoice number unavailable"}</small></td><td><span className={`hc-badge ${duplicate(document) || document.capture_status === "failed" ? "hc-amber" : document.capture_status === "complete" ? "hc-green" : "hc-blue"}`}>{document.capture_status === "complete" ? <CheckCircle2 size={13}/> : <FileText size={13}/>} {stage(document)}</span>{document.capture_status === "processing" && document.capture_progress != null && <progress value={document.capture_progress} max={100} aria-label={`${document.file_name} extraction progress`}/>}</td><td><strong>{displayAmount(document)}</strong><small>{document.currency || ""}</small></td></tr>)}</tbody></table></div>}
      <footer className="hi-queue-footer"><p>Showing {rows.length} of {documents.documents.length} loaded documents{documents.total ? ` · ${documents.total} total` : ""}. Filters apply to this page; processing documents auto-refresh.</p><div><button className="hc-icon-button" aria-label="Previous documents page" disabled={!documents.hasPrev} onClick={documents.prevPage}><ArrowLeft size={16}/></button><span>{Math.floor(documents.offset / documents.limit) + 1}</span><button className="hc-icon-button" aria-label="Next documents page" disabled={!documents.hasMore} onClick={documents.nextPage}><ArrowRight size={16}/></button></div></footer>
    </section>
    <Dialog.Root open={settings} onOpenChange={setSettings}><Dialog.Portal><Dialog.Overlay className="hi-overlay"/><Dialog.Content className="hi-dialog hc-workbench"><Dialog.Title>Email Forwarding &amp; Security</Dialog.Title><Dialog.Description>Forward supplier invoices to your workspace address. Sender-policy administration is not supported by the published API.</Dialog.Description><code>{email.data?.email_address || "No forwarding address configured"}</code><div className="hc-notice hc-amber"><ShieldCheck size={18}/><p>Domain allowlist editing, SPF enforcement settings, quarantine release, worker pause/resume, preprocessing repair and DLQ replay are unavailable here. No simulated settings are saved.</p></div><Dialog.Close className="hc-button">Close</Dialog.Close></Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={rotate} onOpenChange={(open) => { if (!emailMutation.isPending) setRotate(open); }}><Dialog.Portal><Dialog.Overlay className="hi-overlay"/><Dialog.Content className="hi-dialog hc-workbench"><Dialog.Title>Rotate forwarding email address?</Dialog.Title><Dialog.Description>The current forwarding address will stop accepting invoices immediately. Update all forwarding rules and supplier contacts after rotating. This cannot be undone.</Dialog.Description><code>{email.data?.email_address}</code>{emailMutation.isError && <p role="alert">{getErrorMessage(emailMutation.error, "Could not rotate the address.")}</p>}<div className="hc-actions"><Dialog.Close className="hc-button" disabled={emailMutation.isPending}>Cancel</Dialog.Close><button className="hc-button hc-primary" disabled={emailMutation.isPending} onClick={() => emailMutation.mutate(true)}>{emailMutation.isPending ? "Rotating…" : "Confirm rotation"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={Boolean(duplicatePrompt)} onOpenChange={(open) => { if (!open && !uploading) cancelDuplicate(); }}><Dialog.Portal><Dialog.Overlay className="hi-overlay"/><Dialog.Content className="hi-dialog hi-duplicate hc-workbench"><Dialog.Title>Duplicate Conflict Resolution</Dialog.Title><Dialog.Description>{single.duplicate?.message || batch.duplicate?.message || "This file may already exist in your workspace. Review it before uploading another copy."}</Dialog.Description><ul>{(single.duplicate ? [single.duplicate.file.name] : batch.duplicate?.duplicateFiles || []).map((name, index) => <li key={index}>{name}</li>)}</ul>{single.duplicate?.existingDocumentId && <Link className="hc-button" href={`/dashboard/document/${encodeURIComponent(single.duplicate.existingDocumentId)}`}>Review existing document</Link>}<p>Keeping a separate copy is an explicit duplicate override. It does not merge or delete the original invoice.</p><div className="hc-actions"><button className="hc-button" disabled={uploading} onClick={cancelDuplicate}>Cancel upload</button><button className="hc-button hc-primary" disabled={uploading} onClick={() => single.duplicate ? single.confirmDuplicate() : batch.confirmDuplicate()}>{uploading ? "Uploading…" : "Upload separate copy"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </div>;
}
