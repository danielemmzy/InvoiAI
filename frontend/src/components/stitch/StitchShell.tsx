"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import "@/styles/v3-tokens.css";
import "@/app/stitch.css";
import "@/styles/v3-components.css";
import "@/styles/v3-shell.css";
import Sidebar from "./Sidebar";
import TopBar from "./TopBar";
import { MobileBottomNav, MobileHeader, MobileBreadcrumbBand, MobileNavDrawer } from "./MobileChrome";
import { breadcrumbTrail } from "./breadcrumbs";

/**
 * Canonical InvoiAI customer dashboard shell.
 *
 * Composition only — every part is a reusable component:
 *   Sidebar (branding, workspace identity, navigation, profile)
 *   TopBar (global search, reporting context, profile menu)
 *   MobileHeader / MobileNavDrawer / MobileBottomNav (one mobile design)
 *
 * Pages own their content; they never own a shell.
 *
 * Canonical V3 geometry (measured from the approved Premium V3 Screen Review
 * boards at the 1440×900 reference viewport): 248px rail, 68px header, 32px
 * content gutter. Below 1024px the shell swaps to the approved MOBILE chrome:
 * 62px header (wordmark · company dropdown · team tile), a separate 47px
 * breadcrumb band, the 64px five-destination bottom navigation and the page's
 * fixed contextual action bar. Every value comes from
 * `src/styles/v3-tokens.css`.
 */
export function StitchShell({
  children,
  workspace,
  user,
  erpLabel,
  workspaceType,
  onSwitchWorkspace,
}: {
  children: ReactNode;
  workspace?: { name: string; entity?: string };
  user?: { name: string; role: string };
  erpLabel?: string;
  /** "personal" selects the personal destination set; omitted keeps AP. */
  workspaceType?: string | null;
  /** Supplied by the host so workspace switching is real, never decorative. */
  onSwitchWorkspace?: () => void;
}) {
  const pathname = usePathname() || "";
  // No useSearchParams here: the shell must stay prerenderable on every route,
  // so query-scoped destinations resolve to their plain parent (e.g. the
  // receipts tab highlights Purchase Orders). Callers that own a Suspense
  // boundary pass their search down explicitly.
  const [profileOpen, setProfileOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const wsName = workspace?.name ?? "Workspace";
  // The approved rail caption under the workspace name is "Current workspace".
  const wsEntity = workspace?.entity ?? "Current workspace";
  const userName = user?.name ?? "AP Specialist";
  const userRole = user?.role ?? "AP Specialist";

  return (
    <div className="sk-app">
      <Sidebar
        pathname={pathname}
        workspaceName={wsName}
        workspaceEntity={wsEntity}
        userName={userName}
        onProfileClick={() => setProfileOpen((v) => !v)}
        workspaceType={workspaceType}
        onSwitchWorkspace={onSwitchWorkspace}
      />

      <div className="sk-shell">
        <TopBar
          userMenuOpen={profileOpen}
          onToggleProfile={() => setProfileOpen((v) => !v)}
          userName={userName}
          userRole={userRole}
        />

        <MobileHeader
          workspaceName={wsName}
          workspaceEntity={wsEntity}
          erpLabel={erpLabel}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenCompany={onSwitchWorkspace ?? (() => setDrawerOpen(true))}
        />
        <MobileBreadcrumbBand
          crumbs={breadcrumbTrail(pathname, workspaceType).map((crumb) => crumb.label)}
          onOpenDrawer={() => setDrawerOpen(true)}
        />

        {/* Pages already render their own `.sk-canvas` frame; the shell
            supplies the fixed header offset and the page background, and
            `v3-shell.css` sets the canonical 32px gutter on `.sk-canvas`. */}
        <main className="v3-main" id="main">
          {children}
        </main>

        <MobileBottomNav pathname={pathname} workspaceType={workspaceType} onMore={() => setDrawerOpen(true)} />
        <MobileNavDrawer
          open={drawerOpen}
          pathname={pathname}
          workspaceName={wsName}
          workspaceEntity={wsEntity}
          onClose={() => setDrawerOpen(false)}
          workspaceType={workspaceType}
          onSwitchWorkspace={onSwitchWorkspace}
        />
      </div>
    </div>
  );
}

export default StitchShell;
