"use client";

/**
 * Active batch upload and OCR ingestion console.
 * Approved frames: 0cf8a52d (page), a9034ad7 (ingestion drawer),
 * 77bfaadd (paused drawer), b0a65cb1 (completed summary drawer),
 * b98a1caf (rate-limit drawer), 47ead7e4 (parser exception drawer),
 * 08927eeb (OCR preprocessing modal).
 *
 * Every row is read from `/documents/{id}/intelligence` for documents that this
 * workspace really submitted. Retry extraction and AP hand-off are the published
 * mutations (`/documents/{id}/retry-processing`, `/documents/{id}/ocr`,
 * `/ap/documents/{id}/prepare`). Worker pause/resume, cluster queue depth and
 * geometric de-skew repair have no published endpoint and are reported as
 * unavailable rather than simulated.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { apApi, apAutomationApi } from "@/api/ap";
import { documentsApi, type DocumentIntelligence } from "@/api/documents";
import {
  classifyHandoffError,
  countOutcomes,
  handoffQueue,
  handoffSummary,
  interpretPrepareResponse,
  outcomeFromAdmission,
  pendingOutcomes,
  readPendingHandoffs,
  reconcileApAdmission,
  uncertainIds,
  writePendingHandoffs,
  type HandoffOutcome,
} from "@/lib/batchHandoff";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { MaterialIcon } from "./MaterialIcon";
import "./intake-ops.css";

export type BatchRow = {
  id: string;
  document?: DocumentIntelligence["document"];
  confidence: number | null;
  warnings: string[];
  captureError: string | null;
  state: "loading" | "error" | "queued" | "extracting" | "parsed" | "failed";
  progress: number;
};

function confidenceLabel(value: number | null) {
  if (value == null) return { tone: "none" as const, text: "—" };
  const percent = value <= 1 ? value * 100 : value;
  const rounded = Math.round(percent * 10) / 10;
  const tone = rounded >= 95 ? ("high" as const) : rounded >= 85 ? ("mid" as const) : ("low" as const);
  return { tone, text: `${rounded.toFixed(1)}%` };
}

export function classify(document: DocumentIntelligence["document"] | undefined, failed: boolean): { state: BatchRow["state"]; progress: number } {
  if (failed) return { state: "error", progress: 0 };
  if (!document) return { state: "loading", progress: 0 };
  const status = document.capture_status || document.status || "";
  const progress = Number(document.capture_progress ?? document.processing_progress ?? 0);
  if (status === "failed") return { state: "failed", progress };
  if (status === "complete") return { state: "parsed", progress: 100 };
  if (status === "processing") return { state: "extracting", progress };
  return { state: "queued", progress };
}

function voucherLabel(row: BatchRow) {
  const number = (row.document as { document_number?: string | null } | undefined)?.document_number;
  return number || row.id.slice(0, 8);
}

function money(document: DocumentIntelligence["document"] | undefined) {
  const amount = document?.total_amount;
  if (amount == null || amount === "") return { value: "", currency: "" };
  const numeric = Number(amount);
  const value = Number.isFinite(numeric)
    ? numeric.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : String(amount);
  return { value: `$${value}`, currency: document?.currency || "" };
}

export function isDuplicate(row: BatchRow) {
  return row.warnings.some((warning) => /duplicate|hash match|already exists/i.test(warning));
}

export function isRateLimited(error: unknown) {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  const message = getErrorMessage(error, "").toLowerCase();
  return status === 429 || message.includes("rate limit") || message.includes("too many requests") || message.includes("congestion");
}

export default function BatchIngestionView({ ids, batchName }: { ids: string[]; batchName?: string }) {
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const cache = useQueryClient();
  const [tab, setTab] = useState<"all" | "active" | "parsed" | "flagged">("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [showConfidence, setShowConfidence] = useState(true);
  const [drawer, setDrawer] = useState<DrawerKind>(null);
  const [focused, setFocused] = useState<string | null>(null);

  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["document-intelligence", workspaceId, id],
      queryFn: () => documentsApi.getIntelligence(id),
      staleTime: 0,
      refetchInterval: (query: { state: { data?: DocumentIntelligence } }) => {
        const status = query.state.data?.document?.capture_status;
        if (!query.state.data) return 4000;
        if (status === "pending" || status === "processing") return 3000;
        return false as const;
      },
    })),
  });

  const rows: BatchRow[] = useMemo(() => ids.map((id, index) => {
    const result = results[index];
    const document = result?.data?.document;
    const classification = classify(document, Boolean(result?.error));
    const confidenceRaw = result?.data?.ocr?.confidence ?? (result?.data?.ocr as { confidence_score?: number | string } | null)?.confidence_score;
    const confidence = confidenceRaw == null || Number.isNaN(Number(confidenceRaw)) ? null : Number(confidenceRaw);
    return {
      id, document, confidence, state: classification.state, progress: classification.progress,
      warnings: document?.validation_warnings || [],
      captureError: document?.capture_error || document?.error_message || (result?.error ? getErrorMessage(result.error, "Extraction status unavailable.") : null),
    };
  }), [ids, results]);

  const counts = useMemo(() => ({
    total: rows.length,
    parsed: rows.filter((row) => row.state === "parsed").length,
    active: rows.filter((row) => row.state === "queued" || row.state === "extracting").length,
    flagged: rows.filter((row) => row.state === "failed" || (row.state === "parsed" && row.warnings.length > 0)).length,
    duplicate: rows.filter((row) => isDuplicate(row)).length,
  }), [rows]);

  const filtered = rows.filter((row) => {
    if (tab === "active") return row.state === "queued" || row.state === "extracting";
    if (tab === "parsed") return row.state === "parsed";
    if (tab === "flagged") return row.state === "failed" || (row.state === "parsed" && row.warnings.length > 0);
    return true;
  }).filter((row) => {
    if (!search.trim()) return true;
    const haystack = `${row.document?.file_name || ""} ${row.document?.vendor_name || ""} ${voucherLabel(row)}`.toLowerCase();
    return haystack.includes(search.trim().toLowerCase());
  });

  const pageSize = 8;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(currentPage * pageSize, currentPage * pageSize + pageSize);
  const percent = counts.total ? Math.round((counts.parsed / counts.total) * 100) : 0;
  const batchLabel = useMemo(() => {
    const seed = ids.join("");
    let hash = 0;
    for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) % 100000;
    return `B-${new Date().getFullYear()}-${String(1000 + hash).slice(0, 4)}`;
  }, [ids]);

  const retry = useMutation({
    mutationFn: (documentId: string) => documentsApi.retryProcessing(documentId),
    onSuccess: async (_data, documentId) => {
      toast.success("Extraction retry accepted. Status refreshes as the worker reports progress.");
      await cache.invalidateQueries({ queryKey: ["document-intelligence", workspaceId, documentId] });
    },
    onError: (error) => {
      if (isRateLimited(error)) { setDrawer("congestion"); return; }
      toast.error(getErrorMessage(error, "Extraction retry was rejected."));
    },
  });

  const runOcr = useMutation({
    mutationFn: (documentId: string) => documentsApi.runOCR(documentId),
    onSuccess: async (_data, documentId) => {
      toast.success("OCR re-run queued for this document.");
      await cache.invalidateQueries({ queryKey: ["document-intelligence", workspaceId, documentId] });
      setDrawer(null);
    },
    onError: (error) => {
      if (isRateLimited(error)) { setDrawer("congestion"); return; }
      toast.error(getErrorMessage(error, "OCR re-run was rejected."));
    },
  });

  const failedRows = rows.filter((row) => row.state === "failed");

  return <div className="ix">
    <div className="ix-batch">
      <header className="ix-batch-head">
        <nav className="ix-crumb" aria-label="Breadcrumb">
          <Link href="/dashboard/work-queue">Work Queue</Link>
          <MaterialIcon name="chevron_right" size={14} />
          <Link href="/dashboard/history?view=documents">Invoices</Link>
          <MaterialIcon name="chevron_right" size={14} />
          <Link href="/dashboard/upload">Upload &amp; Intake</Link>
          <MaterialIcon name="chevron_right" size={14} />
          <strong>Batch {batchLabel}</strong>
        </nav>
        <div className="ix-batch-title-row">
          <h1>Active Batch Upload &amp; OCR Ingestion</h1>
          <span className="ix-badge ix-badge--neutral ix-badge--dot">Batch #{batchLabel} • {counts.parsed} of {counts.total} processed ({percent}%)</span>
        </div>
        <p className="ix-batch-sub">Real-time asynchronous parsing stream, vendor matching and confidence verification.</p>
        <div className="ix-batch-actions">
          <Link href="/dashboard/settings/intake" className="ix-btn ix-btn--white"><MaterialIcon name="tune" size={16} />Intake Settings</Link>
          <button type="button" className="ix-btn ix-btn--secondary" onClick={() => setDrawer("ingestion")}><MaterialIcon name="visibility" size={16} />Ingestion Drawer</button>
          <Link href="/dashboard/work-queue" className="ix-btn ix-btn--primary"><MaterialIcon name="keyboard_return" size={16} />Back to Work Queue</Link>
        </div>
      </header>

      <section className="ix-kpis" aria-label="Batch summary">
        <article className="ix-kpi">
          <div className="ix-kpi-copy"><span className="ix-kpi-label">Total Documents</span><span className="ix-kpi-value">{counts.total}</span><span className="ix-kpi-foot">{batchName || "Uploaded in this batch"}</span></div>
          <span className="ix-kpi-icon"><MaterialIcon name="folder_zip" size={22} /></span>
        </article>
        <article className="ix-kpi">
          <div className="ix-kpi-copy"><span className="ix-kpi-label">OCR Succeeded</span><span className="ix-kpi-value">{counts.parsed} <small>/ {counts.total}</small></span><span className="ix-kpi-foot">{percent.toFixed(1)}% completion</span></div>
          <span className="ix-kpi-icon ix-kpi-icon--success"><MaterialIcon name="check_circle" size={22} /></span>
        </article>
        <article className="ix-kpi">
          <div className="ix-kpi-copy"><span className="ix-kpi-label">Validation Exceptions</span><span className="ix-kpi-value">{counts.flagged} <small>items flagged</small></span><span className="ix-kpi-foot">{counts.flagged ? "Requires resolution" : "None flagged"}</span></div>
          <span className="ix-kpi-icon ix-kpi-icon--error"><MaterialIcon name="warning" size={22} /></span>
        </article>
        <article className="ix-kpi">
          <div className="ix-kpi-copy"><span className="ix-kpi-label">Avg Parse Latency</span><span className="ix-kpi-value">—</span><span className="ix-kpi-foot">Not published by the API</span></div>
          <span className="ix-kpi-icon ix-kpi-icon--muted"><MaterialIcon name="bolt" size={22} /></span>
        </article>
      </section>

      <section className="ix-panel ix-panel--table" aria-label="Batch ingestion stream">
        <div className="ix-table-toolbar">
          <div className="ix-segment" role="group" aria-label="Filter batch documents">
            <button type="button" className={tab === "all" ? "active" : ""} aria-pressed={tab === "all"} onClick={() => { setTab("all"); setPage(0); }}>All Documents <span className="ix-count">({counts.total})</span></button>
            <button type="button" className={tab === "active" ? "active" : ""} aria-pressed={tab === "active"} onClick={() => { setTab("active"); setPage(0); }}>In Progress <span className="ix-count">({counts.active})</span></button>
            <button type="button" className={tab === "parsed" ? "active" : ""} aria-pressed={tab === "parsed"} onClick={() => { setTab("parsed"); setPage(0); }}>Parsed / Ready <span className="ix-count">({counts.parsed})</span></button>
            <button type="button" className={tab === "flagged" ? "active" : ""} aria-pressed={tab === "flagged"} onClick={() => { setTab("flagged"); setPage(0); }}>Flagged <span className="ix-count">({counts.flagged})</span></button>
          </div>
          <div className="ix-table-tools">
            <div className="ix-search">
              <MaterialIcon name="search" size={16} className="ix-search-icon" />
              <input className="ix-input" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Filter stream by vendor, invoice ID…" aria-label="Filter batch stream" />
            </div>
            <button type="button" className="ix-btn ix-btn--white" style={{ minHeight: 32, fontSize: 12 }} aria-pressed={showConfidence} onClick={() => setShowConfidence((current) => !current)}><MaterialIcon name="tune" size={16} />Columns</button>
            <button type="button" className="ix-btn ix-btn--white" style={{ minHeight: 32, fontSize: 12 }} onClick={() => setDrawer("exceptions")}><MaterialIcon name="warning" size={16} />Exceptions ({counts.flagged})</button>
            <button type="button" className="ix-btn ix-btn--white" style={{ minHeight: 32, fontSize: 12 }} disabled={!counts.duplicate} title={counts.duplicate ? undefined : "No document in this batch carries a duplicate conflict signal."} onClick={() => setDrawer("duplicate")}><MaterialIcon name="difference" size={16} />Duplicate Conflict{counts.duplicate ? ` (${counts.duplicate})` : ""}</button>
          </div>
        </div>

        <div className="ix-itable-wrap">
          <table className="ix-itable">
            <thead><tr>
              <th className="ix-col-check"><input type="checkbox" className="ix-check" aria-label="Select all visible batch rows" disabled /></th>
              <th>Document Name</th>
              <th>Vendor Detected</th>
              <th>Extracted Amount &amp; Currency</th>
              {showConfidence && <th>OCR Confidence</th>}
              <th>Stage</th>
              <th className="ix-right">Actions</th>
            </tr></thead>
            <tbody>
              {visible.length === 0 && <tr><td colSpan={showConfidence ? 7 : 6} style={{ height: 120, textAlign: "center", color: "var(--ix-muted)" }}>
                {counts.total === 0 ? "This batch has no documents." : "No documents match the current filter."}
              </td></tr>}
              {visible.map((row) => {
                const amount = money(row.document);
                const confidence = confidenceLabel(row.confidence);
                const stage = row.state === "parsed" ? { tone: "success", label: "Parsed" }
                  : row.state === "extracting" ? { tone: "progress", label: "Extracting" }
                  : row.state === "queued" ? { tone: "queued", label: "Queued" }
                  : row.state === "failed" ? { tone: "error", label: "Failed" }
                  : row.state === "error" ? { tone: "queued", label: "Unavailable" }
                  : { tone: "queued", label: "Loading" };
                return <tr key={row.id} className={row.state === "extracting" ? "is-active" : row.state === "failed" ? "is-error" : ""}>
                  <td className="ix-col-check"><input type="checkbox" className="ix-check" aria-label={`Select ${row.document?.file_name || row.id}`} /></td>
                  <td><div className="ix-cell-file"><MaterialIcon name={row.state === "failed" ? "warning" : "description"} size={18} /><span title={row.document?.file_name || row.id}>{row.document?.file_name || row.id}</span></div></td>
                  <td>{row.document?.vendor_name || <em style={{ color: "var(--ix-muted)" }}>Detecting supplier…</em>}</td>
                  <td className="ix-cell-amount">{amount.value || <span style={{ color: "var(--ix-muted)", fontWeight: 400 }}>{row.state === "extracting" ? "Parsing total…" : "—"}</span>}{amount.currency && <small>{amount.currency}</small>}</td>
                  {showConfidence && <td><span className={`ix-conf ix-conf--${confidence.tone}`}>{confidence.text}</span></td>}
                  <td><span className={`ix-stage ix-stage--${stage.tone}`}>{stage.label}</span></td>
                  <td className="ix-right"><div className="ix-cell-actions" style={{ justifyContent: "flex-end" }}>
                    {row.state === "failed"
                      ? <button type="button" className="ix-row-btn ix-row-btn--danger" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>Retry</button>
                      : <Link className="ix-row-btn" href={`/dashboard/document/${encodeURIComponent(row.id)}`}>Review</Link>}
                    <button type="button" className="ix-icon-btn" title="Inspect extraction" aria-label={`Inspect ${row.document?.file_name || row.id}`} onClick={() => { setFocused(row.id); setDrawer(row.state === "failed" ? "exceptions" : "preprocess"); }}><MaterialIcon name="more_vert" size={16} /></button>
                  </div></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>

        <div className="ix-table-foot">
          <span className="ix-live">
            {counts.active > 0 ? <><span className="ix-live-dot" aria-hidden />Auto-refreshing while extraction runs</> : <><span className="ix-live-dot" style={{ background: "var(--ix-muted)", boxShadow: "none" }} aria-hidden />Polling stopped — no extraction in progress</>}
          </span>
          <div className="ix-mfoot-actions">
            <span className="ix-kpi-foot">Showing {filtered.length === 0 ? 0 : currentPage * pageSize + 1}–{Math.min(filtered.length, currentPage * pageSize + visible.length)} of {filtered.length} documents</span>
            <div className="ix-pager">
              <button type="button" aria-label="Previous page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><MaterialIcon name="chevron_left" size={18} /></button>
              <button type="button" className="active" aria-current="page">{currentPage + 1}</button>
              <button type="button" aria-label="Next page" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}><MaterialIcon name="chevron_right" size={18} /></button>
            </div>
          </div>
        </div>
      </section>

      <div className="ix-mfoot-actions" style={{ flexWrap: "wrap" }}>
        <button type="button" className="ix-btn ix-btn--white" onClick={() => setDrawer("completed")}><MaterialIcon name="task_alt" size={18} />Completed Batch Summary</button>
        <button type="button" className="ix-btn ix-btn--white" onClick={() => setDrawer("paused")}><MaterialIcon name="pause_circle" size={18} />Paused / Worker Snapshot</button>
        <button type="button" className="ix-btn ix-btn--white" disabled={failedRows.length === 0} onClick={() => setDrawer("exceptions")}><MaterialIcon name="warning" size={18} />Parser Exceptions ({failedRows.length})</button>
        <Link href="/dashboard/upload/exceptions" className="ix-btn ix-btn--white"><MaterialIcon name="inventory" size={18} />Quarantine &amp; DLQ Log</Link>
      </div>
    </div>

    <BatchDrawers
      open={drawer}
      onOpenChange={setDrawer}
      rows={rows}
      counts={counts}
      percent={percent}
      batchLabel={batchLabel}
      batchName={batchName}
      focused={focused}
      onRetry={(id) => retry.mutate(id)}
      onRunOcr={(id) => runOcr.mutate(id)}
      retrying={retry.isPending}
      running={runOcr.isPending}
    />
  </div>;
}

// Drawer implementations are appended below to keep this module readable.

type DrawerKind = null | "ingestion" | "paused" | "congestion" | "exceptions" | "completed" | "preprocess" | "duplicate";

type DrawerProps = {
  open: DrawerKind;
  onOpenChange: (open: DrawerKind) => void;
  rows: BatchRow[];
  counts: { total: number; parsed: number; active: number; flagged: number; duplicate: number };
  percent: number;
  batchLabel: string;
  batchName?: string;
  focused: string | null;
  onRetry: (id: string) => void;
  onRunOcr: (id: string) => void;
  retrying: boolean;
  running: boolean;
};

const DRAWER_TITLES: Record<Exclude<DrawerKind, null>, string> = {
  ingestion: "Active Batch Upload & OCR Ingestion",
  paused: "Batch Ingestion Paused",
  congestion: "Ingestion Rate Limit & Worker Congestion",
  exceptions: "Batch Ingestion OCR Extraction Failure & Parser Exception",
  completed: "Completed Batch Summary",
  preprocess: "OCR Preprocessing & Geometry Review",
  duplicate: "Duplicate Conflict Resolution",
};

/**
 * Each approved frame fixes its own surface: some states are right slide-overs in
 * the content area, two are viewport-centred dialogs, and the ingestion stream is
 * a centred panel over a content-area scrim. Geometry follows the reference so the
 * measured frame compares like for like.
 */
