import type { ReactNode } from "react";
import DashboardShell from "@/components/stitch/DashboardShell";

/**
 * Workspace surfaces (WS-01 switch, WS-02 first-run checklist, WS-03 manage
 * companies) render inside the one canonical customer shell, as drawn on the
 * approved boards (`Workspace / Companies`).
 */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
