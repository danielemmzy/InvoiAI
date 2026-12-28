"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { SwitchCompanyBoard } from "@/components/boards/workspace/WorkspaceBoards";
import WorkspaceOnboardingFlow from "./WorkspaceOnboardingFlow";

/**
 * `/workspace`
 *
 * Two intents share this route:
 *   - no `create` param — WS-01 "Switch or create company", the approved
 *     `Workspace / Companies` board;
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

  return <SwitchCompanyBoard />;
}