const DRAWER_SURFACES: Record<Exclude<DrawerKind, null>, { layout: "sheet" | "modal"; panel: string; overlay: string }> = {
  ingestion: { layout: "modal", panel: "ix-modal ix-modal--lg", overlay: "ix-overlay ix-overlay--content ix-overlay--thick" },
  paused: { layout: "sheet", panel: "ix-drawer ix-drawer--paused", overlay: "ix-drawer-overlay ix-drawer-overlay--content ix-drawer-overlay--soft" },
  congestion: { layout: "modal", panel: "ix-modal ix-modal--telemetry", overlay: "ix-overlay ix-overlay--content ix-overlay--telemetry" },
  completed: { layout: "sheet", panel: "ix-drawer ix-drawer--wide", overlay: "ix-drawer-overlay ix-drawer-overlay--content ix-drawer-overlay--blur" },
  duplicate: { layout: "sheet", panel: "ix-drawer ix-drawer--conflict", overlay: "ix-drawer-overlay ix-drawer-overlay--content ix-drawer-overlay--blur" },
  exceptions: { layout: "modal", panel: "ix-modal ix-modal--xl", overlay: "ix-overlay ix-overlay--backdrop" },
  preprocess: { layout: "modal", panel: "ix-modal ix-modal--2xl", overlay: "ix-overlay ix-overlay--backdrop" },
};

