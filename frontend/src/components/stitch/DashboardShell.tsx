"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import StitchShell from "./StitchShell";
import { railForPath } from "@/lib/shellRail";
import { ShellWorkspacePicker } from "./ShellWorkspacePicker";
import { displayEntity, displayName, displayRole } from "./shellIdentity";
import { useAPExceptionQueue, useAPSummary, useIntegrations } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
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
 * Data honesty: the rail counters and the ERP pill are the same hooks and the
 * same values Work Queue publishes (actionable exceptions + pending approvals,
 * active integration). They are disabled for personal workspaces, which have no
 * AP ledger, rather than shown as zeros.
 */
export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "";
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);
  const [pickerOpen, setPickerOpen] = useState(false);

  const isPersonal = workspace?.type === "personal";
  const apEnabled = Boolean(workspace?.id) && !isPersonal;

  const summary = useAPSummary(undefined, apEnabled);
  const exceptions = useAPExceptionQueue({ limit: 1 }, apEnabled);
  const approvals = usePendingApprovals(apEnabled);
  const integrations = useIntegrations();

  const erp = apEnabled && Array.isArray(integrations.data)
    ? integrations.data.find((entry) => entry.is_active)
    : undefined;

  // The exception queue answers with a paged envelope in the current contract,
  // but the shell is mounted on every route and must never assume a shape: a
  // missing envelope means "no count to show", not a rendering failure.
  const exceptionTotal = exceptions.data?.page?.total;
  const approvalTotal = Array.isArray(approvals.data) ? approvals.data.length : undefined;

  return (
    <>
      <StitchShell
        // The approved desktop frames do not share one rail width (240/256/288);
        // the layout supplies the width of the frame this route implements.
        rail={railForPath(pathname)}
        counts={{
          // The rail badge marks work that needs a human: the actionable lanes,
          // exactly as Work Queue counts them.
          invoices: (exceptionTotal ?? 0) + (approvalTotal ?? 0) || undefined,
          exceptions: exceptionTotal,
        }}
        reportingCurrency={summary.data?.currency ?? workspace?.currency}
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
