"use client";

import { useEffect, useId, useRef } from "react";
import { Icon, money } from "./payment-ui";
import type { PaymentQueueRow } from "@/api/ap";

/**
 * Shared dialog surface for the payments family.
 *
 * Behaviour every payments dialog needs, in one place:
 *  - Escape closes (cancel only — never confirms a financial mutation);
 *  - focus moves into the dialog on open, is trapped while it is open, and
 *    returns to the trigger on close;
 *  - the page behind cannot scroll or be tabbed into while the dialog is open.
 */
export function ModalShell({
  children,
  onClose,
  wide,
  widthClass,
  variant = "dialog",
  label,
  busy,
  describedBy,
}: {
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Exact panel width, for frames transcribed from a fixed-width approved screen. */
  widthClass?: string;
  /** `drawer` pins the panel to the right edge full-height, as several approved frames do. */
  variant?: "dialog" | "drawer";
  label: string;
  /** While true, Escape and the close button are ignored (an action is in flight). */
  busy?: boolean;
  describedBy?: string;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  // Latest values for the key handler, which is installed once on mount.
  const closeRef = useRef(onClose);
  const busyRef = useRef(!!busy);
  useEffect(() => {
    closeRef.current = onClose;
    busyRef.current = !!busy;
  }, [onClose, busy]);

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(
      "input:not([type='hidden']), select, textarea, button:not([aria-label='Close dialog']), [href]",
    );
    (first ?? panel)?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busyRef.current) {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) return;
      const firstEl = focusable[0];
      const lastEl = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === firstEl) {
        event.preventDefault();
        lastEl.focus();
      } else if (!event.shiftKey && document.activeElement === lastEl) {
        event.preventDefault();
        firstEl.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
    // Mount-only: focuses once, traps for the dialog's lifetime, restores on close.
  }, []);

  return (
    <div
      className={
        variant === "drawer"
          ? "sf-focus fixed inset-0 z-[70] flex items-stretch justify-end bg-on-surface/20 backdrop-blur-[2px]"
          : "sf-focus fixed inset-0 z-[70] flex items-start justify-center bg-surface-dim/40 backdrop-blur-[2px] p-6 overflow-y-auto"
      }
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={describedBy}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={
          variant === "drawer"
            ? "relative w-full h-full max-w-[560px] bg-surface-white shadow-[0_22px_48px_rgba(16,21,45,0.16)] flex flex-col outline-none"
            : `relative w-full ${widthClass ?? (wide ? "max-w-[1228px]" : "max-w-2xl")} bg-surface-white rounded-2xl shadow-xl my-6 outline-none`
        }
      >
        <span id={titleId} className="sr-only">{label}</span>
        <button
          type="button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onClose}
          className="sf-focus absolute right-4 top-4 z-10 w-10 h-10 rounded-lg flex items-center justify-center text-text-secondary hover:bg-surface-container-low hover:text-on-surface disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Icon name="close" />
        </button>
        {children}
      </div>
    </div>
  );
}

/**
 * Confirmation step for a financial mutation.
 *
 * Every payment state change is a financial write, so the exact consequence is
 * restated in the dialog before it is sent. The confirm button disables while
 * the request is in flight, which with the mutation's idempotency key is what
 * stops a double submit.
 */
export function ConfirmDialog({
  title,
  consequence,
  detail,
  confirmLabel,
  busy,
  intent = "primary",
  confirmAnchor,
  onConfirm,
  onCancel,
}: {
  title: string;
  consequence: string;
  detail?: { label: string; value: string }[];
  confirmLabel: string;
  busy?: boolean;
  intent?: "primary" | "danger";
  /** Stable hook for the visual harness, matching the anchors on page controls. */
  confirmAnchor?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalShell onClose={onCancel} label={title} busy={busy}>
      <div className="p-space-lg flex flex-col gap-space-md">
        <div className="pr-12">
          <h2 className="font-headline-sm text-headline-sm text-on-surface">{title}</h2>
          <p className="mt-1 font-body-md text-body-md text-text-secondary">{consequence}</p>
        </div>
        {detail && detail.length > 0 && (
          <dl className="rounded-xl bg-surface-container-low p-space-md grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-4">
            {detail.map((item) => (
              <div key={item.label}>
                <dt className="font-body-sm text-body-sm text-text-secondary">{item.label}</dt>
                <dd className="font-title-sm text-title-sm text-on-surface">{item.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="font-body-sm text-body-sm text-text-secondary bg-surface-container-low rounded-lg px-3 py-2">
          InvoiAI records the status you report. It does not execute, repeat or reverse a bank transfer.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="sf-focus h-11 px-4 rounded-lg text-text-secondary hover:bg-surface-container-low font-title-sm text-title-sm">Go back</button>
          <button
            type="button"
            data-anchor={confirmAnchor}
            onClick={onConfirm}
            disabled={busy}
            className={`sf-focus h-11 px-5 rounded-lg font-title-sm text-title-sm flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed ${intent === "danger" ? "bg-error-text text-surface-white" : "bg-primary-container text-on-primary"}`}
          >
            <Icon name={busy ? "progress_activity" : "verified"} className="text-[18px]" />
            {busy ? "Recording…" : confirmLabel}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/**
 * Sanctions / AML screening exception. Approved Stitch frame `163d9044…`.
 * The flag and its reasons come from the payment authorization response only —
 * no screening list, confidence score or batch identifier is invented here.
 */
export function SanctionsModal({ row, onClose, onRemediate }: { row: PaymentQueueRow; onClose: () => void; onRemediate: () => void }) {
  return (
    <ModalShell onClose={onClose} wide label="Payment Batch Export Blocked — Screening Flag">
      <div className="p-space-lg flex flex-col gap-space-md">
        <div className="pr-12">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-error-bg text-error-text font-label-sm text-label-sm"><Icon name="gpp_bad" className="text-[16px]" /> BLOCKED</div>
          <h2 className="mt-2 font-headline-md text-headline-md text-on-surface">Payment Batch Export Blocked — AML / Sanctions Screening Flag</h2>
          <p className="mt-1 font-body-sm text-body-sm text-text-secondary">Beneficiary · Voucher {row.document_number || row.document_id.slice(0, 8)} · {money(row.amount, row.currency)}</p>
        </div>
        <div className="p-space-md rounded-xl bg-surface-container-low flex items-start gap-3">
          <Icon name="warning" className="text-[22px] text-warning-text" />
          <div>
            <div className="font-title-sm text-title-sm text-on-surface">Server-reported blocked reasons</div>
            <ul className="mt-1 space-y-1 font-body-md text-body-md text-on-surface">
              {(row.blocked_reasons ?? []).map((r) => <li key={r}>• {r}</li>)}
              {(row.blocked_reasons ?? []).length === 0 && <li>No reason text was returned by the server.</li>}
            </ul>
            <p className="mt-2 font-body-sm text-body-sm text-text-secondary">InvoiAI does not run an independent sanctions list screen in this release. The flag and its reasons come from the payment authorization response only.</p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="sf-focus h-11 px-4 rounded-lg text-text-secondary hover:bg-surface-container-low font-title-sm text-title-sm">Cancel</button>
          <button type="button" onClick={onRemediate} className="sf-focus h-11 px-4 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm flex items-center gap-2"><Icon name="edit_note" className="text-[18px]" /> Remediate Bank Details</button>
        </div>
      </div>
    </ModalShell>
  );
}