function DrawerShell({ kind, onClose, children, footer, head: customHead }: { kind: Exclude<DrawerKind, null>; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; head?: React.ReactNode }) {
  const surface = DRAWER_SURFACES[kind];
  const head = customHead
    ? <div className="ix-drawer-head ix-drawer-head--custom">
      {customHead}
      <button type="button" className="ix-close" aria-label="Close drawer" onClick={onClose}><MaterialIcon name="close" size={20} /></button>
    </div>
    : <div className="ix-drawer-head">
      <div className="ix-mhead-copy">
        <span className="ix-eyebrow">Batch ingestion</span>
        <h2>{DRAWER_TITLES[kind]}</h2>
      </div>
      <button type="button" className="ix-close" aria-label="Close drawer" onClick={onClose}><MaterialIcon name="close" size={20} /></button>
    </div>;
  if (surface.layout === "modal") return <div className={surface.overlay} role="presentation" onClick={onClose}>
    <div className={`ix ${surface.panel}`} role="dialog" aria-modal="true" aria-label={DRAWER_TITLES[kind]} onClick={(event) => event.stopPropagation()}>
      {head}
      <div className="ix-drawer-body">{children}</div>
      {footer && <div className="ix-drawer-foot">{footer}</div>}
    </div>
  </div>;
  return <>
    <div className={surface.overlay} role="presentation" onClick={onClose} />
    <aside className={`ix ${surface.panel}`} role="dialog" aria-modal="true" aria-label={DRAWER_TITLES[kind]}>
      {head}
      <div className="ix-drawer-body">{children}</div>
      {footer && <div className="ix-drawer-foot">{footer}</div>}
    </aside>
  </>;
}

