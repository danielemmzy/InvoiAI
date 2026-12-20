"use client";

/**
 * Ingestion quarantine and dead-letter register.
 * Approved frames: 61d73617 (Ingestion Quarantine & DLQ page) and 53ce7253
 * (inbound email quarantine log composition).
 *
 * What is real here: documents whose capture genuinely failed, read from
 * `/documents`, with the published mutations — `/documents/{id}/retry-processing`
 * (reprocess) and `DELETE /documents/{id}`. What has no published endpoint:
 * inbound email SPF/security quarantine, DLQ replay and payload inspection of
 * rejected SMTP envelopes. Those surfaces say so instead of fabricating rows.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { documentsApi } from "@/api/documents";
import { getErrorMessage } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";
import { MaterialIcon } from "./MaterialIcon";
import "./intake-ops.css";

const SCAN_LIMIT = 50;
const VIEWS = [
  { key: "all", label: "All quarantined" },
  { key: "unparseable", label: "Unparseable / Corrupt" },
  { key: "security", label: "SPF / Security block" },
  { key: "dlq", label: "DLQ Escalation" },
] as const;

type ViewKey = (typeof VIEWS)[number]["key"];

function severityOf(message: string | null | undefined) {
  if (!message) return { tone: "warning" as const, label: "Unknown" };
  const text = message.toLowerCase();
  if (text.includes("corrupt") || text.includes("password") || text.includes("encrypted")) return { tone: "error" as const, label: "Blocking" };
  if (text.includes("timeout") || text.includes("unavailable") || text.includes("retry")) return { tone: "warning" as const, label: "Retryable" };
  return { tone: "warning" as const, label: "Degraded" };
}

export default function IngestionQuarantineLog() {
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  const cache = useQueryClient();
  const [view, setView] = useState<ViewKey>("all");
  const [search, setSearch] = useState("");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const history = useQuery({
    queryKey: ["quarantine-history", workspaceId],
    queryFn: () => documentsApi.getHistory(0, SCAN_LIMIT),
    enabled: Boolean(workspaceId),
    staleTime: 30_000,
  });

  const failed = useMemo(() => (history.data?.documents || []).filter((document) => document.capture_status === "failed"), [history.data]);

  const rows = failed.filter((row) => {
    if (view === "security" || view === "dlq") return false;
    if (!search.trim()) return true;
    return `${row.file_name} ${row.vendor_name || ""}`.toLowerCase().includes(search.trim().toLowerCase());
  });

  const reprocess = useMutation({
    mutationFn: (id: string) => documentsApi.retryProcessing(id),
    onSuccess: async () => {
      toast.success("Reprocess queued for this document.");
      await cache.invalidateQueries({ queryKey: ["quarantine-history", workspaceId] });
    },
    onError: (error) => toast.error(getErrorMessage(error, "Reprocess was rejected.")),
  });

  const remove = useMutation({
    mutationFn: (id: string) => documentsApi.delete(id),
    onSuccess: async () => {
      toast.success("Document deleted from this workspace.");
      setPendingDelete(null);
      await cache.invalidateQueries({ queryKey: ["quarantine-history", workspaceId] });
      await cache.invalidateQueries({ queryKey: ["documents", workspaceId] });
    },
    onError: (error) => toast.error(getErrorMessage(error, "Delete was rejected.")),
  });

  const exportCsv = () => {
    const header = ["file_name", "failure_message", "capture_status", "created_at"];
    const lines = rows.map((row) => [row.file_name, row.capture_error || "", row.capture_status || "", row.created_at || ""]);
    const csv = [header, ...lines].map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "ingestion-quarantine-log.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const emptyView = view === "security" || view === "dlq";

  return <div className="ix">
    <div className="ix-page">
      <div className="ix-crumb-row">
        <nav className="ix-crumb" aria-label="Breadcrumb">
          <Link href="/dashboard/upload">Invoice Intake Hub</Link>
          <MaterialIcon name="chevron_right" size={14} />
          <strong>Ingestion Quarantine &amp; DLQ</strong>
        </nav>
        <span className="ix-state-pill">{history.data ? `${SCAN_LIMIT} most recent documents scanned` : "Scanning documents"}</span>
      </div>

      <section className="ix-panel" aria-label="Ingestion quarantine and dead-letter queue">
        <div className="ix-panel-head">
          <div className="ix-panel-head-main">
            <div className="ix-panel-title-row">
              <span className="ix-panel-icon"><MaterialIcon name="inventory" size={22} /></span>
              <h1>Invoice Intake — Ingestion Quarantine &amp; Dead-Letter Queue</h1>
            </div>
            <p className="ix-panel-sub">Documents whose extraction failed, with the parser message returned by the intake service. Rows come from the document register, not from a synthetic queue.</p>
          </div>
          <Link href="/dashboard/upload" className="ix-close" aria-label="Close log"><MaterialIcon name="close" size={22} /></Link>
        </div>

        <nav className="ix-tabs" aria-label="Quarantine views">
          {VIEWS.map((item) => <button key={item.key} type="button" className={`ix-tab${view === item.key ? " active" : ""}`} aria-current={view === item.key ? "page" : undefined} onClick={() => setView(item.key)}>
            {item.label}{item.key === "all" && history.data ? ` (${failed.length})` : ""}
          </button>)}
        </nav>

        <div className="ix-panel-body" style={{ gap: 16 }}>
          <div className="ix-batch-actions" style={{ justifyContent: "space-between" }}>
            <div className="ix-search">
              <MaterialIcon name="search" size={16} className="ix-search-icon" />
              <input className="ix-input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter by file or supplier…" aria-label="Filter quarantine rows" />
            </div>
            <div className="ix-mfoot-actions">
              <button type="button" className="ix-btn ix-btn--white" onClick={exportCsv} disabled={rows.length === 0}><MaterialIcon name="download" size={18} />Export Quarantine Log</button>
              <button type="button" className="ix-btn ix-btn--secondary" onClick={() => void history.refetch()}><MaterialIcon name="refresh" size={18} />Refresh</button>
            </div>
          </div>

          {history.isLoading && <div className="ix-notice ix-notice--blue" role="status"><MaterialIcon name="progress_activity" size={18} /><p>Scanning the document register for failed ingestions…</p></div>}
          {history.isError && <div className="ix-notice ix-notice--red" role="alert"><MaterialIcon name="warning" size={18} /><div><p>The document register could not be read, so this log cannot be trusted as empty.</p><button type="button" className="ix-btn ix-btn--secondary" onClick={() => void history.refetch()}>Try again</button></div></div>}

          {emptyView ? <div className="ix-notice ix-notice--amber" role="note"><MaterialIcon name="info" size={18} /><p>{view === "security"
            ? "No inbound email quarantine endpoint is published. Sender blocking, SPF/DKIM rejection records and quarantine release are not exposed, so no sender rows are shown."
            : "No dead-letter queue endpoint is published. Replay, purge and payload inspection of rejected envelopes are unavailable; failed document extraction is tracked in the other views."}</p></div>
            : <div className="ix-itable-wrap">
              <table className="ix-itable">
                <thead><tr><th>Document / File Name</th><th>Ingestion Source</th><th>Failure Classification</th><th>Received Time</th><th>Severity</th><th className="ix-right">Actions</th></tr></thead>
                <tbody>
                  {!history.isLoading && rows.length === 0 && <tr><td colSpan={6} style={{ height: 110, textAlign: "center", color: "var(--ix-muted)" }}>
                    No failed ingestion in the {SCAN_LIMIT} most recent documents. A wider scan is not implied.
                  </td></tr>}
                  {rows.map((row) => {
                    const severity = severityOf(row.capture_error);
                    return <tr key={row.id} className="is-error">
                      <td><div className="ix-cell-file"><MaterialIcon name="warning" size={18} /><span title={row.file_name}>{row.file_name}</span></div></td>
                      <td>{row.industry || "document upload"}</td>
                      <td>{row.capture_error || "Extraction failed without a parser message."}</td>
                      <td>{row.created_at ? new Date(row.created_at).toISOString().replace("T", " ").slice(0, 16) : "—"}</td>
                      <td><span className={`ix-stage ix-stage--${severity.tone}`}>{severity.label}</span></td>
                      <td className="ix-right"><div className="ix-cell-actions" style={{ justifyContent: "flex-end" }}>
                        <button type="button" className="ix-row-btn" disabled={reprocess.isPending} onClick={() => reprocess.mutate(row.id)}>Reprocess</button>
                        <Link className="ix-row-btn" href={`/dashboard/document/${encodeURIComponent(row.id)}/manual`}>Key manually</Link>
                        <Link className="ix-icon-btn" title="Inspect document" aria-label={`Inspect ${row.file_name}`} href={`/dashboard/document/${encodeURIComponent(row.id)}`}><MaterialIcon name="visibility" size={16} /></Link>
                        <button type="button" className="ix-icon-btn" aria-label={`Delete ${row.file_name}`} onClick={() => setPendingDelete(row.id)}><MaterialIcon name="delete_outline" size={16} /></button>
                      </div></td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>}
        </div>
      </section>
    </div>

    {pendingDelete && <div className="ix-overlay" role="presentation">
      <div className="ix ix-modal ix-modal--sm" role="dialog" aria-modal="true" aria-label="Confirm document deletion">
        <div className="ix-mhead">
          <div className="ix-mhead-main">
            <span className="ix-mhead-icon ix-mhead-icon--danger"><MaterialIcon name="delete_forever" size={20} /></span>
            <div className="ix-mhead-copy"><h2 className="ix-mhead-title">Delete this document?</h2><p className="ix-mhead-sub">The document and its captured data leave this workspace. Anything already posted to AP must be reversed there instead.</p></div>
          </div>
          <button type="button" className="ix-close" aria-label="Close dialog" onClick={() => setPendingDelete(null)}><MaterialIcon name="close" size={20} /></button>
        </div>
        <div className="ix-mfoot">
          <button type="button" className="ix-btn ix-btn--secondary" onClick={() => setPendingDelete(null)}>Cancel</button>
          <button type="button" className="ix-btn ix-btn--danger" disabled={remove.isPending} onClick={() => remove.mutate(pendingDelete)} aria-busy={remove.isPending}>
            <MaterialIcon name={remove.isPending ? "progress_activity" : "delete_forever"} size={18} />{remove.isPending ? "Deleting…" : "Delete document"}
          </button>
        </div>
      </div>
    </div>}
  </div>;
}
