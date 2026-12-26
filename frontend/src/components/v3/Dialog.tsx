"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Canonical dialog + drawer surfaces.
 *
 * Both are modal: Escape closes, focus moves inside on open and returns to the
 * invoking control on close, and the page behind them cannot scroll. The
 * primitive is presentation only — whether a mutation may proceed stays with
 * the caller's guarded action.
 */
function useModal(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const returnTo = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const node = ref.current?.querySelector<HTMLElement>(
      "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])",
    );
    node?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      const target = returnTo.current;
      if (target instanceof HTMLElement && document.contains(target)) target.focus();
    };
  }, [open, onClose]);

  return ref;
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useModal(open, onClose);
  if (!open) return null;
  return (
    <div className="v3-overlay" onClick={onClose}>
      <div
        className="v3-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="v3-section-head">
          <h2 className="v3-section-title">{title}</h2>
          <button type="button" className="v3-icon-btn v3-icon-btn--quiet" onClick={onClose} aria-label="Close">
            <span aria-hidden="true" className="sk-i sk-i-18">
              close
            </span>
          </button>
        </div>
        <div>{children}</div>
        {footer ? <div className="v3-page-actions">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useModal(open, onClose);
  if (!open) return null;
  return (
    <>
      <div className="v3-overlay" onClick={onClose} />
      <aside className="v3-drawer" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="v3-section-head">
          <h2 className="v3-section-title">{title}</h2>
          <button type="button" className="v3-icon-btn v3-icon-btn--quiet" onClick={onClose} aria-label="Close">
            <span aria-hidden="true" className="sk-i sk-i-18">
              close
            </span>
          </button>
        </div>
        <div style={{ marginTop: 16 }}>{children}</div>
      </aside>
    </>
  );
}
