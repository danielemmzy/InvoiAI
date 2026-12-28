"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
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
import { useDocumentIntelligence } from "@/hooks/useDocuments";
import { SriNote } from "@/components/reconciliation/SriBoards";
import "./document-workbench.css";

/**
 * AP boards that are their own composition (AP-05M, AP-08C, AP-15).
 *
 * Each one is a screen in the approved sequence rather than a queue: a mobile
 * capture preview, a classification confirmation and an approval history
 * timeline. None of them restarts OCR, duplicates a document, creates a payment
 * or approves anything on its own.
 */

/* ── exact display helpers (currency prefix + group separators only) ──── */

function exactAmount(value: unknown, currency?: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const raw = String(value).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) return raw;
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole, fraction] = unsigned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimal = fraction !== undefined ? `.${fraction}` : "";
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  const prefix = code === "GBP" ? "£" : code === "USD" ? "$" : code === "EUR" ? "€" : code ? `${code} ` : "";
  return `${negative ? "-" : ""}${prefix}${grouped}${decimal}`;
}

function dayMonth(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function classificationLabel(value: string): string {
  const map: Record<string, string> = {
    final_bill: "Final bill",
    invoice: "Final bill",
    pro_forma: "Pro forma invoice",
    proforma: "Pro forma invoice",
    deposit_request: "Pro forma invoice",
    credit_note: "Credit note",
    statement: "Supplier statement",
    receipt: "Receipt",
  };
  if (!value) return "";
  return map[value] ?? value.replaceAll("_", " ");
}

/* ── AP-05M — Mobile capture review ───────────────────────────────────── */

type CaptureIssue = "permission_denied" | "orientation" | "file_invalid" | null;

export function MobileCaptureReviewBoard() {
  const router = useRouter();
  const [issue, setIssue] = useState<CaptureIssue>(null);
  const [purpose, setPurpose] = useState("");
  const pages = "1";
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
      title="Mobile capture review"
      subtitle="Complete the details, then review your changes."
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
      <BoardFormGrid>
        <BoardField label="Captured image">
          {streaming ? (
            <video ref={videoRef} autoPlay playsInline muted className="v3-input" style={{ width: "100%", padding: 0 }} />
          ) : (
            <input
              className="v3-input"
              readOnly
              value="Camera preview / crop preview"
              aria-label="Camera preview / crop preview. Start camera"
              onClick={() => void startCamera()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  void startCamera();
                }
              }}
              style={{ cursor: "pointer" }}
            />
          )}
          {issue === "permission_denied" ? (
            <p role="alert" className="sp-body-md" style={{ color: "var(--v3-error-fg)", marginTop: 6 }}>
              Camera access was refused or is unavailable. Nothing was captured and nothing was uploaded.
            </p>
          ) : null}
        </BoardField>
        <SelectField
          label="Document purpose"
          name="capture-purpose"
          value={purpose}
          options={[
            { value: "", label: "Auto detect" },
            { value: "final_bill", label: "Final bill" },
            { value: "pro_forma", label: "Pro forma / deposit request" },
            { value: "credit", label: "Credit note" },
            { value: "statement", label: "Supplier statement" },
          ]}
          onChange={(event) => setPurpose(event.target.value)}
        />
        <BoardField label="Pages">
          <input className="v3-input" value="1 of 1" readOnly aria-label="Pages 1 of 1" />
        </BoardField>
      </BoardFormGrid>
    </BoardPage>
  );
}

/* ── AP-08C — Confirm document classification ─────────────────────────── */

const CLASSIFICATION_TYPES = [
  { value: "", label: "Final bill / Pro forma / Deposit request / Credit note / Statement / Receipt / Other" },
  { value: "final_bill", label: "Final bill" },
  { value: "pro_forma", label: "Pro forma / Deposit request" },
  { value: "credit_note", label: "Credit note" },
  { value: "statement", label: "Statement" },
  { value: "receipt", label: "Receipt" },
  { value: "other", label: "Other" },
];

const CONFIRM_TYPE_TO_KEY: Record<string, string> = {
  final_bill: "final_bill",
  invoice: "final_bill",
  pro_forma: "pro_forma",
  proforma: "pro_forma",
  deposit_request: "pro_forma",
  credit_note: "credit_note",
  credit: "credit_note",
  statement: "statement",
  receipt: "receipt",
};

