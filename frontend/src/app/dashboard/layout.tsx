import type { ReactNode } from "react";
import DashboardShell from "@/components/stitch/DashboardShell";

/**
 * Canonical dashboard layout — the single mount point for the InvoiAI customer
 * application shell (Batch U).
 *
 * Every ordinary authenticated `/dashboard/**` route renders inside this shell:
 * one sidebar, one header, one workspace switcher, one profile menu, one mobile
 * header / navigation drawer / bottom navigation. Pages own their content and
 * their page-specific workflow states only.
 *
 * Approved layout exceptions (documented in
 * docs/engineering/BATCH_U_SHELL_MIGRATION_REGISTER.md) keep their own
 * composition: authentication and public pages, the BFF/API surface, the vendor
 * portal at `/vendor-portal/[token]`, and the marketing `/docs` surface.
 */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
