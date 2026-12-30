"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef } from "react";
import { useWorkspaces, useSwitchWorkspace } from "@/hooks/useWorkspaces";
import { useAppStore } from "@/store/useAppStore";

/**
 * Workspace switching inside the canonical shell.
 *
 * The sidebar workspace block and the mobile drawer both open this control, so
 * the shell states the active workspace once and switching it is a real
 * action — never a decorative chevron.
 *
 * Isolation rules preserved from Batch T: `useSwitchWorkspace` cancels every
 * in-flight query, empties the React Query cache and then hard-navigates to
 * /dashboard, so a delayed answer from the previous workspace cannot land in
 * the new one. This component therefore performs no optimistic local state
 * change of its own.
 *
 * Focus: Radix Dialog supplies the trap, Escape handling and focus
 * restoration to the trigger, matching the rest of the application's overlays.
 */
export function ShellWorkspacePicker({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, isLoading, isError, refetch } = useWorkspaces();
  const switchWorkspace = useSwitchWorkspace();
  const active = useAppStore((state) => state.activeWorkspace);
  // A payload that is not a list is an unreadable answer, never "no workspaces":
  // the control reports it as a failure and offers a retry instead of crashing
  // the route that hosts the shell.
  const unreadable = isError || (data !== undefined && !Array.isArray(data));
  const workspaces = Array.isArray(data) ? data : [];

  // The control is opened by the shell's workspace block and by the mobile
  // drawer, neither of which is a Radix trigger, so Radix cannot restore focus
  // by itself. Capture the opener and return focus to it on close — one focus
  // manager, no competing trap.
  const openerRef = useRef<Element | null>(null);
  useEffect(() => {
    if (open) {
      openerRef.current = document.activeElement;
      return;
    }
    const opener = openerRef.current;
    if (opener instanceof HTMLElement && document.contains(opener)) opener.focus();
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="sk-scrim" style={{ zIndex: 60 }} />
        <Dialog.Content
          className="sk-card"
          aria-describedby={undefined}
          style={{
            position: "fixed",
            zIndex: 61,
            top: 72,
            left: 16,
            width: 320,
            maxWidth: "calc(100vw - 32px)",
            padding: 12,
            // The panel is the canonical elevated surface: an opaque card, so the
            // page heading and filter bar behind it can never show through.
            background: "var(--v3-bg-surface, #ffffff)",
            border: "1px solid var(--v3-border-soft, #e4e9f7)",
            borderRadius: "var(--v3-radius-lg, 16px)",
            boxShadow: "0 18px 40px rgba(16, 21, 45, 0.18)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <Dialog.Title className="sk-title-sm" style={{ padding: "4px 8px" }}>
            Switch workspace
          </Dialog.Title>

          {isLoading ? (
            <p className="sk-body-sm" style={{ padding: "8px", color: "var(--sk-text-secondary)" }} role="status">
              Loading workspaces…
            </p>
          ) : unreadable ? (
            <div style={{ padding: 8, display: "grid", gap: 8 }}>
              <p className="sk-body-sm" role="alert" style={{ color: "var(--sk-error-text)" }}>
                Your workspaces could not be loaded.
              </p>
              <button type="button" className="sk-btn sk-btn--secondary" onClick={() => void refetch()}>
                Try again
              </button>
            </div>
          ) : workspaces.length === 0 ? (
            <p className="sk-body-sm" style={{ padding: 8, color: "var(--sk-text-secondary)" }}>
              No workspace is available to this account.
            </p>
          ) : (
            <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 2 }}>
              {workspaces.map((workspace) => {
                const current = active?.id === workspace.id;
                return (
                  <li key={workspace.id}>
                    <button
                      type="button"
                      className={`sk-menu-item sk-menu-row${current ? " sk-menu-item--selected" : ""}`}
                      aria-current={current ? "true" : undefined}
                      onClick={() => {
                        if (current) {
                          onOpenChange(false);
                          return;
                        }
                        onOpenChange(false);
                        switchWorkspace(workspace);
                      }}
                    >
                      <span className="sk-i sk-i-16" aria-hidden="true">
                        {workspace.type === "personal" ? "person" : "domain"}
                      </span>
                      <span style={{ display: "grid", textAlign: "left" }}>
                        <span className="sk-title-sm">{workspace.name}</span>
                        <span className="sk-body-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "capitalize" }}>
                          {workspace.type === "personal" ? "Personal" : "Business"}
                          {workspace.role ? ` · ${workspace.role.replace(/_/g, " ")}` : ""}
                        </span>
                      </span>
                      {current ? <span className="sk-i sk-i-16" style={{ color: "var(--sk-primary)" }} aria-hidden="true">check</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="sk-body-sm" style={{ padding: "4px 8px", color: "var(--sk-text-secondary)" }}>
            Switching reloads the workspace so no data from the previous one is shown.
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default ShellWorkspacePicker;
