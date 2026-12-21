"use client";

import { ShellErrorFallback } from "@/components/stitch/ShellErrorFallback";

/**
 * Segment error boundary for every `/dashboard/**` route.
 *
 * It sits *inside* `app/dashboard/layout.tsx`, so the shared shell stays mounted
 * while the failing view is replaced by the recovery surface. `app/error.tsx`
 * still exists for the shell-less surfaces (authentication, public pages).
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ShellErrorFallback error={error} reset={reset} scope="dashboard" />;
}
