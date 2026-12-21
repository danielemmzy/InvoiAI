import type { ReactNode } from "react";
import DashboardShell from "@/components/stitch/DashboardShell";

/**
 * Accounting-integration surface — same canonical shell as `/dashboard/**`.
 *
 * `/integrations` is an ordinary authenticated application route that the
 * sidebar and settings link to, so it must not keep a second application shell
 * of its own. It mounts the shared host rather than a legacy layout.
 */
export default function IntegrationsLayout({ children }: { children: ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
