"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import WorkQueueStitch from "@/components/stitch/WorkQueueStitch";

/**
 * Work Queue — reference screen.
 *
 * Deep links preserved: `?view=invoices|exceptions|approvals` selects the tab
 * (the V3 boards address the same tabs as `?tab=`, accepted as an alias) and
 * `?q=` seeds the search, so existing Work Queue entry points keep working.
 * The view parameters are read inside a Suspense boundary so the route can be
 * statically prerendered in a production build.
 *
 * The application shell is owned by `app/dashboard/layout.tsx`; the rail
 * counters, reporting currency and ERP pill are the same hooks and the same
 * values Work Queue published when it mounted the shell itself (the shell's
 * counters are the actionable lanes: exceptions + pending approvals).
 */
function WorkQueueRoute() {
  const params = useSearchParams();
  return (
    <WorkQueueStitch
      initialView={params.get("view") ?? params.get("tab") ?? undefined}
      initialSearch={params.get("q") ?? undefined}
    />
  );
}

export default function WorkQueuePage() {
  return (
    <Suspense fallback={<div className="sk-canvas sk-canvas--wq"><div className="sk-skeleton" style={{ height: 240 }} /></div>}>
      <WorkQueueRoute />
    </Suspense>
  );
}
