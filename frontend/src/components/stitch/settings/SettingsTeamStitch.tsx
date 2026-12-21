"use client";

/**
 * General Settings → Team & Access — `/dashboard/settings/organization?section=team`
 *
 * Composition transcribed from the approved Stitch frame
 * `9cf189f4c0ab41b39d08da1cfaa32fec` ("General Settings: Team & Access"): page
 * header, left settings sub-navigation, a summary card with a header action and
 * two metric tiles, a row of configured approval group cards, and a policy card
 * at the foot.
 *
 * Data honesty:
 *   - Member counts come from `GET /members`, approval groups from
 *     `GET /ap/groups` and their membership from `GET /ap/groups/:id/members`.
 *     Routing activity comes from the live approval rules.
 *   - The frame's "18 Active Members / All accounts SSO-verified" and
 *     "3 Approval Groups / Tiered threshold routing enabled" and the per-group
 *     "Up to $10,000 / $100,000 / Unlimited" limit rows are sample values. SSO
 *     enrolment per member and a per-group approval limit have no customer
 *     contract, so the cards report the real counts and the group's real
 *     creation date instead of inventing limits.
 *   - The frame's "SoD enforcement active" badge asserts an enforcement state
 *     the contract cannot confirm, so it is drawn as a neutral policy label and
 *     the enforcement note says the configuration is not exposed yet.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { apGroupsApi, type ApprovalGroup } from "@/api/ap";
import { useApprovalGroups, useApprovalRules, useOrgMembers } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { Icon } from "@/components/stitch/payments/payment-ui";
import { SectionNotice } from "@/components/stitch/settings/APRulesPanels";
import SettingsSubNav from "@/components/stitch/settings/SettingsSubNav";
import "@/app/stitch-features.css";

const BUTTON_PRIMARY =
  "inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-lg bg-primary-container hover:bg-primary text-on-primary text-label-md font-label-md font-medium transition-all shrink-0 focus:outline-none focus:ring-2 focus:ring-primary-container";
const BUTTON_QUIET =
  "inline-flex items-center justify-center px-4 min-h-[44px] rounded-lg bg-surface-white border border-border-subtle text-on-surface hover:bg-surface-container-low hover:border-border-strong text-label-md font-label-md transition-all shrink-0 focus:outline-none focus:ring-2 focus:ring-primary-container";
const LABEL = "text-label-sm font-label-sm text-text-secondary uppercase";

/** The frame draws three group cards; keep the summary bounded for large workspaces. */
const GROUP_CARDS = 3;

