"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import SettingsAccountStitch from "@/components/stitch/settings/SettingsAccountStitch";
import SettingsOrgStitch from "@/components/stitch/settings/SettingsOrgStitch";
import SettingsTeamStitch from "@/components/stitch/settings/SettingsTeamStitch";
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
 * `useSearchParams` needs a Suspense boundary in the app router. The
 * application shell is owned by `app/dashboard/layout.tsx`.
 */
export default function SettingsOrganizationPage() {
  return (
    <Suspense fallback={<div aria-busy="true" />}>
      <SettingsOrganizationRoute />
    </Suspense>
  );
}

function LegacySectionRedirect({ section }: { section: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(`/dashboard/settings/organization/advanced?section=${encodeURIComponent(section)}`);
  }, [router, section]);
  return <div aria-busy="true" />;
}

function SettingsOrganizationRoute() {
  const section = useSearchParams().get("section");
  const target = resolveSettingsSection(section);
  if (target.kind === "legacy") {
    return <LegacySectionRedirect section={target.section} />;
  }

  return target.section === "account" ? (
    <SettingsAccountStitch />
  ) : target.section === "team" ? (
    <SettingsTeamStitch />
  ) : (
    <SettingsOrgStitch />
  );
}
