"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { LoadingState, SelectField, StatusBadge, UnavailableDataState } from "@/components/v3";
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
import { readApprovalHistory } from "@/lib/approvalHistory";
import { useApprovalHistory } from "@/hooks/useApprovalsInsightsPO";
import { useDocument } from "@/hooks/useDocuments";
import { SriNote, SriPanel, SriFacts } from "@/components/reconciliation/SriBoards";

/**
 * AP boards that are their own composition (AP-05M, AP-08C, AP-15).
 *
 * Each one is a screen in the approved sequence rather than a queue: a mobile
 * capture preview, a classification confirmation and an approval history
 * timeline. None of them restarts OCR, duplicates a document, creates a payment
 * or approves anything on its own.
 */

/* ── AP-05M — Mobile capture review ───────────────────────────────────── */

type CaptureIssue = "permission_denied" | "orientation" | "file_invalid" | null;

export function MobileCaptureReviewBoard() {
  const router = useRouter();
  const [issue, setIssue] = useState<CaptureIssue>(null);
  const [purpose, setPurpose] = useState("");
  const [pages, setPages] = useState("1");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [streaming, setStreaming] = useState(false);
  // A camera is only used when the device actually offers one. No capability is
  // invented: without a camera the board says so and the file path is used.
  // `useSyncExternalStore` reads the capability without a state update in an
  // effect, and returns `null` for the server render so hydration matches.
  const cameraAvailable = useSyncExternalStore(
    () => () => undefined,
    () =>
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function" &&
      typeof window !== "undefined" &&
      window.isSecureContext,
    () => null,
  );

  async function startCamera() {
    if (cameraAvailable !== true) {
      setIssue("permission_denied");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setStreaming(true);
        setIssue(null);
      }
    } catch {
      setIssue("permission_denied");
    }
  }

  return (
    <BoardPage
      title="Capture review"
      subtitle="Preview the capture before upload. A photo is not automatically an invoice."
      footer={
        <BoardActionBar>
          <BoardLinkAction href="/dashboard/upload">Cancel</BoardLinkAction>
          <BoardSecondaryAction
            onClick={() => {
              setStreaming(false);
              setIssue(null);
            }}
          >
            Retake
          </BoardSecondaryAction>
          <BoardPrimaryAction
            onClick={() => {
              const params = new URLSearchParams({ purpose: purpose || "final_bill", pages });
              router.push(`/dashboard/upload?${params.toString()}`);
            }}
          >
            Use this image
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Use this image", onClick: () => router.push("/dashboard/upload?capture=1") }}
      mobileSecondary={{ label: "Cancel", href: "/dashboard/upload" }}
    >
      <div className="sp-form-grid">
        <BoardField label="Captured image">
          <div
            style={{
              border: "1px solid var(--v3-border)",
              borderRadius: "var(--v3-radius)",
              padding: 12,
              background: "var(--v3-bg-field, #f4f6fb)",
            }}
          >
            {streaming ? (
              <video ref={videoRef} autoPlay playsInline muted style={{ width: "100%", borderRadius: 8 }} />
            ) : (
              <p role="status" className="sp-body-md">
                {cameraAvailable === null
                  ? "Checking whether this device offers a camera…"
                  : cameraAvailable
                    ? "No capture yet. Start the camera to preview the page."
                    : "This device did not offer a camera. Use the file picker on the upload board instead."}
              </p>
            )}
            {issue === "permission_denied" ? (
              <p role="alert" className="sp-body-md" style={{ color: "#B4232F" }}>
                Camera access was refused or is unavailable. Nothing was captured and nothing was uploaded.
              </p>
            ) : null}
          </div>
        </BoardField>
        <BoardField label="Document purpose">
          <SelectField
            label="Document purpose"
            name="capture-purpose"
            value={purpose}
            options={[
              { value: "", label: "Choose a purpose" },
              { value: "final_bill", label: "Final bill" },
              { value: "pro_forma", label: "Pro forma / deposit request" },
              { value: "credit", label: "Credit note" },
              { value: "statement", label: "Supplier statement" },
            ]}
            onChange={(event) => setPurpose(event.target.value)}
          />
        </BoardField>
        <BoardField label="Pages">
          <input
            className="v3-input"
            value={pages}
            inputMode="numeric"
            onChange={(event) => setPages(event.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
          />
        </BoardField>
      </div>

      <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
        <BoardSecondaryAction onClick={() => void startCamera()} disabled={streaming}>
          {streaming ? "Camera preview running" : "Start camera"}
        </BoardSecondaryAction>
      </div>

      <SriNote>
        A captured image is evidence, not a classification. The purpose you choose here is reviewed on the upload
        board and a pro forma never becomes a final payable bill automatically.
      </SriNote>
    </BoardPage>
  );
}

/* ── AP-08C — Confirm document classification ─────────────────────────── */

const CLASSIFICATION_TYPES = [
  { value: "", label: "Choose the confirmed type" },
  { value: "final_bill", label: "Final bill" },
  { value: "pro_forma", label: "Pro forma / deposit request" },
  { value: "credit_note", label: "Credit note" },
  { value: "statement", label: "Supplier statement" },
  { value: "goods_receipt", label: "Goods receipt" },
];

export function ConfirmClassificationBoard({ documentId }: { documentId: string }) {
  const detail = useDocument(documentId);
  const document = detail.data ?? null;
  const [confirmed, setConfirmed] = useState("");
  const [reason, setReason] = useState("");

  // The intelligence read is loose: every field is read defensively so a sparse
  // answer shows "not returned" rather than throwing.
  const record = (document ?? {}) as Record<string, unknown>;
  const text = (value: unknown): string => (typeof value === "string" && value.trim() !== "" ? value.trim() : "");
  const suggested = text(record.document_type) || text((record.analysis as { document_type?: unknown } | null)?.document_type);
  const confidence = (record.classification_confidence ??
    (record.analysis as { confidence?: unknown } | null)?.confidence) as number | string | null | undefined;
  const confidenceText =
    confidence === null || confidence === undefined ? "not returned" : `${Math.round(Number(confidence) * 100)}%`;

  return (
    <BoardPage
      title="Confirm document classification"
      subtitle="The service suggests a type; a reviewer confirms it. A pro forma or deposit request never becomes a final payable bill automatically."
      footer={
        <BoardActionBar>
          <BoardLinkAction href={`/dashboard/document/${documentId}`}>Back</BoardLinkAction>
          <BoardSecondaryAction disabled title="Needs the classification contract">
            Mark needs review
          </BoardSecondaryAction>
          <BoardPrimaryAction disabled title="No classification confirmation contract is mounted yet">
            Confirm classification
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: `/dashboard/document/${documentId}` }}
    >
      <SriNote tone="warning">
        <strong>No classification confirmation contract is mounted.</strong> The suggested type is shown as evidence
        only. Nothing is admitted to Accounts Payable from an OCR label, and a conflicting or unreadable type stays
        unresolved.
      </SriNote>

      {detail.isLoading ? (
        <LoadingState title="Reading the document" />
      ) : detail.isError || !document ? (
        <UnavailableDataState
          title="This document could not be read"
          body="No suggested type is shown for a document the service did not return."
        />
      ) : (
        <div className="sri-panels">
          <SriPanel title="Original document" testId="ap-classification-document">
            <SriFacts
              facts={[
                { label: "Document", value: text(record.document_number) || text(record.id) || documentId },
                { label: "Supplier", value: text(record.vendor_name) || text((record.vendor as { name?: unknown } | null)?.name) || "Not assigned" },
                { label: "Suggested type", value: suggested || "Not returned" },
                { label: "Confidence", value: confidenceText },
                { label: "Related purchase order", value: text(record.purchase_order_id) || "None linked" },
              ]}
            />
          </SriPanel>

          <SriPanel title="Confirmation" testId="ap-classification-confirm">
            <BoardFormGrid>
              <BoardField label="AI suggested type">
                <input className="v3-input" value={suggested || "Not returned"} readOnly />
              </BoardField>
              <SelectField
                label="Confirmed type"
                name="confirmed-type"
                value={confirmed}
                options={CLASSIFICATION_TYPES}
                onChange={(event) => setConfirmed(event.target.value)}
                disabled
              />
              <BoardField label="Classification reason">
                <input
                  className="v3-input"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why this type is right"
                  disabled
                />
              </BoardField>
            </BoardFormGrid>
            <SriNote>
              A confirmation needs a version-bound contract so it cannot overwrite a classification made from newer
              evidence. Until that contract is mounted this control stays closed.
            </SriNote>
          </SriPanel>
        </div>
      )}
    </BoardPage>
  );
}

/* ── AP-15 — Approval history ─────────────────────────────────────────── */

function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  return now;
}

