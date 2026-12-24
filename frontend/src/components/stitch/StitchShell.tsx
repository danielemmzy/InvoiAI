"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import "@/app/stitch.css";
import Sidebar from "./Sidebar";
import TopBar from "./TopBar";
import { MobileBottomNav, MobileHeader, MobileNavDrawer } from "./MobileChrome";

/**
 * Canonical InvoiAI customer dashboard shell.
 *
 * Composition only — every part is a reusable component:
 *   Sidebar (branding, workspace identity, navigation, profile)
 *   TopBar (global search, reporting context, profile menu)
 *   MobileHeader / MobileNavDrawer / MobileBottomNav (one mobile design)
 *
 * Pages own their content; they never own a shell. Geometry comes from the
 * approved Stitch Work Queue frame (256px rail, 64px top bar at x=256,
 * 1720px canvas with 24px padding; 60px app bar and 64px bottom nav below
 * 1024px).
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
  const wsEntity = workspace?.entity ?? "AP entity";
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
        />

        <main className="sk-main">{children}</main>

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
