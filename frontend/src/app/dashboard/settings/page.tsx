"use client";

import SettingsHubStitch from "@/components/stitch/settings/SettingsHubStitch";

/**
 * Settings hub route rendered inside the shared canonical shell, which owns the application chrome.
 * Layout transcribed from the approved Stitch frame `a7cd9d04…`.
 *
 * The hub is navigation only: every tile points at a real, existing surface
 * (account/organization settings form, organization access, AP rules,
 * accounting, integrations, billing). The comprehensive settings form that
 * used to live on this route now lives at `/dashboard/settings/organization`.
 */

export default function SettingsPage() {
  return (
      <SettingsHubStitch />
  );
}