function createdLabel(group: ApprovalGroup) {
  const date = new Date(group.created_at);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export default function SettingsTeamStitch() {
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id);
  const members = useOrgMembers();
  const groups = useApprovalGroups();
  const billRules = useApprovalRules("bill");
  const paymentRules = useApprovalRules("payment");

  const activeMembers = useMemo(
    () => (members.data ?? []).filter((member) => member.is_active),
    [members.data],
  );
  const pendingInvites = useMemo(
    () => (members.data ?? []).filter((member) => member.invitation_status === "pending").length,
    [members.data],
  );
  const activeRules = useMemo(
    () => [...(billRules.data ?? []), ...(paymentRules.data ?? [])].filter((rule) => rule.is_active).length,
    [billRules.data, paymentRules.data],
  );

  const visibleGroups = useMemo(
    () => (groups.data ?? []).slice(0, GROUP_CARDS),
    [groups.data],
  );
  const groupIds = visibleGroups.map((group) => group.id);

  const groupSizes = useQuery({
    queryKey: ["ap-group-sizes", workspaceId, groupIds.join(",")],
    queryFn: async () => {
      const pairs = await Promise.all(
        groupIds.map(async (id) => [id, (await apGroupsApi.listMembers(id)).length] as const),
      );
      return Object.fromEntries(pairs) as Record<string, number>;
    },
    enabled: Boolean(workspaceId) && groupIds.length > 0,
    staleTime: 30_000,
  });

  const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;
  const membersDenied = statusOf(members.error) === 403;

  return (
    <div className="sf-frame">
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-6 max-w-7xl w-full mx-auto flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-body-sm font-body-sm text-text-secondary">
              <span>Settings</span>
              <Icon name="chevron_right" className="text-[16px]" />
              <span className="text-on-surface font-medium">Team &amp; Access</span>
            </div>
            <h1 className="text-headline-md font-headline-md text-on-surface">General Settings</h1>
            <p className="text-body-md font-body-md text-text-secondary">
              Configure organization-wide Accounts Payable controls, access policies, and approval governance.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <SettingsSubNav active="team" />

            <section className="col-span-12 lg:col-span-9 min-w-0 flex flex-col gap-6">
              {membersDenied ? (
                <SectionNotice tone="denied">
                  You don’t have permission to view the team directory. Ask a workspace admin for
                  access, or switch to a workspace where you are a member.
                </SectionNotice>
              ) : null}

              <div className="bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-border-subtle">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-3 flex-wrap">
                      <h2 className="text-headline-sm font-headline-sm text-on-surface">Team &amp; Access</h2>
                      <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-success-bg text-success-text text-label-sm font-label-sm border border-border-subtle">
                        <Icon name="verified_user" className="text-[14px]" />
                        <span>Segregation of Duties (SoD) policy</span>
                      </span>
                    </div>
                    <p className="text-body-md font-body-md text-text-secondary">
                      Manage user roles, approval group hierarchies, and separation of duties across your
                      AP workspace.
                    </p>
                  </div>
                  <Link href="/dashboard/settings/organization-access" className={BUTTON_PRIMARY}>
                    <span>Manage Team &amp; Approval Groups</span>
                    <Icon name="arrow_forward" className="text-[18px]" />
                  </Link>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-5 rounded-xl bg-page-bg border border-border-subtle flex items-center justify-between">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className={LABEL}>Active Members</span>
                      <span className="text-financial-amount-lg font-financial-amount-lg text-on-surface tabular-nums">
                        {members.isLoading ? "—" : `${activeMembers.length} Active ${activeMembers.length === 1 ? "Member" : "Members"}`}
                      </span>
                      <span className="text-body-sm font-body-sm text-text-secondary">
                        {members.isLoading
                          ? "Reading the workspace directory…"
                          : pendingInvites > 0
                            ? `${pendingInvites} invitation${pendingInvites === 1 ? "" : "s"} pending acceptance`
                            : "No pending invitations"}
                      </span>
                    </div>
                    <div className="w-11 h-11 rounded-lg bg-surface-white border border-border-subtle flex items-center justify-center text-primary shrink-0">
                      <Icon name="badge" className="text-[22px]" />
                    </div>
                  </div>

                  <div className="p-5 rounded-xl bg-page-bg border border-border-subtle flex items-center justify-between">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className={LABEL}>Approval Hierarchy</span>
                      <span className="text-financial-amount-lg font-financial-amount-lg text-on-surface tabular-nums">
                        {groups.isLoading
                          ? "—"
                          : `${groups.data?.length ?? 0} Approval ${(groups.data?.length ?? 0) === 1 ? "Group" : "Groups"}`}
                      </span>
                      <span className="text-body-sm font-body-sm text-text-secondary">
                        {activeRules > 0
                          ? `${activeRules} active routing ${activeRules === 1 ? "rule" : "rules"}`
                          : "No routing rules are active"}
                      </span>
                    </div>
                    <div className="w-11 h-11 rounded-lg bg-surface-white border border-border-subtle flex items-center justify-center text-primary shrink-0">
                      <Icon name="groups" className="text-[22px]" />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-title-sm font-title-sm text-on-surface">Configured Approval Groups</h3>
                    <span className="text-body-sm font-body-sm text-text-secondary">
                      Evaluated in creation order by the routing engine
                    </span>
                  </div>

                  {groups.isLoading ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {[0, 1, 2].map((key) => (
                        <div key={key} className="p-4 rounded-xl bg-surface-white border border-border-subtle h-[132px]" aria-hidden="true">
                          <div className="h-4 w-24 rounded bg-surface-container-low" />
                        </div>
                      ))}
                    </div>
                  ) : visibleGroups.length === 0 ? (
                    <div className="p-4 rounded-xl bg-page-bg border border-border-subtle text-body-sm font-body-sm text-text-secondary">
                      No approval groups are configured yet.{" "}
                      <Link
                        href="/dashboard/settings/ap-rules"
                        className="text-primary-container hover:underline rounded focus:outline-none focus:ring-2 focus:ring-primary-container"
                      >
                        Create the first group
                      </Link>
                      .
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {visibleGroups.map((group) => {
                        const size = groupSizes.data?.[group.id];
                        return (
                          <div
                            key={group.id}
                            className="p-4 rounded-xl bg-surface-white border border-border-subtle flex flex-col gap-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-title-sm font-title-sm text-on-surface [overflow-wrap:anywhere]">
                                {group.name}
                              </span>
                              <span className="inline-flex shrink-0 items-center h-6 px-2.5 rounded-full bg-surface-container-low text-primary text-label-sm font-label-sm">
                                {groupSizes.isLoading
                                  ? "Reading members…"
                                  : `${size ?? 0} ${(size ?? 0) === 1 ? "Member" : "Members"}`}
                              </span>
                            </div>
                            <p className="text-body-sm font-body-sm text-text-secondary line-clamp-3">
                              {group.description || "No description recorded for this group."}
                            </p>
                            <div className="pt-2 mt-auto border-t border-border-subtle flex items-center justify-between text-body-sm font-body-sm gap-2">
                              <span className="text-text-secondary">Created</span>
                              <span className="text-on-surface tabular-nums">{createdLabel(group)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-lg bg-success-bg text-success-text flex items-center justify-center shrink-0">
                    <Icon name="policy" className="text-[22px]" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-title-sm font-title-sm text-on-surface">
                      Segregation of Duties (SoD) Policy
                    </h3>
                    <p className="text-body-sm font-body-sm text-text-secondary">
                      Users who create or modify vendor records cannot approve invoices or release payments for those same vendors.
                    </p>
                    <p className="text-body-sm font-body-sm text-text-secondary">
                      Enforcement thresholds are not yet exposed in the customer contract; they are set
                      by your account team.
                    </p>
                  </div>
                </div>
                <Link href="/dashboard/settings/ap-rules" className={BUTTON_QUIET}>
                  Review approval rules
                </Link>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
