"use client";

/**
 * Approved frame 47ead7e4 — "Batch Diagnostics #BATCH-…" parser-exception
 * diagnostic surface. This is a page-level surface in the owned content area,
 * not a drawer: the batch console links here from its exceptions list.
 *
 * Everything printed comes from the published document intelligence read
 * (`/documents/{id}/intelligence`) or the batch rows the console already holds.
 * The reference frame also shows engine runtime identity (DPI, rotational skew,
 * token loss, pod/host identity, CloudWatch feed, viewer stacktrace). None of
 * those are published, so those cells state the gap instead of inventing a
 * number. Retry, manual capture and the AP hand-off are the real mutations.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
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
  retryTargetId,
  uncertainIds,
  writePendingHandoffs,
  type HandoffOutcome,
} from "@/lib/batchHandoff";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { MaterialIcon } from "./MaterialIcon";
import "./intake-ops.css";

type RowState = "loading" | "error" | "queued" | "extracting" | "parsed" | "failed";

type BatchRow = {
  id: string;
  document?: DocumentIntelligence["document"];
  confidence: number | null;
  warnings: string[];
  captureError: string | null;
  state: RowState;
  progress: number;
};

function classify(document: DocumentIntelligence["document"] | undefined, failed: boolean): { state: RowState; progress: number } {
  if (failed) return { state: "error", progress: 0 };
  if (!document) return { state: "loading", progress: 0 };
  const status = document.capture_status || document.status || "";
  const progress = Number(document.capture_progress ?? document.processing_progress ?? 0);
  if (status === "failed") return { state: "failed", progress };
  if (status === "complete") return { state: "parsed", progress: 100 };
  if (status === "processing") return { state: "extracting", progress };
  return { state: "queued", progress };
}

function percent(value: number | null) {
  if (value == null) return "—";
  const scaled = value <= 1 ? value * 100 : value;
  return `${(Math.round(scaled * 10) / 10).toFixed(1)}%`;
}

function money(document: DocumentIntelligence["document"] | undefined) {
  const amount = document?.total_amount;
  if (amount == null || amount === "") return "—";
  const numeric = Number(amount);
  const rendered = Number.isFinite(numeric)
    ? numeric.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : String(amount);
  return `${document?.currency || ""} ${rendered}`.trim();
}

function size(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

/** Fields the AP hand-off needs; a null value is a real extraction gap. */
const EXPECTED_FIELDS: Array<{ key: string; label: string }> = [
  { key: "vendor_name", label: "Supplier legal name" },
  { key: "document_number", label: "Invoice number" },
  { key: "total_amount", label: "Total invoice amount" },
  { key: "document_date", label: "Invoice date" },
  { key: "currency", label: "Currency code" },
  { key: "tax_id", label: "Supplier Tax ID / VAT number" },
  { key: "line_items", label: "Line item breakdown" },
];

function missingFields(document: DocumentIntelligence["document"] | undefined, analysisFields: Record<string, unknown> | undefined) {
  const source: Record<string, unknown> = { ...(analysisFields || {}), ...(document as Record<string, unknown> | undefined) };
  return EXPECTED_FIELDS.filter((field) => {
    const value = source[field.key];
    if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) return true;
    return false;
  });
}

const STATE_COPY: Record<RowState, { label: string; tone: string }> = {
  loading: { label: "Reading status", tone: "neutral" },
  error: { label: "Status unavailable", tone: "error" },
  queued: { label: "Queued", tone: "neutral" },
  extracting: { label: "Extracting", tone: "warning" },
  parsed: { label: "Extracted & ready", tone: "success" },
  failed: { label: "Parser exception", tone: "error" },
};

