"use client";

import TeamAccessStitch from "@/components/stitch/team/TeamAccessStitch";

/**
 * Team, Access & Approval Groups — /dashboard/settings/organization-access
 * Rendered inside the shared canonical shell, which owns the application chrome. Layout transcribed from the approved
 * frames `3a22831e…`, `9ebbbbb5…`, invite modal `80ded284…` and delegation
 * drawer `f5eb939c…`.
 *
 * Every list, limit and status on the screen is read from the organization and
 * member contracts; the component states plainly where the contract has no
 * answer (approval pools, per-member MFA, access audit log) instead of drawing
 * an enterprise prototype's illustrative values.
 */

export default function OrganizationAccessPage() {
  return (
      <TeamAccessStitch />
  );
}
