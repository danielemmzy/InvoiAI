"use client";

// AP-12 — Exception resolution · /dashboard/ap/exceptions
//
// Approved composition: one step-wizard board (Exceptions active): two
// evidence cards on the left, the issue/resolution fields on the right and the
// pinned action bar. The mounted exception queue read and its guarded
// resolve/waive actions stay wired to this screen.

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { APException } from "@/api/ap";
import { useAPActionAccess, useAPExceptions, useAPWorkflowAction } from "@/hooks/useAP";
import { apActionMessage, canWaiveException, createAPActionGate } from "@/lib/ap-actions";
import { subtractExact } from "@/lib/sriDecimal";
import {
  BoardActionBar,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "@/components/supplier-procurement/BoardKit";
import {
  AP_WIZARD_CSS,
  ApEvidenceCard,
  ApField,
  ApStepStrip,
} from "@/components/documents/APMatchingPanel";

const CLOSED_STATUSES = ["resolved", "waived"];

const titleOf = (exception: APException) =>
  exception.title || exception.exception_type.replaceAll("_", " ");

export default function ExceptionsPage() {
  const router = useRouter();
  const q = useAPExceptions();
  const access = useAPActionAccess(true);
  const resolve = useAPWorkflowAction("resolve");
  const waiver = useAPWorkflowAction("waive");
  const gate = useRef(createAPActionGate());
  const [selectedId, setSelectedId] = useState("");
  const [note, setNote] = useState("");
  const [resolution, setResolution] = useState<"" | "resolve" | "waive">("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ workspace?: string; text: string } | null>(null);

  const exceptions = useMemo(() => (Array.isArray(q.data) ? q.data : []), [q.data]);
  const open = useMemo(() => exceptions.filter((item) => !CLOSED_STATUSES.includes(item.status)), [exceptions]);
  const selected = useMemo(
    () => exceptions.find((item) => item.id === selectedId) ?? open[0] ?? exceptions[0] ?? null,
    [exceptions, open, selectedId],
  );

  const actionKey = selected ? `${access.workspace}:${selected.id}` : "";
  const unresolved =
    selected?.expected_value != null && selected?.actual_value != null
      ? subtractExact(selected.expected_value, selected.actual_value)
      : null;
  const blockingNote = selected
    ? unresolved !== null && unresolved !== undefined
      ? `${unresolved}${/quantity/i.test(selected.exception_type) ? " units" : ""} unresolved`
      : selected.severity
        ? `${selected.severity} severity`
        : "No blocking quantity returned"
    : "No exception record returned";
  const issueText = selected
    ? `${titleOf(selected)}${selected.description ? `: ${selected.description}` : selected.message ? `: ${selected.message}` : ""}`
    : "";
  const evidenceText = selected?.document
    ? [selected.document.document_number, selected.document.vendor_name, selected.document.file_name]
        .filter(Boolean)
        .join(" · ")
    : selected?.document_id
      ? selected.document_id
      : "";
  const isCoding = selected?.exception_type === "gl_coding_required";
  const canWaive = Boolean(selected && access.canWaive && canWaiveException(selected.exception_type, note.trim(), selected.severity));

  async function act(waive: boolean) {
    if (!selected || !resolution || busy) return;
    if (waive ? !canWaive : !access.canManage) return;
    const key = actionKey;
    const trimmed = note.trim();
    await gate.current.run(key, async () => {
      setBusy(true);
      try {
        const result = await (waive ? waiver : resolve).execute({
          documentId: selected.document_id,
          exceptionId: selected.id,
          exceptionType: selected.exception_type,
          note: trimmed,
        });
        if (result) {
          setFeedback({ workspace: access.workspace, text: apActionMessage(waive ? "waive" : "resolve", result) });
          setNote("");
          setResolution("");
        }
      } catch {
        // The mutation reports the failure; the note stays so it can be retried.
      } finally {
        setBusy(false);
      }
    });
  }

  const confirmDisabled = !selected || !resolution || busy
    || (resolution === "waive" ? !canWaive : !access.canManage);

  const footer = (
    <BoardActionBar>
      <BoardLinkAction href="/dashboard/work-queue">Back</BoardLinkAction>
      <BoardSecondaryAction
        onClick={() => selected?.document_id && router.push(`/dashboard/document/${encodeURIComponent(selected.document_id)}/ap-processing?step=matching`)}
        disabled={!selected?.document_id}
      >
        Open related receipt
      </BoardSecondaryAction>
      <BoardPrimaryAction
        onClick={() => void act(resolution === "waive")}
        disabled={confirmDisabled}
      >
        {busy ? "Confirming…" : "Confirm resolution"}
      </BoardPrimaryAction>
    </BoardActionBar>
  );

  return (
    <BoardPage
      title="Exception resolution"
      subtitle="Review the issue and supporting evidence."
      footer={footer}
      mobileAction={{ label: "Confirm resolution", onClick: () => void act(resolution === "waive"), disabled: confirmDisabled }}
      mobileSecondary={{ label: "Back", href: "/dashboard/work-queue" }}
    >
      <style>{AP_WIZARD_CSS}</style>
      <div className="ap-wiz">
        <ApStepStrip current={4} />

        {feedback && feedback.workspace === access.workspace ? (
          <p className="ap-wiz-notice" role="status">{feedback.text}</p>
        ) : null}
        {q.isError ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">
            Couldn&rsquo;t load exceptions. No exception was waived or resolved.{" "}
            <button type="button" className="ap-wiz-back" onClick={() => void q.refetch()}>Retry</button>
          </p>
        ) : null}
        {access.isError ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">
            Workspace AP permissions could not be loaded, so actions are disabled. Refresh to try again.
          </p>
        ) : null}
        {!access.isLoading && !access.canManage ? (
          <p className="ap-wiz-notice">Finance management permission is required to resolve exceptions.</p>
        ) : null}
        {access.canApprove && !access.canWaive ? (
          <p className="ap-wiz-notice">A fresh financial MFA check is required to waive an exception.</p>
        ) : null}

        <div className="ap-wiz-layout">
          <div className="ap-wiz-col">
            <ApEvidenceCard icon="warning" tone="rose" title="Blocking issue" note={blockingNote} />
            <ApEvidenceCard icon="document" tone="amber" title="Evidence and decision" note="Invoice / PO / receipt records, source timestamps">
              {selected?.document ? (
                <p className="ap-wiz-note">
                  {selected.document.vendor_name || "Vendor unavailable"} ·{" "}
                  {selected.document.document_number || selected.document.file_name || selected.document_id.slice(0, 8)}
                </p>
              ) : null}
            </ApEvidenceCard>

            {exceptions.length > 1 ? (
              <details className="ap-wiz-card">
                <summary className="ap-wiz-back">
                  Exception queue ({open.length} open{open.length === 1 ? "" : "s"})
                </summary>
                <div className="ap-wiz-form" style={{ marginTop: 10 }}>
                  {exceptions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="ap-wiz-back"
                      style={{ textAlign: "left" }}
                      onClick={() => { setSelectedId(item.id); setNote(""); setResolution(""); }}
                    >
                      {titleOf(item)} · {item.status.replaceAll("_", " ")}
                    </button>
                  ))}
                </div>
              </details>
            ) : null}
          </div>

          <div className="ap-wiz-col">
            <ApField label="Issue" htmlFor="ap-exception-issue">
              <input
                id="ap-exception-issue"
                className="v3-input"
                value={issueText}
                placeholder="Quantity mismatch: 60 invoiced, 40 accepted"
                readOnly
              />
            </ApField>
            <ApField label="Resolution" htmlFor="ap-exception-resolution">
              <select
                id="ap-exception-resolution"
                className="v3-select"
                value={resolution}
                onChange={(event) => setResolution(event.target.value as "" | "resolve" | "waive")}
                disabled={!selected || busy}
              >
                <option value="" disabled>Choose supported action</option>
                <option value="resolve">Resolve after correction</option>
                {!isCoding ? <option value="waive" disabled={!access.canWaive}>Waive with reason</option> : null}
              </select>
            </ApField>
            <ApField label="Reason / note" htmlFor="ap-exception-note">
              <textarea
                id="ap-exception-note"
                className="v3-textarea"
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Explain correction"
                disabled={busy || !selected || (!access.canManage && !access.canApprove)}
              />
            </ApField>
            <ApField label="Supporting evidence" htmlFor="ap-exception-evidence">
              <input
                id="ap-exception-evidence"
                className="v3-input"
                value={evidenceText}
                placeholder="Select verified document"
                readOnly
              />
            </ApField>

            {isCoding ? (
              <p className="ap-wiz-note">
                GL coding exceptions must be corrected with valid account coding; they cannot be waived.
              </p>
            ) : null}
            {resolution === "waive" ? (
              <p className="ap-wiz-note" role="status">
                Waiving records the reason (at least 10 characters) and requires a fresh financial MFA check.
              </p>
            ) : null}
            {selected?.resolution_note ? (
              <p className="ap-wiz-note">Previous note: {selected.resolution_note}</p>
            ) : null}
            {!q.isLoading && !q.isError && exceptions.length === 0 ? (
              <p className="ap-wiz-notice">No active exceptions. New issues will appear here when an invoice needs attention.</p>
            ) : null}
            {q.isLoading ? (
              <p className="ap-wiz-notice" role="status"><Loader2 size={15} className="spin" /> Loading exception queue…</p>
            ) : null}
            {!q.isLoading && !q.isError && exceptions.length > 0 && open.length === 0 ? (
              <p className="ap-wiz-notice">Every exception in the current queue is closed.</p>
            ) : null}
          </div>
        </div>
      </div>
    </BoardPage>
  );
}
