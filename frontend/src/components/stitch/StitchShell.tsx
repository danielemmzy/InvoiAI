"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import "@/styles/v3-tokens.css";
import "@/app/stitch.css";
import "@/styles/v3-components.css";
import "@/styles/v3-boards.css";
import "@/styles/v3-shell.css";
import Sidebar from "./Sidebar";
import TopBar from "./TopBar";
import { MobileBottomNav, MobileHeader, MobileBreadcrumbBand, MobileNavDrawer, OPEN_NAVIGATION_EVENT } from "./MobileChrome";
import { breadcrumbTrail } from "./breadcrumbs";
import { WithShellSearch } from "./shellSearch";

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
  // The shell itself reads no search params: it must stay prerenderable on
  // every route. The parts that resolve a query-scoped destination (rail,
  // breadcrumbs, mobile band, bottom navigation) read the query inside their
  // own Suspense boundary through `WithShellSearch`, whose fallback is the
  // same markup without a query — so the first paint shows the plain parent
  // and the query resolves the exact destination (`?view=receipts` → Goods
  // receipts) as soon as the client component mounts.
  const [profileOpen, setProfileOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // A page's mobile action bar asks the shell to open the navigation drawer;
  // the drawer state belongs to the shell, so the request comes in as an event.
  useEffect(() => {
    const open = () => setDrawerOpen(true);
    window.addEventListener(OPEN_NAVIGATION_EVENT, open);
    return () => window.removeEventListener(OPEN_NAVIGATION_EVENT, open);
  }, []);

  const wsName = workspace?.name ?? "Workspace";
  // The approved rail caption under the workspace name is "Current workspace".
  const wsEntity = workspace?.entity ?? "Current workspace";
  const userName = user?.name ?? "AP Specialist";
  const userRole = user?.role ?? "AP Specialist";

  return (
    <div className="sk-app">
      <WithShellSearch
        fallback={
          <Sidebar
            pathname={pathname}
            workspaceName={wsName}
            workspaceEntity={wsEntity}
            userName={userName}
            onProfileClick={() => setProfileOpen((v) => !v)}
            workspaceType={workspaceType}
            onSwitchWorkspace={onSwitchWorkspace}
          />
        }
        render={(search) => (
          <Sidebar
            pathname={pathname}
            workspaceName={wsName}
            workspaceEntity={wsEntity}
            userName={userName}
            onProfileClick={() => setProfileOpen((v) => !v)}
            workspaceType={workspaceType}
            onSwitchWorkspace={onSwitchWorkspace}
            search={search}
          />
        )}
      />

      <div className="sk-shell">
        <WithShellSearch
          fallback={
            <TopBar
              userMenuOpen={profileOpen}
              onToggleProfile={() => setProfileOpen((v) => !v)}
              userName={userName}
              userRole={userRole}
            />
          }
          render={(search) => (
            <TopBar
              userMenuOpen={profileOpen}
              onToggleProfile={() => setProfileOpen((v) => !v)}
              userName={userName}
              userRole={userRole}
              search={search}
            />
          )}
        />

        <MobileHeader
          workspaceName={wsName}
          workspaceEntity={wsEntity}
          erpLabel={erpLabel}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenCompany={onSwitchWorkspace ?? (() => setDrawerOpen(true))}
        />
        <WithShellSearch
          fallback={
            <MobileBreadcrumbBand
              crumbs={breadcrumbTrail(pathname, workspaceType).map((crumb) => crumb.label)}
              onOpenDrawer={() => setDrawerOpen(true)}
            />
          }
          render={(search) => (
            <MobileBreadcrumbBand
              crumbs={breadcrumbTrail(pathname, workspaceType, search).map((crumb) => crumb.label)}
              onOpenDrawer={() => setDrawerOpen(true)}
            />
          )}
        />

        {/* Pages already render their own `.sk-canvas` frame; the shell
            supplies the fixed header offset and the page background, and
            `v3-shell.css` sets the canonical 32px gutter on `.sk-canvas`. */}
        <main className="v3-main" id="main">
          {children}
        </main>

        <WithShellSearch
          fallback={
            <MobileBottomNav pathname={pathname} workspaceType={workspaceType} onMore={() => setDrawerOpen(true)} />
          }
          render={(search) => (
            <MobileBottomNav
              pathname={pathname}
              workspaceType={workspaceType}
              search={search}
              onMore={() => setDrawerOpen(true)}
            />
          )}
        />
        <WithShellSearch
          fallback={
            <MobileNavDrawer
              open={drawerOpen}
              pathname={pathname}
              workspaceName={wsName}
              workspaceEntity={wsEntity}
              onClose={() => setDrawerOpen(false)}
              workspaceType={workspaceType}
              onSwitchWorkspace={onSwitchWorkspace}
            />
          }
          render={(search) => (
            <MobileNavDrawer
              open={drawerOpen}
              pathname={pathname}
              workspaceName={wsName}
              workspaceEntity={wsEntity}
              onClose={() => setDrawerOpen(false)}
              workspaceType={workspaceType}
              search={search}
              onSwitchWorkspace={onSwitchWorkspace}
            />
          )}
        />
      </div>
    </div>
  );
}

export default StitchShell;
