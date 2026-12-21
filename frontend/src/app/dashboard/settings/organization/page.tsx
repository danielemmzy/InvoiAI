"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import StitchShell from "@/components/stitch/StitchShell";
import SettingsAccountStitch from "@/components/stitch/settings/SettingsAccountStitch";
import SettingsOrgStitch from "@/components/stitch/settings/SettingsOrgStitch";
import SettingsTeamStitch from "@/components/stitch/settings/SettingsTeamStitch";
import { useAPExceptionQueue, useAPSummary } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import { displayEntity, displayName, displayRole } from "@/components/stitch/shellIdentity";
import { resolveSettingsSection } from "@/lib/settingsSections";

/**
 * General Settings — `/dashboard/settings/organization`
 *
 * Three sections, each transcribed from its approved Stitch frame:
 *   `?section=account`  → account overview and session  (`0026d494…`)
 *   `?section=general`  → organization profile (default) (`952487937…`)
 *   `?section=team`     → team & access summary          (`9cf189f4…`)
 *
 * The comprehensive workspace settings editor that used to live on this route
 * is unchanged at `/dashboard/settings/organization/advanced` and still owns
 * every section that has no approved frame (intake, matching, risk, AI,
 * notifications, security, audit, branding, SSO).
 *
 * `useSearchParams` needs a Suspense boundary in the app router.
 */
export default function SettingsOrganizationPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page-bg" aria-busy="true" />}>
      <SettingsOrganizationRoute />
    </Suspense>
  );
}

function LegacySectionRedirect({ section }: { section: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(`/dashboard/settings/organization/advanced?section=${encodeURIComponent(section)}`);
  }, [router, section]);
  return <div className="min-h-screen bg-page-bg" aria-busy="true" />;
}

function SettingsOrganizationRoute() {
  const section = useSearchParams().get("section");
  const user = useAppStore((state) => state.user);
  const workspace = useAppStore((state) => state.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();

  const target = resolveSettingsSection(section);
  if (target.kind === "legacy") {
    return <LegacySectionRedirect section={target.section} />;
  }

  return (
    <StitchShell
      rail={240}
      counts={{
        invoices: summary.data?.total_invoices,
        exceptions: exceptions.data?.page.total,
        approvals: approvals.data?.length,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      workspace={{ name: workspace?.name ?? "Workspace", entity: displayEntity(workspace?.type) }}
      user={{ name: displayName(user?.email), role: displayRole(workspace?.role) }}
    >
      {target.section === "account" ? (
        <SettingsAccountStitch />
      ) : target.section === "team" ? (
        <SettingsTeamStitch />
      ) : (
        <SettingsOrgStitch />
      )}
    </StitchShell>
  );
}
