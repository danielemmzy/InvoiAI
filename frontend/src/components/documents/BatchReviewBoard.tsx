"use client";

// AP-06 — Batch ingestion and diagnostics.
//
// Approved composition: title, subtitle and the "Review ready documents" action,
// a two-control filter band, the Accepted/Failed card band, one row card per
// document with its intake and processing state, a pagination strip and the
// pinned action bar. Every row is read from `GET /documents/{id}/intelligence`
// for the documents this upload session actually submitted — no batch is
// invented when the query carries no ids.

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";

import { documentsApi } from "@/api/documents";
import { DataTable, LoadingState, V3Icon, type Column } from "@/components/v3";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSummaryCard,
} from "@/components/supplier-procurement/BoardKit";

type Row = {
  id: string;
  file: string;
  intake: "Accepted" | "Failed" | "Processing" | "Reading";
  documentId: string;
  processing: string;
  failed: boolean;
};

const PAGE_SIZE = 3;

export default function BatchReviewBoard({ ids, batchName }: { ids: string[]; batchName?: string }) {
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const cache = useQueryClient();

  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["batch-row", id],
      queryFn: () => documentsApi.getIntelligence(id),
      retry: false,
    })),
  });

  const rows: Row[] = useMemo(
    () =>
      ids.map((id, index) => {
        const result = results[index];
        const document = result?.data?.document;
        const failed = Boolean(result?.isError) || document?.capture_status === "failed" || document?.status === "failed";
        const reading = !document && !failed && (result?.isPending ?? true);
        const intake: Row["intake"] = failed
          ? "Failed"
          : reading
            ? "Reading"
            : document?.human_review_status === "accepted"
              ? "Accepted"
              : document?.capture_status === "processing"
                ? "Processing"
                : "Accepted";
        const failureText = document?.error_message || "";
        const processing = failed
          ? "Not accepted"
          : document?.processing_message ||
            (document?.capture_status === "complete"
              ? "Review ready"
              : document?.capture_status === "processing"
                ? "Extracting"
                : "OCR queued");
        return {
          id,
          file: document?.file_name || id,
          intake,
          documentId:
            String((document as Record<string, unknown> | undefined)?.document_number ?? "") ||
            (failed ? failureText || "—" : id),
          processing,
          failed,
        };
      }),
    [ids, results],
  );

  const failedIds = rows.filter((row) => row.failed).map((row) => row.id);
  const retry = useMutation({
    mutationFn: async () => {
      for (const id of failedIds) await documentsApi.retryProcessing(id);
    },
    onSettled: () => {
      for (const id of ids) void cache.invalidateQueries({ queryKey: ["batch-row", id] });
    },
  });

  const filtered = rows.filter((row) => {
    if (status === "failed") return row.failed;
    if (status === "accepted") return !row.failed && row.intake === "Accepted";
    if (status === "processing") return !row.failed && row.intake === "Processing";
    return true;
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const visible = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const acceptedCount = rows.filter((row) => !row.failed).length;
  const hasData = rows.some((row) => row.intake !== "Reading");

  const columns: Column<Row>[] = [
    {
      key: "file",
      label: "File",
      cellClassName: "v3-table-cell-strong",
      render: (row) => <span>{row.file}</span>,
    },
    {
      key: "intake",
      label: "Intake",
      render: (row) => <span className={row.failed ? "sp-cell-muted" : undefined}>{row.intake}</span>,
    },
    {
      key: "documentId",
      label: "Document ID",
      render: (row) => <span className="sp-cell-muted">{row.documentId}</span>,
    },
    {
      key: "processing",
      label: "Processing",
      render: (row) => <span className="sp-cell-muted">{row.processing}</span>,
    },
    {
      key: "action",
      label: "",
      align: "end",
      render: (row) =>
        row.failed ? (
          <Link
            href={`/dashboard/upload/batch/diagnostics?ids=${ids.map(encodeURIComponent).join(",")}&doc=${encodeURIComponent(row.id)}${batchName ? `&name=${encodeURIComponent(batchName)}` : ""}`}
            className="sp-row-open"
          >
            Inspect<span aria-hidden="true"> ›</span>
          </Link>
        ) : (
          <Link href={`/dashboard/document/${encodeURIComponent(row.id)}`} className="sp-row-open">
            Open<span aria-hidden="true"> ›</span>
          </Link>
        ),
    },
  ];

  return (
    <BoardPage
      title="Batch ingestion and diagnostics"
      subtitle="Search, filter and review the records in your workspace."
      action={<Link className="v3-btn v3-btn--primary" href="/dashboard/work-queue">Review ready documents</Link>}
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/history">Back to Documents</BoardLinkAction>
          <BoardPrimaryAction
            onClick={() => retry.mutate()}
            disabled={failedIds.length === 0 || retry.isPending}
          >
            {retry.isPending ? "Retrying…" : "Retry eligible failed files"}
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Review ready documents", href: "/dashboard/work-queue" }}
      mobileSecondary={{ label: "Back to Documents", href: "/dashboard/history" }}
    >
      <div className="sp-filter-row">
        <label className="v3-field">
          <span className="v3-label">Batch</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><V3Icon name="document" size="sm" /></span>
            <input
              className="v3-input sp-input--with-icon"
              aria-label="Batch"
              value={batchName || (ids.length ? "B-001" : "No batch selected")}
              readOnly
            />
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Status</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><V3Icon name="filter" size="sm" /></span>
            <select
              aria-label="Status"
              className="v3-select sp-input--with-icon"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All</option>
              <option value="accepted">Accepted</option>
              <option value="failed">Failed</option>
              <option value="processing">Processing</option>
            </select>
          </span>
        </label>
      </div>

      {rows.length === 0 ? (
        <div className="v3-empty">
          <h2>No batch selected</h2>
          <p>Open this board from a batch console. It only reports documents this workspace actually submitted.</p>
        </div>
      ) : !hasData && results.every((result) => result?.isPending) ? (
        <LoadingState title="Reading the batch" />
      ) : (
        <>
          <BoardCardGrid>
            <BoardSummaryCard
              icon="check"
              tone="green"
              title="Accepted"
              value={`${acceptedCount} of ${rows.length}`}
              figure
            />
            <BoardSummaryCard icon="warning" tone="amber" title="Failed" value={String(failedIds.length)} figure />
          </BoardCardGrid>
          <DataTable columns={columns} rows={visible} rowKey={(row) => row.id} caption="Batch ingestion and diagnostics" />
          <div className="sp-pagination">
            <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}>
              ‹ Previous
            </button>
            <span>
              Page {current} of {pageCount}
            </span>
            <button type="button" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>
              Next ›
            </button>
          </div>
        </>
      )}
    </BoardPage>
  );
}