export function ConfirmClassificationBoard({ documentId }: { documentId: string }) {
  const detail = useDocumentIntelligence(documentId);
  const document = detail.data?.document ?? null;
  const [confirmed, setConfirmed] = useState("");
  const [reason, setReason] = useState("");

  // The intelligence read is loose: every field is read defensively so a sparse
  // answer shows "not returned" rather than throwing.
  const record = (document ?? {}) as Record<string, unknown>;
  const text = (value: unknown): string => (typeof value === "string" && value.trim() !== "" ? value.trim() : "");
  const analysis = record.analysis as Record<string, unknown> | null | undefined;
  const nestedDocument = record.document as { document_type?: unknown } | null;
  const suggestedRaw =
    text(record.document_type) || text(analysis?.document_type) || text(nestedDocument?.document_type);
  const suggested = classificationLabel(suggestedRaw);
  const documentNumber = text(record.document_number) || text(record.id) || documentId;
  const supplier =
    text(record.vendor_name) ||
    text((record.vendor as { name?: unknown } | null)?.name) ||
    "Not assigned";
  const purchaseOrder = text(record.purchase_order_number) || text(record.purchase_order_id) || "None linked";
  const amount = exactAmount(record.total_amount ?? record.amount_due, record.currency);
  const suggestedKey = CONFIRM_TYPE_TO_KEY[suggestedRaw] ?? "";
  const suggestedOptions = suggested
    ? [
        { value: suggestedKey || "suggested", label: suggested },
        ...CLASSIFICATION_TYPES.slice(1).filter((option) => option.value !== suggestedKey),
      ]
    : [{ value: "", label: "Not returned" }];

  return (
    <BoardPage
      title="Confirm document classification"
      subtitle="Review the source evidence and confirm the details."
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
        <div className="ap-classify-grid">
          <div className="dw-review-left">
            <BoardSummaryCard
              icon="document"
              tone="blue"
              title="Original document"
              value={`${documentNumber} • ${suggested || "type not returned"} • payment request ${amount}`}
            />
            <BoardSummaryCard
              icon="document"
              tone="lilac"
              title="Routing rule"
              value="Final bill → AP review; pro forma/deposit → Advances; credit → claim/credit; statement → reconcile"
            />
          </div>
          <div className="dw-field-stack" data-testid="ap-classification-confirm">
            <SelectField
              label="AI suggested type"
              name="ai-suggested-type"
              value={suggestedKey || (suggested ? "suggested" : "")}
              options={suggestedOptions}
              disabled
            />
            <SelectField
              label="Confirmed type"
              name="confirmed-type"
              value={confirmed}
              options={CLASSIFICATION_TYPES}
              onChange={(event) => setConfirmed(event.target.value)}
              disabled
            />
            <SelectField
              label="Supplier"
              name="classified-supplier"
              value="current"
              options={[{ value: "current", label: supplier }]}
              disabled
            />
            <BoardField label="Related purchase order">
              <input className="v3-input" value={purchaseOrder} readOnly disabled />
            </BoardField>
            <BoardField label="Classification reason">
              <input
                className="v3-input"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Deposit requested before supply"
                disabled
              />
            </BoardField>
            <SriNote>
              A confirmation needs a version-bound contract so it cannot overwrite a classification made from newer
              evidence. Until that contract is mounted this control stays closed.
            </SriNote>
          </div>
        </div>
      )}
    </BoardPage>
  );
}

/* ── AP-15 — Approval history ─────────────────────────────────────────── */

export function ApprovalHistoryBoard({ documentId }: { documentId: string }) {
  const router = useRouter();
  const history = useApprovalHistory(documentId);
  const parsed = useMemo(() => readApprovalHistory(history.data), [history.data]);

  const workflows = parsed.workflows ?? [];
  const startedEvent = workflows
    .flatMap((workflow) => workflow.history.map((event) => event.created_at))
    .filter((value): value is string => Boolean(value))
    .sort()[0];
  const decidedSteps = workflows
    .flatMap((workflow) => workflow.steps)
    .filter((step) => step.decision !== null && step.decided_at !== null)
    .sort((a, b) => String(a.decided_at).localeCompare(String(b.decided_at)));
  const lastDecision = decidedSteps[decidedSteps.length - 1];
  const reviewedLine = lastDecision
    ? `${dayMonth(lastDecision.decided_at)} • ${lastDecision.approver_role ?? "reviewer"}`
    : "No decision recorded";
  const startedLine = startedEvent ? `${dayMonth(startedEvent)} • system` : "Not recorded";
  const unreadableLine =
    parsed.malformedDecisions > 0 ? "Source event malformed; partial history" : "No unreadable decision";

  return (
    <BoardPage
      title="Approval history"
      subtitle="Review the record, related evidence and available actions."
      footer={
        <BoardActionBar>
          <BoardSecondaryAction onClick={() => router.push(`/dashboard/document/${documentId}/ap-processing`)}>
            Open evidence
          </BoardSecondaryAction>
          <BoardPrimaryAction onClick={() => router.push(`/dashboard/document/${documentId}`)}>
            Back to invoice
          </BoardPrimaryAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "Back to invoice", href: `/dashboard/document/${documentId}` }}
    >
      <BoardCardGrid>
        <BoardSummaryCard icon="document" tone="blue" title="Workflow started" value={startedLine} />
        <BoardSummaryCard icon="document" tone="green" title="Reviewed" value={reviewedLine} />
        <BoardSummaryCard icon="warning" tone="amber" title="Decision not readable" value={unreadableLine} />
      </BoardCardGrid>

      {history.isLoading ? (
        <LoadingState title="Reading the approval history" />
      ) : history.isError || parsed.unreadable ? (
        <UnavailableDataState
          title="The approval history could not be read"
          body="No timeline is drawn for a history the service did not return. This is not 'no decisions were made'."
        />
      ) : parsed.partial ? null : workflows.length === 0 ? (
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