export default function BatchDiagnosticsView({ ids, batchName, focusedId }: { ids: string[]; batchName?: string; focusedId?: string }) {
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const cache = useQueryClient();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [handingOff, setHandingOff] = useState(false);
  // Confirmed hand-offs are recorded per document so a re-run can never replay one, and an
  // unconfirmed attempt is held back rather than repeated. See lib/batchHandoff.ts.
  // Seeded from the workspace markers, so a hand-off that never got an answer keeps its identity
  // across a reload or a navigation and its retry stays blocked.
  const [outcomes, setOutcomes] = useState<Record<string, HandoffOutcome>>(() => pendingOutcomes(workspaceId));

  // Read-only reconciliation of those held attempts: ask the authoritative status once. No prepare
  // call is repeated, and nothing is promoted to success without the AP fields saying so.
  useEffect(() => {
    const held = readPendingHandoffs(workspaceId);
    if (held.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const id of held) {
        const outcome = outcomeFromAdmission(await reconcileApAdmission(() => apApi.getStatus(id)));
        if (cancelled) return;
        setOutcomes((current) => ({ ...current, [id]: outcome }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);


  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["document-intelligence", workspaceId, id],
      queryFn: () => documentsApi.getIntelligence(id),
      staleTime: 0,
    })),
  });

  const rows: BatchRow[] = useMemo(() => ids.map((id, index) => {
    const result = results[index];
    const document = result?.data?.document;
    const classification = classify(document, Boolean(result?.error));
    // The published read carries `confidence`; older payloads carry `confidence_score` as a string.
    const ocr = result?.data?.ocr as { confidence?: number; confidence_score?: number | string } | null | undefined;
    const raw = ocr?.confidence ?? ocr?.confidence_score;
    return {
      id,
      document,
      confidence: raw == null || Number.isNaN(Number(raw)) ? null : Number(raw),
      state: classification.state,
      progress: classification.progress,
      warnings: document?.validation_warnings || [],
      captureError: document?.capture_error || document?.error_message || (result?.error ? getErrorMessage(result.error, "Extraction status unavailable.") : null),
    };
  }), [ids, results]);

  // A failed status read is not an extraction failure: it is counted separately everywhere.
  const readFailures = rows.filter((row) => row.state === "error");
  const failed = rows.filter((row) => row.state === "failed");
  const ready = rows.filter((row) => row.state === "parsed");
  // Only genuinely unresolved attempts are persisted; a resolved outcome needs no
  // marker. Attempts dispatched in this run are included from the moment they leave,
  // not once they come back uncertain.
  const dispatched = useRef<Set<string>>(new Set());
  useEffect(() => {
    const readyIds = ready.map((row) => row.id);
    const held = new Set(uncertainIds(readyIds, outcomes));
    for (const id of dispatched.current) if (readyIds.includes(id)) held.add(id);
    writePendingHandoffs(workspaceId, [...held]);
  }, [workspaceId, outcomes, ready]);
  const active = rows.filter((row) => row.state === "queued" || row.state === "extracting");
  const pending = rows.filter((row) => row.state === "loading").length;
  const focused = rows.find((row) => row.id === focusedId) || failed[0] || rows[0];
  // The failure banner is a real state, not the default one: only a document the read actually
  // reports as failed may claim "execution halted". An unreadable status is shown as a read
  // problem, never as an OCR/parser failure.
  const focusedFailed = focused?.state === "failed";
  const focusedUnreadable = focused?.state === "error";
  const retryTarget = retryTargetId(rows, focused?.id);

  const detail = useQuery({
    queryKey: ["document-intelligence", workspaceId, focused?.id],
    queryFn: () => documentsApi.getIntelligence(focused!.id),
    enabled: Boolean(focused?.id),
    staleTime: 0,
  });

  const intelligence = detail.data;
  const analysisFields = intelligence?.analysis?.fields as Record<string, unknown> | undefined;
  const gaps = missingFields(intelligence?.document, analysisFields);
  const detailOcr = intelligence?.ocr as { confidence?: number; confidence_score?: number | string } | null | undefined;
  const rawConfidence = detailOcr?.confidence ?? detailOcr?.confidence_score ?? focused?.confidence ?? null;
  const confidenceValue = rawConfidence == null || Number.isNaN(Number(rawConfidence)) ? null : Number(rawConfidence);
  const errorText = intelligence?.document?.capture_error || focused?.captureError || null;
  const vendor = intelligence?.vendor;
  const vendorName = intelligence?.document?.vendor_name || vendor?.name || null;
  const fileName = intelligence?.document?.file_name || focused?.document?.file_name || "Document";
  const backHref = `/dashboard/upload/batch?ids=${ids.join(",")}${batchName ? `&name=${encodeURIComponent(batchName)}` : ""}`;

  const retryRead = (id: string) => {
    const index = ids.indexOf(id);
    void results[index]?.refetch();
    if (focused?.id === id) void detail.refetch();
  };

  const retry = (id: string) => {
    setRetryingId(id);
    documentsApi.retryProcessing(id).then(
      () => { toast.success("Extraction re-queued through the published processing endpoint."); void cache.invalidateQueries({ queryKey: ["document-intelligence", workspaceId, id] }); },
      (error: unknown) => toast.error(getErrorMessage(error, "The extraction could not be re-queued.")),
    ).finally(() => setRetryingId(null));
  };

  const handOff = useMutation({
    mutationFn: async () => {
      const pendingIds = handoffQueue(ready.map((row) => row.id), outcomes);
      const next: Record<string, HandoffOutcome> = { ...outcomes };
      const needsReadback: string[] = [];
      // Every attempt identity is recorded before the first request is dispatched: a
      // reload during the run must not forget a document that may already be queued.
      for (const id of pendingIds) dispatched.current.add(id);
      writePendingHandoffs(workspaceId, [...dispatched.current]);
      for (const id of pendingIds) {
        try {
          // A 202 is not an admission: the body says whether anything was queued.
          const verdict = interpretPrepareResponse(await apAutomationApi.prepare(id));
          if (verdict === "confirmed" || verdict === "queued") {
            next[id] = verdict;
            dispatched.current.delete(id);
          } else {
            // "needs_readback" (nothing queued) and "unknown" (a body we do not understand) are both
            // settled only by the authoritative status read.
            next[id] = "uncertain";
            needsReadback.push(id);
          }
        } catch (error: unknown) {
          const outcome = classifyHandoffError(error);
          next[id] = outcome;
          // A dropped answer may still have been applied: ask the server what it now holds.
          if (outcome === "uncertain") needsReadback.push(id);
          else dispatched.current.delete(id);
        }
        setOutcomes({ ...next });
      }

      // Authoritative readback before any retry. A successful read is not proof of admission: the
      // AP fields decide, and a read that settles neither question leaves the document held.
      for (const id of needsReadback) {
        next[id] = outcomeFromAdmission(await reconcileApAdmission(() => apApi.getStatus(id)));
        // Only an authoritative answer releases the marker; an uncertain read keeps it.
        if (next[id] !== "uncertain") dispatched.current.delete(id);
        setOutcomes({ ...next });
      }
      writePendingHandoffs(workspaceId, [...dispatched.current]);

      return next;
    },
    onSuccess: (next) => {
      const { success, problem } = handoffSummary(countOutcomes(ready.map((row) => row.id), next));
      if (success) toast.success(success);
      if (problem) toast.error(problem);
      void cache.invalidateQueries({ queryKey: ["document-intelligence", workspaceId] });
      void cache.invalidateQueries({ queryKey: ["ap-status", workspaceId] });
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, "The AP hand-off failed.")),
    onSettled: () => setHandingOff(false),
  });

  const readyIds = ready.map((row) => row.id);
  const queue = handoffQueue(readyIds, outcomes);
  const unconfirmed = uncertainIds(readyIds, outcomes);
  const confirmedHandoffs = readyIds.filter((id) => outcomes[id] === "confirmed").length;

  const downloadDiagnostic = () => {
    const payload = {
      captured_at: new Date().toISOString(),
      batch: { name: batchName || null, documents: ids },
      focused_document: {
        id: focused?.id,
        file_name: fileName,
        capture_status: intelligence?.document?.capture_status ?? focused?.document?.capture_status ?? null,
        capture_error: errorText,
        ocr_confidence: confidenceValue,
        validation_warnings: focused?.warnings || [],
        unextracted_fields: gaps.map((field) => field.key),
      },
      analysis: analysisFields || null,
      batch_rows: rows.map((row) => ({
        id: row.id,
        file_name: row.document?.file_name || null,
        vendor_name: row.document?.vendor_name || null,
        total_amount: row.document?.total_amount ?? null,
        currency: row.document?.currency ?? null,
        state: row.state,
        confidence: row.confidence,
      })),
      not_published: ["engine_dpi", "rotational_skew", "bounding_token_loss", "worker_pod_identity", "cloudwatch_feed", "engine_stacktrace"],
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `batch-diagnostic-${focused?.id || ids[0] || "batch"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const others = rows.filter((row) => row.id !== focused?.id);

  return <div className="ix bdx">
    <div className="ix-header">
      <div className="ix-mhead-copy">
        <span className="ix-eyebrow">AP operations › Document intake hub › Batch diagnostics</span>
        <h1 className="bdx-title">Batch Intake Telemetry &amp; Parser Diagnostics</h1>
        <p className="ix-panel-sub">
          {batchName ? <span className="ix-mono">{batchName}</span> : "Selected batch"} · {ids.length} document{ids.length === 1 ? "" : "s"} in this session
        </p>
      </div>
      <div className="ix-mfoot-actions">
        <span className="ix-badge ix-badge--muted">Asynchronous telemetry</span>
        {failed.length > 0 && <span className="ix-badge ix-badge--error"><span className="ix-badge-dot" />{failed.length} parser exception{failed.length === 1 ? "" : "s"}</span>}
        <Link href={backHref} className="ix-btn ix-btn--white" style={{ minHeight: 32, fontSize: 12 }}><MaterialIcon name="arrow_back" size={16} />Batch console</Link>
      </div>
    </div>

    <div className="ix-kpis">
      <div className="ix-kpi">
        <div className="ix-kpi-copy">
          <span className="ix-kpi-label">Ready for review</span>
          <span className="ix-kpi-value">{ready.length}</span>
          <span className="ix-kpi-foot">Extraction complete in this batch</span>
        </div>
        <span className="ix-kpi-icon ix-kpi-icon--success"><MaterialIcon name="check_circle" size={20} /></span>
      </div>
      <div className="ix-kpi">
        <div className="ix-kpi-copy">
          <span className="ix-kpi-label">Parser exceptions</span>
          <span className="ix-kpi-value">{failed.length}</span>
          <span className="ix-kpi-foot">Extraction halted</span>
        </div>
        <span className="ix-kpi-icon ix-kpi-icon--error"><MaterialIcon name="report_problem" size={20} /></span>
      </div>
      <div className="ix-kpi">
        <div className="ix-kpi-copy">
          <span className="ix-kpi-label">Awaiting worker</span>
          <span className="ix-kpi-value">{active.length}</span>
          <span className="ix-kpi-foot">{active.length === 0 ? "Nothing queued" : "Queued or extracting"}</span>
        </div>
        <span className="ix-kpi-icon"><MaterialIcon name="hourglass_top" size={20} /></span>
      </div>
      <div className="ix-kpi">
        <div className="ix-kpi-copy">
          <span className="ix-kpi-label">Worker isolation</span>
          <span className="ix-kpi-value ix-kpi-value--muted">Not published</span>
          <span className="ix-kpi-foot">The API exposes no worker, pod or thread telemetry</span>
        </div>
        <span className="ix-kpi-icon ix-kpi-icon--muted"><MaterialIcon name="dns" size={20} /></span>
      </div>
    </div>

    {pending > 0 && <div className="ix-notice ix-notice--blue" role="status" aria-live="polite">
      <MaterialIcon name="progress_activity" size={16} />
      <p>Reading capture status for {pending} document{pending === 1 ? "" : "s"} in this batch…</p>
    </div>}

    {readFailures.length > 0 && <div className="ix-notice ix-notice--blue" role="status" aria-live="polite">
      <MaterialIcon name="cloud_off" size={16} />
      <p>
        Status unreadable for {readFailures.length} document{readFailures.length === 1 ? "" : "s"}. This is a failed status read, not an extraction failure — nothing was re-queued.{" "}
        <button type="button" className="ix-btn ix-btn--white" style={{ minHeight: 28, fontSize: 12 }} onClick={() => readFailures.forEach((row) => retryRead(row.id))}><MaterialIcon name="refresh" size={14} />Retry the read</button>
      </p>
    </div>}

    {focusedUnreadable && <section className="bdx-failure" aria-label="Unreadable document status">
      <div className="bdx-failure-head">
        <span className="bdx-failure-title"><MaterialIcon name="cloud_off" size={18} />Status read failed — extraction state unknown</span>
        <span className="bdx-event">Document {focused?.id || "—"}</span>
      </div>
      <div className="bdx-failure-banner" role="alert">
        <span className="bdx-failure-icon"><MaterialIcon name="sync_problem" size={22} /></span>
        <div className="bdx-failure-copy">
          <span className="bdx-failure-banner-title">The document status could not be read</span>
          <p>{errorText || "The status read did not answer, so the document keeps whatever extraction state the server last confirmed."}</p>
        </div>
        <button type="button" className="ix-btn ix-btn--white" onClick={() => focused && retryRead(focused.id)}><MaterialIcon name="refresh" size={18} />Retry read</button>
      </div>
    </section>}

    {focusedFailed && <section className="bdx-failure" aria-label="Unresolved intake failure">
      <div className="bdx-failure-head">
        <span className="bdx-failure-title"><MaterialIcon name="warning" size={18} />Unresolved intake failure (requires AP specialist intervention)</span>
        <span className="bdx-event">Document {focused?.id || "—"}</span>
      </div>
      <div className="bdx-failure-banner" role="alert">
        <span className="bdx-failure-icon"><MaterialIcon name="cancel_presentation" size={22} /></span>
        <div className="bdx-failure-copy">
          <span className="bdx-failure-banner-title">Extraction failed — the capture service reported this document as failed</span>
          <p>
            Capture score <strong className="bdx-figure">{percent(confidenceValue)}</strong>
            <span className="bdx-sep">•</span>
            Required minimum <span className="ix-mono">not published by the API</span>
            <span className="bdx-sep">•</span>
            Code <span className="ix-mono">{errorText ? errorText.slice(0, 72) : "no capture error recorded"}</span>
          </p>
        </div>
        <span className="bdx-halt">Execution halted</span>
      </div>
    </section>}

    <div className="bdx-grid">
      <section className="ix-card bdx-artifact" aria-label="Ingested artifact preview">
        <div className="ix-card-head">
          <span className="ix-card-title">Ingested artifact preview</span>
          <span className="ix-badge ix-badge--muted"><MaterialIcon name="crop_rotate" size={14} />Geometry not published</span>
        </div>
        <div className="bdx-preview" aria-hidden="true">
          <span className="bdx-preview-line bdx-preview-line--wide" />
          <span className="bdx-preview-line" />
          <span className="bdx-preview-line bdx-preview-line--short" />
          <span className="bdx-preview-matrix">Table matrix <em>unreadable</em></span>
          <span className="bdx-preview-line bdx-preview-line--short" />
        </div>
        <div className="bdx-artifact-foot">
          <span className="bdx-artifact-name" title={fileName}>{fileName}</span>
          <span className="ix-hint">{size((focused?.document as { file_size_bytes?: number } | undefined)?.file_size_bytes)} · {focused?.document?.document_type || "document"}</span>
        </div>
        <p className="ix-hint"><MaterialIcon name="info" size={14} />No page render endpoint is published, so the preview shows the extracted layout matrix rather than the source raster.</p>
      </section>

      <section className="ix-card bdx-breakdown" aria-label="Failure diagnostic breakdown">
        <span className="ix-card-title">Failure diagnostic breakdown</span>
        <p className="bdx-breakdown-copy">
          {errorText || "The capture service did not return a parser diagnostic for this document. Retrying re-queues it through the published processing endpoint."}
        </p>
        <div className="bdx-metrics">
          <div className="bdx-metric"><span className="bdx-metric-label">Optical resolution</span><span className="bdx-metric-value bdx-metric-value--gap">Not published</span><span className="bdx-metric-foot">No DPI field on the document read</span></div>
          <div className="bdx-metric"><span className="bdx-metric-label">Rotational skew</span><span className="bdx-metric-value bdx-metric-value--gap">Not published</span><span className="bdx-metric-foot">No geometry field on the document read</span></div>
          <div className="bdx-metric"><span className="bdx-metric-label">Bounding token loss</span><span className="bdx-metric-value bdx-metric-value--gap">Not published</span><span className="bdx-metric-foot">No token-loss field on the document read</span></div>
        </div>

        <div className="bdx-gaps">
          <span className="bdx-gaps-title">Critical financial fields unextracted</span>
          {gaps.length === 0
            ? <p className="ix-hint">Every field the AP hand-off needs is populated on this document.</p>
            : <ul className="bdx-gap-list">
              {gaps.map((field) => <li key={field.key} className="bdx-gap">
                <MaterialIcon name="close" size={14} />
                <span>{field.label}: <strong>null</strong></span>
              </li>)}
              {vendorName && <li className="bdx-gap bdx-gap--ok">
                <MaterialIcon name="check" size={14} />
                <span>Vendor match hypothesis: <strong>{vendorName}</strong>{vendor?.is_verified ? " (verified supplier)" : ""}</span>
              </li>}
            </ul>}
        </div>
      </section>
    </div>

    <section className="bdx-dump" aria-label="Parser output">
      <div className="bdx-dump-head">
        <span className="bdx-dump-title"><MaterialIcon name="data_object" size={16} />Capture service diagnostic</span>
        <span className="ix-badge ix-badge--muted">External service text</span>
      </div>
      <pre className="bdx-dump-body">{errorText || "No diagnostic text returned by the capture service."}</pre>
      <p className="ix-hint"><MaterialIcon name="info" size={14} />The capture service returns a plain error string. Engine stack frames, thread dumps and the CloudWatch feed shown in the reference frame are not exposed by the published API.</p>
      <div className="bdx-dump-actions">
        <button type="button" className="ix-btn ix-btn--white" disabled title="No image-enhancement endpoint is published."><MaterialIcon name="auto_fix_high" size={18} />Re-run with high-contrast enhancer</button>
        <Link href={`/dashboard/document/${encodeURIComponent(focused?.id || "")}/manual`} className="ix-btn ix-btn--primary"><MaterialIcon name="keyboard" size={18} />Manual keying / human capture</Link>
        <button type="button" className="ix-btn ix-btn--white" disabled title="No source-file download endpoint is published for captured documents."><MaterialIcon name="download" size={18} />Download source</button>
        <button type="button" className="ix-btn ix-btn--danger-soft" disabled title="No quarantine mutation is published for captured documents."><MaterialIcon name="shield" size={18} />Quarantine &amp; skip</button>
      </div>
    </section>

    <section className="ix-card" aria-label="Other documents in this batch">
      <div className="ix-card-head">
        <span className="ix-card-title">Other documents in batch ({others.length})</span>
        <span className={`ix-badge ix-badge--${failed.length ? "error" : pending || active.length ? "warning" : "success"}`}>
          Batch stream status: {failed.length ? `${failed.length} halted` : readFailures.length ? `${readFailures.length} status read${readFailures.length === 1 ? "" : "s"} failed` : pending || active.length ? `${pending + active.length} still processing` : "healthy"}
        </span>
      </div>
      <div className="ix-itable-wrap">
        <table className="ix-itable">
          <thead>
            <tr>
              <th scope="col">Document &amp; hash</th>
              <th scope="col">Vendor entity</th>
              <th scope="col">Extracted total</th>
              <th scope="col">Confidence</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {others.length === 0 && <tr><td colSpan={6} className="ix-empty">This batch holds a single document. Upload more files from the intake hub to compare them here.</td></tr>}
            {others.map((row) => {
              const copy = STATE_COPY[row.state];
              return <tr key={row.id}>
                <td>
                  <div className="ix-doc-cell">
                    <MaterialIcon name={row.document?.document_type === "image" ? "image" : "picture_as_pdf"} size={16} />
                    <div>
                      <span className="ix-doc-name">{row.document?.file_name || row.id}</span>
                      <span className="ix-doc-meta">{size((row.document as { file_size_bytes?: number } | undefined)?.file_size_bytes)} · hash not published</span>
                    </div>
                  </div>
                </td>
                <td>{row.document?.vendor_name || <span className="ix-hint">Not extracted</span>}</td>
                <td className="ix-mono">{money(row.document)}</td>
                <td>{percent(row.confidence)}</td>
                <td><span className={`ix-badge ix-badge--${copy.tone}`}>{copy.label}</span></td>
                <td>
                  <div className="ix-row-actions">
                    <Link className="ix-btn ix-btn--white" style={{ minHeight: 28, fontSize: 12 }} href={`/dashboard/upload/batch/diagnostics?ids=${ids.join(",")}${batchName ? `&name=${encodeURIComponent(batchName)}` : ""}&doc=${encodeURIComponent(row.id)}`}>Inspect</Link>
                    {row.state === "failed" && <button type="button" className="ix-btn ix-btn--primary" style={{ minHeight: 28, fontSize: 12 }} disabled={retryingId === row.id} onClick={() => retry(row.id)}><MaterialIcon name={retryingId === row.id ? "progress_activity" : "refresh"} size={14} />{retryingId === row.id ? "Retrying…" : "Retry"}</button>}
                    {row.state === "error" && <button type="button" className="ix-btn ix-btn--white" style={{ minHeight: 28, fontSize: 12 }} onClick={() => retryRead(row.id)}><MaterialIcon name="refresh" size={14} />Retry read</button>}
                    {outcomes[row.id] === "confirmed" && <span className="ix-badge ix-badge--success">Ready for AP</span>}
                    {outcomes[row.id] === "queued" && <span className="ix-badge ix-badge--neutral">Queued for AP extraction</span>}
                    {outcomes[row.id] === "not_admitted" && <span className="ix-badge ix-badge--warning">Not handed off</span>}
                    {outcomes[row.id] === "refused" && <span className="ix-badge ix-badge--error">Refused by AP</span>}
                    {outcomes[row.id] === "uncertain" && <span className="ix-badge ix-badge--warning">Unconfirmed</span>}
                    {row.state === "parsed" && <Link className="ix-btn ix-btn--primary" style={{ minHeight: 28, fontSize: 12 }} href={`/dashboard/document/${encodeURIComponent(row.id)}`}>Review</Link>}
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </section>

    <div className="bdx-foot">
      <button type="button" className="ix-btn ix-btn--white" onClick={downloadDiagnostic}><MaterialIcon name="download_for_offline" size={18} />Download full diagnostic (.JSON)</button>
      <span className="bdx-foot-note">
        <span className="bdx-dot" aria-hidden="true" />{failed.length + readFailures.length} file{failed.length + readFailures.length === 1 ? "" : "s"} {failed.length + readFailures.length === 1 ? "requires" : "require"} action
        <span className="bdx-sep">•</span>{ready.length} invoice{ready.length === 1 ? "" : "s"} validated
        {confirmedHandoffs > 0 && <><span className="bdx-sep">•</span>{confirmedHandoffs} hand-off{confirmedHandoffs === 1 ? "" : "s"} confirmed</>}
        {unconfirmed.length > 0 && <><span className="bdx-sep">•</span>{unconfirmed.length} hand-off unconfirmed (held, not retried)</>}
      </span>
      <div className="ix-mfoot-actions">
        <button type="button" className="ix-btn ix-btn--white" disabled={!retryTarget || Boolean(retryingId)} onClick={() => retryTarget && retry(retryTarget)}>
          <MaterialIcon name={retryingId ? "progress_activity" : "sync_problem"} size={18} />Retry failed document ({failed.length})
        </button>
        <button type="button" className="ix-btn ix-btn--primary" disabled={!queue.length || handingOff || handOff.isPending} onClick={() => { setHandingOff(true); handOff.mutate(); }} aria-busy={handingOff || handOff.isPending}>
          <MaterialIcon name={handingOff || handOff.isPending ? "progress_activity" : "fact_check"} size={18} />Send {queue.length} ready invoice{queue.length === 1 ? "" : "s"} to work queue
        </button>
      </div>
    </div>
  </div>;
}
