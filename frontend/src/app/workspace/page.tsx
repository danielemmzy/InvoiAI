"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { SwitchCompanyBoard } from "@/components/boards/workspace/WorkspaceBoards";
import DashboardPage from "@/app/dashboard/page";
import WorkspaceOnboardingFlow from "./WorkspaceOnboardingFlow";

/**
 * `/workspace`
 *
 * Two intents share this route:
 *   - no `create` param — WS-01 "Switch or create company", the approved
 *     `Workspace / Companies` board: the Finance overview page with the
 *     companies switcher POPOVER anchored under the rail's workspace card
 *     (Premium V3 Screen Review p11, top panel);
 *   - `?create=business|personal` — the create-workspace flow, which the
 *     board's Create company action links to.
 *
 * `useSearchParams` needs a Suspense boundary in the app router.
 */
export default function WorkspacePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page-bg" aria-busy="true" />}>
      <WorkspaceRoute />
    </Suspense>
  );
}

function WorkspaceRoute() {
  const searchParams = useSearchParams();
  const intent = searchParams.get("create");

  if (intent === "business" || intent === "personal") {
    return <WorkspaceOnboardingFlow />;
  }

  return (
    <>
      {/* The approved WS-01 panel is the popover open over Finance overview.
          The overview is the static background of that desktop composition —
          on the narrow layout there is no room for a popover, so the switcher
          panel IS the page (`v3-ws01-behind` is hidden below 1024px). */}
      <div className="v3-ws01-behind">
        <DashboardPage />
      </div>
      <SwitchCompanyBoard />
    </>
  );
}
