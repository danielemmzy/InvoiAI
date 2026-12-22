"use client";

import { useState, type ReactNode } from "react";
import StitchShell from "./StitchShell";
import { ShellWorkspacePicker } from "./ShellWorkspacePicker";
import { displayEntity, displayName, displayRole } from "./shellIdentity";
import { useIntegrations } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";

/**
 * The one host for the canonical InvoiAI dashboard shell.
 *
 * Every ordinary authenticated dashboard route mounts this exactly once, from a
 * Next.js layout (`app/dashboard/layout.tsx`, `app/integrations/layout.tsx`),
 * so there is a single application shell in the customer frontend:
 *
 *   - one sidebar, one header, one workspace switcher, one profile menu,
 *     one mobile header / drawer / bottom navigation;
 *   - no page family owns, copies or re-implements shell markup;
 *   - the shell does not remount on navigation, so form state, pagination and
 *     filters inside a page survive a route change.
 *
 * Ownership: `StitchShell`, `Sidebar`, `TopBar`, `MobileChrome`, `nav` and
 * `shellIdentity` are the canonical FreePi 1 components adopted verbatim at
 * revision 7c105495a5d0f9416a65a476a1dfbf47824ae12b. This file only wires live
 * application state into them; it adds no shell markup of its own.
 *
 * Data honesty: the rail carries no counters in Kevin's navigation revision —
 * the queue counts live on the Work Queue tabs that already own that data — so
 * the shell makes one request (the active integration for the mobile status
 * pill) instead of polling three AP endpoints on every route.
 */
export function DashboardShell({ children }: { children: ReactNode }) {
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);
  const [pickerOpen, setPickerOpen] = useState(false);

  const isPersonal = workspace?.type === "personal";
  const apEnabled = Boolean(workspace?.id) && !isPersonal;

  const integrations = useIntegrations();

  const erp = apEnabled && Array.isArray(integrations.data)
    ? integrations.data.find((entry) => entry.is_active)
    : undefined;

  return (
    <>
      <StitchShell
        // Mobile header pill, worded exactly as the approved Work Queue frame
        // (`b82bcae9…`). It renders only when the workspace reports an active
        // ERP connection — the integrations contract carries `is_active` and no
        // last-sync status, so the pill states the connection, never a
        // completed sync result.
        erpLabel={erp ? "ERP Synced" : undefined}
        workspace={{ name: workspace?.name ?? "Workspace", entity: displayEntity(workspace?.type) }}
        workspaceType={workspace?.type ?? null}
        onSwitchWorkspace={() => setPickerOpen(true)}
        user={{ name: displayName(user?.email), role: displayRole(workspace?.role) }}
      >
        <div className="sk-content dash-body">{children}</div>
      </StitchShell>
      <ShellWorkspacePicker open={pickerOpen} onOpenChange={setPickerOpen} />
    </>
  );
}

export default DashboardShell;
