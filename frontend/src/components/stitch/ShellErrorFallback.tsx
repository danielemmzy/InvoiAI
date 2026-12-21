"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";

/**
 * The recovery surface for an unexpected render failure *inside* the shell.
 *
 * Batch U moved the application shell into `app/dashboard/layout.tsx` and
 * `app/integrations/layout.tsx`, so a segment error boundary now decides
 * whether a failing page keeps the sidebar, header and navigation. Without a
 * boundary at that level, one bad field in a payload dropped the customer onto
 * the shell-less root error page and the only way out was a reload.
 *
 * Rules this surface keeps:
 *   - the chrome stays mounted, so the user can navigate away instead of using
 *     the browser back button;
 *   - nothing is claimed about the data: the message says the view failed to
 *     render, not that the account, invoice or payment changed;
 *   - recovery is explicit (`reset` re-renders the segment) and no mutation is
 *     retried;
 *   - the exception is logged once, with its digest, so a support report can be
 *     matched to a server trace.
 */
export function ShellErrorFallback({
  error,
  reset,
  scope,
  children,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  scope: string;
  children?: ReactNode;
}) {
  const queryClient = useQueryClient();

  useEffect(() => {
    console.error(`[InvoiAI ${scope} error]`, error);
  }, [error, scope]);

  // `reset()` alone re-renders the segment against the same cached answer, so a
  // payload the segment cannot render would throw again on the first render.
  // Recovery therefore drops the cached reads and lets every mounted query ask
  // the server again; no mutation is retried and nothing is restored from cache.
  const retry = () => {
    queryClient.clear();
    reset();
  };

  return (
    <div style={{ display: "grid", placeItems: "center", padding: "48px 24px", minHeight: 360 }}>
      <section
        className="sk-card"
        role="alert"
        aria-live="assertive"
        style={{
          maxWidth: 520,
          width: "100%",
          padding: 28,
          display: "grid",
          gap: 10,
          justifyItems: "center",
          textAlign: "center",
        }}
      >
        <span
          className="sk-i sk-i-18"
          aria-hidden="true"
          style={{
            fontSize: 28,
            color: "var(--sk-error-text)",
            background: "var(--sk-error-bg)",
            borderRadius: 999,
            padding: 12,
            lineHeight: 1,
          }}
        >
          error
        </span>
        <h1 className="sk-title-md" style={{ margin: 0 }}>
          This page could not be displayed
        </h1>
        <p className="sk-body-md" style={{ margin: 0, color: "var(--sk-text-secondary)" }}>
          Something in this view failed to render. Nothing was submitted and no financial record was changed.
          You can go back to another page or try again.
        </p>
        {error.digest ? (
          <p className="sk-body-sm" style={{ margin: 0, color: "var(--sk-text-secondary)" }}>
            Reference {error.digest}
          </p>
        ) : null}
        <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap", justifyContent: "center" }}>
          <button type="button" className="sk-btn sk-btn--primary" onClick={retry}>
            Try again
          </button>
          <Link className="sk-btn sk-btn--secondary" href="/dashboard">
            Back to overview
          </Link>
        </div>
        {children}
      </section>
    </div>
  );
}

export default ShellErrorFallback;