function WorkerUnavailable() {
  return <div className="ix-notice ix-notice--amber" role="note"><MaterialIcon name="info" size={18} /><p><strong>Contract gap:</strong> the published API exposes no ingestion worker control (pause, resume or abort), no queue-depth endpoint and no per-cluster telemetry. These controls stay disabled so the console never claims to have stopped work it cannot stop.</p></div>;
}

function BatchDrawers(props: DrawerProps) {
  const { open, onOpenChange, rows, counts, percent, batchLabel, batchName, focused, onRetry, onRunOcr, retrying, running } = props;
  const close = () => onOpenChange(null);
  const failed = rows.filter((row) => row.state === "failed");
  const [deleting, setDeleting] = useState<string | null>(null);
  const onDelete = (id: string) => {
    setDeleting(id);
    documentsApi.delete(id).then(
      () => { toast.success("Duplicate rejected and removed from this batch."); onOpenChange(null); },
      (error: unknown) => toast.error(getErrorMessage(error, "The duplicate could not be rejected. Nothing was deleted.")),
    ).finally(() => setDeleting(null));
  };
  const focusedRow = rows.find((row) => row.id === focused) || failed[0] || rows[0];
  const [handoffAck, setHandoffAck] = useState(false);
  const [handingOff, setHandingOff] = useState(false);
  // A confirmed hand-off is recorded per document so a second run cannot replay it, and an
  // unanswered attempt is never repeated automatically (see lib/batchHandoff.ts).
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const cache = useQueryClient();
  // Seeded from the workspace markers: a hand-off with no answer keeps its identity across reload.
  const [handoffOutcomes, setHandoffOutcomes] = useState<Record<string, HandoffOutcome>>(
    () => pendingOutcomes(workspaceId),
  );

  const readyRows = rows.filter((row) => row.state === "parsed");

  // Unresolved hand-offs keep their identity across reload/navigation (seeded in the state
  // initialiser) and are reconciled read-only when the console opens — never by repeating prepare.
  useEffect(() => {
    const held = readPendingHandoffs(workspaceId);
    if (held.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const id of held) {
        const outcome = outcomeFromAdmission(await reconcileApAdmission(() => apApi.getStatus(id)));
        if (cancelled) return;
        setHandoffOutcomes((current) => ({ ...current, [id]: outcome }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  // Documents dispatched in this run whose answer has not been established yet. The
  // marker is written before the request leaves, so a reload mid hand-off cannot
  // forget a document that may already be in the AP workflow.
  const dispatched = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ready = readyRows.map((row) => row.id);
    const held = new Set(uncertainIds(ready, handoffOutcomes));
    for (const id of dispatched.current) if (ready.includes(id)) held.add(id);
    writePendingHandoffs(workspaceId, [...held]);
  }, [workspaceId, handoffOutcomes, readyRows]);
  const handoffStatuses = useQueries({
    queries: readyRows.map((row) => ({
      queryKey: ["ap-status", workspaceId, row.id],
      queryFn: () => apApi.getStatus(row.id),
      enabled: open === "completed",
      retry: false,
      staleTime: 30_000,
    })),
  });

  const handOff = async () => {
    if (!handoffAck || handingOff) return;
    setHandingOff(true);
    const readyIds = readyRows.map((row) => row.id);
    const queue = handoffQueue(readyIds, handoffOutcomes);
    const next: Record<string, HandoffOutcome> = { ...handoffOutcomes };
    const needsReadback: string[] = [];
    // Record every attempt identity before the first request is dispatched.
    for (const id of queue) dispatched.current.add(id);
    writePendingHandoffs(workspaceId, [...dispatched.current].filter((id) => readyIds.includes(id)));
    for (const id of queue) {
      try {
        // The prepare body states what happened; a 202 alone proves nothing was queued.
        const verdict = interpretPrepareResponse(await apAutomationApi.prepare(id));
        if (verdict === "confirmed" || verdict === "queued") {
          next[id] = verdict;
          dispatched.current.delete(id);
        } else {
          next[id] = "uncertain";
          needsReadback.push(id);
        }
      } catch (error: unknown) {
        const outcome = classifyHandoffError(error);
        next[id] = outcome;
        if (outcome === "uncertain") needsReadback.push(id);
        else dispatched.current.delete(id);
      }
      setHandoffOutcomes({ ...next });
    }
    // Authoritative readback resolves a held attempt instead of blindly retrying it, and only a read
    // that shows the AP workflow owns the document counts as confirmed.
    for (const id of needsReadback) {
      next[id] = outcomeFromAdmission(await reconcileApAdmission(() => apApi.getStatus(id)));
      // Only an authoritative answer releases the marker; an uncertain read keeps it.
      if (next[id] !== "uncertain") dispatched.current.delete(id);
      setHandoffOutcomes({ ...next });
    }
    writePendingHandoffs(workspaceId, [...dispatched.current].filter((id) => readyIds.includes(id)));
    setHandingOff(false);
    await cache.invalidateQueries({ queryKey: ["ap-status", workspaceId] });
    const { success, problem } = handoffSummary(countOutcomes(readyIds, next));
    if (success) toast.success(success);
    if (problem) toast.error(problem);
  };
  const handoffRemaining = handoffQueue(readyRows.map((row) => row.id), handoffOutcomes).length;

  const downloadManifest = () => {
    const header = ["voucher", "file_name", "supplier", "total_amount", "currency", "confidence", "stage"];
    const lines = rows.map((row) => [
      voucherLabel(row),
      row.document?.file_name || "",
      row.document?.vendor_name || "",
      row.document?.total_amount != null ? String(row.document.total_amount) : "",
      row.document?.currency || "",
      row.confidence != null ? String(row.confidence) : "",
      row.state,
    ]);
    const csv = [header, ...lines].map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ingestion-manifest-${batchLabel}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  if (!open) return null;

  if (open === "ingestion") return <DrawerShell kind="ingestion" onClose={close} footer={<>
    <button type="button" className="ix-btn ix-btn--secondary" disabled title="No worker control endpoint is published."><MaterialIcon name="pause" size={18} />Pause Ingestion</button>
    <div className="ix-mfoot-actions">
      <button type="button" className="ix-btn ix-btn--white" onClick={() => onOpenChange("exceptions")}><MaterialIcon name="warning" size={18} />View Exceptions ({counts.flagged})</button>
      <button type="button" className="ix-btn ix-btn--primary" onClick={close}><MaterialIcon name="check" size={18} />Done</button>
    </div>
  </>}>
    <div className="ix-progress">
      <div className="ix-progress-meta"><span>Batch #{batchLabel}</span><span>{counts.parsed} of {counts.total} processed ({percent}%)</span></div>
      <div className={`ix-progress-track${percent === 100 ? " ix-progress-track--done" : ""}`}><span style={{ width: `${percent}%` }} /></div>
    </div>
    <ul className="ix-filelist">
      {rows.map((row) => <li key={row.id}>
        <MaterialIcon name={row.state === "failed" ? "warning" : row.state === "parsed" ? "check_circle" : "document_scanner"} size={18} />
        <div className="ix-filelist-copy">
          <strong>{row.document?.file_name || row.id}</strong>
          <span>{row.document?.vendor_name || "Supplier not detected yet"} • {row.state === "parsed" ? "Parsed" : row.state === "failed" ? "Failed" : row.state === "extracting" ? `Extracting ${Math.round(row.progress)}%` : "Queued"}</span>
        </div>
        {row.state === "failed" && <button type="button" className="ix-row-btn ix-row-btn--danger" disabled={retrying} onClick={() => onRetry(row.id)}>Retry</button>}
        {row.state === "extracting" && <span className="ix-stage ix-stage--progress">{Math.round(row.progress)}%</span>}
      </li>)}
    </ul>
    <WorkerUnavailable />
  </DrawerShell>;

  if (open === "paused") return <DrawerShell kind="paused" onClose={close} footer={<>
    <button type="button" className="ix-btn ix-btn--danger-soft" disabled><MaterialIcon name="cancel" size={18} />Abort Remaining Documents</button>
    <div className="ix-mfoot-actions">
      <button type="button" className="ix-btn ix-btn--secondary" onClick={close}>Close Drawer</button>
      <button type="button" className="ix-btn ix-btn--primary" disabled title="No worker resume endpoint is published."><MaterialIcon name="play_arrow" size={18} />Resume Batch Processing</button>
    </div>
  </>}>
    <div className="ix-notice ix-notice--amber" role="alert"><MaterialIcon name="pause_circle" size={18} /><p>No ingestion work is paused. This drawer reports the last known worker state from the documents API; pausing is not available.</p></div>
    <dl className="ix-snapshot">
      <div><dt>Queued</dt><dd>{counts.active}</dd></div>
      <div><dt>Parsed</dt><dd>{counts.parsed}</dd></div>
      <div><dt>Flagged</dt><dd>{counts.flagged}</dd></div>
      <div><dt>Worker cluster</dt><dd>Not published</dd></div>
    </dl>
    <section className="ix-card" aria-label="Resume options">
      <span className="ix-card-title">Resume options</span>
      <label className="ix-checkrow"><span className="ix-toggle-hit"><input type="checkbox" className="ix-check" disabled /></span><span className="ix-checkrow-copy"><strong>Discard intermediate extraction buffer</strong><span>Restart the paused file from page 1.</span></span></label>
      <label className="ix-checkrow"><span className="ix-toggle-hit"><input type="checkbox" className="ix-check" disabled /></span><span className="ix-checkrow-copy"><strong>Skip flagged exception records ({counts.flagged})</strong><span>Bypass validation warnings and isolate directly into the AP exceptions queue.</span></span></label>
      <label className="ix-checkrow"><span className="ix-toggle-hit"><input type="checkbox" className="ix-check" disabled /></span><span className="ix-checkrow-copy"><strong>Notify on completion</strong><span>Send an AP operations notice when extraction finishes or fails.</span></span></label>
    </section>
    <WorkerUnavailable />
  </DrawerShell>;

  if (open === "congestion") {
    const extracted = counts.parsed;
    const deferred = rows.length - extracted;
    return <DrawerShell kind="congestion" onClose={close} head={<div className="ix-tel-head">
      <span className="ix-tel-icon"><MaterialIcon name="radar" size={22} /></span>
      <div className="ix-tel-copy">
        <div className="ix-tel-eyebrow-row">
          <span className="ix-eyebrow">AP pipeline diagnostics</span>
          <span className="ix-tel-pill">Rate limit engaged</span>
        </div>
        <h2 className="ix-tel-title">Batch Intake Telemetry &amp; Parser Diagnostics</h2>
        <p className="ix-tel-sub">The capture service rejected the last extraction request with a rate-limit response. Work already accepted is deferred in the published queue; nothing was queued twice.</p>
      </div>
    </div>} footer={<>
      <button type="button" className="ix-btn ix-btn--danger-soft" disabled title="No ingestion worker control endpoint is published, so remaining documents cannot be cancelled."><MaterialIcon name="cancel" size={18} />Cancel Remaining ({deferred})</button>
      <div className="ix-mfoot-actions">
        <button type="button" className="ix-btn ix-btn--white" disabled title="No worker pause endpoint is published."><MaterialIcon name="pause" size={18} />Pause Batch</button>
        <button type="button" className="ix-btn ix-btn--primary" onClick={close}><MaterialIcon name="check" size={18} />Leave Running in Background</button>
      </div>
    </>}>
      <div className="ix-tel-chips">
        <span className="ix-tel-chip"><MaterialIcon name="grid_view" size={14} />Batch #{batchLabel}</span>
        <span className="ix-tel-chip"><MaterialIcon name="folder_zip" size={14} />{batchName || `${rows.length} document${rows.length === 1 ? "" : "s"}`}</span>
        <span className="ix-tel-node"><span className="ix-tel-dot" aria-hidden="true" />Worker node: not published by the API</span>
      </div>

      <div className="ix-tel-banner" role="alert">
        <MaterialIcon name="warning" size={20} />
        <span>OCR parser congestion • Exponential backoff active</span>
        <MaterialIcon name="hourglass_top" size={64} className="ix-tel-watermark" />
      </div>

      <section className="ix-tel-card" aria-label="Ingestion progress">
        <div className="ix-tel-card-head">
          <div>
            <span className="ix-tel-card-title">Ingestion progress</span>
            <span className="ix-tel-card-sub">{extracted} of {rows.length} documents extracted • {Math.max(deferred - failed.length, 0)} deferred in queue</span>
          </div>
          <div className="ix-tel-figures">
            <span className="ix-tel-eta" title="No elapsed-time or ETA field is published by the API."><MaterialIcon name="hourglass_empty" size={14} />No ETA published</span>
            <span className="ix-tel-percent">{percent}%</span>
          </div>
        </div>
        <div className="ix-tel-track">
          <span className="ix-tel-bar ix-tel-bar--done" style={{ width: `${rows.length ? (extracted / rows.length) * 100 : 0}%` }} />
          <span className="ix-tel-bar ix-tel-bar--deferred" style={{ width: `${rows.length ? ((deferred - failed.length) / rows.length) * 100 : 0}%` }} />
        </div>
        <ul className="ix-tel-legend">
          {rows.slice(0, 6).map((row) => <li key={row.id} className={`ix-tel-legend-item ix-tel-legend-item--${row.state}`}>
            <MaterialIcon name={row.state === "parsed" ? "check" : row.state === "failed" ? "error" : "schedule"} size={14} />
            <span>
              {row.document?.vendor_name || row.document?.file_name || row.id}
              {row.state === "parsed" ? " (Done)" : row.state === "failed" ? " (Failed)" : row.state === "extracting" ? ` (Extracting ${Math.round(row.progress)}%)` : " (Deferred)"}
            </span>
          </li>)}
        </ul>
      </section>

      <div className="ix-tel-note"><MaterialIcon name="info" size={16} /><p>Documents route to the AP work queue once extraction completes. Pause, cancel and queue-depth controls are not exposed by the published API, so they stay disabled rather than reporting work this console cannot perform.</p></div>
    </DrawerShell>;
  }

  if (open === "exceptions") return <DrawerShell kind="exceptions" onClose={close} footer={<>
    <button type="button" className="ix-btn ix-btn--secondary" onClick={close}>Close Drawer</button>
    <div className="ix-mfoot-actions">
      <button type="button" className="ix-btn ix-btn--white" disabled={!focusedRow} onClick={() => focusedRow && onRunOcr(focusedRow.id)}><MaterialIcon name="document_scanner" size={18} />Re-run OCR</button>
      <Link className="ix-btn ix-btn--white" href={`/dashboard/upload/batch/diagnostics?ids=${rows.map((row) => row.id).join(",")}${batchName ? `&name=${encodeURIComponent(batchName)}` : ""}&doc=${encodeURIComponent(focusedRow?.id || "")}`}><MaterialIcon name="open_in_new" size={18} />Full diagnostic</Link>
      <button type="button" className="ix-btn ix-btn--primary" disabled={!focusedRow || retrying} onClick={() => focusedRow && onRetry(focusedRow.id)}><MaterialIcon name="refresh" size={18} />Retry Extraction</button>
    </div>
  </>}>
    {failed.length === 0 && <div className="ix-notice ix-notice--blue"><MaterialIcon name="check_circle" size={18} /><p>No parser exception has been recorded for this batch.</p></div>}
    {failed.length > 0 && <>
      <div className="ix-notice ix-notice--red" role="alert"><MaterialIcon name="warning" size={18} /><p>{failed.length} document{failed.length === 1 ? "" : "s"} failed extraction. The OCR error text below is returned by the extent service; retrying re-queues the document through the published processing endpoint.</p></div>
      <div className="ix-list">
        {failed.map((row) => <div key={row.id} className="ix-list-row ix-list-row--inset">
          <div className="ix-list-main">
            <span className="ix-list-mark"><MaterialIcon name="error" size={18} /></span>
            <div className="ix-list-copy">
              <span className="ix-list-title">{row.document?.file_name || row.id}</span>
              <span className="ix-list-sub">{row.captureError || "Extraction failed without a parser message."}</span>
            </div>
          </div>
          <div className="ix-list-badges">
            <button type="button" className="ix-row-btn" disabled={retrying} onClick={() => onRetry(row.id)}>Retry</button>
            <Link className="ix-row-btn" href={`/dashboard/document/${encodeURIComponent(row.id)}/manual`}>Key manually</Link>
          </div>
        </div>)}
      </div>
      {focusedRow && <section className="ix-card" aria-label="Focused document extraction detail">
        <span className="ix-card-title">{focusedRow.document?.file_name || focusedRow.id}</span>
        <span className="ix-card-sub">Stage: {focusedRow.state} • Warnings: {focusedRow.warnings.length}</span>
        {focusedRow.warnings.length > 0 && <ul className="ix-filelist">{focusedRow.warnings.map((warning, index) => <li key={index}><MaterialIcon name="info" size={16} /><div className="ix-filelist-copy"><span>{warning}</span></div></li>)}</ul>}
        <span className="ix-card-sub">Manual keying is available where extraction cannot recover the fields. It writes through the capture endpoint and still requires AP review.</span>
      </section>}
    </>}
  </DrawerShell>;

  if (open === "duplicate") {
    const conflict = rows.find((row) => isDuplicate(row)) || rows[0];
    const keys = conflict ? conflict.warnings.filter((warning) => /duplicate|hash|match/i.test(warning)) : [];
    return <DrawerShell kind="duplicate" onClose={close} footer={<>
      <button type="button" className="ix-btn ix-btn--secondary" onClick={close}>Keep both copies</button>
      <div className="ix-mfoot-actions">
        <Link className="ix-btn ix-btn--white" href={`/dashboard/document/${encodeURIComponent(conflict?.id || "")}`}><MaterialIcon name="open_in_new" size={18} />Open incoming document</Link>
        <button type="button" className="ix-btn ix-btn--danger" disabled={!conflict || Boolean(deleting)} onClick={() => conflict && onDelete(conflict.id)} aria-busy={Boolean(deleting)}>
          <MaterialIcon name={deleting ? "progress_activity" : "delete_forever"} size={18} />{deleting ? "Rejecting…" : "Reject as Duplicate"}
        </button>
      </div>
    </>}>
      <div className="ix-mhead-copy">
        <span className="ix-eyebrow">Action required</span>
        <span className="ix-card-sub">Document #{conflict ? voucherLabel(conflict) : "—"} • Conflict detected by the capture service</span>
      </div>
      <div className="ix-notice ix-notice--red" role="alert"><MaterialIcon name="warning" size={18} /><p><strong>Potential duplicate payment hazard.</strong> The capture service flagged this incoming document against an earlier voucher in the workspace. Paying both copies would duplicate the liability.</p></div>
      <section className="ix-card" aria-label="Conflict comparison grid">
        <div className="ix-card-head">
          <span className="ix-card-title"><MaterialIcon name="difference" size={18} /> Conflict Comparison Grid</span>
          <span className="ix-badge ix-badge--muted">{keys.length ? `${keys.length} service match signal${keys.length === 1 ? "" : "s"}` : "No match detail returned"}</span>
        </div>
        <div className="ix-itable-wrap">
          <table className="ix-itable ix-itable--conflict">
            <thead><tr><th>Field Attribute</th><th>Incoming Document</th><th>Existing Master Voucher</th></tr></thead>
            <tbody>
              <tr><td>File &amp; Date</td><td>{conflict?.document?.file_name || "—"}</td><td>Not linked by the published API</td></tr>
              <tr><td>Vendor</td><td>{conflict?.document?.vendor_name || "—"}</td><td>Not linked by the published API</td></tr>
              <tr><td>Invoice #</td><td>{conflict ? voucherLabel(conflict) : "—"}</td><td>Not linked by the published API</td></tr>
              <tr><td>Total Gross</td><td>{conflict ? `${money(conflict.document).value || "—"} ${money(conflict.document).currency}`.trim() : "—"}</td><td>Not linked by the published API</td></tr>
              <tr><td>Service match signals</td><td colSpan={2}>{keys.length ? keys.join(" · ") : "The capture service flagged no machine-readable match key."}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
      <section className="ix-card" aria-label="Resolution decision">
        <span className="ix-card-title">Resolution decision</span>
        <span className="ix-card-sub"><strong>Reject as duplicate</strong> permanently deletes the incoming document from this workspace through the published delete endpoint. Quarantine storage with release has no published endpoint, so rejection is a delete, not a recoverable quarantine.</span>
        <span className="ix-card-sub"><strong>Keep both copies</strong> leaves the incoming document in the batch for AP review. Nothing is merged and neither voucher is altered.</span>
      </section>
    </DrawerShell>;
  }

  if (open === "preprocess") return <DrawerShell kind="preprocess" onClose={close} footer={<>
    <button type="button" className="ix-btn ix-btn--secondary" onClick={close}>Cancel</button>
    <button type="button" className="ix-btn ix-btn--primary" disabled={!focusedRow || running} onClick={() => focusedRow && onRunOcr(focusedRow.id)}><MaterialIcon name="document_scanner" size={18} />Re-run OCR</button>
  </>}>
    <div className="ix-notice ix-notice--amber" role="note"><MaterialIcon name="info" size={18} /><p>Deskew, rotation and contrast correction are applied by the server-side OCR preprocessor. The published API exposes no per-document geometry control, so no rotation value is editable here.</p></div>
    {focusedRow ? <>
      <dl className="ix-snapshot">
        <div><dt>Document</dt><dd style={{ overflowWrap: "anywhere" }}>{focusedRow.document?.file_name || focusedRow.id}</dd></div>
        <div><dt>Capture stage</dt><dd>{focusedRow.state}</dd></div>
        <div><dt>OCR confidence</dt><dd>{focusedRow.confidence != null ? `${(focusedRow.confidence <= 1 ? focusedRow.confidence * 100 : focusedRow.confidence).toFixed(1)}%` : "Not reported"}</dd></div>
        <div><dt>Capture progress</dt><dd>{Math.round(focusedRow.progress)}%</dd></div>
      </dl>
      <Link href={`/dashboard/document/${encodeURIComponent(focusedRow.id)}`} className="ix-btn ix-btn--white"><MaterialIcon name="open_in_new" size={18} />Open document workbench</Link>
    </> : <div className="ix-notice ix-notice--blue"><p>Select a document row to inspect its preprocessing state.</p></div>}
  </DrawerShell>;

  return <DrawerShell kind="completed" onClose={close} footer={<>
    <button type="button" className="ix-btn ix-btn--secondary" onClick={close}>Close</button>
    <div className="ix-mfoot-actions">
      <button type="button" className="ix-btn ix-btn--white" onClick={downloadManifest}><MaterialIcon name="download" size={18} />Download Batch Report (.csv)</button>
      <button type="button" className="ix-btn ix-btn--primary" disabled={!handoffAck || handingOff || handoffRemaining === 0} onClick={() => void handOff()} aria-busy={handingOff}>
        <MaterialIcon name={handingOff ? "progress_activity" : "arrow_forward"} size={18} />{handingOff ? "Handing off…" : `Hand-off ${readyRows.length} to Matching`}
      </button>
    </div>
  </>}>
    <div className="ix-progress">
      <div className="ix-progress-meta"><span>Batch #{batchLabel}</span><span>{counts.parsed} of {counts.total} parsed</span></div>
      <div className="ix-progress-track ix-progress-track--done"><span style={{ width: `${percent}%` }} /></div>
    </div>
    <section className="ix-card" aria-label="Hand-off options">
      <span className="ix-card-title">Hand-off options</span>
      <label className="ix-checkrow">
        <span className="ix-toggle-hit"><input type="checkbox" className="ix-check" checked={handoffAck} onChange={(event) => setHandoffAck(event.target.checked)} /></span>
        <span className="ix-checkrow-copy"><strong>Advance to AP matching queue</strong><span>Runs the published AP prepare step for every parsed document. Documents whose structured fields are ready become available to matching and coding review; documents still extracting are queued, and any row the AP endpoint does not accept stays in this batch.</span></span>
      </label>
      <Link href="/dashboard/history?view=documents" className="ix-btn ix-btn--white" style={{ minHeight: 36 }}><MaterialIcon name="receipt_long" size={18} />Route to Work Queue — Invoices</Link>
    </section>
    <div className="ix-itable-wrap">
      <table className="ix-itable">
        <thead><tr><th>Voucher #</th><th>Supplier</th><th>Total Amount</th><th>Confidence</th><th>Hand-off Status</th></tr></thead>
        <tbody>
          {readyRows.length === 0 && <tr><td colSpan={5} style={{ height: 96, textAlign: "center", color: "var(--ix-muted)" }}>No document has finished parsing yet.</td></tr>}
          {readyRows.map((row, index) => {
            const confidence = confidenceLabel(row.confidence);
            const status = handoffStatuses[index]?.data?.ap_status;
            const amount = money(row.document);
            return <tr key={row.id}>
              <td><Link href={`/dashboard/document/${encodeURIComponent(row.id)}`} style={{ color: "var(--ix-primary)", fontWeight: 600 }}>{voucherLabel(row).slice(0, 8)}</Link></td>
              <td>{row.document?.vendor_name || "—"}</td>
              <td className="ix-cell-amount">{amount.value || "—"}{amount.currency && <small>{amount.currency}</small>}</td>
              <td><span className={`ix-conf ix-conf--${confidence.tone}`}>{confidence.text}</span></td>
              <td><span className={`ix-stage ${status ? "ix-stage--progress" : "ix-stage--queued"}`}>{status ? status.replace(/_/g, " ") : "Not handed off"}</span></td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    <span className="ix-card-sub">{batchName ? `Source archive: ${batchName}. ` : ""}Hand-off status is read from the AP status endpoint per document; documents without an AP record are not handed off.</span>
  </DrawerShell>;
}
