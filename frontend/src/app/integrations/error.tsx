"use client";

import { ShellErrorFallback } from "@/components/stitch/ShellErrorFallback";

/**
 * Segment error boundary for `/integrations`, which mounts the same canonical
 * shell as `/dashboard/**` (see `app/integrations/layout.tsx`), so an error on
 * this route must not drop the customer onto the shell-less root error page.
 */
export default function IntegrationsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ShellErrorFallback error={error} reset={reset} scope="integrations" />;
}
