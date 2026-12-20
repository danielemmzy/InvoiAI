"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { WorkspaceSwitcherStitch } from "@/components/stitch/workspace/WorkspaceSwitcherStitch";
import WorkspaceOnboardingFlow from "./WorkspaceOnboardingFlow";

/**
 * `/workspace`
 *
 * Two intents share this route:
 *   - no `create` param — the approved "Select corporate workspace" frame
 *     (`201f4dd5…`), which is how a signed-in member moves between the
 *     workspaces they already belong to;
 *   - `?create=business|personal` — the create-workspace flow, which the
 *     shell's workspace menu links to directly.
 *
 * `useSearchParams` needs a Suspense boundary in the app router.
 */
export default function WorkspacePage() {
  return (
    <Suspense
      fallback={<div className="min-h-screen bg-page-bg" aria-busy="true" />}
    >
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

  return <WorkspaceSwitcherStitch />;
}