export function ApprovalHistoryBoard({ documentId }: { documentId: string }) {
  const history = useApprovalHistory(documentId);
  useNow();
  const parsed = useMemo(() => readApprovalHistory(history.data), [history.data]);

  const workflows = parsed.workflows ?? [];
  const started = workflows.length;
  const reviewed = workflows.flatMap((workflow) => workflow.steps).filter((step) => step.decision !== null).length;
  const unreadable = parsed.malformedDecisions;

  return (
    <BoardPage
      title="Approval history"
      subtitle="A read-only timeline. An incomplete history is stated as incomplete rather than filled in."
      footer={
        <BoardActionBar>
          <BoardLinkAction href={`/dashboard/document/${documentId}`}>Back to invoice</BoardLinkAction>
          <BoardLinkAction href={`/dashboard/document/${documentId}/ap-processing`}>Open evidence</BoardLinkAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back", href: `/dashboard/document/${documentId}` }}
    >
      <BoardCardGrid>
        <BoardSummaryCard icon="check" tone="blue" title="Workflow started" value={String(started)} figure />
        <BoardSummaryCard icon="recon" tone="green" title="Reviewed" value={String(reviewed)} figure />
        <BoardSummaryCard icon="warning" tone="amber" title="Decision not readable" value={String(unreadable)} figure />
      </BoardCardGrid>

      {history.isLoading ? (
        <LoadingState title="Reading the approval history" />
      ) : history.isError || parsed.unreadable ? (
        <UnavailableDataState
          title="The approval history could not be read"
          body="No timeline is drawn for a history the service did not return. This is not 'no decisions were made'."
        />
      ) : workflows.length === 0 ? (
        <SriNote>No approval workflow has been started for this document.</SriNote>
      ) : (
        workflows.map((workflow) => (
          <section key={workflow.id} className="sri-panel" aria-label={`Workflow ${workflow.workflow_type}`}>
            <h2>
              {workflow.workflow_type.replaceAll("_", " ")} · {workflow.status.replaceAll("_", " ")}
            </h2>
            <ul className="sri-evidence">
              {workflow.steps.length === 0 ? <li>No step was recorded for this workflow.</li> : null}
              {workflow.steps.map((step) => (
                <li key={step.id}>
                  <strong>
                    {step.step_name} · {step.approver_role ?? "role not stated"}
                  </strong>
                  <span>
                    {step.decision_unreadable
                      ? "Decision not readable"
                      : step.decision === null
                        ? "No decision recorded"
                        : step.decision.replaceAll("_", " ")}
                    {step.decided_at ? ` · ${step.decided_at}` : ""}
                  </span>
                  {step.comment ? <code>{step.comment}</code> : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {parsed.malformedCollections > 0 || parsed.droppedSteps > 0 || parsed.droppedEvents > 0 ? (
        <SriNote tone="warning">
          <strong>This history is partial.</strong> {parsed.malformedCollections} collection
          {parsed.malformedCollections === 1 ? "" : "s"}, {parsed.droppedSteps} step
          {parsed.droppedSteps === 1 ? "" : "s"} and {parsed.droppedEvents} event
          {parsed.droppedEvents === 1 ? "" : "s"} could not be read. No decision has been synthesised to fill the gap.
        </SriNote>
      ) : null}
    </BoardPage>
  );
}

/** The footer action that leaves the timeline for the invoice. */
export function ApprovalHistoryLink({ documentId }: { documentId: string }) {
  return (
    <Link href={`/dashboard/document/${documentId}/approval-history`}>
      <StatusBadge tone="info">Approval history</StatusBadge>
    </Link>
  );
}
